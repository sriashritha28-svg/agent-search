import { adaptSearchQuery, rankWebResults } from "./rank.js";
import { keyTerms } from "./evidence-ranking.js";

function itemTerms(item) {
  return new Set(keyTerms([item.title,item.description,item.url,...(Array.isArray(item.snippets)?item.snippets:[])].filter(Boolean).join(" ")));
}
function canonical(url) {
  try{const u=new URL(url);u.hash="";return u.href}catch{return url}
}
function cleanFacet(value) {
  return String(value).replace(/^[\s,;:?!]*(?:(?:who|what|where|when|which|how|did|does|was|were|is|are|the|please)\b\s*)+/i,"").replace(/[\s?!.,;:]+$/g,"").trim();
}

// Explicit independent questions need independent retrieval even if snippets
// on one subject happen to mention the other. Keep an absolute two-call cap.
export function splitIndependentQuestions(query, role=null) {
  const original=String(query||"").trim();
  if(original.length>350 || keyTerms(original).length<6)return null;
  const parts=original.split(/\s+and\s+(?=(?:when|who|where|what|which|how)\b)/i);
  if(parts.length!==2)return null;
  const cleaned=parts.map(cleanFacet);
  if(cleaned.some(part=>keyTerms(part).length<3 ||
    /^(?:its|their|his|her|this|that|those|these|it|they|he|she)\b/i.test(part)))return null;
  // Require meaningfully distinct terms rather than splitting one follow-up
  // question that depends on information from the first question.
  const terms=cleaned.map(part=>new Set(keyTerms(part)));
  if(terms.some((set,i)=>[...set].filter(term=>!terms[1-i].has(term)).length<2))return null;
  return parts.map(part=>adaptSearchQuery(part.trim(),role));
}

export function rankIndependentResults(batches, questions, params) {
  const ranked=batches.map((hits,i)=>rankWebResults(hits,{...params,query:questions[i]}));
  const chosen=[], seen=new Set();
  // Alternate so each question retains its best sources; dedupe across both.
  for(let i=0;i<10 && chosen.length<10;i++){
    for(let j=0;j<ranked.length && chosen.length<10;j++){
      const result=ranked[j][i];
      if(!result)continue;
      const key=canonical(result.url);
      if(seen.has(key))continue;
      seen.add(key);
      chosen.push(j===0?result:{...result,why:(`Related question: ${questions[j].slice(0,100)}; ${result.why}`).slice(0,300)});
    }
  }
  return chosen.sort((a,b)=>b.trust-a.trust);
}

// One targeted complementary query is allowed only when the initial hits
// visibly miss an independent clause. Short/simple requests stay single-call.
export function chooseMissingFacet(query, hits, role=null) {
  const original=String(query||"").trim();
  if (original.length>350 || keyTerms(original).length<8) return null;
  const parts=original.split(/\b(?:and\s+(?:when|who|where|what|which|how)|as well as|compared\s+(?:with|to)|versus|before|after|when|whose)\b/i)
    .map(cleanFacet)
    .filter(part=>keyTerms(part).length>=3 && !/^(?:its|their|his|her|this|that|those|these|it|they)\b/i.test(part));
  if(parts.length<2)return null;
  const results=(hits||[]).map(itemTerms);
  const scored=parts.map(part=>{
    const terms=keyTerms(part);
    const best=Math.max(0,...results.map(set=>terms.filter(term=>set.has(term)).length/terms.length));
    return {part,best};
  }).sort((a,b)=>a.best-b.best);
  if(scored[0].best>=.67)return null;
  return adaptSearchQuery(scored[0].part,role);
}

export function mergeFacetResults(primary, secondary, facet, params) {
  if(!facet || !secondary?.length)return primary;
  const primaryKeys=new Set(primary.map(item=>canonical(item.url)));
  const extra=rankWebResults(secondary,{...params,query:facet}).filter(item=>!primaryKeys.has(canonical(item.url))).slice(0,3)
    .map(item=>({...item,trust:Math.round(item.trust*0.9*100)/100,why:(`Related question: ${facet.slice(0,100)}; ${item.why}`).slice(0,300)}));
  if(!extra.length)return primary;
  // Reserve up to three of ten slots for the uncovered topic, while preserving
  // the strongest original-query results and their relative trust ordering.
  return [...primary.slice(0,10-extra.length),...extra].sort((a,b)=>b.trust-a.trust).slice(0,10);
}

// When a specific identifier is absent from the retrieved official sources,
// broad keyword ranking cannot recover it. Refocus one search on that symbol
// and its named platform; keep the original result pool as a fallback.
const TECH_PLATFORMS=[
  [/\b(?:Node\.js|nodejs)\b/i,"nodejs.org"],
  [/\bPython\b/i,"python.org"],
  [/\bPostgreSQL\b/i,"postgresql.org"],
  [/\bSQLite\b/i,"sqlite.org"],
  [/\bDjango\b/i,"djangoproject.com"],
  [/\bTypeScript\b/i,"typescriptlang.org"],
  [/\bReact\b/i,"react.dev"],
  [/\bRust\b/i,"rust-lang.org"],
  [/\bRFC\s+\d+\b/i,"rfc-editor.org"],
];
export function chooseMissingIdentifierQuery(query,hits){
  const text=String(query||"");
  if(text.length>350||/\b(?:commit|pull request|issue tracker|changelog)\b/i.test(text))return null;
  const platform=TECH_PLATFORMS.find(([pattern])=>pattern.test(text));
  if(!platform)return null;
  const symbols=[...new Set(text.match(/\b(?:[A-Za-z][a-z0-9]+[A-Z][A-Za-z0-9]*|[A-Z][A-Z0-9]+(?:_[A-Z0-9]+)+|[a-z][a-z0-9]+(?:_[a-z0-9]+)+)\b/g)||[])];
  if(!symbols.length)return null;
  const symbol=symbols[0], needle=symbol.toLowerCase();
  const official=(hits||[]).some(item=>{
    try{
      const host=new URL(item.url).hostname.toLowerCase();
      if(host!==platform[1]&&!host.endsWith("."+platform[1]))return false;
      const evidence=[item.title,item.url,item.description,...(Array.isArray(item.snippets)?item.snippets:[])].join(" ").toLowerCase();
      return evidence.includes(needle);
    }catch{return false;}
  });
  if(official)return null;
  return `${text.match(platform[0])[0]} "${symbol}" official API reference documentation`;
}
