const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RESULTS = 10;
const MAX_RANKED_WEB_ITEMS = 100;
const MAX_WHY_CHARS = 300;
const MAX_ADAPT_QUERY_CHARS = 240;
const OFFICIAL_QUERY_TERMS = new Set([
  "official",
  "doc",
  "docs",
  "documentation",
  "reference",
  "spec",
  "specification",
  "rfc",
  "standard",
  "standards",
  "manual",
  "api",
  "mdn",
]);
const ROLE_HINTS = {
  security: [
    "security",
    "compliance",
    "vulnerability",
    "vulnerabilities",
    "auth",
    "authentication",
    "encryption",
    "threat",
    "isolation",
    "sandbox",
    "patches",
    "keys",
    "audit",
    "cve",
  ],
  backend: ["backend", "api", "server", "database", "service", "endpoint", "architecture", "scalability", "limits", "quotas", "memory", "cpu", "runtime", "configuration"],
  frontend: ["frontend", "ui", "browser", "css", "html", "component", "accessibility", "dom", "rendering"],
  devops: ["devops", "deployment", "ci", "cd", "infrastructure", "container", "kubernetes", "monitoring", "pipeline"],
  sre: ["sre", "reliability", "incident", "latency", "slo", "sla", "monitoring", "outage", "availability"],
  platform: ["platform", "infrastructure", "deployment", "tooling", "kubernetes", "developer", "observability"],
  data: ["data", "pipeline", "etl", "analytics", "warehouse", "sql", "schema", "dataset"],
  analytics: ["analytics", "metrics", "data", "dashboard", "reporting", "sql"],
  ml: ["machine", "learning", "model", "training", "inference", "dataset", "evaluation"],
  mobile: ["mobile", "ios", "android", "app", "native", "swift", "kotlin"],
  qa: ["qa", "testing", "test", "automation", "regression", "verification", "bug"],
  testing: ["testing", "test", "qa", "assertion", "coverage", "verification"],
  legal: ["legal", "policy", "compliance", "regulation", "terms", "license", "privacy"],
  compliance: ["compliance", "audit", "policy", "regulation", "standard", "privacy"],
  finance: ["finance", "pricing", "cost", "billing", "budget", "invoice", "revenue", "free", "charge", "charges", "allowance", "requests"],
  billing: ["billing", "pricing", "invoice", "cost", "subscription", "payment"],
  product: ["product", "roadmap", "feature", "requirements", "customer", "metrics"],
  research: ["research", "paper", "benchmark", "methodology", "study", "findings"],
  safety: ["safety", "inspection", "hazard", "compliance", "code", "requirements"],
  operations: ["operations", "implementation", "workflow", "maintenance", "requirements"],
  business: ["business", "pricing", "cost", "customer", "management", "strategy"],
  healthcare: ["healthcare", "clinical", "patient", "guideline", "safety"],
  education: ["education", "curriculum", "teaching", "learning", "students", "class", "course", "workshop"],
  disaster: ["disaster", "emergency", "humanitarian", "relief", "response", "shelter", "field"],
  relief: ["relief", "emergency", "humanitarian", "shelter", "aid", "response"],
  festival: ["festival", "event", "outdoor", "catering", "vendors", "crowd", "permit"],
  community: ["community", "class", "course", "workshop", "training", "education", "local"],
  municipal: ["municipal", "local", "public", "community", "health", "regulation", "permit"],
};
const ROLE_ALIASES = {
  engineer: "backend", engineering: "backend", developer: "backend",
  designer: "frontend", financial: "finance", accountant: "finance", auditor: "compliance",
  inspector: "safety", risk: "security", privacy: "compliance", buyer: "business",
  physician: "healthcare", teacher: "education", scientist: "research", researcher: "research",
  official:"municipal", humanitarian:"relief", event:"festival", planner:"operations",
};
const ROLE_STOP = new Set(["a","an","the","i","am","my","of","for","and","with","in","as","at","who","is","looking","for","role","team"]);
const HIGH_TRUST_SUFFIXES = [".gov", ".edu", ".mil", ".gov.in", ".ac.in", ".gov.uk", ".gov.au", ".edu.au", ".gc.ca"];
const AUTHORITATIVE_DOC_HOSTS = [
  "developer.mozilla.org",
  "nodejs.org",
  "w3.org",
  "ietf.org",
  "rfc-editor.org",
  "python.org",
  "react.dev",
  "typescriptlang.org",
  "go.dev",
  "rust-lang.org",
  "kubernetes.io",
  "ecma-international.org",
  "iso.org",
  "ieee.org",
];
const AUTHORITATIVE_SUBDOMAINS = ["docs.", "developer.", "spec.", "reference."];
const KNOWN_REFERENCE_HOSTS = ["wikipedia.org", "github.com"];

