import assert from "node:assert/strict";
import test from "node:test";
import { createApp } from "../src/app.js";

test("find, inspect, and open the matching section", async (t) => {
  const base = await listen(createApp(undefined, { apiKey: "" }));
  t.after(base.close);

  const found = await post(base.url, "/find", {
    query: "rotate the refresh token",
    role: "backend",
    freshness: "any",
  });
  assert.equal(found.status, 200);
  assert.ok(found.json.results.length >= 1);
  const top = found.json.results[0];
  assert.equal(top.url, "doc://auth-guide");
  assert.equal(top.title, "Authentication Guide");
  assert.equal(top.date, "2024-03-12");
  assert.equal(typeof top.trust, "number");
  assert.ok(top.trust > 0 && top.trust <= 1);
  assert.ok(top.reasons.length >= 1);

  const inspected = await post(base.url, "/inspect", {
    url: top.url,
    query: "rotate the refresh token",
  });
  assert.equal(inspected.status, 200);
  assert.ok(inspected.json.outline.length >= 3);
  for (const slice of inspected.json.outline) {
    assert.equal(typeof slice.slice_id, "string");
    assert.ok(slice.slice_id.length > 0);
    assert.ok(slice.preview.length <= 140);
    assert.equal(slice.text, undefined);
  }
  assert.ok(inspected.json.warnings.some((warning) => warning.includes("2024-03-12")));
  const tokenRefresh = inspected.json.outline.find((slice) => slice.slice_id === "token-refresh");
  assert.ok(tokenRefresh);
  assert.ok(tokenRefresh.relevance > 0);

  const opened = await post(base.url, "/open", {
    url: top.url,
    slice_id: tokenRefresh.slice_id,
  });
  assert.equal(opened.status, 200);
  assert.equal(opened.json.slice_id, "token-refresh");
  assert.equal(opened.json.heading, "Token refresh");
  assert.equal(opened.json.source_url, top.url);
  assert.match(opened.json.text, /Rotate the refresh token/);
  assert.doesNotMatch(opened.json.text, /Revoke every session/);
  assert.doesNotMatch(opened.json.text, /short-lived access token/);
});

test("freshness recent ranks the newer handbook first", async (t) => {
  const base = await listen(createApp(undefined, { apiKey: "" }));
  t.after(base.close);

  const found = await post(base.url, "/find", {
    query: "handbook",
    role: "backend",
    freshness: "recent",
  });
  assert.equal(found.status, 200);
  assert.equal(found.json.results.length, 2);
  assert.equal(found.json.results[0].url, "doc://cache-guide");
  assert.equal(found.json.results[0].date, "2026-11-02");
  assert.ok(found.json.results[0].trust >= found.json.results[1].trust);
  assert.ok(found.json.results[0].reasons.some((reason) => reason.includes("2026-11-02")));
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
