import * as cheerio from "cheerio";
import { PageError } from "./page-error.js";
import { calendarDate } from "./rank.js";

const DEFAULT_TIMEOUT_MS = 8000;
const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const MAX_SEARCH_ITEMS = 100;
const KNOWN_QUERY_PARAMS = ["q", "query", "search", "s", "k", "keyword", "keywords", "term", "text"];
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const RESULT_SELECTORS = [
  "[data-result]",
  ".search-result",
  ".result",
  "article",
  "main li",
  "[role='listitem']",
];

export function parseSource(value) {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, code: "unsupported", message: "source must be an object or null" };
  }

  let cookie = null;
  if (value.cookie !== undefined && value.cookie !== null) {
    if (typeof value.cookie !== "string" || value.cookie.trim() === "") {
      return { ok: false, code: "unsupported", message: "source.cookie must be a non-empty string" };
    }
    if (/[\r\n]/.test(value.cookie)) {
      return { ok: false, code: "unsupported", message: "source.cookie must not contain line breaks" };
    }
    cookie = value.cookie.trim();
  }

  if (value.search_url === undefined || value.search_url === null) {
    if (cookie) {
      return { ok: false, code: "unsupported", message: "source.cookie requires source.search_url" };
    }
    return { ok: true, value: null };
  }

  if (typeof value.search_url !== "string" || value.search_url.trim() === "") {
    return { ok: false, code: "unsupported", message: "source.search_url must be a non-empty string" };
  }

  let parsed;
  try {
    parsed = new URL(value.search_url.trim());
  } catch {
    return { ok: false, code: "unsupported", message: "source.search_url is not a valid url" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, code: "unsupported", message: "source.search_url must be http or https" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, code: "blocked", message: "source.search_url must not include credentials" };
  }

  return {
    ok: true,
    value: {
      searchUrl: parsed.href,
      origin: parsed.origin,
      cookie,
    },
  };
}

export async function searchSource(
  query,
  source,
  { searchFetch = fetch, timeoutMs = DEFAULT_TIMEOUT_MS, maxBytes = DEFAULT_MAX_BYTES } = {},
) {
  const signal = AbortSignal.timeout(timeoutMs);
  const fetcher = createScopedFetcher({ source, searchFetch, signal, maxBytes });

  const startUrl = new URL(source.searchUrl);
  const directParam = findKnownQueryParam(startUrl.searchParams);
  if (directParam) {
    startUrl.searchParams.set(directParam, query);
    const response = await fetcher(startUrl.href);
    return parseSearchResponse(response);
  }

  let landing;
  try {
    landing = await fetcher(startUrl.href);
  } catch (error) {
    // Some JSON search endpoints require a query and reject their bare URL.
    // Try the documented common q parameter once, rather than abandoning search.
    if (!(error instanceof PageError) || !/returned (400|404|422)$/.test(error.message)) throw error;
    const queryUrl = new URL(source.searchUrl);
    queryUrl.searchParams.set("q", query);
    return parseSearchResponse(await fetcher(queryUrl.href));
  }
  if (isJsonResponse(landing)) {
    const queryUrl = new URL(source.searchUrl);
    queryUrl.searchParams.set("q", query);
    const response = await fetcher(queryUrl.href);
    return parseSearchResponse(response);
  }

  const form = findSearchForm(landing.text, landing.finalUrl, query);
  if (form) {
    if (source.cookie && form.origin !== source.origin) {
      throw new PageError(502, "search form targets a different origin with credentials", "blocked");
    }
    const response = await fetcher(form.url, {
      method: form.method,
      body: form.body,
      headers: form.headers,
    });
    return parseSearchResponse(response);
  }

  const fallbackUrl = new URL(source.searchUrl);
  fallbackUrl.searchParams.set("q", query);
  const fallback = await fetcher(fallbackUrl.href);
  return parseSearchResponse(fallback);
}

