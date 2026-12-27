import { tokenize } from "./rank.js";

const STOP = new Set("a an and are as at be been being by can could did do does for from had has have how i if in into is it its may me of on or our per said say says saying should such than that the their them then there these they this those to under up use used was we were what when where which who why will with would you your about according claim claims whether please explain answer question document report source case versus v vs".split(" "));
const segmenter = new Intl.Segmenter("en", {granularity:"sentence"});
function stem(word) {
  if (/^(die|dies|died|death|deaths|deceased)$/.test(word)) return "die";
  if (/^(open|opens|opened|opening|inaugurate|inaugurated|inauguration|inaugurates)$/.test(word)) return "open";
  if (word.length > 5 && word.endsWith("ies")) return word.slice(0,-3)+"y";
  if (word.length > 6 && word.endsWith("ing")) return word.slice(0,-3);
  if(word.length>4 && word.endsWith("ied"))return word.slice(0,-3)+"y";
  if (word.length > 5 && word.endsWith("ed")) return word.slice(0,-2);
  if (word.length > 4 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0,-1);
  return word;
}
export function keyTerms(value) {
  return [...new Set(tokenize(value).filter(word=>word.length>1 && !STOP.has(word)).map(stem))];
}
function words(value) { return tokenize(value).map(stem); }
export function evidenceContext(page, query) {
  const claimMatch=String(query).match(/\b(?:claim|assertion|statement)\s*[:–—]?\s*["“]([^"”]{12,500})["”]/i);
  const claim=claimMatch?.[1]||(/\b(?:majority opinion|exact sentence|court.s holding|claim verification|supported or contradicted)\b/i.test(query)?String(query):null);
  const all=keyTerms(query);
  const polarity=new Set(["not","no","never","cannot","must","allow","requir","without","majority","opinion","exact","sentence","filing","brief","cite","support","contradict","court","hold"]);
  const canonical=word=>claim?claimTerm(word):word;
  const terms=all.length?[...new Set(all.filter(word=>!claim||!polarity.has(word)).map(canonical))]:[...new Set(words(query).map(canonical))];
  const count=new Map(terms.map(term=>[term,0]));
  const titleTerms=new Set(words(page.title).map(canonical));
  for(const section of page.sections){
    const present=new Set(words((section.heading||"")+" "+(section.text||"")).map(canonical));
    for(const term of terms)if(present.has(term))count.set(term,count.get(term)+1);
  }
  const weights=new Map(terms.map(term=>{
    const rarity=Math.min(3.2,1+Math.log((page.sections.length+1)/(count.get(term)+1)));
    return [term,rarity*(titleTerms.has(term)&&terms.length>3?0.55:1)];
  }));
  const total=[...weights.values()].reduce((a,b)=>a+b,0)||1;
  const quoted=[...String(query).matchAll(/["“]([^"”]{4,180})["”]/g)].map(m=>words(m[1]).join(" "));
  const temporal=/\b(?:when|what (?:date|year)|which (?:date|year)|on what date)\b/i.test(query);
  return {terms,weights,total,quoted,raw:String(query),temporal,dated:!!page.date,claim};
}
function claimTerm(word){
  // Map lexical opposites to the same retrieval topic, never to the same
  // truth value. The original text remains unchanged in the open response.
  const opposites={
    unequal:"equal",inequality:"equal",equality:"equal",ineffective:"effective",
    unconstitutional:"constitutional",illegal:"legal",invalid:"valid",
    impossible:"possible",unauthoriz:"authoriz",disallow:"allow",segregat:"separat",segregation:"separat"
  };
  return opposites[word]||word;
}
export function termSet(value,context){ return new Set(words(value).map(word=>context?.claim?claimTerm(word):word)); }
export function coverage(set,context){
  let total=0;for(const t of context.terms)if(set.has(t))total+=context.weights.get(t)||0;
  return total/context.total;
}
function passageScore(text,context){
  const tokens=words(text).map(word=>context.claim?claimTerm(word):word), set=new Set(tokens);
  const match=context.terms.filter(term=>set.has(term));
  const cov=coverage(set,context);
  if(!match.length)return {score:0,coverage:0,matched:[]};
  // Reward adjacent meaning-bearing query terms appearing near each other, not
  // scattered word hits across an entire document.
  const positions=new Map();
  for(const [i,t] of tokens.entries())if(context.weights.has(t)){
    if(!positions.has(t))positions.set(t,[]);
    positions.get(t).push(i);
  }
  let pairs=0;
  for(let i=0;i<context.terms.length-1;i++){
    const a=positions.get(context.terms[i])||[], b=positions.get(context.terms[i+1])||[];
    if(a.some(x=>b.some(y=>Math.abs(x-y)<=8)))pairs++;
  }
  const proximity=pairs/Math.max(1,context.terms.length-1);
  const normalized=" "+tokens.join(" ")+" ";
  const quote=context.quoted.some(s=>normalized.includes(" "+s+" "))?1:0;
  // Date questions prefer a dated statement near the requested action, not
  // an unrelated year found elsewhere in a long article.
  const dateSignal=context.temporal&&match.length>=2?temporalSignal(text,context):0;
  const holding=context.claim&&match.length>=2&&/\b(?:we (?:hold|conclude|decide|determine|reject)|the court holds|we therefore hold|we have held|it is our conclusion)\b/i.test(text);
  const decisionSignal=holding?2.1:context.claim&&cov>=.35&&/\b(?:cannot|must|shall|not|never|no right|unconstitutional|unequal|invalid)\b/i.test(text)?0.45:0;
  const score=3.0*cov+1.15*proximity+(context.claim?.length?0.3:1.15)*quote+dateSignal+decisionSignal+0.18/(1+text.length/400);
  return {score,coverage:cov,matched:match};
}
function temporalSignal(text,context){
  const event=context.terms.filter(term=>/^(die|open|born|found|launch|releas|start|end|publish|establish|sign|announc|begin|began|complet|creat)$/.test(term));
  const date=/\b(?:[12]\d{3}|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{1,2}|\d{1,2}\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?))\b/i;
  let best=0;
  for(const {segment} of segmenter.segment(text)){
    const tokens=new Set(words(segment));
    if(event.length&&!event.some(term=>tokens.has(term)))continue;
    if(!context.terms.some(term=>!event.includes(term)&&tokens.has(term)))continue;
    if(date.test(segment))best=Math.max(best,1.5);
    if(context.dated&&/\b(?:today|yesterday|this morning|last night)\b/i.test(segment))best=Math.max(best,1.8);
  }
  return best;
}
export function bestPassage(text,context){
  if(typeof text!=="string" || !text.trim() || context.terms.length<(context.temporal||context.claim?2:3))return null;
  // PDF text extraction wraps paragraphs mid-sentence. Replace line breaks
  // only for segmentation, preserving exactly the original character offsets.
  const segmentationText=text.replace(/\r?\n/g, match=>" ".repeat(match.length));
  let units;
  if(context.temporal||context.claim){
    // Blank lines delimit paragraphs/tables; ordinary PDF line wraps do not.
    // Treat a following paragraph as independently addressable rather than
    // dragging an entire infobox into the evidence window.
    units=[];
    let offset=0;
    for(const part of text.split(/(\r?\n[ \t]*\r?\n+)/)){
      if(part.trim())for(const item of segmenter.segment(part.replace(/\r?\n/g,m=>" ".repeat(m.length)))){
        units.push({segment:item.segment,index:offset+item.index});
      }
      offset+=part.length;
      if(units.length>=5000)break;
    }
    units=units.slice(0,5000);
  }else units=Array.from(segmenter.segment(segmentationText)).slice(0,5000);
  if(!units.length)return null;
  let best=null;
  const starts=new Set(Array.from({length:Math.min(180,units.length)},(_,i)=>i));
  const ranked=units.slice(180).map((unit,n)=>({i:n+180,score:passageScore(unit.segment,context).score})).filter(x=>x.score>0).sort((a,b)=>b.score-a.score||a.i-b.i).slice(0,40);
  for(const {i} of ranked)for(let j=Math.max(0,i-6);j<=i;j++)starts.add(j);
  for(const i of [...starts].sort((a,b)=>a-b)){
    const start=units[i].index;
    let end=start;
    for(let j=i;j<Math.min(i+7,units.length);j++){
      const next=units[j].index+units[j].segment.length;
      if(next-start>1050)break;
      end=next;
      if(context.temporal||context.claim)consider(start,end);
    }
    if(end>start&&!context.temporal&&!context.claim)consider(start,end);
  }
  function consider(start,end){
    const content=text.slice(start,end);
    const candidate=passageScore(content,context);
    if(!best||candidate.score>best.score||(candidate.score===best.score&&content.length<best.end-best.start)){
      best={...candidate,start,end};
    }
  }
  return best;
}