// Vendor identity metadata, not answer data. Prefer canonical vendor docs.
const VENDORS=[
  {match:/\b(?:azure|microsoft cloud)\b/i,roots:["microsoft.com","azure.com"],regional:["azure.cn"],hint:"Microsoft Azure official documentation"},
  {match:/\b(?:aws|amazon web services)\b/i,roots:["aws.amazon.com"],hint:"AWS official documentation"},
  {match:/\b(?:google cloud|gcp)\b/i,roots:["cloud.google.com","developers.google.com","support.google.com"],hint:"Google Cloud official documentation"},
  {match:/\bcloudflare\b/i,roots:["cloudflare.com"],hint:"Cloudflare official documentation"},
  {match:/\bdigitalocean\b/i,roots:["digitalocean.com"],hint:"DigitalOcean official documentation"},
  {match:/\boracle cloud\b/i,roots:["oracle.com"],hint:"Oracle Cloud official documentation"},
  {match:/\bibm cloud\b/i,roots:["ibm.com"],hint:"IBM Cloud official documentation"},
  {match:/\b(?:vercel|netlify|heroku|github|docker|kubernetes|stripe|twilio|datadog|snowflake|salesforce)\b/i,dynamic:true}
];
function vendorFor(query){
  const found=VENDORS.filter(v=>v.match.test(query));
  if(found.length!==1)return null;
  const vendor=found[0];
  if(!vendor.dynamic)return vendor;
  const matches=[...new Set(String(query).toLowerCase().match(new RegExp(vendor.match.source,"gi"))||[])];
  if(matches.length!==1)return null;
  const name=matches[0],root=name==="kubernetes"?"kubernetes.io":name+".com";
  return {roots:[root],hint:name+" official documentation"};
}
function vendorHost(vendor,host){
  if(!vendor)return "unknown";
  function matches(roots=[]){return roots.some(root=>host===root||host.endsWith("."+root))}
  return matches(vendor.roots)?"official":matches(vendor.regional)?"regional":"third-party";
}
export function tokenize(value) {
  return String(value ?? "").toLowerCase().match(/[a-z0-9]+/g) ?? [];
}

