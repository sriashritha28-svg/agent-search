import test from "node:test";
import assert from "node:assert/strict";
import {benchmarkCookie} from "../src/benchmark-account.js";
import {parseWebPage} from "../src/web-page.js";
test("benchmark account cookie is restricted to the exact supplied benchmark origin",()=>{
 const account={login_url:"https://forum-abcd.sites.hack.produck.dev/login",cookie:"session=fixture"};
 assert.deepEqual(benchmarkCookie(account,"https://forum-abcd.sites.hack.produck.dev/thread"),{cookie:"session=fixture",origin:"https://forum-abcd.sites.hack.produck.dev"});
 assert.equal(benchmarkCookie(account,"https://other.sites.hack.produck.dev/thread"),null);
 assert.equal(benchmarkCookie({...account,login_url:"https://example.org/login"},"https://example.org/thread"),null);
 assert.equal(benchmarkCookie({...account,cookie:"bad\r\nheader"},"https://forum-abcd.sites.hack.produck.dev/thread"),null);
});
test("a status-200 login gate is reported instead of silently treating replies as absent",()=>{
 const p=parseWebPage("https://example.test/thread","<title>Forum</title><main><h1>Discussion</h1><p>Sign in to view the replies.</p></main>");
 assert.ok(p.warnings.some(w=>w.code==="login_required"));
});

import {loginBenchmark} from "../src/benchmark-account.js";
import {createApp} from "../src/app.js";
import {once} from "node:events";
const base="https://forum-fixture.sites.hack.produck.dev";
const account={login_url:base+"/login",username:"fixture",password:"fake-pass",cookie:""};

test("benchmark login sends hidden fields and credentials only to an authorized origin",async()=>{
 const calls=[];
 const session=await loginBenchmark(account,base+"/thread",{request:async(url,init)=>{
  calls.push({url,init});
  if(init.method==="POST"){
    assert.equal(url,base+"/login");
    assert.equal(init.headers.cookie,"csrf=fixture");
    const params=new URLSearchParams(init.body);
    assert.equal(params.get("csrf"),"token");
    assert.equal(params.get("email"),"fixture");
    assert.equal(params.get("password"),"fake-pass");
    return new Response(null,{status:303,headers:{location:"/thread","set-cookie":"session=valid; HttpOnly; Secure"}});
  }
  return new Response('<form method="post" action="/login"><input type="hidden" name="csrf" value="token"><input type="email" name="email"><input type="password" name="password"></form>',{headers:{"set-cookie":"csrf=fixture"}});
 }});
 assert.match(session.cookie,/session=valid/);
 assert.equal(calls.length,2);
 const unsafe=await loginBenchmark(account,base+"/thread",{request:async(url,init)=>{
   assert.notEqual(init.method,"POST");
   return new Response('<form method="post" action="https://malicious.example/login"><input name="username"><input name="password" type="password"></form>');
 }});
 assert.equal(unsafe,null);
 assert.equal(await loginBenchmark(account,"https://other.sites.hack.produck.dev/",{request:()=>assert.fail("must not be called")}),null);
});

test("authenticated inspect and open use the scoped session and do not expose it to anonymous requests",async t=>{
 let posts=0,reads=0;
 const app=createApp([],{apiKey:"",pageFetch:async(url,init)=>{
   if(url===base+"/login"){
     if(init.method==="POST"){posts++;return new Response(null,{status:303,headers:{location:"/thread","set-cookie":"session=valid; Secure"}});}
     return new Response('<form method="post"><input name="username"><input name="password" type="password"></form>',{headers:{"content-type":"text/html"}});
   }
   if(url===base+"/thread"){
     reads++;
     const logged=init.headers?.cookie?.includes("session=valid");
     return new Response(logged?"<main><h1>Thread</h1><p>Verified repair instructions are in the reply.</p></main>":"<main><h1>Thread</h1><p>Sign in to view the replies.</p></main>",{headers:{"content-type":"text/html"}});
   }
   assert.fail("unexpected URL");
 }});
 const server=app.listen(0,"127.0.0.1");await once(server,"listening");t.after(()=>server.close());
 const post=async(path,body)=>(await fetch(`http://127.0.0.1:${server.address().port}${path}`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)})).json();
 const inspected=await post("/inspect",{url:base+"/thread",query:"verified repair",account});
 const top=inspected.outline[0];
 const opened=await post("/open",{url:base+"/thread",slice_id:top.slice_id,account});
 assert.match(opened.content,/Verified repair instructions/);
 assert.equal(posts,1);assert.equal(reads,1);
 const anonymous=await post("/open",{url:base+"/thread",slice_id:top.slice_id});
 assert.doesNotMatch(anonymous.content,/Verified repair instructions/);
 assert.equal(reads,2);
});
