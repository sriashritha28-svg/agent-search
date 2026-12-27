import { formatOpenTable, formatMixedOpenText } from "./open-format.js";
import { calendarDate, tokenize } from "./rank.js";
import {containsInjection,isInjectionResearch} from "./page-injection.js";
import { evidenceContext, coverage, termSet, bestPassage } from "./evidence-ranking.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_OUTLINE_ENTRIES = 24;
const MIN_QUERY_OUTLINE = 8;
const MAX_SLICE_ID_LENGTH = 200;
const MAX_TITLE_LENGTH = 200;
const MAX_WARNING_DETAIL_LENGTH = 300;
const WARNING_CODES = new Set(["login_required", "not_found", "outdated", "injection", "partial", "other"]);

export function inspectPage(page, query, now = new Date()) {
  const terms = [...new Set(tokenize(query))];
  const phrase = searchable(query);
  const context = evidenceContext(page, query);
  const scored = page.sections.flatMap((section, index) => {
    const { relevance, matches, passage } = scoreSection(section, terms, phrase, context);
    const sliceId = normalizeSliceId(section.slice_id, index);
    const base = {
      index, relevance, matches,
      entry: {
        slice_id: sliceId,
        kind: normalizeKind(section.kind),
        title: outlineTitle(section, sliceId, terms),
        tokens: estimateTokens(section.text),
      },
    };
    const rowFocus = focusedRows(section, sliceId, terms, phrase);
    const focus = rowFocus || focusedPassage(section, sliceId, passage, context);
    if (!focus) return [base];
    return [{
      index, matches: true, relevance: relevance + 0.6,
      yearColumns: focus.yearColumns,
      entry: {
        slice_id: focus.id,
        kind: rowFocus ? "table" : "section",
        title: normalizeTitle(focus.title, focus.id),
        tokens: estimateTokens(focus.content),
      },
    }, context.claim ? {...base,relevance:base.relevance-1.25}:base];
  });

  scored.sort((a, b) => b.relevance - a.relevance || a.index - b.index);
  const matchingCount = scored.filter((item) => item.matches).length;
  // Query relevance, not document size, determines how much navigation an agent receives.
  // Keep a small context buffer and retain every slice ID for later opens.
  const limit = terms.length
    ? Math.min(MAX_OUTLINE_ENTRIES, Math.max(MIN_QUERY_OUTLINE, matchingCount + 4))
    : MAX_OUTLINE_ENTRIES;
  const outline = scored.slice(0, limit).map((item) => item.entry);

  const warnings = collectPageWarnings(page, now);
  if (matchingCount === 0) {
    warnings.push(makeWarning("not_found", "No section contains the query terms."));
  } else if (matchingCount === 1 && scored.length > 1) {
    warnings.push(
      makeWarning("partial", "Query terms appear in a single section; other sections were left as outlines."),
    );
  }
  const requestedYears = terms.filter((term) => /^(?:19|20)\d{2}$/.test(term));
  const topYears = scored[0]?.yearColumns || [];
  if (requestedYears.length && topYears.length >= 2 && requestedYears.some((year) => !topYears.includes(year))) {
    warnings.push(makeWarning("partial", `Top table lists year columns ${topYears.join(", ")}; requested year(s) ${requestedYears.join(", ")} are not all present. Verify the document period.`));
  }
  if (scored.length > limit) {
    warnings.push(makeWarning("partial", `Outline limited to ${limit} of ${scored.length} slices.`));
  }

  return { outline, warnings };
}

