import assert from "node:assert/strict";
import test from "node:test";
import { createApp } from "../src/app.js";

test("find, inspect, and open the matching section", async (t) => {
  const base = await listen(createApp(undefined, { apiKey: "" }));
  t.after(base.close);

  const found = await post(base.url, "/find", {
    query: "rotate the refresh token",
    role: "backend",
    freshness: null,
  });
  assert.equal(found.status, 200);
  assert.ok(found.json.results.length >= 1);
  const top = found.json.results[0];
  assert.deepEqual(Object.keys(top).sort(), ["date", "title", "trust", "url", "why"]);
  assert.equal(top.url, "doc://auth-guide");
  assert.equal(top.title, "Authentication Guide");
  assert.equal(top.date, "2024-03-12");
  assert.equal(typeof top.trust, "number");
  assert.ok(top.trust > 0 && top.trust <= 1);
  assert.equal(typeof top.why, "string");
  assert.ok(top.why.length > 0 && top.why.length <= 300);

  const inspected = await post(base.url, "/inspect", {
    url: top.url,
    query: "rotate the refresh token",
  });
  assert.equal(inspected.status, 200);
  assert.deepEqual(Object.keys(inspected.json).sort(), ["outline", "warnings"]);
  assert.ok(inspected.json.outline.length >= 3);
  for (const slice of inspected.json.outline) {
    assert.deepEqual(Object.keys(slice).sort(), ["kind", "slice_id", "title", "tokens"]);
    assert.equal(typeof slice.slice_id, "string");
    assert.ok(slice.slice_id.length >= 1 && slice.slice_id.length <= 200);
    assert.ok(["section", "table", "chart"].includes(slice.kind));
    assert.equal(typeof slice.title, "string");
    assert.ok(Number.isInteger(slice.tokens) && slice.tokens >= 0);
  }
  assert.equal(inspected.json.outline[0].slice_id, "token-refresh");
  assert.ok(
    inspected.json.warnings.some((warning) => warning.code === "outdated" && warning.detail.includes("2024-03-12")),
  );

  const opened = await post(base.url, "/open", {
    url: top.url,
    slice_id: "token-refresh",
  });
  assert.equal(opened.status, 200);
  assert.deepEqual(Object.keys(opened.json).sort(), ["content", "date", "kind", "slice_id", "warnings"]);
  assert.equal(opened.json.slice_id, "token-refresh");
  assert.equal(opened.json.kind, "section");
  assert.equal(opened.json.date, "2024-03-12");
  assert.match(opened.json.content, /Rotate the refresh token/);
  assert.doesNotMatch(opened.json.content, /Revoke every session/);
  assert.doesNotMatch(opened.json.content, /short-lived access token/);
});

test("freshness max_age_days ranks the newer handbook first", async (t) => {
  const base = await listen(createApp(undefined, { apiKey: "" }));
  t.after(base.close);

  const found = await post(base.url, "/find", {
    query: "handbook",
    role: "backend",
    freshness: { max_age_days: 90 },
  });
  assert.equal(found.status, 200);
  assert.equal(found.json.results.length, 2);
  assert.equal(found.json.results[0].url, "doc://cache-guide");
  assert.equal(found.json.results[0].date, "2026-11-02");
  assert.ok(found.json.results[0].trust >= found.json.results[1].trust);
  assert.ok(found.json.results[0].why.includes("2026-11-02"));
});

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
