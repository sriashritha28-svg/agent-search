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
