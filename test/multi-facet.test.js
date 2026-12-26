import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { createApp } from "../src/app.js";
import { chooseMissingFacet, splitIndependentQuestions } from "../src/search-plan.js";

test("one complementary search fills a missing independent clause without losing primary results", async t=>{
 const calls=[];
 const query="When did the architect who designed the Grand River Bridge die and when was the Harbor Museum opened?";
 const app=createApp([],{
   apiKey:"mock",enableFacetSearch:true,searchFetch:async (_url,init)=>{
     const q=JSON.parse(init.body).query;calls.push(q);
     const web=calls.length===1?[{url:"https://example.test/bridge",title:"Grand River Bridge architect",description:"Architect designed bridge and died in 1930."}]:
       [{url:"https://example.test/museum",title:"Harbor Museum opened",description:"The museum opened in 1955."}];
     return new Response(JSON.stringify({results:{web}}),{headers:{"content-type":"application/json"}});
   },
 });
 const server=app.listen(0,"127.0.0.1");await once(server,"listening");t.after(()=>server.close());
 const response=await fetch(`http://127.0.0.1:${server.address().port}/find`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({query,role:null,freshness:null})});
 assert.equal(response.status,200);const result=await response.json();
 assert.equal(calls.length,2);assert.match(calls[1],/Harbor Museum opened/i);
 assert.doesNotMatch(calls[0],/Harbor Museum/i);
 assert.doesNotMatch(calls[1],/Grand River Bridge/i);
 assert.deepEqual(new Set(result.results.map(item=>item.url)),new Set(["https://example.test/bridge","https://example.test/museum"]));
 assert.ok(result.results.some(item=>item.why.includes("Related question")));
 assert.equal(chooseMissingFacet("Node.js readFile",[],null),null);
});
test("source search recovers from a required missing query parameter",async t=>{
 const source=createServer((req,res)=>{
   const q=new URL(req.url,"http://localhost").searchParams.get("q");
   if(!q){res.writeHead(400,{"content-type":"application/json"});res.end('{"error":"missing q"}');return}
   res.writeHead(200,{"content-type":"application/json"});res.end(JSON.stringify({results:[{url:"/doc",title:"Evidence about "+q}]}));
 });
 source.listen(0,"127.0.0.1");await once(source,"listening");t.after(()=>source.close());
 const app=createApp([],{apiKey:""}).listen(0,"127.0.0.1");await once(app,"listening");t.after(()=>app.close());
 const response=await fetch(`http://127.0.0.1:${app.address().port}/find`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({query:"evidence",source:{search_url:`http://127.0.0.1:${source.address().port}/search`}})});
 assert.equal(response.status,200);const result=await response.json();assert.equal(result.results[0].url,`http://127.0.0.1:${source.address().port}/doc`);
});

test("explicit questions split only when independent, even with misleading shared vocabulary",()=>{
 const questions=splitIndependentQuestions("When did the architect of the Sydney Opera House die and when was the Guggenheim Museum Bilbao opened?");
 assert.equal(questions.length,2);
 assert.match(questions[0],/Sydney Opera House die/);
 assert.doesNotMatch(questions[0],/Guggenheim/);
 assert.match(questions[1],/Guggenheim Museum Bilbao opened/);
 assert.doesNotMatch(questions[1],/Sydney/);
 assert.equal(splitIndependentQuestions("Who designed the Sydney Opera House and when did he die?"),null);
 assert.equal(splitIndependentQuestions("Node.js readFile documentation"),null);
});

test("missing technical identifier triggers one focused search, but existing official evidence does not",async t=>{
 const {chooseMissingIdentifierQuery}=await import("../src/search-plan.js");
 const query="Node.js readFile AbortSignal cancel ongoing request";
 const vague=[{url:"https://nodejs.org/api/globals.html",title:"AbortSignal",description:"Cancellation controller"}];
 const exact={url:"https://nodejs.org/api/fs.html",title:"File system API",description:"readFile supports AbortSignal to cancel a pending file read"};
 assert.match(chooseMissingIdentifierQuery(query,vague),/"readFile"/);
 assert.equal(chooseMissingIdentifierQuery(query,[...vague,exact]),null);
 const calls=[];
 const app=createApp([],{apiKey:"mock",enableFacetSearch:true,searchFetch:async(_url,init)=>{
   const q=JSON.parse(init.body).query;calls.push(q);
   return new Response(JSON.stringify({results:{web:calls.length===1?vague:[exact]}}),{headers:{"content-type":"application/json"}});
 }});
 const server=app.listen(0,"127.0.0.1");await once(server,"listening");t.after(()=>server.close());
 const res=await fetch(`http://127.0.0.1:${server.address().port}/find`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({query,role:null,freshness:null})});
 const body=await res.json();assert.equal(calls.length,2);assert.match(calls[1],/"readFile"/);assert.match(body.results[0].url,/\/api\/fs.html/);
});
