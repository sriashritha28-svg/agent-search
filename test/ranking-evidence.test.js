import test from "node:test";
import assert from "node:assert/strict";
import { rankWebResults } from "../src/rank.js";

test("a precise result outranks a vague high-position page", () => {
  const items = [
    {url: "https://example.test/generic", title: "Engineering overview", snippets: ["Gateway tips and advice"]},
    {url: "https://example.test/gateway-timeout", title: "Gateway timeout 2025", snippets: ["Gateway timeout configuration for 2025"]},
  ];
  const result = rankWebResults(items, {query: "gateway timeout 2025"});
  assert.equal(result[0].url, items[1].url);
  assert.match(result[0].why, /matched 3\/3 key query terms/);
});

test("recent matching evidence beats stale content and fragment duplicates leave room", () => {
  const items = [
    {url: "https://example.test/tax", title: "Tax rate report", page_age: "2019-01-01"},
    {url: "https://example.test/current#rates", title: "Tax rate report", published_at: "2026-12-18T10:00:00Z"},
    {url: "https://example.test/current#summary", title: "Tax rate report", published_at: "2026-12-18T10:00:00Z"},
  ];
  const result = rankWebResults(items, {query: "tax rate report", freshness: {max_age_days: 30}}, new Date("2026-12-26T00:00:00Z"));
  assert.equal(result[0].date, "2026-12-18");
  assert.equal(result.length, 2);
});

test("undated authoritative documentation remains preferable to vague recent posts", () => {
  const result = rankWebResults([
    {url: "https://example.test/blog", title: "Node news", page_age: "2026-12-25"},
    {url: "https://nodejs.org/api/fs.html", title: "Node.js readFile documentation", snippets: ["Official reference for readFile"]},
  ], {query: "Node readFile official documentation", freshness: {max_age_days: 30}}, new Date("2026-12-26T00:00:00Z"));
  assert.equal(result[0].url, "https://nodejs.org/api/fs.html");
});

test("cross-functional service queries favor distinct first-party evidence by role",()=>{
 const hits=[
  {url:"https://unrelated.test/service",title:"Acme Cloud Function plans, costs and security",description:"General overview for all teams"},
  {url:"https://docs.acme.test/functions/pricing",title:"Acme Cloud Functions pricing",description:"Billing cost charges free requests allowance"},
  {url:"https://docs.acme.test/functions/limits",title:"Acme Cloud Functions limits and quotas",description:"Memory CPU runtime and configuration"},
  {url:"https://docs.acme.test/functions/isolation",title:"Acme Cloud Functions security isolation",description:"Sandbox encryption patches keys authentication"}
 ];
 for(const [role,expected] of [["finance","pricing"],["engineering","limits"],["security","isolation"]]){
  const result=rankWebResults(hits,{query:"Acme Cloud Functions launch review",role});
  assert.match(result[0].url,new RegExp(expected+"$"));
 }
});

test("recency intent is inferred from question dates even without a freshness field",()=>{
 const items=[
   {url:"https://example.test/v5",title:"Acme newest stable release 5.0.0",date:"2026-10-01"},
   {url:"https://example.test/v4-2",title:"Acme stable release 4.2.7",date:"2025-10-01"},
   {url:"https://example.test/v4",title:"Acme stable release 4.2.0",date:"2025-06-01"}
 ];
 const result=rankWebResults(items,{query:"As of December 31, 2025, what was the newest initial stable release of Acme?",freshness:null},new Date("2026-12-26"));
 assert.equal(result[0].url,"https://example.test/v4");
 assert.ok(result.find(x=>x.url.endsWith("/v5")).why.includes("after"));
});

test("branded role searches prefer canonical docs above mirrors and independent guides",()=>{
 const query="Azure Functions production launch review";
 const hits=[
  {url:"https://third-party.example/azure-functions-security",title:"Azure Functions Security Guide",description:"Security isolation sandbox encryption access controls keys"},
  {url:"https://docs.azure.cn/en-us/azure-resource-manager/limits",title:"Azure limits quotas constraints",description:"Engineering memory CPU limits"},
  {url:"https://learn.microsoft.com/en-us/azure/azure-functions/security",title:"Security in Azure Functions",description:"Secure serverless functions with network isolation and managed identity"},
  {url:"https://learn.microsoft.com/en-us/azure/azure-functions/limits",title:"Azure Functions service limits",description:"Memory CPU quotas for runtime"}
 ];
 for(const role of ["engineering","security"]){
  const ranked=rankWebResults(hits,{query,role});
  assert.match(ranked[0].url,/learn.microsoft.com/);
  assert.match(ranked[0].url,role==="security"?/security$/:/limits$/);
 }
});

test("branded role query expansion keeps exact entities and distinct evidence intent",async()=>{
 const {adaptSearchQuery}=await import("../src/rank.js");
 const q="Azure Functions 2025 launch review";
 const finance=adaptSearchQuery(q,"finance"),eng=adaptSearchQuery(q,"engineering"),sec=adaptSearchQuery(q,"security");
 for(const query of [finance,eng,sec]){
  assert.match(query,/Azure Functions 2025/);
  assert.match(query,/official documentation/);
 }
 assert.match(finance,/pricing billing/);assert.match(eng,/limits quotas/);assert.match(sec,/security isolation/);
});

test("primary court text outranks a more strongly worded case summary",()=>{
 const q="New York Times v. Sullivan majority opinion requirement of actual malice for public officials";
 const hits=[
  {url:"https://www.law.cornell.edu/wex/example",title:"New York Times v. Sullivan actual malice public officials case summary",description:"Majority opinion requirement proof of actual malice public officials."},
  {url:"https://www.law.cornell.edu/supremecourt/text/example",title:"New York Times v. Sullivan",description:"Full text opinion of the court"}
 ];
 assert.match(rankWebResults(hits,{query:q})[0].url,/supremecourt\/text/);
});
test("ordinary programming questions prefer published reference over PRs",()=>{
 const q="Node.js readFile AbortSignal cancel ongoing request";
 const items=[
  {url:"https://github.com/nodejs/node/pull/100",title:"Node.js readFile AbortSignal cancel ongoing request",description:"Changes to source"},
  {url:"https://nodejs.org/api/fs.html",title:"File system API",description:"readFile options documentation and AbortSignal"}
 ];
 assert.match(rankWebResults(items,{query:q})[0].url,/nodejs.org/);
});
