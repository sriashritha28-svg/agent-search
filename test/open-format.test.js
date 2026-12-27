import test from "node:test";
import assert from "node:assert/strict";
import {formatOpenTable} from "../src/open-format.js";
import {createApp} from "../src/app.js";
import {once} from "node:events";

test("single pipe-separated table row gets its own valid Markdown header",()=>{
  assert.equal(formatOpenTable("Inventory | 150 | 140"),"| Column 1 | Column 2 | Column 3 |\n| --- | --- | --- |\n| Inventory | 150 | 140 |");
});
test("PDF year headers align with row labels and preserve units and data",()=>{
  const output=formatOpenTable("USD in millions\n2025 | 2024\nInventory | 150 | 140\nAssets | 870 | 760");
  assert.match(output,/USD in millions\n\n\| Item \| 2025 \| 2024 \|\n\| --- \| --- \| --- \|\n\| Inventory \| 150 \| 140 \|\n\| Assets \| 870 \| 760 \|/);
});
test("HTML column labels and existing Markdown headers are preserved",()=>{
  const raw="Plan | Calls\nFree | 100";
  const expected="| Plan | Calls |\n| --- | --- |\n| Free | 100 |";
  assert.equal(formatOpenTable(raw),expected);
  assert.equal(formatOpenTable(expected),expected);
});
test("mixed table widths preserve every original cell",()=>{
  const output=formatOpenTable("Item | Value\nA | 45\nB | 67 | 89\nC | 10");
  assert.match(output,/\| A \| 45 \|/);
  assert.match(output,/\| B \| 67 \| 89 \|/);
  assert.match(output,/\| C \| 10 \|/);
});
test("HTTP open returns formatted focused rows and preserves plain prose",async t=>{
  const text=["USD in millions","2025 | 2024","Inventory | 150 | 140",...Array.from({length:50},(_,i)=>"Other "+i+" | 200 | 100")].join("\n");
  const url="doc://format";
  const app=createApp([{url,title:"Report",roles:[],sections:[
    {slice_id:"balance",kind:"table",heading:"Balance sheet",text},
    {slice_id:"prose",kind:"section",heading:"Explanation",text:"The inventory is reported in USD."}
  ]}],{apiKey:""});
  const server=app.listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const post=async(path,body)=>(await fetch("http://127.0.0.1:"+server.address().port+path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)})).json();
  const inspect=await post("/inspect",{url,query:"inventory value"});
  const id=inspect.outline[0].slice_id;
  assert.match(id,/~rows~/);
  const result=await post("/open",{url,slice_id:id});
  assert.equal(result.slice_id,id);
  assert.match(result.content,/\| Item \| 2025 \| 2024 \|\n\| --- \| --- \| --- \|\n\| Inventory \| 150 \| 140 \|/);
  assert.doesNotMatch(result.content,/Other 0/);
  assert.equal((await post("/open",{url,slice_id:"prose"})).content,"The inventory is reported in USD.");
});

test("parent section and a one-row PDF section do not emit lone pipe rows", async ()=>{
  const {openSlice}=await import("../src/slices.js");
  const parent={sections:[{slice_id:"section",kind:"section",text:"Report\nPlan | Calls\nFree | 100\nDetails."}]};
  assert.match(openSlice(parent,"section").content,/\| Plan \| Calls \|\n\| --- \| --- \|\n\| Free \| 100 \|/);
  const pdf={sections:[{slice_id:"pdf-page-1-part-1",kind:"section",text:"PDF page 1\nUSD in millions\nAssets | 1234"}]};
  assert.match(openSlice(pdf,"pdf-page-1-part-1").content,/\| --- \| --- \|\n\| Assets \| 1234 \|/);
  const code={sections:[{slice_id:"code",kind:"code",text:"const value = a | b;"}]};
  assert.equal(openSlice(code,"code").content,"const value = a | b;");
});
