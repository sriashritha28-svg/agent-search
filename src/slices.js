import { tokenize } from "./rank.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const PREVIEW_LENGTH = 140;
const MAX_OUTLINE_ENTRIES = 200;

export function inspectPage(page, query, now = new Date()) {
  const terms = [...new Set(tokenize(query))];
  const scored = page.sections.map((section, index) => {
    const tokens = new Set(tokenize(`${section.heading} ${section.text}`));
    const hits = terms.filter((term) => tokens.has(term)).length;
    return {
      index,
      entry: {
        slice_id: section.slice_id,
        heading: section.heading,
        ...(section.kind ? { kind: section.kind } : {}),
        relevance: terms.length === 0 ? 0 : round(hits / terms.length),
        preview: section.text.slice(0, PREVIEW_LENGTH),
      },
    };
  });

  scored.sort((a, b) => b.entry.relevance - a.entry.relevance || a.index - b.index);
  const outline = scored.slice(0, MAX_OUTLINE_ENTRIES).map((item) => item.entry);

  const warnings = [...(page.warnings ?? [])];
  if (page.date) {
    const ageDays = (now.getTime() - Date.parse(`${page.date}T00:00:00Z`)) / DAY_MS;
    if (ageDays > 365) {
      warnings.push(`Document dated ${page.date} is more than a year old.`);
    }
  }
  const matchingCount = scored.filter((item) => item.entry.relevance > 0).length;
  if (matchingCount === 0) {
    warnings.push("No section contains the query terms.");
  } else if (matchingCount === 1 && scored.length > 1) {
    warnings.push("Query terms appear in a single section; other sections were left as outlines.");
  }
  if (scored.length > MAX_OUTLINE_ENTRIES) {
    warnings.push(`Outline limited to ${MAX_OUTLINE_ENTRIES} of ${scored.length} slices.`);
  }

  return {
    url: page.url,
    title: page.title,
    ...(page.date ? { date: page.date } : {}),
    outline,
    warnings,
  };
}

export function openSlice(page, sliceId) {
  const section = page.sections.find((item) => item.slice_id === sliceId);
  if (!section) return null;
  return {
    source_url: page.url,
    slice_id: section.slice_id,
    heading: section.heading,
    ...(section.kind ? { kind: section.kind } : {}),
    text: section.text,
  };
}

function round(value) {
  return Math.round(value * 100) / 100;
}
