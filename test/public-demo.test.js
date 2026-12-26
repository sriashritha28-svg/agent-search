import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createPublicDemoApp } from "../src/public-server.js";

test("hosted demo serves a homepage and sample find/inspect/open flow",async t=>{
 const server=createPublicDemoApp().listen(0,"127.0.0.1");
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
 const source=await post("/find",{query:"cache",source:{search_url:"http://127.0.0.1:1/"}});
 assert.equal(source.status,400);
});