function createScopedFetcher({ source, searchFetch, signal, maxBytes }) {
  return async function fetchScoped(initialUrl, { method = "GET", body, headers = {} } = {}) {
    let current = initialUrl;
    let currentMethod = method.toUpperCase();
    let currentBody = body;
    let currentHeaders = {
      accept: "application/json,text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
      ...headers,
    };

    try {
      for (let redirects = 0; ; redirects += 1) {
        const parsed = parseHttpUrl(current);
        const requestHeaders = { ...currentHeaders };
        if (source.cookie && parsed.origin === source.origin) {
          requestHeaders.cookie = source.cookie;
        } else {
          delete requestHeaders.cookie;
        }

        const response = await searchFetch(parsed.href, {
          method: currentMethod,
          redirect: "manual",
          signal,
          headers: requestHeaders,
          ...(currentBody !== undefined ? { body: currentBody } : {}),
        });

        if (REDIRECT_STATUSES.has(response.status)) {
          const location = response.headers.get("location");
          await cancelBody(response);
          if (!location) throw new PageError(502, "search source redirect is missing a location", "internal");
          if (redirects >= MAX_REDIRECTS) {
            throw new PageError(502, "search source redirected too many times", "internal");
          }
          let next;
          try {
            next = new URL(location, parsed.href);
          } catch {
            throw new PageError(502, "search source redirected to an invalid url", "internal");
          }
          if (next.protocol !== "http:" && next.protocol !== "https:") {
            throw new PageError(502, "search source redirected to a non-http url", "blocked");
          }
          if (next.username || next.password) {
            throw new PageError(502, "search source redirected to a url with credentials", "blocked");
          }
          if (source.cookie && next.origin !== source.origin) {
            throw new PageError(
              502,
              "search source redirected across origins with credentials",
              "blocked",
            );
          }
          if (response.status === 301 || response.status === 302 || response.status === 303) {
            currentMethod = "GET";
            currentBody = undefined;
            delete currentHeaders["content-type"];
          }
          current = next.href;
          continue;
        }

        if (!response.ok) {
          await cancelBody(response);
          if (response.status === 401 || response.status === 403) {
            throw new PageError(502, "search source rejected access", "blocked");
          }
          if (response.status === 404 || response.status === 410) {
            throw new PageError(502, `search source returned ${response.status}`, "not_found");
          }
          throw new PageError(502, `search source returned ${response.status}`, "internal");
        }

        const contentType = response.headers.get("content-type") || "";
        const text = await readLimited(response, maxBytes);
        return { finalUrl: parsed.href, contentType, text };
      }
    } catch (error) {
      if (error instanceof PageError) throw error;
      if (error?.name === "TimeoutError" || error?.name === "AbortError") {
        throw new PageError(504, "search source timed out", "internal");
      }
      throw new PageError(502, "search source unavailable", "internal");
    }
  };
}

function findKnownQueryParam(searchParams) {
  for (const key of searchParams.keys()) {
    if (KNOWN_QUERY_PARAMS.includes(key.toLowerCase())) return key;
  }
  return null;
}

function findSearchForm(html, baseUrl, query) {
  const $ = cheerio.load(html);
  const forms = $("form").toArray();
  let best = null;

  for (const form of forms) {
    const $form = $(form);
    const inputs = $form
      .find("input, textarea")
      .toArray()
      .filter((el) => {
        const type = ($(el).attr("type") || "text").toLowerCase();
        return ["search", "text", ""].includes(type) && $(el).attr("name");
      });
    if (inputs.length === 0) continue;

    let queryInput = null;
    let score = 0;
    for (const input of inputs) {
      const type = ($(input).attr("type") || "text").toLowerCase();
      const name = $(input).attr("name").trim();
      const lower = name.toLowerCase();
      let candidateScore = 1;
      if (type === "search") candidateScore += 5;
      if (KNOWN_QUERY_PARAMS.includes(lower)) candidateScore += 4;
      if (/search|query|find|term|key/i.test(lower)) candidateScore += 2;
      if (candidateScore > score) {
        score = candidateScore;
        queryInput = name;
      }
    }
    const actionAttr = $form.attr("action") || "";
    if (/search|find|query/i.test(actionAttr)) score += 2;
    if (!queryInput) continue;

    if (!best || score > best.score) {
      best = { $form, queryInput, actionAttr, score };
    }
  }

  if (!best) return null;

  let actionUrl;
  try {
    actionUrl = new URL(best.actionAttr || baseUrl, baseUrl);
  } catch {
    return null;
  }
  if (actionUrl.protocol !== "http:" && actionUrl.protocol !== "https:") return null;

  const method = (best.$form.attr("method") || "GET").toUpperCase() === "POST" ? "POST" : "GET";
  const params = new URLSearchParams();
  if (method === "GET") {
    for (const [key, val] of actionUrl.searchParams.entries()) {
      params.append(key, val);
    }
  }

  best.$form.find("input[name], select[name]").each((_, element) => {
    const $el = $(element);
    const name = $el.attr("name");
    if (!name || name === best.queryInput) return;
    if (element.name === "select") {
      const selected = $el.find("option[selected]").first();
      const val = selected.length ? selected.attr("value") ?? selected.text() : $el.find("option").first().attr("value");
      if (val !== undefined && !params.has(name)) params.set(name, val);
      return;
    }
    const type = ($el.attr("type") || "text").toLowerCase();
    if (type === "submit" || type === "button" || type === "reset" || type === "file" || type === "image") {
      return;
    }
    if ((type === "checkbox" || type === "radio") && !$el.is("[checked]")) return;
    const val = $el.attr("value") ?? "";
    if (!params.has(name)) params.set(name, val);
  });

  params.set(best.queryInput, query);

  if (method === "POST") {
    return {
      url: actionUrl.href,
      origin: actionUrl.origin,
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: params.toString(),
    };
  }

  actionUrl.search = params.toString();
  return {
    url: actionUrl.href,
    origin: actionUrl.origin,
    method: "GET",
    headers: {},
    body: undefined,
  };
}

