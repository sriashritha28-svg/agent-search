const DAY_MS = 24 * 60 * 60 * 1000;
const FRESHNESS = new Set(["any", "recent", "stable"]);

export function tokenize(value) {
  return value.toLowerCase().match(/[a-z0-9]+/g) ?? [];
}

export function isFreshness(value) {
  return FRESHNESS.has(value);
}

export function rankPages(pages, { query, role, freshness }, now = new Date()) {
  const terms = [...new Set(tokenize(query))];
  const ranked = [];

  for (const page of pages) {
    const titleTokens = new Set(tokenize(page.title));
    const bodyTokens = new Set(
      tokenize(page.sections.map((section) => `${section.heading} ${section.text}`).join(" ")),
    );
    const hits = terms.filter((term) => titleTokens.has(term) || bodyTokens.has(term));
    if (hits.length === 0) continue;

    const match = hits.length / terms.length;
    const roleFit = page.roles.includes(role) ? 1 : 0;
    const ageDays = (now.getTime() - Date.parse(`${page.date}T00:00:00Z`)) / DAY_MS;
    const { score: fresh, reason: freshReason } = freshnessScore(freshness, page.date, ageDays);
    const trust = round(match * 0.7 + roleFit * 0.15 + fresh * 0.15);

    ranked.push({
      url: page.url,
      title: page.title,
      date: page.date,
      trust,
      reasons: [
        `matched ${hits.length} of ${terms.length} query terms`,
        roleFit ? `role ${role} matches this page` : `role ${role} is not listed on this page`,
        freshReason,
      ],
    });
  }

  ranked.sort((a, b) => b.trust - a.trust || b.date.localeCompare(a.date) || a.url.localeCompare(b.url));
  return ranked;
}

function freshnessScore(freshness, date, ageDays) {
  if (freshness === "recent") {
    const score = Math.max(0, 1 - ageDays / 730);
    return {
      score,
      reason:
        score > 0.5
          ? `freshness recent favors the ${date} date`
          : `freshness recent gives limited credit to the ${date} date`,
    };
  }
  if (freshness === "stable") {
    const established = ageDays >= 180;
    return {
      score: established ? 1 : 0.35,
      reason: established
        ? `freshness stable favors the established ${date} date`
        : `freshness stable gives partial credit to the newer ${date} date`,
    };
  }
  return { score: 0.5, reason: `freshness any keeps the ${date} date as context` };
}

const HIGH_TRUST_SUFFIXES = [".gov", ".edu", ".mil"];
const KNOWN_REFERENCE_HOSTS = ["wikipedia.org", "developer.mozilla.org", "github.com", "nodejs.org", "w3.org"];

export function rankWebResults(items, { query, freshness }, now = new Date()) {
  const terms = [...new Set(tokenize(query))];
  const usable = items.filter((item) => httpUrl(item?.url));
  const total = Math.min(usable.length, 10);
  const ranked = [];

  for (let index = 0; index < total; index += 1) {
    const item = usable[index];
    const parsed = httpUrl(item.url);
    const date = calendarDate(item.page_age);
    const relevance = relevanceScore(item, index, total, terms);
    const credibility = credibilityScore(parsed);
    const fresh = date
      ? freshnessScore(freshness, date, (now.getTime() - Date.parse(`${date}T00:00:00Z`)) / DAY_MS)
      : { score: 0, reason: "freshness skipped because page_age has no calendar date" };
    const trust = round((relevance.score + fresh.score + credibility.score) / 3);
    const result = {
      url: parsed.href,
      title: cleanTitle(item.title, parsed.href),
      trust,
      reasons: [relevance.reason, fresh.reason, credibility.reason],
    };
    if (date) result.date = date;
    ranked.push(result);
  }

  ranked.sort(compareRanked);
  return ranked;
}

export function mergeResults(local, web) {
  return [...local, ...web].sort(compareRanked);
}

function compareRanked(a, b) {
  if (b.trust !== a.trust) return b.trust - a.trust;
  if (a.date && b.date && a.date !== b.date) return b.date.localeCompare(a.date);
  if (a.date && !b.date) return -1;
  if (!a.date && b.date) return 1;
  return a.url.localeCompare(b.url);
}

function relevanceScore(item, index, total, terms) {
  const positionScore = 1 - index / Math.max(total, 1);
  const text = [item.title, item.description, ...(Array.isArray(item.snippets) ? item.snippets : [])]
    .filter((part) => typeof part === "string")
    .join(" ");
  const tokens = new Set(tokenize(text));
  const hits = terms.filter((term) => tokens.has(term));
  const overlap = terms.length === 0 ? 0 : hits.length / terms.length;
  const score = terms.length === 0 ? positionScore : positionScore * 0.65 + overlap * 0.35;
  return {
    score,
    reason:
      terms.length === 0
        ? `relevance position ${index + 1} of ${total}`
        : `relevance position ${index + 1} of ${total}; matched ${hits.length} of ${terms.length} query terms`,
  };
}

function credibilityScore(parsed) {
  const host = parsed.hostname.toLowerCase();
  if (HIGH_TRUST_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    return { score: 0.95, reason: `source credibility: ${host} is a public-interest domain` };
  }
  if (KNOWN_REFERENCE_HOSTS.some((known) => host === known || host.endsWith(`.${known}`))) {
    return { score: 0.8, reason: `source credibility: ${host} is a known reference host` };
  }
  if (host.startsWith("docs.")) {
    return { score: 0.7, reason: `source credibility: ${host} looks like documentation` };
  }
  if (parsed.protocol === "https:") {
    return { score: 0.55, reason: `source credibility: ${host} uses https` };
  }
  return { score: 0.25, reason: `source credibility: ${host} uses http` };
}

function calendarDate(pageAge) {
  if (typeof pageAge !== "string") return null;
  const match = pageAge.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s]\d{2}:\d{2}:\d{2})?/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) {
    return null;
  }
  return `${match[1]}-${match[2]}-${match[3]}`;
}

function httpUrl(value) {
  if (typeof value !== "string") return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed;
  } catch {
    return null;
  }
}

function cleanTitle(title, fallback) {
  if (typeof title !== "string") return fallback;
  const cleaned = title.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim();
  return cleaned.slice(0, 300) || fallback;
}

function round(value) {
  return Math.round(Math.min(1, Math.max(0, value)) * 100) / 100;
}
