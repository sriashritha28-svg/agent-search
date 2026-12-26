import assert from "node:assert/strict";
import test from "node:test";
import { createApp } from "../src/app.js";

const WARNING_CODES = new Set(["login_required", "not_found", "outdated", "injection", "partial", "other"]);
const ERROR_CODES = new Set(["unsupported", "blocked", "not_found", "internal"]);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

test("find enforces agent-search/1 input validation and output shape", async (t) => {
  const base = await listen(createApp(undefined, { apiKey: "" }));
  t.after(base.close);

  const valid = await post(base.url, "/find", {
    query: "refresh token",
    role: null,
    freshness: null,
    contract: "agent-search/1",
  });
  assert.equal(valid.status, 200);
  assert.deepEqual(Object.keys(valid.json), ["results"]);
  assert.ok(valid.json.results.length >= 1 && valid.json.results.length <= 10);
  assert.ok(Buffer.byteLength(JSON.stringify(valid.json), "utf8") <= 64 * 1024);
  for (const item of valid.json.results) {
    assert.deepEqual(Object.keys(item).sort(), ["date", "title", "trust", "url", "why"]);
    assert.equal(typeof item.url, "string");
    assert.equal(typeof item.title, "string");
    assert.ok(item.date === null || DATE_RE.test(item.date));
    assert.ok(typeof item.trust === "number" && item.trust >= 0 && item.trust <= 1);
    assert.ok(typeof item.why === "string" && item.why.length <= 300);
  }

  const invalidBodies = [
    { query: "", role: null, freshness: null },
    { query: "tokens", role: 123, freshness: null },
    { query: "tokens", role: "", freshness: null },
    { query: "tokens", role: null, freshness: "recent" },
    { query: "tokens", role: null, freshness: { max_age_days: 0 } },
    { query: "tokens", role: null, freshness: { max_age_days: -10 } },
    { query: "tokens", role: null, freshness: { max_age_days: 2.5 } },
    { query: "tokens", role: null, freshness: { max_age_days: "30" } },
    { query: "tokens", role: null, freshness: {} },
    { query: "tokens", role: null, freshness: null, contract: "agent-search/2" },
  ];
  for (const body of invalidBodies) {
    const res = await post(base.url, "/find", body);
    assert.equal(res.status, 400);
    assertContractError(res.json, "unsupported");
  }

  const malformed = await fetch(`${base.url}/find`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{not-json",
  });
  assert.equal(malformed.status, 400);
  assertContractError(await malformed.json(), "unsupported");
});

