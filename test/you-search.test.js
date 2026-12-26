import assert from "node:assert/strict";
import test from "node:test";
import { createApp } from "../src/app.js";

const TEST_KEY = "test-key";

test("find ranks mocked You.com results without calling the network", async (t) => {
  const recent = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const calls = [];
  const base = await listen(
    createApp(undefined, {
      apiKey: TEST_KEY,
      searchFetch: async (url, init) => {
        calls.push({
          url,
          method: init.method,
          apiKey: init.headers["X-API-Key"],
          body: JSON.parse(init.body),
        });
        return jsonResponse({
          results: {
            web: [
              {
                url: "https://csrc.nist.gov/pubs/old",
                title: "Quantum lattice standard",
                description: "Older quantum lattice note",
                snippets: ["quantum lattice"],
                page_age: "2015-06-01T00:00:00",
              },
              {
                url: "http://blog.example.com/new",
                title: "Quantum lattice notes",
                description: "Newer quantum lattice note",
                snippets: ["quantum lattice"],
                page_age: `${recent}T03:04:05`,
              },
              {
                url: "https://example.com/rumor",
                title: "Quantum lattice rumor",
                description: "Undated quantum lattice note",
                snippets: ["quantum lattice"],
              },
              {
                url: "javascript:alert(1)",
                title: "Quantum lattice script",
                snippets: ["quantum lattice"],
              },
            ],
          },
        });
      },
    }),
  );
  t.after(base.close);

  const recentResults = await post(base.url, "/find", {
    query: "quantum lattice",
    role: "backend",
    freshness: "recent",
  });
  assert.equal(recentResults.status, 200);
  assert.deepEqual(
    recentResults.json.results.map((result) => result.url),
    ["http://blog.example.com/new", "https://csrc.nist.gov/pubs/old", "https://example.com/rumor"],
  );
  const newest = recentResults.json.results[0];
  assert.equal(newest.date, recent);
  assert.equal(typeof newest.trust, "number");
  assert.equal(newest.reasons.length, 3);
  const undated = recentResults.json.results[2];
  assert.equal(undated.date, undefined);
  assert.equal(JSON.stringify(recentResults.json).includes(TEST_KEY), false);

  const stableResults = await post(base.url, "/find", {
    query: "quantum lattice",
    role: "backend",
    freshness: "stable",
  });
  assert.equal(stableResults.json.results[0].url, "https://csrc.nist.gov/pubs/old");
  assert.equal(stableResults.json.results[0].date, "2015-06-01");

  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.url, "https://ydc-index.io/v1/search");
    assert.equal(call.method, "POST");
    assert.equal(call.apiKey, TEST_KEY);
    assert.equal(call.body.query, "quantum lattice");
    assert.equal(call.body.count, 10);
  }
});

test("find reports You.com failures and reads the key from the environment", async (t) => {
  const previous = process.env.YDC_API_KEY;
  process.env.YDC_API_KEY = "env-test-key";
  t.after(() => {
    if (previous === undefined) delete process.env.YDC_API_KEY;
    else process.env.YDC_API_KEY = previous;
  });

  let seenKey = "";
  const unauthorized = await listen(
    createApp(undefined, {
      searchFetch: async (_url, init) => {
        seenKey = init.headers["X-API-Key"];
        return { ok: false, status: 401, body: { cancel() {} } };
      },
    }),
  );
  t.after(unauthorized.close);
  const rejected = await post(unauthorized.url, "/find", {
    query: "quantum lattice",
    role: "backend",
    freshness: "any",
  });
  assert.equal(rejected.status, 502);
  assert.equal(rejected.json.error, "web search rejected the API key");
  assert.equal(seenKey, "env-test-key");
  assert.equal(JSON.stringify(rejected.json).includes("env-test-key"), false);

  const timedOut = await listen(
    createApp(undefined, {
      apiKey: TEST_KEY,
      fetchTimeoutMs: 40,
      searchFetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () => {
            const error = new Error("timed out");
            error.name = "TimeoutError";
            reject(error);
          });
        }),
    }),
  );
  t.after(timedOut.close);
  const timeout = await post(timedOut.url, "/find", {
    query: "quantum lattice",
    role: "backend",
    freshness: "any",
  });
  assert.equal(timeout.status, 504);
  assert.equal(timeout.json.error, "web search timed out");

  const broken = await listen(
    createApp(undefined, {
      apiKey: TEST_KEY,
      searchFetch: async () => jsonResponse({ results: {} }),
    }),
  );
  t.after(broken.close);
  const invalid = await post(broken.url, "/find", {
    query: "quantum lattice",
    role: "backend",
    freshness: "any",
  });
  assert.equal(invalid.status, 502);
  assert.equal(invalid.json.error, "web search returned no results list");
});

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