// Heading matches identify focused sections more reliably than word hits
// inherited from a long parent section or navigation list.
function scoreSection(section, terms, phrase, context) {
  if (!terms.length) return { relevance: 0, matches: false };
  const heading = searchable(section.heading);
  const body = searchable(section.text);
  const headingTerms = termSet(section.heading || "",context);
  const bodyTerms = termSet(section.text || "",context);
  const headingCoverage = coverage(headingTerms, context);
  const bodyCoverage = coverage(bodyTerms, context);
  const combinedCoverage = coverage(new Set([...headingTerms, ...bodyTerms]), context);
  const bodyHits = context.terms.filter((term) => bodyTerms.has(term)).length;
  if (!combinedCoverage) return { relevance: -1, matches: false };
  const phraseIn = (value) => phrase && (" " + value + " ").includes(" " + phrase + " ");
  const size = estimateTokens(section.text);
  let relevance = 4 * combinedCoverage + 2.5 * headingCoverage + 2.5 * bodyCoverage;
  const passage = context.terms.length >= (context.temporal || context.claim ? 2 : 4) && bodyCoverage >= .25 && size > 45 && section.kind !== "table" && section.kind !== "code"
    ? bestPassage(section.text, context) : null;
  if (context.claim) {
    // A localized proposition/holding outranks scattered topic words in a
    // long page. Retain a smaller fallback bonus for the whole section.
    relevance=1.7*combinedCoverage+.65*headingCoverage+1.0*bodyCoverage;
    if(passage)relevance+=2.4*passage.score;
    if(section.kind==="table")relevance-=1.5;
  } else if (passage) relevance += Math.min(2.2, passage.score * .55);
  if (phraseIn(heading)) relevance += context.claim?.length ? .2 : 2;
  if (phraseIn(body)) relevance += 1;
  if (heading === phrase) relevance += 1;
  if (size) relevance += 0.5 / (1 + size / 150);
  else relevance -= 4;
  if (/^(table of contents|contents|navigation|index|menu)( |$)/i.test(heading)) relevance -= 5;
  const bibliography = /^(references|bibliography|citations|footnotes|endnotes|external links|further reading|sources|see also)( |$)/i;
  if ((bibliography.test(heading) || section.context?.some(label=>bibliography.test(searchable(label)))) &&
      !/\b(references|bibliography|citations|footnotes|endnotes|external links|further reading|sources|see also)\b/i.test(phrase)) relevance -= 8;
  if(context.claim && /\b(?:majority|opinion|court)\b/i.test(phrase) &&
    !/\b(?:dissent|concurrence|concurring)\b/i.test(phrase) &&
    /\b(?:syllabus|headnote|dissent|dissenting|concurrence|concurring)\b/i.test([heading,...(section.context||[])].join(" ")))relevance-=4;
  if (Array.isArray(section.context) && section.context.some(label=>/rejected alternatives|discarded proposals/i.test(label)) && !/\b(reject|rejected|alternative|alternatives|discarded)\b/i.test(phrase)) relevance -= 1.1;
  if (section.kind === "table" && bodyHits > 0 && /\b(table|rate|rates|price|prices|percent|percentage|data|statistics|comparison|amount|cost|fee|fees|year)\b/i.test(phrase)) {
    relevance += 0.65;
  }
  // A query about a measured value should surface the row that contains the
  // matching label AND the numerical evidence, rather than surrounding prose.
  relevance += numericRowEvidence(section, terms, phrase);
  if((section.injectionRisk||containsInjection(section.text))&&!isInjectionResearch(context.raw))relevance-=8;
  // Prefer the original section on equal evidence; a later part can still win
  // when it contains the requested terms that the first part lacks.
  if (/-part-\d+$/.test(section.slice_id || "")) relevance -= 0.5;
  return { relevance: Math.max(0.01, relevance), matches: true, passage };
}

function focusedPassage(section, id, passage, context) {
  if (!passage || context.terms.length < (context.temporal || context.claim ? 2 : 4) || passage.matched.length < 2 || passage.coverage < .32) return null;
  if (section.kind === "table" || section.kind === "code" || String(section.text).length < (context.temporal || context.claim ? 400 : 900)) return null;
  const focusId = `${id}~text~${passage.start}-${passage.end}`;
  if (focusId.length > MAX_SLICE_ID_LENGTH) return null;
  const content = renderPassage(section, passage.start, passage.end);
  if (!content || content.length > String(section.text).length * .72) return null;
  return { id: focusId, content, title: String(section.heading || "Evidence").slice(0,120) + " — focused passage" };
}

function renderPassage(section, start, end) {
  const text = String(section.text || "");
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > text.length || end-start>1050) return null;
  const heading = String(section.heading || "").trim();
  return (heading ? heading + "\n" : "") + text.slice(start,end).trim();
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
    const labelTerms = [...new Set(tokenize(/^\d{1,3}$/.test(cells[0]) && cells.length > 2 ? cells[1] : cells[0]))].filter((term) => term.length > 1 && !ROW_STOP.has(term) && !/^\d+$/.test(term));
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

const ROW_NUMBER = /^\(?\s*[+$€£₹−-]?\s*\d[\d,.]*\s*%?\s*\)?(?:\s*\*)?$/;
const NUMERIC_INTENT = /\b(net|total|amount|value|rate|rates|count|cost|price|assets|liabilities|income|revenue|inventory|inventories|population|change|percentage|percent|million|millions|medals|goals|balance|number|how many|how much|difference|versus)\b/i;