function primaryIntent(query){
  const text=String(query||"");
  if(/\b(?:majority opinion|court opinion|court.s holding|judicial opinion|opinion that decides|supported or contradicted|full text opinion)\b/i.test(text)||
     (/\bv\.?\s+[A-Z]/.test(text)&&/\b(?:opinion|claim|holding)\b/i.test(text)))return "court";
  if(/\b(?:python enhancement proposal|PEP\s+\d+|accepted Python proposal)\b/i.test(text))return "proposal";
  if(/\b(?:commit|pull request|issue tracker|code change|changelog|implementation patch)\b/i.test(text))return null;
  if(/\b(?:Node\.js|nodejs|Python|PostgreSQL|SQLite|Django|TypeScript|JavaScript|React|Rust|Go language)\b/i.test(text)&&!/\b(?:news|rumor)\b/i.test(text))return "reference";
  return null;
}
function primarySourceFit(intent,item,parsed,query){
  if(!intent)return {adjust:0,reason:null};
  const host=parsed.hostname.toLowerCase(),path=parsed.pathname.toLowerCase();
  const on=domain=>host===domain||host.endsWith("."+domain);
  if(intent==="court"){
    const opinion=(on("loc.gov")&&/\busrep/.test(path))||
      (on("govinfo.gov")&&/usreport|court|opinion/.test(path))||
      (on("supremecourt.gov")&&/opinions|\.pdf$/.test(path))||
      (on("law.cornell.edu")&&/\/supremecourt\/text\//.test(path))||
      (on("justia.com")&&/\/cases\//.test(path))||
      (on("courtlistener.com")&&/\/opinion\//.test(path))||
      (on("casetext.com")&&/\/case\//.test(path));
    if(opinion)return {adjust:.24,reason:"court opinion text or official court report"};
    if(/\/(?:wex|case-briefs?|summar(?:y|ies)|blog|news|explainers?)(?:\/|$)/.test(path)||/\b(?:case brief|case summary|case analysis)\b/i.test(item.title||""))return {adjust:-.28,reason:"secondary summary rather than requested court opinion"};
    return {adjust:-.07,reason:"original opinion not identified by source"};
  }
  if(intent==="proposal"){
    if(on("peps.python.org")||on("python.org")&&/\/pep-?\d+/.test(path))return {adjust:.23,reason:"original proposal source"};
    return {adjust:-.13,reason:"secondary proposal discussion"};
  }
  if(on("github.com")&&/\/(?:commit|pull|issues|discussions)\//.test(path))return {adjust:-.24,reason:"development history rather than published reference"};
  const product=[
    [/\b(?:Node\.js|nodejs)\b/i,"nodejs.org"],[/\bPython\b/i,"python.org"],
    [/\bPostgreSQL\b/i,"postgresql.org"],[/\bSQLite\b/i,"sqlite.org"],
    [/\bTypeScript\b/i,"typescriptlang.org"],[/\bReact\b/i,"react.dev"],
    [/\bRust\b/i,"rust-lang.org"]
  ].find(([re])=>re.test(query));
  if(product){
    if(on(product[1]))return {adjust:host.startsWith("beta.")?.13:.21,reason:"published reference from requested project"};
    if(AUTHORITATIVE_DOC_HOSTS.some(x=>on(x)))return {adjust:-.04,reason:"reference from a different project"};
  }
  if(AUTHORITATIVE_DOC_HOSTS.some(x=>on(x)))return {adjust:.18,reason:"published official technical reference"};
  return {adjust:0,reason:null};
}
export function adaptSearchQuery(query, role) {
  let base = String(query ?? "").trim();
  const primary=primaryIntent(base);
  const hint=primary==="court"?"full text court opinion":primary==="proposal"?"original Python enhancement proposal":primary==="reference"?"official API reference":"";
  if(hint&&base.length+hint.length<340&&!base.toLowerCase().includes(hint.toLowerCase()))base+=" "+hint;
  if (!role || typeof role !== "string" || role.trim() === "") return base;
  if (base.length > MAX_ADAPT_QUERY_CHARS) return base;

  const roleTokens = tokenize(role);
  if (roleTokens.length === 0) return base;
  const vendor=vendorFor(base);
  const specialist=role.trim().toLowerCase();
  const roleFocus={
    finance:"pricing billing requests free allowance cost",
    engineering:"service limits quotas memory cpu configuration",
    security:"security isolation sandbox encryption access controls"
  }[specialist];
  if(vendor&&roleFocus){
    const cleaned=base.replace(/\b(?:production|launch) review\b/gi,"").trim();
    return (cleaned+" "+roleFocus+" "+vendor.hint).replace(/\s+/g," ").slice(0,MAX_ADAPT_QUERY_CHARS);
  }
  const queryTokens = new Set(tokenize(base));
  const hints = collectRoleTerms(role);
  const additions = [];
  // For cross-functional product research, the specialist's actual
  // evidence vocabulary is more useful to retrieval than their job label.
  const exactRole=role.trim().toLowerCase();
  const targeted={
    finance:["pricing","billing","cost"],
    engineering:["limits","quotas","memory"],
    security:["security","isolation","encryption"]
  }[exactRole];
  const candidates=targeted && /\b(?:cloud|service|serverless|platform|plan|production|launch|worker[s]?|function[s]?|review|pricing|api)\b/i.test(base) ? [...targeted,...hints] : hints;
  for (const term of candidates) {
    if (queryTokens.has(term)) continue;
    additions.push(term);
    if (additions.length >= 2) break;
  }
  if (additions.length === 0) return base;
  return `${base} ${additions.join(" ")}`;
}

function collectRoleTerms(role) {
  const tokens = tokenize(role).filter((token)=>!ROLE_STOP.has(token));
  const terms = new Set();
  for (const token of tokens) {
    terms.add(token);
    const alias = ROLE_ALIASES[token];
    if (alias) terms.add(alias);
    const facets = ROLE_HINTS[token] || ROLE_HINTS[alias];
    if (facets) {
      for (const facet of facets) terms.add(facet);
    }
  }
  return [...terms];
}

export function parseFreshness(value) {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, message: "freshness must be null or { max_age_days: positive integer }" };
  }
  const days = value.max_age_days;
  if (typeof days !== "number" || !Number.isInteger(days) || days <= 0) {
    return { ok: false, message: "freshness.max_age_days must be a positive integer" };
  }
  return { ok: true, value: { max_age_days: days } };
}

export function calendarDate(value) {
  if (typeof value !== "string") return null;
  const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s]\d{2}:\d{2}:\d{2})?/);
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

export function rankPages(pages, { query, role = null, freshness = null }, now = new Date()) {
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
    const roleFit = role === null ? 0.5 : page.roles.includes(role) ? 1 : 0;
    const date = calendarDate(page.date);
    const fresh = freshnessScore(freshness, date, now, { officialDoc: false, authoritative: false });
    const trust = round(match * 0.7 + roleFit * 0.15 + fresh.score * 0.15);
    const roleReason =
      role === null
        ? "no role filter"
        : roleFit
          ? `role ${role} matches this page`
          : `role ${role} is not listed on this page`;

    ranked.push({
      url: page.url,
      title: cleanTitle(page.title, page.url),
      date,
      trust,
      why: capText(
        [`matched ${hits.length} of ${terms.length} query terms`, roleReason, fresh.reason].join("; "),
        MAX_WHY_CHARS,
      ),
    });
  }

  ranked.sort(compareRanked);
  return ranked.slice(0, MAX_RESULTS);
}

