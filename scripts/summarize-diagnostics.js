import {readFileSync} from "node:fs";
const file="agent-search-diagnostics.jsonl";
let rows;
try{rows=readFileSync(file,"utf8").split(/\r?\n/).filter(Boolean).map(JSON.parse);}
catch{console.error("No diagnostic run found.");process.exit(1);}
const countBy=(items,key)=>items.reduce((o,x)=>(o[x[key]??"none"]=(o[x[key]??"none"]||0)+1,o),{});
const median=(items,key)=>{
  const nums=items.map(x=>x[key]).filter(Number.isFinite).sort((a,b)=>a-b);
  return nums.length?nums[Math.floor(nums.length/2)]:0;
};
for(const route of ["/find","/inspect","/open"]){
  const r=rows.filter(x=>x.route===route),ok=r.filter(x=>x.status===200);
  console.log(route,JSON.stringify({
    calls:r.length,success:ok.length,source:r.filter(x=>x.source).length,account:r.filter(x=>x.account).length,
    role:r.filter(x=>x.role).length,freshness:r.filter(x=>x.freshness).length,targets:countBy(r,"target"),
    medianMs:median(r,"ms"),slow:r.filter(x=>x.ms>10000).length,errors:countBy(r.filter(x=>x.error),"error"),blockedProviders:countBy(r.filter(x=>x.error==="upstream-403"),"hostGroup"),
    ...(route==="/find"?{empty:ok.filter(x=>x.count===0).length,firstResult:countBy(ok,"first")}:{medianTokens:median(ok,"tokens"),warningCounts:countBy(ok.flatMap(x=>(x.warnings||[]).map(code=>({code}))),"code")}),
    ...(route==="/inspect"?{empty:ok.filter(x=>x.count===0).length,firstKind:countBy(ok,"firstKind"),focused:ok.filter(x=>x.focus).length}:{})
  },null,2));
}
