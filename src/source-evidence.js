import {parseWebPage} from "./web-page.js";
import {inspectPage,openSlice} from "./slices.js";
import {evidenceContext,coverage,termSet,keyTerms} from "./evidence-ranking.js";

function focusedQuery(query,role){
  const text=String(query||"");
  const specialist=String(role||"").toLowerCase().trim();
  const terms={
    finance:"pricing cost charge billing requests allowance",
    engineering:"limits quotas memory cpu runtime",
    security:"security isolation encryption authentication"
  }[specialist];
  return terms?text.replace(/\b(?:production\s+)?launch\s+review\b|\bproduction\s+review\b/gi,"")+" "+terms:text;
}

export function parseEvidenceSnapshot(url,snapshot){
  if(!snapshot?.html||snapshot.html.length<80)return null;
  try{return parseWebPage(url,snapshot.html)}catch{return null;}
}

// Verify that an actual addressable page slice contains the requested topic.
// Score only the evidence, never invent a value or decide a claim for the
// caller. Incomplete pages are neutral if no matching passage was downloaded.
export function evidenceFit(page,query,role,complete=true){
  if(!page||!page.sections?.length)return {adjust:0,reason:null};
  if(page.warnings?.some(w=>w.code==="login_required"))return {adjust:-.23,reason:"source indicates an authentication gate"};
  const request=focusedQuery(query,role);
  const core=keyTerms(request);
  if(core.length<2)return {adjust:0,reason:null};
  const context=evidenceContext(page,request);
  const specialist=String(role||"").trim().toLowerCase();
  const roleWords={
    finance:/\b(?:pricing|price|billing|billed|charge|cost|free grant|free tier|allowance|requests per)\b/gi,
    engineering:/\b(?:limits?|quotas?|memory|cpu|timeout|concurrency|runtime|maximum)\b/gi,
    security:/\b(?:security|secure|isolation|sandbox|encryption|authentication|identity|authorization|access control)\b/gi
  }[specialist];
  const coreTerms=keyTerms(String(query||"").replace(/\b(?:production|launch|review|official|documentation)\b/gi," "));
  const wantsNumber=/\b(?:how many|how much|number of|what (?:amount|value|rate|percentage)|net|total|million|percent|date|when|year|cost|pricing|charge|allowance|memory|cpu|quota)\b/i.test(request);
  const needsDecision=/\b(?:claim|majority opinion|exact sentence|supported or contradicted|holding)\b/i.test(request);
  let best={coverage:0,score:0};
  for(const entry of inspectPage(page,request).outline.slice(0,4)){
    const opened=openSlice(page,entry.slice_id);
    const content=String(opened?.content||"").trim();
    if(!content)continue;
    const set=termSet(content,context);
    const cov=coverage(set,context);
    const matched=context.terms.filter(term=>set.has(term)).length;
    // Concrete values and decision sentences make a matching slice more
    // useful than an overview without evidence.
    const number=wantsNumber&&/\b\d[\d,.]*(?:\s*%|\s*(?:bytes?|GiB|MiB|MB|GB|million|billion|days?|requests?|seconds?|hours?|minutes?))?\b/i.test(content);
    const decision=needsDecision&&/\b(?:we (?:hold|conclude|decide)|court holds|cannot|must|not|never|unconstitutional|invalid)\b/i.test(content);
    const roleMatches=roleWords?new Set((content.match(roleWords)||[]).map(t=>t.toLowerCase())).size:0;
    const productCoverage=coreTerms.length?coreTerms.filter(term=>set.has(term)).length/coreTerms.length:0;
    const evidenceCoverage=roleWords?Math.max(cov,productCoverage*.45+Math.min(1,roleMatches/3)*.55):cov;
    const score=.72*evidenceCoverage+(number?.12:0)+(decision?.12:0)+Math.min(.04,matched*.008);
    if(score>best.score)best={coverage:evidenceCoverage,score,kind:entry.kind,number,decision};
  }
  if(best.coverage>=.5&&best.score>=.48)return {adjust:Math.min(.18,.045+best.score*.14),reason:"matching evidence found in fetched "+(best.kind==="table"?"table":"passage")};
  if(complete&&page.sections.reduce((n,s)=>n+String(s.text||"").length,0)>500&&best.coverage<.22)return {adjust:-.18,reason:"fetched page lacked a focused matching passage"};
  return {adjust:0,reason:null};
}