function queryFreshness(query, explicit, now){
  const text=String(query||"");
  const recency=/\b(?:latest|newest|most recent|current(?:ly)?|up.to.date|recent edition)\b/i.test(text);
  if(!recency)return {freshness:explicit,reference:now,inferred:false,cutoff:null};
  const dated=text.match(/\bas of\s+(\d{4}-\d{2}-\d{2}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2},?\s+\d{4})\b/i);
  const parsed=dated?Date.parse(dated[1]+" UTC"):NaN;
  const cutoff=Number.isFinite(parsed)?new Date(parsed):null;
  const age=/\b(?:two|previous|prior|before|edition|series)\b/i.test(text)?1460:730;
  return {freshness:explicit||{max_age_days:age},reference:cutoff||now,inferred:!explicit,cutoff};
}

function releaseFit(query,item,parsed){
  if(!/\b(?:initial|first|original|stable)\b/i.test(query)||!/\b(?:release|released|release notes|ship|shipped|series)\b/i.test(query))return {adjust:0,reason:null};
  const evidence=[item.title,parsed.pathname].filter(Boolean).join(" ");
  if(/\b(?:alpha|beta|preview|release candidate|pre.release|rc\d+)\b/i.test(evidence))return {adjust:-.16,reason:"preview or prerelease rather than stable release"};
  const version=evidence.match(/(?:^|[^0-9])v?(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![0-9])/i);
  if(version&&Number(version[3])>0)return {adjust:-.12,reason:"patch release rather than initial feature release"};
  if((version&&Number(version[3])===0)||/\b(?:initial|stable|first) (?:release|version)\b/i.test(evidence))return {adjust:.08,reason:"initial or stable release"};
  return {adjust:0,reason:null};
}

