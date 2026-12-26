import {createApp} from "../src/app.js";
import {once} from "node:events";
if(!process.env.YDC_API_KEY){console.error("Set YDC_API_KEY privately in this terminal first.");process.exit(1);}
const server=createApp([]).listen(0,"127.0.0.1");await once(server,"listening");
const base=`http://127.0.0.1:${server.address().port}`;
async function post(path,body){
 const res=await fetch(base+path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({contract:"agent-search/1",...body})});
 return res.json();
}
// Independent public sanity checks. Expected patterns are used ONLY in this
// evaluation script; they are not included in the search engine.
const cases=[
 {query:"When was the Guggenheim Museum Bilbao opened?",check:(c,d)=>/18\s+October\s+1997|October\s+18,?\s+1997|1997-10-18/i.test(c)},
 {query:"Node.js readFile AbortSignal cancel ongoing request",source:u=>{const p=new URL(u);return (p.hostname==="nodejs.org"||p.hostname.endsWith(".nodejs.org"))&&/\/(?:api\/fs\.html|fs(?:\/|$))/.test(p.pathname)},check:c=>/AbortSignal|AbortError/i.test(c)&&/abort|cancel/i.test(c)},
 {query:"New York Times v. Sullivan majority opinion requirement of proof of actual malice for public officials",source:u=>/\/(?:usrep|supremecourt\/text|cases\/federal\/us|opinion|opinions)(?:\/|[0-9])/i.test(new URL(u).pathname),check:c=>/actual\s+malice/i.test(c)&&/public\s+official/i.test(c)&&/proof|prove|proved|knowing|reckless/i.test(c)}
];
let passes=0;
try{
 for(const {query,check,source} of cases){
   const started=performance.now(),found=await post("/find",{query,role:null,freshness:null});
   let success=false;
   console.log("\n"+query);
   for(const hit of (found.results||[]).slice(0,3)){
     if(source&&!source(hit.url)){console.log("Secondary result skipped:",hit.title);continue;}
     const inspected=await post("/inspect",{url:hit.url,query});
     for(const item of (inspected.outline||[]).slice(0,2)){
       const opened=await post("/open",{url:hit.url,slice_id:item.slice_id});
       if(typeof opened.content==="string"&&check(opened.content,opened.date)){
         console.log("MATCH:",hit.title,"|",item.title,"|",item.tokens,"estimated tokens");
         console.log("Retrieved evidence:",opened.content.slice(0,600));
         success=true;break;
       }
     }
     if(success)break;
   }
   if(success)passes++; else console.log("NO MATCH within top three sources and top two slices");
   console.log("Elapsed ms:",Math.round(performance.now()-started));
 }
 console.log("\nEvidence sanity checks:",passes,"of",cases.length);
}finally{server.close();}
