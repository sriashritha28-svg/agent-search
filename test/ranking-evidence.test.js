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