function isValueRow(line) {
  const cells = line.split("|").map((cell) => cell.trim());
  return cells.length > 1 && cells.slice(1).some((cell) => ROW_NUMBER.test(cell));
}

// Build a deterministic row-addressed slice. The original section is still
// available for an agent that needs wider context.
function focusedRows(section, id, terms, phrase) {
  if (section.kind !== "table" || !NUMERIC_INTENT.test(phrase) || String(section.text).length < 400) return null;
  if (/table of contents|^contents$|^index$/i.test(section.heading)) return null;
  const queryTerms = terms.filter((term) => term.length > 1 && !ROW_STOP.has(term) && !/^\d{4}$/.test(term));
  const candidates = [];
  const rows = String(section.text || "").split("\n"); for (const [index, line] of rows.entries()) {
    if (!isValueRow(line)) continue;
    const cells = line.split("|").map((cell) => cell.trim()); const label = /^\d{1,3}$/.test(cells[0]) && cells.length > 2 ? cells[1] : cells[0];
    if (/^note\s+\d+\b|^year(?:s)? ended|^as of|^january\s+\d|^december\s+\d/i.test(label) || label.length > 120) continue;
    const labelTerms = [...new Set(tokenize(label))].filter((term) => term.length > 1 && !ROW_STOP.has(term) && !/^\d+$/.test(term));
    const hits = queryTerms.filter((term) => labelTerms.includes(term));
    if (!hits.length) continue;
    if (hits.length < 2 && !(labelTerms.length === 1 && !/^(total|net|amount|value|year)$/.test(labelTerms[0]))) continue;
    const group = rows.slice(Math.max(0,index-20),index).reverse().find((entry) => { const parts = entry.split("|").map((cell) => cell.trim()).filter(Boolean); return entry.includes("|") && parts.length === 1 && /^[A-Za-z][A-Za-z &-]{0,80}:?$/.test(parts[0]); }) || ""; const groupTerms = new Set(tokenize(group)); const groupHits = queryTerms.filter((term) => !hits.includes(term) && groupTerms.has(term)).length; candidates.push({index, label, hits, score: 3 * hits.length + hits.length / Math.max(1,labelTerms.length) + groupHits});
  }
  candidates.sort((a,b) => b.score-a.score || a.index-b.index);
  if (!candidates.length) return null;
  const picked = [candidates[0]];
  const covered = new Set(candidates[0].hits);
  for (const candidate of candidates.slice(1)) {
    if (picked.length >= 4) break;
    if (candidate.hits.some((term) => !covered.has(term) && !/^(total|net|amount|value|rate|number)$/.test(term))) {
      picked.push(candidate);
      for (const term of candidate.hits) covered.add(term);
    }
  }
  const indices = picked.map((row) => row.index).sort((a,b) => a-b);
  const focusId = `${id}~rows~${indices.join("-")}`;
  if (focusId.length > MAX_SLICE_ID_LENGTH) return null;
  const content = renderFocusedRows(section, indices);
  // Do not create a new slice if it would not actually save context.
  if (!content || content.length > String(section.text).length * 0.75) return null;
  const yearColumns = [];
  for (const line of content.split("\n")) {
    if (!line.includes("|")) continue;
    const years = line.split("|").map((cell)=>cell.trim()).filter((cell)=>/^(?:19|20)\d{2}$/.test(cell));
    if (years.length >= 2) {
      for (const year of years) if (!yearColumns.includes(year)) yearColumns.push(year);
      break;
    }
  }
  return {id:focusId, title:picked.map((row)=>row.label).join(" + ") + " — " + String(section.heading || "").slice(0,80), content, yearColumns};
}

