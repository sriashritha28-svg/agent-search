import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createPublicDemoApp } from "../src/public-server.js";

test("hosted demo serves a homepage and sample find/inspect/open flow",async t=>{
 const server=(await createPublicDemoApp()).listen(0,"127.0.0.1");
 await once(server,"listening");
 t.after(()=>server.close());
 const base="http://127.0.0.1:"+server.address().port;
 const home=await fetch(base+"/");
 assert.equal(home.status,200);
 assert.match(await home.text(),/The right piece/);
 const post=async(path,body)=>fetch(base+path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
 const f=await post("/find",{query:"cache",role:null,freshness:null});
 assert.equal(f.status,200);const {results}=await f.json();assert.ok(results.length);
 const url=results[0].url;
 const i=await post("/inspect",{url,query:"cache"});assert.equal(i.status,200);const {outline}=await i.json();assert.ok(outline.length);
 const o=await post("/open",{url,slice_id:outline[0].slice_id});assert.equal(o.status,200);assert.ok((await o.json()).content);
 for(const path of ["/inspect","/open"]){
  const blocked=await post(path,{url:"http://127.0.0.1:1/",query:"cache",slice_id:"any"});assert.equal(blocked.status,403);
 }
 for(const path of ["/INSPECT","/inspect/","/OPEN"]){
  const b=await post(path,{url:"http://127.0.0.1:1/",query:"cache",slice_id:"any"});assert.equal(b.status,404);
 }
 const meta=await (await fetch(base+"/demo/meta")).json();
 assert.equal(meta.documents["doc://sample-financial-report"].type,"PDF");
 const pdfSource=await fetch(base+"/sample-financial-report.pdf");assert.equal(pdfSource.status,200);
 const fin=await post("/find",{query:"inventory and total current assets 2026",role:"finance",freshness:null});
 const finResult=await fin.json();assert.equal(finResult.results[0].url,"doc://sample-financial-report");
 const finOutline=await (await post("/inspect",{url:finResult.results[0].url,query:"inventory and total current assets 2026"})).json();
 assert.ok(finOutline.outline[0].slice_id.includes("~rows~"));
 const finOpen=await (await post("/open",{url:finResult.results[0].url,slice_id:finOutline.outline[0].slice_id})).json();
 assert.match(finOpen.content,/Inventory \| 150 \| 140/);assert.match(finOpen.content,/Total current assets \| 870 \| 760/);
 assert.match(finOpen.content,/2026 \| 2025/);
 assert.ok(Math.ceil(finOpen.content.length/4)<meta.documents[finResult.results[0].url].indexedTokens/3);
 const source=await post("/find",{query:"cache",source:{search_url:"http://127.0.0.1:1/"}});
 assert.equal(source.status,400);
});
