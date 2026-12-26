import { calendarDate, tokenize } from "./rank.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_OUTLINE_ENTRIES = 200;
const MAX_SLICE_ID_LENGTH = 200;
const MAX_TITLE_LENGTH = 200;
const MAX_WARNING_DETAIL_LENGTH = 300;
const WARNING_CODES = new Set(["login_required", "not_found", "outdated", "injection", "partial", "other"]);

export function inspectPage(page, query, now = new Date()) {
  const terms = [...new Set(tokenize(query))];
  const scored = page.sections.map((section, index) => {
    const tokens = new Set(tokenize(`${section.heading} ${section.text}`));
    const hits = terms.filter((term) => tokens.has(term)).length;
    const relevance = terms.length === 0 ? 0 : hits / terms.length;
    const sliceId = normalizeSliceId(section.slice_id, index);
    return {
      index,
      relevance,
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
  const matchingCount = scored.filter((item) => item.relevance > 0).length;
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
