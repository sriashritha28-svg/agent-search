import test from "node:test";
import assert from "node:assert/strict";
import {createAvailabilityRanker,probeAccess,publicIPv4} from "../src/access-probe.js";
import {createApp} from "../src/app.js";
import {once} from "node:events";
import {inspectPage} from "../src/slices.js";
import {parseWebPage} from "../src/web-page.js";

test("access probes do not connect to private or mixed-resolution addresses",async()=>{
 for(const ip of ["127.0.0.1","10.0.0.1","192.168.1.1","169.254.169.254","100.64.0.1","172.16.0.1"])assert.equal(publicIPv4(ip),false);
 assert.equal(publicIPv4("8.8.8.8"),true);
 assert.equal(await probeAccess("https://public.example/docs",{dnsLookup:async()=>[{address:"8.8.8.8"},{address:"127.0.0.1"}],httpRequest:()=>assert.fail("private DNS should not connect")}),null);
 assert.equal(await probeAccess("https://site-key.sites.hack.produck.dev/",{dnsLookup:()=>assert.fail("no benchmark preflight")}),null);
});

test("find prioritizes accessible alternatives without changing its contract",async t=>{
 const results=[
  {url:"https://blocked.example/guide",title:"Widget API reference",description:"Official widget API usage"},
  {url:"https://available.example/guide",title:"Widget API reference",description:"Official widget API usage"}
 ];
 let probes=0;
 const app=createApp([],{apiKey:"mock",enableAccessProbe:true,accessProbe:async url=>{probes++;return url.includes("blocked.")?403:200;},
 searchFetch:async()=>new Response(JSON.stringify({results:{web:results}}))});
 const server=app.listen(0,"127.0.0.1");await once(server,"listening");t.after(()=>server.close());
 const find=async()=>(await fetch(`http://127.0.0.1:${server.address().port}/find`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({query:"Widget API reference",role:null,freshness:null})})).json();
 const a=await find();
 assert.match(a.results[0].url,/available/);
 assert.match(a.results[1].why,/HTTP 403/);
 assert.equal(probes,2);
 await find();assert.equal(probes,2);
});

test("ordinary historical sources do not emit a misleading attack or obsolete warning",()=>{
 const page=parseWebPage("https://example.test/history",'<title>Historical record</title><meta name="date" content="2001-01-01"><main><h1>Historical record</h1><p>The archive contains a record of the first event.</p></main>');
 const warnings=inspectPage(page,"historical record",new Date("2026-12-26")).warnings;
 assert.ok(!warnings.some(w=>w.code==="injection"||w.code==="outdated"));
});

test("actual source evidence outranks a promising snippet with unrelated fetched content",async()=>{
 const results=[
  {url:"https://vague.example/guide",title:"Harbor Museum visitor information",why:"Provider ranks this first",trust:.8,date:null},
  {url:"https://precise.example/guide",title:"Harbor Museum history",why:"Provider ranks this second",trust:.66,date:null},
 ];
 const {rank}=createAvailabilityRanker({probe:async url=>({status:200,complete:true,
  html:url.includes("vague.")?"<main><h1>Visitor information</h1><p>"+("Ticket prices and nearby shops. The gift store offers maps and souvenirs. ".repeat(25))+"</p></main>":
      "<title>Harbor Museum history</title><main><h1>History</h1><p>The Harbor Museum was inaugurated on 21 October 1997. The first exhibition was held in the new building.</p></main>"})});
 const ranked=await rank(results,{query:"When was the Harbor Museum opened?"});
 assert.match(ranked[0].url,/precise/);
 assert.match(ranked[0].why,/matching evidence found/);
 assert.match(ranked[1].why,/lacked a focused matching passage/);
});

test("a truncated page with inconclusive evidence is neutral",async()=>{
 const results=[{url:"https://partial.example/guide",title:"Guide",why:"provider",trust:.73,date:null}];
 const ranker=createAvailabilityRanker({probe:async()=>({status:200,complete:false,html:"<main><h1>Intro</h1><p>"+("Navigation and unrelated front matter. ".repeat(30))+"</p></main>"})});
 const ranked=await ranker.rank(results,{query:"Harbor Museum opening date"});
 assert.equal(ranked[0].trust,.73);
});

test("inspect reuses a complete verified public snapshot once; open uses the same evidence",async t=>{
 const url="https://available.example/museum";
 const html="<title>Harbor Museum</title><main><h1>Museum history</h1><p>The Harbor Museum was inaugurated on 21 October 1997.</p></main>";
 let pagesFetched=0;
 const app=createApp([],{apiKey:"mock",enableAccessProbe:true,accessProbe:async()=>({status:200,complete:true,html}),
 searchFetch:async()=>new Response(JSON.stringify({results:{web:[{url,title:"Harbor Museum history",description:"museum opening date"}]}})),
 pageFetch:async()=>{pagesFetched++;return new Response(html,{headers:{"content-type":"text/html"}})}});
 const s=app.listen(0,"127.0.0.1");await once(s,"listening");t.after(()=>s.close());
 const post=async(path,body)=>(await fetch(`http://127.0.0.1:${s.address().port}${path}`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)})).json();
 await post("/find",{query:"When was the Harbor Museum opened?",role:null,freshness:null});
 const inspection=await post("/inspect",{url,query:"When was the Harbor Museum opened?"});
 const opened=await post("/open",{url,slice_id:inspection.outline[0].slice_id});
 assert.match(opened.content,/21 October 1997/);assert.equal(pagesFetched,0);
 await post("/inspect",{url,query:"When was the Harbor Museum opened?"});assert.equal(pagesFetched,1);
});
