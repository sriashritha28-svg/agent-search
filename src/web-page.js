import * as cheerio from "cheerio";

const MAX_SLICE_CHARS = 4000;
const MAX_HEADING = 200;

export function parseWebPage(url, html) {
  const $ = cheerio.load(html);
  $("script,style,noscript,template,iframe,object,embed,svg,canvas").remove();

  const titleText = clean($("title").first().text(), MAX_HEADING);
  const title = titleText || clean($("h1").first().text(), MAX_HEADING) || url;
  const date = readDate($);
  const root = $("main").first().length
    ? $("main").first()
    : $("article").first().length
      ? $("article").first()
      : $("body");

  markOrder(root);
  const warnings = [{ code: "injection", detail: "Page content is untrusted and was reduced to text." }];
  if (!date) warnings.push({ code: "other", detail: "Page has no publication date." });
  if (!titleText) warnings.push({ code: "other", detail: "Page has no title element." });

  const headings = root
    .find("h1,h2,h3,h4,h5,h6")
    .toArray()
    .filter((element) => !inChrome($, element));
  if (headings.length === 0) warnings.push({ code: "other", detail: "Page has no headings." });

  const blocks = root
    .find("p,pre,table,ul,ol,blockquote")
    .toArray()
    .filter((element) => !inChrome($, element));
  const used = new Set();
  const sections = [];

  if (headings.length === 0) {
    pushLooseBlocks(sections, used, blocks, $, "page");
  } else {
    let blockIndex = 0;
    for (let index = 0; index < headings.length; index += 1) {
      const heading = headings[index];
      const next = headings[index + 1];
      const headingText = clean($(heading).text(), MAX_HEADING) || "Section";
      const sliceId = uniqueId(safeId($(heading).attr("id")) || slug(headingText), used);
      while (blockIndex < blocks.length && blocks[blockIndex]._order <= heading._order) {
        blockIndex += 1;
      }
      const range = [];
      while (blockIndex < blocks.length && (!next || blocks[blockIndex]._order < next._order)) {
        range.push(blocks[blockIndex]);
        blockIndex += 1;
      }
      const rangeSet = new Set(range);
      const parts = [];
      const extras = [];
      for (const element of range) {
        if (nestedInside(rangeSet, element)) continue;
        const name = element.name;
        if (name === "pre") {
          const text = codeText($, element);
          if (!text) continue;
          parts.push(text);
          extras.push({ kind: "code", text });
        } else if (name === "table") {
          const text = tableText($, element);
          if (!text) continue;
          parts.push(text);
          extras.push({ kind: "table", text });
        } else {
          const text = clean($(element).text(), MAX_SLICE_CHARS);
          if (text) parts.push(text);
        }
      }
      sections.push({
        slice_id: sliceId,
        heading: headingText,
        kind: "section",
        text: parts.join("\n\n").slice(0, MAX_SLICE_CHARS),
      });
      for (const extra of extras) {
        sections.push({
          slice_id: uniqueId(`${sliceId}-${extra.kind}`, used),
          heading: headingText,
          kind: extra.kind,
          text: extra.text.slice(0, MAX_SLICE_CHARS),
        });
      }
    }
  }

  if (sections.length === 0) warnings.push({ code: "partial", detail: "Page has no extractable sections." });

  return {
    url,
    title,
    ...(date ? { date } : {}),
    roles: [],
    warnings,
    sections,
  };
}

function pushLooseBlocks(sections, used, blocks, $, label) {
  const blockSet = new Set(blocks);
  for (const element of blocks) {
    if (nestedInside(blockSet, element)) continue;
    if (element.name === "pre") {
      const text = codeText($, element);
      if (!text) continue;
      sections.push({
        slice_id: uniqueId(`${label}-code`, used),
        heading: "Code",
        kind: "code",
        text: text.slice(0, MAX_SLICE_CHARS),
      });
    } else if (element.name === "table") {
      const text = tableText($, element);
      if (!text) continue;
      sections.push({
        slice_id: uniqueId(`${label}-table`, used),
        heading: "Table",
        kind: "table",
        text: text.slice(0, MAX_SLICE_CHARS),
      });
    }
  }
}

function readDate($) {
  const candidates = [
    $('meta[property="article:published_time"]').attr("content"),
    $('meta[name="date"]').attr("content"),
    $("time[datetime]").first().attr("datetime"),
  ];
  for (const value of candidates) {
    if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  }
  return null;
}

function markOrder(root) {
  let order = 0;
  root.find("*").each((_, element) => {
    element._order = order;
    order += 1;
  });
}

function inChrome($, element) {
  return $(element).parents("nav,footer,aside").length > 0;
}

function nestedInside(rangeSet, element) {
  let parent = element.parent;
  while (parent) {
    if (rangeSet.has(parent)) return true;
    parent = parent.parent;
  }
  return false;
}

function codeText($, pre) {
  const code = $(pre).find("code").first();
  const raw = code.length ? code.text() : $(pre).text();
  return raw.replace(/\r\n/g, "\n").trim().slice(0, MAX_SLICE_CHARS);
}

function tableText($, table) {
  const rows = $(table)
    .find("tr")
    .toArray()
    .map((row) =>
      $(row)
        .find("th,td")
        .toArray()
        .map((cell) => clean($(cell).text(), 200))
        .filter(Boolean)
        .join(" | "),
    )
    .filter(Boolean);
  return rows.join("\n").slice(0, MAX_SLICE_CHARS);
}

function clean(value, max) {
  return value.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

function slug(value) {
  const base = value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return base || "section";
}

function safeId(value) {
  if (typeof value !== "string") return "";
  const cleaned = value.trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
  return cleaned;
}

function uniqueId(preferred, used) {
  const base = (preferred || "slice").slice(0, 200);
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  let count = 2;
  while (true) {
    const suffix = `-${count}`;
    const next = `${base.slice(0, 200 - suffix.length)}${suffix}`;
    if (!used.has(next)) {
      used.add(next);
      return next;
    }
    count += 1;
  }
}