export function rankWebResults(items, { query, role = null, freshness = null }, now = new Date()) {
  const temporal=queryFreshness(query,freshness,now);
  freshness=temporal.freshness;
  now=temporal.reference;
  const terms = [...new Set(tokenize(query))];
  const primary=primaryIntent(query);
  const officialDoc = terms.some((term) => OFFICIAL_QUERY_TERMS.has(term))||primary==="reference"||primary==="proposal";
  const roleTerms = role ? collectRoleTerms(role) : [];
  const vendor=(role||officialDoc)?vendorFor(query):null;
  const usable = items.filter((item) => httpUrl(item?.url));
  const total = Math.min(usable.length, MAX_RANKED_WEB_ITEMS);
  const ranked = [];

  for (let index = 0; index < total; index += 1) {
    const item = usable[index];
    const parsed = httpUrl(item.url);
    const date = [item.page_age, item.date, item.published_at, item.published_date, item.published_time]
      .map(calendarDate).find(Boolean) ?? null;
    const relevance = relevanceScore(item, index, total, terms);
    const credibility = credibilityScore(parsed);
    const fresh = freshnessScore(freshness, date, now, {
      officialDoc,
      authoritative: credibility.authoritative,
    });
    const roleFit = roleScore(item, parsed, role, roleTerms);
    const vendorStatus=vendorHost(vendor,parsed.hostname.toLowerCase());
    const firstParty = role && !vendor && firstPartyMatch(parsed, terms);
    const baseTrust = role
      ? officialDoc
        ? round(relevance.score * 0.38 + credibility.score * 0.36 + fresh.score * 0.08 + roleFit.score * 0.18)
        : freshness
          ? temporal.inferred
            ? round(relevance.score * 0.40 + credibility.score * 0.18 + fresh.score * 0.24 + roleFit.score * 0.18)
            : round(relevance.score * 0.32 + credibility.score * 0.17 + fresh.score * 0.33 + roleFit.score * 0.18)
          : round(relevance.score * 0.46 + credibility.score * 0.19 + fresh.score * 0.10 + roleFit.score * 0.25)
      : officialDoc
        ? round(relevance.score * 0.45 + credibility.score * 0.45 + fresh.score * 0.1)
        : freshness
          ? temporal.inferred
            ? round(relevance.score * 0.48 + credibility.score * 0.22 + fresh.score * 0.30)
            : round(relevance.score * 0.38 + credibility.score * 0.19 + fresh.score * 0.43)
          : round(relevance.score * 0.62 + credibility.score * 0.23 + fresh.score * 0.15);

    const release=releaseFit(query,item,parsed);
    const afterCutoff=temporal.cutoff&&date&&Date.parse(date)>temporal.cutoff.getTime()+DAY_MS;
    const vendorBonus=vendorStatus==="official"?.25:vendorStatus==="regional"?.05:vendorStatus==="third-party"?-.09:0;
    const primaryFit=primarySourceFit(primary,item,parsed,query);
    const trust=round(baseTrust+(firstParty?.10:0)+vendorBonus+release.adjust+primaryFit.adjust-(afterCutoff?.10:0));
    const reasons = [relevance.reason, fresh.reason, credibility.reason];
    if (roleFit.reason) reasons.push(roleFit.reason);
    if(firstParty)reasons.push("host matches a named product or organization");
    if(vendorStatus==="official")reasons.push("canonical vendor documentation");
    if(vendorStatus==="regional")reasons.push("regional vendor documentation");
    if(vendorStatus==="third-party")reasons.push("third-party source");
    if(primaryFit.reason)reasons.unshift(primaryFit.reason);
    if(release.reason)reasons.push(release.reason);
    if(afterCutoff)reasons.push("source metadata date is after requested cutoff");

    ranked.push({
      url: parsed.href,
      title: cleanTitle(item.title, parsed.href),
      date,
      trust,
      why: capText(reasons.join("; "), MAX_WHY_CHARS),
    });
  }

  ranked.sort(compareRanked);
  // Fragment variants of a URL refer to one fetched document. Avoid spending
  // result slots on duplicates so agents can find independent sources.
  const seen = new Set();
  return ranked.filter((item) => {
    const key = httpUrl(item.url);
    key.hash = "";
    if (seen.has(key.href)) return false;
    seen.add(key.href);
    return true;
  }).slice(0, MAX_RESULTS);
}