function parseSearchResponse(response) {
  if (isJsonResponse(response)) {
    let payload;
    try {
      payload = JSON.parse(response.text);
    } catch {
      throw new PageError(502, "search source returned invalid JSON", "internal");
    }
    return dedupeItems(parseJsonResults(payload, response.finalUrl)).slice(0, MAX_SEARCH_ITEMS);
  }
  return dedupeItems(parseHtmlResults(response.text, response.finalUrl)).slice(0, MAX_SEARCH_ITEMS);
}

function isJsonResponse({ contentType, text }) {
  if (/application\/json|\+json/i.test(contentType)) return true;
  const trimmed = text.trimStart();
  return trimmed.startsWith("{") || trimmed.startsWith("[");
}

function parseJsonResults(payload, baseUrl) {
  const candidates = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.results?.web)
      ? payload.results.web
      : Array.isArray(payload?.results)
        ? payload.results
        : Array.isArray(payload?.items)
          ? payload.items
          : Array.isArray(payload?.hits)
            ? payload.hits
            : Array.isArray(payload?.documents)
              ? payload.documents
              : Array.isArray(payload?.data)
                ? payload.data
                : Array.isArray(payload?.entries)
                  ? payload.entries
                  : [];

  const items = [];
  for (const entry of candidates) {
    if (!entry || typeof entry !== "object") continue;
    const rawUrl = entry.url || entry.href || entry.link || entry.uri || entry.path || entry.document_url || entry.target_url;
    const resolved = resolveResultUrl(rawUrl, baseUrl);
    if (!resolved) continue;

    const title = firstString(entry.title, entry.name, entry.heading) || resolved;
    const description = firstString(
      entry.description,
      entry.snippet,
      entry.summary,
      entry.excerpt,
      entry.body,
      entry.text,
    );
    const snippets = Array.isArray(entry.snippets)
      ? entry.snippets.filter((part) => typeof part === "string" && part.trim() !== "")
      : [];
    const rawDate = firstString(
      entry.date,
      entry.page_age,
      entry.published_at,
      entry.publishedAt,
      entry.updated_at,
      entry.updatedAt,
      entry.modified,
      entry.created_at,
    );
    const date = extractDate(rawDate);

    items.push({
      url: resolved,
      title: cleanText(title, 300),
      description: cleanText(description, 600),
      snippets: snippets.map((snippet) => cleanText(snippet, 400)),
      ...(date ? { page_age: date } : {}),
    });
  }
  return items;
}

function parseHtmlResults(html, baseUrl) {
  const $ = cheerio.load(html);
  $("script,style,noscript,template,iframe,object,embed,svg,canvas").remove();

  const selfKey = canonicalKey(baseUrl);
  const items = [];

  for (const selector of RESULT_SELECTORS) {
    const nodes = $(selector)
      .toArray()
      .filter((el) => $(el).parents("nav,footer,header").length === 0);
    if (nodes.length === 0) continue;

    for (const node of nodes) {
      const $node = $(node);
      const link = $node.find("a[href]").first();
      if (!link.length) continue;
      const item = extractHtmlItem($, $node, link, baseUrl, selfKey);
      if (item) items.push(item);
    }
    if (items.length > 0) return items;
  }

  const root = $("main").first().length ? $("main").first() : $("body");
  root.find("a[href]").each((_, anchor) => {
    const $anchor = $(anchor);
    if ($anchor.parents("nav,footer,header,form").length > 0) return;
    const container = $anchor.closest("div,p,li,section,dd,td");
    const $container = container.length && container.find("a[href]").length === 1 ? container : $anchor;
    const item = extractHtmlItem($, $container, $anchor, baseUrl, selfKey);
    if (item) items.push(item);
  });

  return items;
}

