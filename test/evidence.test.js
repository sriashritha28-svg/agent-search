import { test } from "node:test";
import assert from "node:assert/strict";
import { inspectPage, openSlice } from "../src/slices.js";
import { parseWebPage } from "../src/web-page.js";

test("inspect ranks focused exact heading above a huge parent", () => {
  const page = {
    sections: [
      { slice_id: "overview", heading: "Overview", kind: "section", text: "Connection timeout. " + "General information. ".repeat(400) },
      { slice_id: "timeout", heading: "Connection timeout", kind: "section", text: "Connection timeout defaults to 30 seconds." },
    ],
  };
  const outline = inspectPage(page, "connection timeout").outline;
  assert.equal(outline[0].slice_id, "timeout");
  assert.equal(openSlice(page, outline[0].slice_id).content, "Connection timeout defaults to 30 seconds.");
});

test("late table rows retain complete cells and repeated column headers", () => {
  const rows = Array.from({ length: 200 }, (_, i) => `<tr><td>District ${i}</td><td>${i}.50</td><td>${"explanation ".repeat(7)}</td></tr>`).join("");
  const html = `<html><head><title>District rates</title></head><body><main><h2 id="rates">District rates</h2><table><thead><tr><th>District</th><th>Rate USD</th><th>Notes</th></tr></thead><tbody>${rows}</tbody></table></main></body></html>`;
  const page = parseWebPage("https://example.test/rates", html);
  const outline = inspectPage(page, "District 197").outline;
  const firstTable = outline.find((item) => item.kind === "table");
  const evidence = openSlice(page, firstTable.slice_id);
  assert.match(evidence.content, /District \\| Rate USD \\| Notes/);
  assert.match(evidence.content, /District 197 \\| 197\\.50 \\| explanation/);
  assert.equal(openSlice(parseWebPage("https://example.test/rates", html), firstTable.slice_id).content, evidence.content);
});

test("later prose stays independently addressable", () => {
  const html = `<main><h2 id="long">General notes</h2><p>${"background information ".repeat(600)}</p><p>Unique recovery procedure: restore backup.</p></main>`;
  const page = parseWebPage("https://example.test/notes", html);
  const result = inspectPage(page, "unique recovery procedure").outline[0];
  assert.match(result.slice_id, /^long-part-/);
  assert.match(openSlice(page, result.slice_id).content, /restore backup/);
});