function roleScore(item, parsed, role, roleTerms) {
  if (!role || roleTerms.length === 0) return { score: 0.5, reason: null };
  const text = [
    item.title,
    item.description,
    ...(Array.isArray(item.snippets) ? item.snippets : []),
    parsed.pathname.replace(/[/_-]+/g, " "),
  ]
    .filter((part) => typeof part === "string")
    .join(" ");
  const tokens = new Set(tokenize(text));
  const hits = roleTerms.filter((term) => tokens.has(term));
  if (hits.length === 0) return { score: 0.2, reason: `no direct ${role} terms` };
  const titleTokens=new Set(tokenize([item.title,parsed.pathname].join(" ")));
  const titleHits=hits.filter(term=>titleTokens.has(term)).length;
  const score = Math.min(1, 0.25 + hits.length * 0.12 + titleHits * .12);
  return { score, reason: `role ${role} matched ${hits.length} terms (${titleHits} in title or URL)` };
}

function firstPartyMatch(parsed,terms){
  const generic=new Set("www docs documentation reference api cloud server service services platform web search official review launch production plan pricing product company system online help support security finance engineering developer developers guide".split(" "));
  const labels=parsed.hostname.toLowerCase().split(".");
  return terms.some(term=>term.length>=3&&!generic.has(term)&&labels.includes(term));
}

export function mergeResults(local, web) {
  return [...local, ...web].sort(compareRanked).slice(0, MAX_RESULTS);
}

function freshnessScore(freshness, date, now, { officialDoc, authoritative }) {
  if (!freshness) {
    if (date) return { score: 0.6, reason: `date ${date} kept as context` };
    if (officialDoc && authoritative) {
      return { score: 0.7, reason: "authoritative doc date unknown (not penalized)" };
    }
    return { score: 0.5, reason: "date unknown" };
  }

  const maxAgeDays = freshness.max_age_days;
  if (!date) {
    if (officialDoc && authoritative) {
      return { score: 0.65, reason: `authoritative doc date unknown (preferred for official query)` };
    }
    return { score: 0.1, reason: `date unknown for max_age_days=${maxAgeDays}` };
  }

  const ageDays = (now.getTime() - Date.parse(`${date}T00:00:00Z`)) / DAY_MS;
  if(ageDays < -1)return {score:0.15,reason:`date ${date} is after the reference date`};
  if (ageDays <= maxAgeDays) {
    return {
      score: 1 - 0.3 * (Math.max(0,ageDays) / maxAgeDays),
      reason: `date ${date} within max_age_days=${maxAgeDays}`,
    };
  }
  return {
    score: Math.max(0, 0.3 * (1 - (ageDays - maxAgeDays) / maxAgeDays)),
    reason: `date ${date} older than max_age_days=${maxAgeDays}`,
  };
}

