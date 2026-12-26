import test from "node:test";
import assert from "node:assert/strict";
import { inspectPage, openSlice } from "../src/slices.js";

test("numeric evidence in a statement outranks accounting prose and contents", () => {
  const page = { sections: [
    {slice_id:"toc", kind: "table", heading:"Contents", text:"Note 7 - Property, Plant and Equipment | 52"},
    {slice_id:"statement",kind:"table",heading:"Consolidated statements of financial position", text:"Amounts in millions USD\n2025 | 2024\nProperty, plant and equipment, net | 450 | 420\nTotal assets | 1100 | 1030"},
    {slice_id:"cashflows",kind:"table",heading:"Cash flow",text:"Property, plant and equipment additions | 78 | 64"},
    {slice_id:"note",kind:"section",heading:"Net realizable value",text:"Property, plant and equipment are recorded at cost and depreciated over their useful lives. Net book value is calculated using the accounting policy."},
  ]};
  for (const query of [
    "property plant equipment net",
    "What was net property plant and equipment in 2025 per the consolidated statements of financial position, in millions of dollars?",
    "net property plant and equipment"
  ]) {
    const top = inspectPage(page, query).outline[0];
    assert.equal(top.slice_id, "statement");
    assert.match(openSlice(page, top.slice_id).content, /equipment, net \| 450 \| 420/);
  }
});
