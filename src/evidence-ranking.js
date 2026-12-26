import { tokenize } from "./rank.js";

const STOP = new Set("a an and are as at be been being by can could did do does for from had has have how i if in into is it its may me of on or our per said say says saying should such than that the their them then there these they this those to under up use used was we were what when where which who why will with would you your about according claim claims whether please explain answer question document report source case versus v vs".split(" "));
const segmenter = new Intl.Segmenter("en", {granularity:"sentence"});
function stem(word) {
  if (word.length > 5 && word.endsWith("ies")) return word.slice(0,-3)+"y";
  if (word.length > 6 && word.endsWith("ing")) return word.slice(0,-3);
  if (word.length > 5 && word.endsWith("ed")) return word.slice(0,-2);
  if (word.length > 4 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0,-1);
  return word;
}
export function keyTerms(value) {
  return [...new Set(tokenize(value).filter(word=>word.length>1 && !STOP.has(word)).map(stem))];
}
function words(value) { return tokenize(value).map(stem); }
export function evidenceContext(page, query) {
  const all=keyTerms(query);
  const terms=all.length?all:[...new Set(words(query))];
  const count=new Map(terms.map(term=>[term,0]));
  const titleTerms=new Set(words(page.title));
  for(const section of page.sections){
    const present=new Set(words((section.heading||"")+" "+(section.text||"")));
    for(const term of terms)if(present.has(term))count.set(term,count.get(term)+1);
  }
  const weights=new Map(terms.map(term=>{
    const rarity=Math.min(3.2,1+Math.log((page.sections.length+1)/(count.get(term)+1)));
    return [term,rarity*(titleTerms.has(term)&&terms.length>3?0.55:1)];
  }));
  const total=[...weights.values()].reduce((a,b)=>a+b,0)||1;
  const quoted=[...String(query).matchAll(/["“]([^"”]{4,180})["”]/g)].map(m=>words(m[1]).join(" "));
  return {terms,weights,total,quoted,raw:String(query)};
}
export function termSet(value){ return new Set(words(value)); }
export function coverage(set,context){
  let total=0;for(const t of context.terms)if(set.has(t))total+=context.weights.get(t)||0;
  return total/context.total;
}
function passageScore(text,context){
  const tokens=words(text), set=new Set(tokens);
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
  const score=3.0*cov+1.15*proximity+1.15*quote+0.18/(1+text.length/400);
  return {score,coverage:cov,matched:match};
}
export function bestPassage(text,context){
  if(typeof text!=="string" || !text.trim() || context.terms.length<3)return null;
  // PDF text extraction wraps paragraphs mid-sentence. Replace line breaks
  // only for segmentation, preserving exactly the original character offsets.
  const segmentationText=text.replace(/\r?\n/g, match=>" ".repeat(match.length));
  const units=Array.from(segmenter.segment(segmentationText)).slice(0,180);
  if(!units.length)return null;
  let best=null;
  for(let i=0;i<units.length;i++){
    const start=units[i].index;
    let end=start;
    for(let j=i;j<Math.min(i+7,units.length);j++){
      const next=units[j].index+units[j].segment.length;
      if(next-start>1050)break;
      end=next;
    }
    if(end<=start)continue;
    const content=text.slice(start,end);
    const candidate=passageScore(content,context);
    if(!best||candidate.score>best.score||(candidate.score===best.score&&content.length<best.end-best.start)){
      best={...candidate,start,end};
    }
  }
  return best;
}