function compareRanked(a, b) {
  if (b.trust !== a.trust) return b.trust - a.trust;
  if (a.date && b.date && a.date !== b.date) return b.date.localeCompare(a.date);
  if (a.date && !b.date) return -1;
  if (!a.date && b.date) return 1;
  return a.url.localeCompare(b.url);
}

function relevanceScore(item, index, total, terms) {
  // Use the provider position as a small prior, not as the primary evidence.
  const positionScore = 1 - index / Math.max(total, 1);
  const stop = new Set(["a", "an", "the", "of", "to", "in", "on", "for", "and", "or", "is", "are", "what", "which", "how", "does", "did", "when", "was", "were", "who", "where", "will", "can", "could", "would", "should", "with", "from", "by", "at", "find", "show", "me", "give", "answer", "according", "rather", "than", "please"]);
  const significant = terms.filter((term) => !stop.has(term));
  const keyTerms = significant.length ? significant : terms;
  if (!keyTerms.length) return { score: positionScore, reason: `position ${index + 1} of ${total}` };
  const parsed = httpUrl(item.url);
  const title = [item.title, parsed?.pathname].filter(Boolean).join(" ");
  const text = [title, item.description, ...(Array.isArray(item.snippets) ? item.snippets : [])]
    .filter((part) => typeof part === "string").join(" ");
  const titleTerms = new Set(tokenize(title));
  const bodyTerms = new Set(tokenize(text));
  const hits = keyTerms.filter((term) => bodyTerms.has(term));
  const titleHits = keyTerms.filter((term) => titleTerms.has(term));
  const coverage = hits.length / keyTerms.length;
  const titleCoverage = titleHits.length / keyTerms.length;
  const phrase = keyTerms.join(" ");
  const hasPhrase = phrase && (" " + tokenize(text).join(" ") + " ").includes(" " + phrase + " ");
  const score = 0.20 * positionScore + 0.45 * coverage + 0.25 * titleCoverage + 0.10 * (hasPhrase ? 1 : 0);
  return {
    score,
    reason: `matched ${hits.length}/${keyTerms.length} key query terms${hits.length ? ": " + hits.slice(0, 5).map((term) => term.slice(0, 24)).join(", ") : ""}; title or URL matched ${titleHits.length}; provider rank ${index + 1}`,
  };
}

function credibilityScore(parsed) {
  const host = parsed.hostname.toLowerCase();
  if (HIGH_TRUST_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    return { score: 0.95, authoritative: true, reason: `${host} is a public-interest domain` };
  }
  if (AUTHORITATIVE_DOC_HOSTS.some((known) => host === known || host.endsWith(`.${known}`))) {
    return { score: 0.92, authoritative: true, reason: `${host} is authoritative documentation` };
  }
  if (AUTHORITATIVE_SUBDOMAINS.some((prefix) => host.startsWith(prefix))) {
    return { score: 0.85, authoritative: true, reason: `${host} looks like official documentation` };
  }
  if (KNOWN_REFERENCE_HOSTS.some((known) => host === known || host.endsWith(`.${known}`))) {
    return { score: 0.8, authoritative: false, reason: `${host} is a known reference host` };
  }
  if (parsed.protocol === "https:") {
    return { score: 0.55, authoritative: false, reason: `${host} uses https` };
  }
  return { score: 0.25, authoritative: false, reason: `${host} uses http` };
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

function capText(value, max) {
  const cleaned = String(value ?? "").replace(/\s+/g, " ").trim();
  if (cleaned.length <= max) return cleaned;
  return `${cleaned.slice(0, max - 1).trimEnd()}…`;
}

function round(value) {
  return Math.round(Math.min(1, Math.max(0, value)) * 100) / 100;
}