function extractHtmlItem($, $container, $anchor, baseUrl, selfKey) {
  const href = ($anchor.attr("href") || "").trim();
  if (!href || href.startsWith("#")) return null;
  const rel = ($anchor.attr("rel") || "").toLowerCase();
  if (rel.split(/\s+/).includes("next") || rel.split(/\s+/).includes("prev")) return null;

  const resolved = resolveResultUrl(href, baseUrl);
  if (!resolved) return null;
  if (canonicalKey(resolved) === selfKey) return null;

  const anchorText = cleanText($anchor.text() || $anchor.attr("aria-label") || $anchor.attr("title") || "", 300);
  if (/^(next|prev|previous|\d+)$/i.test(anchorText) && /[?&]page=\d+/i.test(resolved)) return null;

  const headingText = cleanText($container.find("h1,h2,h3,h4").first().text(), 300);
  const title = anchorText || headingText || resolved;

  const snippetNode = $container.find(".snippet,.description,.summary,p,dd").first();
  let snippet = cleanText(snippetNode.length ? snippetNode.text() : "", 600);
  if (!snippet) {
    const raw = cleanText($container.text(), 600);
    if (raw && raw !== title) snippet = raw;
  }

  const date = extractDateFromContainer($, $container);
  return {
    url: resolved,
    title,
    description: snippet,
    snippets: snippet ? [snippet] : [],
    ...(date ? { page_age: date } : {}),
  };
}

function extractDateFromContainer($, $container) {
  const timeAttr = $container.find("time[datetime]").first().attr("datetime");
  const fromAttr = extractDate(timeAttr);
  if (fromAttr) return fromAttr;

  const dateNodes = $container.find("time,.date,.published,.updated,[data-date]").toArray();
  for (const node of dateNodes) {
    const candidate = extractDate($(node).attr("data-date") || $(node).text());
    if (candidate) return candidate;
  }

  return extractDate($container.text());
}

function extractDate(value) {
  if (typeof value !== "string" || value.trim() === "") return null;
  const direct = calendarDate(value);
  if (direct) return direct;

  const isoMatch = value.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoMatch) {
    const parsed = calendarDate(isoMatch[1]);
    if (parsed) return parsed;
  }

  const wordMatch = value.match(
    /\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+\d{4}\b/i,
  );
  if (wordMatch) {
    const timestamp = Date.parse(wordMatch[0]);
    if (Number.isFinite(timestamp)) {
      return new Date(timestamp).toISOString().slice(0, 10);
    }
  }
  return null;
}

function dedupeItems(items) {
  const byKey = new Map();
  for (const item of items) {
    const key = canonicalKey(item.url);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, item);
      continue;
    }
    byKey.set(key, {
      url: key,
      title: existing.title !== existing.url ? existing.title : item.title,
      description:
        (item.description?.length || 0) > (existing.description?.length || 0)
          ? item.description
          : existing.description,
      snippets: (existing.snippets?.length || 0) >= (item.snippets?.length || 0) ? existing.snippets : item.snippets,
      ...(existing.page_age || item.page_age ? { page_age: existing.page_age || item.page_age } : {}),
    });
  }
  return [...byKey.values()];
}

function resolveResultUrl(rawUrl, baseUrl) {
  if (typeof rawUrl !== "string" || rawUrl.trim() === "") return null;
  try {
    const parsed = new URL(rawUrl.trim(), baseUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function canonicalKey(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    parsed.hash = "";
    return parsed.href;
  } catch {
    return rawUrl;
  }
}

function parseHttpUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new PageError(400, "search source url is not valid", "unsupported");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new PageError(400, "search source url must be http or https", "unsupported");
  }
  if (parsed.username || parsed.password) {
    throw new PageError(400, "search source url must not include credentials", "blocked");
  }
  return parsed;
}

async function readLimited(response, maxBytes) {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await cancelBody(response);
    throw new PageError(413, "search source response exceeded size limit", "unsupported");
  }
  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new PageError(413, "search source response exceeded size limit", "unsupported");
    }
    return text;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new PageError(413, "search source response exceeded size limit", "unsupported");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString("utf8");
}

async function cancelBody(response) {
  try {
    await response.body?.cancel?.();
  } catch {
    // Closing the body avoids keeping failed responses open.
  }
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === "string" && value.trim() !== "") return value;
  }
  return "";
}

function cleanText(value, max) {
  return String(value ?? "")
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

