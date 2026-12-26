import test from "node:test";
import assert from "node:assert/strict";
import { parseWebPage } from "../src/web-page.js";
import { inspectPage, openSlice } from "../src/slices.js";

test("in-page navigation is not ranked as supporting evidence",()=>{
 const html=`<main><h1>Type checking reference</h1><section id="contents"><ul><li><a href="#implementation">Implementation runtime type checking of collection elements</a></li><li><a href="#rejected">Runtime type checking rejected design</a></li></ul></section><h2 id="implementation">Implementation</h2><p>Collection generic aliases do not perform runtime type checking of individual elements. They provide annotation metadata.</p><h2 id="rejected">Rejected alternatives</h2><p>Previous proposals considered runtime element checks, but were rejected.</p></main>`;
 const page=parseWebPage("https://example.test/reference",html);
 const top=inspectPage(page,"Does the generic alias implementation perform runtime type checking of collection elements?").outline[0];
 const result=openSlice(page,top.slice_id);
 assert.match(result.content,/do not perform runtime type checking/);
 assert.ok(!page.sections.some(s=>s.text.includes("Implementation runtime type checking of collection elements")));
});

test("focused claim passage preserves a complete negated statement across PDF line wraps",()=>{
 const filler=Array.from({length:35},(_,i)=>`Section ${i} contains administrative provisions addressing office procedures and document circulation.`).join(" ");
 const claim="The policy does not allow automated transfer of personal\nidentifiers without prior written authorization. A user must provide explicit consent before the transfer occurs.";
 const page={title:"Policy overview",sections:[{slice_id:"policy",heading:"Data policy",kind:"section",text:filler+" "+claim+" "+filler}]};
 const top=inspectPage(page,"Does the policy allow automated transfer of personal identifiers without prior written authorization?").outline[0];
 assert.match(top.slice_id,/^policy~text~/);
 const content=openSlice(page,top.slice_id).content;
 assert.match(content,/does not allow automated transfer of personal\s+identifiers without prior written authorization\./);
 assert.ok(content.length<page.sections[0].text.length/2);
 assert.equal(openSlice(page,"policy~text~999999-1000000"),null);
});

test("a temporal question gets concise obituary evidence with its publication date",()=>{
 const filler=Array.from({length:28},(_,i)=>`Architect Alex Vela designed another project in ${1960+i}. The project involved architectural design and a competition.`).join(" ");
 const html=`<title>Alex Vela dies</title><meta property="article:published_time" content="2020-05-12T12:00:00Z"><main><h1>Architect Alex Vela dies</h1><p>Alex Vela died early today after a brief illness.</p><p>${filler}</p></main>`;
 const page=parseWebPage("https://example.test/obituary",html);
 const top=inspectPage(page,"When did Alex Vela die?").outline[0];
 const opened=openSlice(page,top.slice_id);
 assert.match(top.slice_id,/~text~/);
 assert.match(opened.content,/Alex Vela died early today/);
 assert.equal(opened.date,"2020-05-12");
 assert.ok(top.tokens<100);
});

test("an introductory opening date beats a references section with misleading dates",()=>{
 const html=`<title>Harbor Museum</title><main><p>The Harbor Museum was inaugurated on 21 October 1997. Its architecture features a striking curved roof.</p><h2>Architecture</h2><p>The building was designed by an architect.</p><h2>References</h2><ol><li>Harbor Museum opened in October 1997: a preview retrieved in 2015.</li><li>Harbor Museum opened: review of new exhibits published 2020.</li></ol></main>`;
 const page=parseWebPage("https://example.test/museum",html);
 const top=inspectPage(page,"When was the Harbor Museum opened?").outline[0];
 assert.match(top.slice_id,/^page-lead/);
 assert.match(openSlice(page,top.slice_id).content,/inaugurated on 21 October 1997/);
 assert.ok(page.sections.some(s=>s.heading==="References"));
 assert.equal(openSlice(page,inspectPage(page,"Harbor Museum references").outline[0].slice_id).content.includes("preview"),true);
});

test("claim retrieval focuses on the quoted proposition and the actual decision",()=>{
 const filler=Array.from({length:27},(_,i)=>`The court discusses procedural filing ${i} and administrative history.`).join(" ");
 const page={title:"Fictional court decision",sections:[
  {slice_id:"headnote",heading:"Syllabus",kind:"section",text:"A party argues the permit is legally valid without a signed approval."},
  {slice_id:"holding",heading:"Opinion of the court",kind:"section",text:filler+" We hold that a permit without signed approval is invalid. "+filler}
 ]};
 const query='A brief cites this case for the claim: "The permit is valid without signed approval." Give the exact sentence in the majority opinion.';
 const top=inspectPage(page,query).outline[0];
 assert.match(top.slice_id,/^holding/);
 assert.match(openSlice(page,top.slice_id).content,/We hold that a permit without signed approval is invalid\./);
});
