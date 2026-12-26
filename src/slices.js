import { calendarDate, tokenize } from "./rank.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_OUTLINE_ENTRIES = 200;
const MAX_SLICE_ID_LENGTH = 200;
const MAX_TITLE_LENGTH = 200;
const MAX_WARNING_DETAIL_LENGTH = 300;
const WARNING_CODES = new Set(["login_required", "not_found", "outdated", "injection", "partial", "other"]);

export function inspectPage(page, query, now = new Date()) {
  const terms = [...new Set(tokenize(query))];
  const phrase = searchable(query);
  const scored = page.sections.map((section, index) => {
    const { relevance, matches } = scoreSection(section, terms, phrase);
    const sliceId = normalizeSliceId(section.slice_id, index);
    return {
      index,
      relevance,
      matches,
      entry: {
        slice_id: sliceId,
        kind: normalizeKind(section.kind),
        title: normalizeTitle(section.heading, sliceId),
        tokens: estimateTokens(section.text),
      },
    };
  });

  scored.sort((a, b) => b.relevance - a.relevance || a.index - b.index);
  const outline = scored.slice(0, MAX_OUTLINE_ENTRIES).map((item) => item.entry);

  const warnings = collectPageWarnings(page, now);
  const matchingCount = scored.filter((item) => item.matches).length;
  if (matchingCount === 0) {
    warnings.push(makeWarning("not_found", "No section contains the query terms."));
  } else if (matchingCount === 1 && scored.length > 1) {
    warnings.push(
      makeWarning("partial", "Query terms appear in a single section; other sections were left as outlines."),
    );
  }
  if (scored.length > MAX_OUTLINE_ENTRIES) {
    warnings.push(makeWarning("partial", `Outline limited to ${MAX_OUTLINE_ENTRIES} of ${scored.length} slices.`));
  }

  return { outline, warnings };
}

// Heading matches identify focused sections more reliably than word hits
// inherited from a long parent section or navigation list.
function scoreSection(section, terms, phrase) {
  if (!terms.length) return { relevance: 0, matches: false };
  const heading = searchable(section.heading);
  const body = searchable(section.text);
  const headingTerms = new Set(tokenize(section.heading || ""));
  const bodyTerms = new Set(tokenize(section.text || ""));
  const headingHits = terms.filter((term) => headingTerms.has(term)).length;
  const bodyHits = terms.filter((term) => bodyTerms.has(term)).length;
  const hits = terms.filter((term) => headingTerms.has(term) || bodyTerms.has(term)).length;
  if (!hits) return { relevance: -1, matches: false };
  const phraseIn = (value) => phrase && (" " + value + " ").includes(" " + phrase + " ");
  const size = estimateTokens(section.text);
  const coverage = hits / terms.length;
  let relevance = 4 * coverage + 3 * headingHits / terms.length + bodyHits / terms.length;
  if (phraseIn(heading)) relevance += 2;
  if (phraseIn(body)) relevance += 1;
  if (heading === phrase) relevance += 1;
  if (size) relevance += 0.5 / (1 + size / 150);
  else relevance -= 4;
  if (/^(table of contents|contents|navigation|index|menu)( |$)/i.test(heading)) relevance -= 5;
  if (section.kind === "table" && bodyHits > 0 && /\b(table|rate|rates|price|prices|percent|percentage|data|statistics|comparison|amount|cost|fee|fees|year)\b/i.test(phrase)) {
    relevance += 0.65;
  }
  // A query about a measured value should surface the row that contains the
  // matching label AND the numerical evidence, rather than surrounding prose.
  relevance += numericRowEvidence(section, terms, phrase);
  // Prefer the original section on equal evidence; a later part can still win
  // when it contains the requested terms that the first part lacks.
  if (/-part-\d+$/.test(section.slice_id || "")) relevance -= 0.5;
  return { relevance: Math.max(0.01, relevance), matches: true };
}

const ROW_STOP = new Set(["a", "an", "and", "as", "at", "by", "for", "from", "in", "is", "of", "on", "or", "the", "to", "was", "were", "what", "which", "how", "with", "according", "per", "answer", "report", "reports", "statement", "statements", "consolidated", "million", "millions", "dollars", "usd", "s"]);

