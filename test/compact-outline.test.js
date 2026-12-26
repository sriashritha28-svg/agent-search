import test from "node:test";
import assert from "node:assert/strict";
import { inspectPage, openSlice } from "../src/slices.js";

test("compact outline keeps a late relevant slice and all stable IDs", () => {
  const sections = Array.from({length: 250}, (_, i) => ({ slice_id: `section-${i}`, heading: `General section ${i}`, kind:"section", text:"Background documentation." }));
  sections[242] = { slice_id:"section-242", heading:"Rotation interval", kind:"section", text:"Rotation interval is 45 minutes." };
  const page = { sections };
  const inspected = inspectPage(page,"rotation interval");
  assert.ok(inspected.outline.length <= 36);
  assert.equal(inspected.outline[0].slice_id,"section-242");
  assert.ok(!JSON.stringify(inspected.outline).includes("45 minutes"));
  assert.ok(inspected.warnings.some((warning) => warning.code === "partial" && /limited to \d+ of 250 slices/.test(warning.detail)));
  assert.match(openSlice(page,"section-242").content,/45 minutes/);
  assert.ok(openSlice(page,"section-249"));
});

test("table outline title includes the matching label, but not its value", () => {
  const page = {sections:[{slice_id:"pdf-page-3-part-1",kind:"table",heading:"Financial position",text:"Inventory | 12345 | 9876\nCash | 25000 | 26000"}]};
  const item = inspectPage(page,"inventory amount").outline[0];
  assert.match(item.title,/Inventory/);
  assert.ok(!item.title.includes("12345"));
  assert.match(openSlice(page,item.slice_id).content,/12345/);
});