test("find prefers undated authoritative docs for official-doc queries and caps at 10 results", async (t) => {
  const recent = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const base = await listen(
    createApp(undefined, {
      apiKey: "mock-key",
      searchFetch: async () =>
        jsonResponse({
          results: {
            web: [
              {
                url: "https://blog.example.com/fs-tips",
                title: "Official Node.js fs documentation tips",
                description: "Blog notes on official Node.js fs documentation",
                page_age: `${recent}T00:00:00`,
              },
              {
                url: "https://nodejs.org/api/fs.html",
                title: "File system | Node.js documentation",
                description: "Official Node.js fs documentation reference",
              },
              ...Array.from({ length: 12 }, (_, index) => ({
                url: `https://example.com/item-${index}`,
                title: `Node.js fs documentation item ${index}`,
                page_age: `${recent}T00:00:00`,
              })),
            ],
          },
        }),
    }),
  );
  t.after(base.close);

  const res = await post(base.url, "/find", {
    query: "official nodejs fs documentation",
    role: null,
    freshness: { max_age_days: 30 },
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.results.length, 10);
  assert.equal(res.json.results[0].url, "https://nodejs.org/api/fs.html");
  assert.equal(res.json.results[0].date, null);
  assert.ok(res.json.results[0].trust > res.json.results[1].trust);
});

test("inspect and open enforce warning enums, kind mapping, and JSON size caps", async (t) => {
  const longWarning = `Long detail ${"x".repeat(400)}`;
  const manySections = Array.from({ length: 200 }, (_, index) => ({
    slice_id: `id-${index}-${"s".repeat(190)}`.slice(0, 200),
    heading: `Title ${index} ${"t".repeat(190)}`.slice(0, 200),
    kind: index === 0 ? "code" : index === 1 ? "table" : index === 2 ? "chart" : "section",
    text: index === 0 ? "alpha".repeat(80_000) : "sample section text",
  }));
  const pages = [
    {
      url: "doc://caps",
      title: "Caps Test",
      date: "not-a-date",
      roles: [],
      warnings: [longWarning],
      sections: manySections,
    },
  ];
  const base = await listen(createApp(pages, { apiKey: "" }));
  t.after(base.close);

  const inspected = await post(base.url, "/inspect", {
    url: "doc://caps",
    query: "alpha",
  });
  assert.equal(inspected.status, 200);
  assert.deepEqual(Object.keys(inspected.json).sort(), ["outline", "warnings"]);
  assert.ok(Buffer.byteLength(JSON.stringify(inspected.json), "utf8") <= 64 * 1024);
  assert.ok(inspected.json.outline.length > 0 && inspected.json.outline.length <= 200);
  assert.equal(inspected.json.outline[0].kind, "section");
  for (const entry of inspected.json.outline) {
    assert.deepEqual(Object.keys(entry).sort(), ["kind", "slice_id", "title", "tokens"]);
    assert.ok(entry.slice_id.length >= 1 && entry.slice_id.length <= 200);
    assert.ok(["section", "table", "chart"].includes(entry.kind));
    assert.ok(Number.isInteger(entry.tokens) && entry.tokens >= 0);
  }
  assertWarnings(inspected.json.warnings);
  assert.ok(inspected.json.warnings.some((warning) => warning.code === "partial"));

  const opened = await post(base.url, "/open", {
    url: "doc://caps",
    slice_id: manySections[0].slice_id,
  });
  assert.equal(opened.status, 200);
  assert.deepEqual(Object.keys(opened.json).sort(), ["content", "date", "kind", "slice_id", "warnings"]);
  assert.equal(opened.json.kind, "section");
  assert.equal(opened.json.date, null);
  assert.ok(Buffer.byteLength(JSON.stringify(opened.json), "utf8") <= 256 * 1024);
  assert.ok(opened.json.content.length < manySections[0].text.length);
  assertWarnings(opened.json.warnings);
  assert.ok(opened.json.warnings.some((warning) => warning.code === "partial"));

  const openedTable = await post(base.url, "/open", {
    url: "doc://caps",
    slice_id: manySections[1].slice_id,
  });
  assert.equal(openedTable.json.kind, "table");

  const openedChart = await post(base.url, "/open", {
    url: "doc://caps",
    slice_id: manySections[2].slice_id,
  });
  assert.equal(openedChart.json.kind, "chart");

  const missingDoc = await post(base.url, "/inspect", { url: "doc://missing", query: "alpha" });
  assert.equal(missingDoc.status, 404);
  assertContractError(missingDoc.json, "not_found");
});

function assertWarnings(warnings) {
  assert.ok(Array.isArray(warnings));
  for (const warning of warnings) {
    assert.deepEqual(Object.keys(warning).sort(), ["code", "detail"]);
    assert.ok(WARNING_CODES.has(warning.code));
    assert.equal(typeof warning.detail, "string");
    assert.ok(warning.detail.length <= 300);
  }
}

function assertContractError(body, expectedCode) {
  assert.deepEqual(Object.keys(body), ["error"]);
  assert.deepEqual(Object.keys(body.error).sort(), ["code", "message"]);
  assert.ok(ERROR_CODES.has(body.error.code));
  if (expectedCode) assert.equal(body.error.code, expectedCode);
  assert.equal(typeof body.error.message, "string");
  assert.ok(body.error.message.length > 0);
}

function jsonResponse(payload) {
  return {
    ok: true,
    status: 200,
    json: async () => payload,
  };
}

async function listen(app) {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

async function post(base, path, body) {
  const response = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: response.status, json: await response.json() };
}