function renderFocusedRows(section, indices) {
  const lines = String(section.text || "").split("\n");
  if (!indices.length || indices.some((i) => !Number.isInteger(i) || i < 0 || i >= lines.length || !isValueRow(lines[i]))) return null;
  const first = Math.min(...indices);
  const context = [];
  for (let i = 0; i < first; ++i) {
    const line = lines[i].trim();
    if (!line || line.length > 220 || line === "…") continue;
    const header = /\b(in millions|in thousands|in billions|dollars in|dollars|usd|eur|gbp|currency|as of|year[s]? ended|december|january|fiscal|unit[s]?)\b/i.test(line);
    const yearHeader = /\b(?:19|20)\d{2}\b/.test(line) && (!isValueRow(line) || /^\s*(?:19|20)\d{2}(?:\s*\||\s|$)/.test(line) || /(?:december|year|as of)/i.test(line));
    if ((i < 5 && !isValueRow(line)) || ((header || yearHeader) && !isValueRow(line)) || yearHeader) context.push(line);
  }
  for (let i = first - 1; i >= Math.max(0, first - 20); i--) { const cells = lines[i].split("|").map((cell) => cell.trim()).filter(Boolean); if (lines[i].includes("|") && cells.length === 1 && cells[0].length <= 120 && /^[A-Za-z]/.test(cells[0]) && !/\d/.test(cells[0])) { context.push(lines[i].trim()); break; } }
  const unique = [...new Set([String(section.heading || "").slice(0,200), ...context.slice(0,3), ...context.slice(-3)])].filter(Boolean);
  return [...unique, ...indices.map((i) => lines[i])].join("\n");
}

// The outline names evidence without carrying the evidence itself. In
// particular, a financial table's row label is a useful navigational title,
// whereas its values should only appear when /open is called.
function outlineTitle(section, sliceId, terms) {
  const base = normalizeTitle(section.heading, sliceId);
  if (section.kind === "table" && terms.length) {
    const querySet = new Set(terms.filter((term) => !ROW_STOP.has(term) && !/^\d+$/.test(term)));
    let best = { label: "", score: 0 };
    for (const line of String(section.text || "").split("\n")) {
      if (!line.includes("|")) continue;
      const label = line.split("|")[0].trim();
      if (label.length > 120 || /^note\s+\d+/i.test(label)) continue;
      const tokens = [...new Set(tokenize(label))].filter((term) => !ROW_STOP.has(term) && !/^\d+$/.test(term));
      const hits = tokens.filter((term) => querySet.has(term)).length;
      if (!hits) continue;
      const score = hits + hits / Math.max(1, tokens.length);
      if (score > best.score) best = { label, score };
    }
    if (best.label && !searchable(base).includes(searchable(best.label))) {
      return normalizeTitle(`${best.label} — ${base.slice(0, 90)}`, sliceId);
    }
  }
  const part = sliceId.match(/-part-(\d+)$/);
  if (part && Number(part[1]) > 1) return normalizeTitle(`${base.slice(0, 180)} (part ${part[1]})`, sliceId);
  return base;
}

function searchable(value) {
  return String(value ?? "").toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function openSlice(page, sliceId, now = new Date()) {
  const index = page.sections.findIndex((item, index) => normalizeSliceId(item.slice_id, index) === sliceId);
  if (index >= 0) {
    const section = page.sections[index];
    return {
      slice_id: normalizeSliceId(section.slice_id, index),
      kind: normalizeKind(section.kind),
      content: section.kind === "table" ? formatOpenTable(section.text) : section.kind === "code" ? String(section.text ?? "") : formatMixedOpenText(section.text,{pdf:/^pdf-page-/.test(sliceId)}),
      date: calendarDate(page.date),
      warnings: collectPageWarnings(page, now),
    };
  }
  const passage = String(sliceId).match(/^(.*)~text~(\d+)-(\d+)$/);
  if (passage) {
    const section = page.sections.find((item,index)=>normalizeSliceId(item.slice_id,index)===passage[1]);
    if (!section || section.kind === "table" || section.kind === "code") return null;
    const content = renderPassage(section, Number(passage[2]), Number(passage[3]));
    if (!content) return null;
    return {slice_id:sliceId,kind:"section",content:formatMixedOpenText(content,{pdf:/^pdf-page-/.test(sliceId)}),date:calendarDate(page.date),warnings:collectPageWarnings(page,now)};
  }
  const match = String(sliceId).match(/^(.*)~rows~(\d+(?:-\d+){0,3})$/);
  if (!match) return null;
  const section = page.sections.find((item, index) => normalizeSliceId(item.slice_id, index) === match[1]);
  if (!section || section.kind !== "table") return null;
  const content = renderFocusedRows(section, match[2].split("-").map(Number));
  if (content === null) return null;
  return { slice_id: sliceId, kind: "table", content: formatOpenTable(content), date: calendarDate(page.date), warnings: collectPageWarnings(page, now) };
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
  // The old local demo corpus deliberately includes dated handbook versions.
  // For public historical sources age is context, not proof of obsolescence.
  if (date && String(page.url || "").startsWith("doc:")) {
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
