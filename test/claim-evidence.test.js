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