function numericRowEvidence(section, terms, phrase) {
  const numericIntent = /\b(net|total|amount|value|rate|rates|count|cost|price|assets|liabilities|income|revenue|inventory|inventories|population|change|percentage|percent|million|millions|medals|goals|balance|number|how many|how much|how old|difference|versus)\b/i.test(phrase);
  if (!numericIntent && /\b(meaning|definition|explain|why|how does)\b/i.test(phrase)) return 0;
  const queryTerms = terms.filter((term) => term.length > 1 && !ROW_STOP.has(term) && !/^\d{4}$/.test(term));
  if (!queryTerms.length) return 0;
  const querySet = new Set(queryTerms);
  const headingTerms = new Set(tokenize(section.heading));
  const headingHits = queryTerms.filter((term) => headingTerms.has(term)).length;
  let best = 0;
  for (const line of String(section.text || "").split("\n")) {
    if (!line.includes("|")) continue;
    const cells = line.split("|").map((cell) => cell.trim());
    const values = cells.slice(1).filter((cell) => /^\(?\s*[+$€£₹−-]?\s*\d[\d,.]*\s*%?\s*\)?(?:\s*\*)?$/.test(cell));
    if (!values.length) continue;
    // A table of contents is navigation, not evidence for a value.
    if (values.length === 1 && (/^note\s+\d+\b/i.test(cells[0]) || /table of contents|contents|index/i.test(section.heading))) continue;
    const labelTerms = [...new Set(tokenize(cells[0]))].filter((term) => term.length > 1 && !ROW_STOP.has(term) && !/^\d+$/.test(term));
    if (!labelTerms.length) continue;
    const labelHits = labelTerms.filter((term) => querySet.has(term)).length;
    if (!labelHits) continue;
    if (labelHits < 2 && queryTerms.length > 2 && !(numericIntent && headingHits > 0 && labelTerms.length === 1)) continue;
    if (!numericIntent && labelHits / queryTerms.length < 0.6) continue;
    const coverage = labelHits / queryTerms.length;
    const specificity = labelHits / labelTerms.length;
    const multipleValues = values.length > 1 ? 1.0 : 0.35;
    const evidence = 5 * coverage + 2.5 * specificity + Math.min(labelHits, 4) * 0.35 + multipleValues;
    best = Math.max(best, evidence * (numericIntent ? 1 : 0.65));
  }
  return best;
}

function searchable(value) {
  return String(value ?? "").toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function openSlice(page, sliceId, now = new Date()) {
  const section = page.sections.find((item, index) => normalizeSliceId(item.slice_id, index) === sliceId);
  if (!section) return null;
  const normalizedId = normalizeSliceId(section.slice_id, 0);
  return {
    slice_id: normalizedId,
    kind: normalizeKind(section.kind),
    content: typeof section.text === "string" ? section.text : "",
    date: calendarDate(page.date),
    warnings: collectPageWarnings(page, now),
  };
}

export function makeWarning(code, detail) {
  const safeCode = WARNING_CODES.has(code) ? code : "other";
  const text = String(detail ?? "").replace(/\s+/g, " ").trim();
  const capped = text.length <= MAX_WARNING_DETAIL_LENGTH ? text : `${text.slice(0, MAX_WARNING_DETAIL_LENGTH - 1).trimEnd()}…`;
  return { code: safeCode, detail: capped };
}

function collectPageWarnings(page, now) {
  const warnings = (page.warnings ?? []).map(normalizeWarning);
  const date = calendarDate(page.date);
  if (date) {
    const ageDays = (now.getTime() - Date.parse(`${date}T00:00:00Z`)) / DAY_MS;
    if (ageDays > 365) {
      warnings.push(makeWarning("outdated", `Document dated ${date} is more than a year old.`));
    }
  }
  return warnings;
}

function normalizeWarning(warning) {
  if (warning && typeof warning === "object" && typeof warning.detail === "string") {
    return makeWarning(warning.code, warning.detail);
  }
  const detail = String(warning ?? "");
  if (/untrusted|injection/i.test(detail)) return makeWarning("injection", detail);
  if (/login|sign in|authenticate/i.test(detail)) return makeWarning("login_required", detail);
  if (/more than a year old|outdated/i.test(detail)) return makeWarning("outdated", detail);
  if (/no section|not found/i.test(detail)) return makeWarning("not_found", detail);
  if (/limited|stopped|partial|no extractable/i.test(detail)) return makeWarning("partial", detail);
  return makeWarning("other", detail);
}

function normalizeKind(kind) {
  if (kind === "table") return "table";
  if (kind === "chart") return "chart";
  return "section";
}

function normalizeSliceId(value, index) {
  const cleaned = typeof value === "string" ? value.trim() : "";
  if (cleaned.length === 0) return `slice-${index + 1}`;
  return cleaned.slice(0, MAX_SLICE_ID_LENGTH);
}

function normalizeTitle(heading, fallback) {
  const cleaned = typeof heading === "string" ? heading.replace(/\s+/g, " ").trim() : "";
  return (cleaned || fallback).slice(0, MAX_TITLE_LENGTH);
}

function estimateTokens(text) {
  if (typeof text !== "string") return 0;
  const trimmed = text.trim();
  if (trimmed.length === 0) return 0;
  return Math.ceil(trimmed.length / 4);
}
