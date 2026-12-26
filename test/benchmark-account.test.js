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
