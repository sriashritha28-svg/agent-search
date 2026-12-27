import test from "node:test";
import assert from "node:assert/strict";
import { parseWebPage } from "../src/web-page.js";

const html = "<main><p>Report dated 2023.</p><table><tr><th>Metric</th><th>2023</th></tr><tr><td>Assets</td><td>123</td></tr></table><h2>Notes</h2><p>Later notes.</p></main>";
const page = parseWebPage("https://example.com/report", html);
test("retains prose before the first heading", () => assert.ok(page.sections.some((section) => section.text.includes("Report dated 2023."))));
test("retains a table before the first heading", () => assert.ok(page.sections.some((section) => section.text.includes("Assets") && section.text.includes("123"))));