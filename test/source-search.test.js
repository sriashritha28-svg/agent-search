import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { createApp } from "../src/app.js";

test("find uses source.search_url JSON endpoint, preserves params, resolves/dedupes URLs, and skips You.com", async (t) => {
  const seenRequests = [];
  let youCalls = 0;
  const searchSite = await startServer((req, res) => {
    seenRequests.push({ url: req.url, cookie: req.headers.cookie || null });
    const parsed = new URL(req.url, "http://127.0.0.1");
    res.writeHead(200, { "content-type": "application/json" });
    if (parsed.searchParams.get("query") === "no-match-anywhere") {
      res.end(JSON.stringify({ results: [] }));
      return;
    }
    res.end(
      JSON.stringify({
        items: [
          {
            url: "/docs/tokens#top",
            title: "Token rotation guide",
            date: "2026-10-01",
          },
          {
            url: "/docs/tokens",
            title: "Token rotation guide",
            snippet: "Rotate refresh tokens and audit API credentials.",
            date: "2026-10-01",
          },
          {
            url: "/docs/ui-tokens",
            title: "UI design tokens",
            snippet: "Frontend CSS variables for browser components.",
            date: "2026-10-02",
          },
          {
            url: "javascript:alert(1)",
            title: "Bad link",
          },
        ],
      }),
    );
  });
  const app = await listen(
    createApp(undefined, {
      apiKey: "should-not-be-used",
      searchFetch: async (url, init) => {
        if (String(url).includes("ydc-index.io")) {
          youCalls += 1;
          throw new Error("You.com must not be called when source.search_url is provided");
        }
        return fetch(url, init);
      },
    }),
  );
  t.after(async () => {
    await app.close();
    await searchSite.close();
  });

  const found = await post(app.url, "/find", {
    query: "tokens",
    role: "security",
    freshness: null,
    source: {
      search_url: `${searchSite.url}/api/search?scope=internal&lang=en&query=placeholder`,
      cookie: "session=local-fixture-cookie",
    },
  });
  assert.equal(found.status, 200);
  assert.equal(youCalls, 0);
  assert.equal(seenRequests.length, 1);
  assert.equal(seenRequests[0].cookie, "session=local-fixture-cookie");
  const calledUrl = new URL(seenRequests[0].url, searchSite.url);
  assert.equal(calledUrl.pathname, "/api/search");
  assert.equal(calledUrl.searchParams.get("scope"), "internal");
  assert.equal(calledUrl.searchParams.get("lang"), "en");
  assert.equal(calledUrl.searchParams.get("query"), "tokens");

  assert.equal(found.json.results.length, 2);
  assert.equal(found.json.results[0].url, `${searchSite.url}/docs/tokens`);
  assert.equal(found.json.results[0].date, "2026-10-01");
  assert.equal(found.json.results[0].title, "Token rotation guide");
  assert.equal(JSON.stringify(found.json).includes("local-fixture-cookie"), false);

  const empty = await post(app.url, "/find", {
    query: "no-match-anywhere",
    role: null,
    freshness: null,
    source: {
      search_url: `${searchSite.url}/api/search?scope=internal&query=`,
    },
  });
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.json, { results: [] });
});

test("find discovers HTML search form, preserves hidden params, and parses HTML results", async (t) => {
  const requests = [];
  const site = await startServer((req, res) => {
    requests.push({ method: req.method, url: req.url });
    const parsed = new URL(req.url, "http://127.0.0.1");
    if (parsed.pathname === "/search") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!DOCTYPE html><html><body>
        <form action="/results" method="get">
          <input type="hidden" name="site" value="kb">
          <input type="search" name="qterm">
          <button type="submit">Go</button>
        </form>
      </body></html>`);
      return;
    }
    if (parsed.pathname === "/results") {
      const q = parsed.searchParams.get("qterm");
      const kb = parsed.searchParams.get("site");
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      if (q === "empty") {
        res.end(`<!DOCTYPE html><html><body><nav><a href="/home">Home</a></nav><main><p>No matches</p></main></body></html>`);
        return;
      }
      res.end(`<!DOCTYPE html><html><body>
        <nav><a href="/nav">Navigation Link</a></nav>
        <main>
          <article class="result">
            <h2><a href="/docs/rate-limit">Rate limit ${kb} guide</a></h2>
            <p class="snippet">Backend API throttling details for ${q}.</p>
            <time datetime="2026-09-15T12:00:00Z">September 15, 2026</time>
          </article>
          <article class="result">
            <h2><a href="/docs/rate-limit#dup">Duplicate link</a></h2>
          </article>
          <article class="result">
            <h2><a href="/docs/rate-limit-security">Rate limit security audit</a></h2>
            <p class="snippet">Security authentication and vulnerability mitigation for ${q}.</p>
            <span class="date">2026-09-10</span>
          </article>
          <a rel="next" href="/results?page=2">2</a>
        </main>
        <footer><a href="/privacy">Privacy</a></footer>
      </body></html>`);
      return;
    }
    res.writeHead(404);
    res.end("missing");
  });
  const app = await listen(createApp(undefined, { apiKey: "" }));
  t.after(async () => {
    await app.close();
    await site.close();
  });

  const found = await post(app.url, "/find", {
    query: "quota",
    role: "security",
    freshness: null,
    source: { search_url: `${site.url}/search` },
  });
  assert.equal(found.status, 200);
  assert.equal(requests.length, 2);
  const submitted = new URL(requests[1].url, site.url);
  assert.equal(submitted.pathname, "/results");
  assert.equal(submitted.searchParams.get("site"), "kb");
  assert.equal(submitted.searchParams.get("qterm"), "quota");
  assert.equal(found.json.results.length, 2);
  assert.equal(found.json.results[0].url, `${site.url}/docs/rate-limit-security`);
  assert.equal(found.json.results[0].date, "2026-09-10");
  assert.equal(found.json.results[1].url, `${site.url}/docs/rate-limit`);
  assert.equal(found.json.results[1].date, "2026-09-15");

  const empty = await post(app.url, "/find", {
    query: "empty",
    role: null,
    freshness: null,
    source: { search_url: `${site.url}/search` },
  });
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.json, { results: [] });
});

test("find scopes cookies strictly to source origin and blocks cross-origin credential redirects", async (t) => {
  let otherOriginHit = false;
  const otherSite = await startServer((_req, res) => {
    otherOriginHit = true;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ results: [{ url: "https://evil.example/leak", title: "Leak" }] }));
  });
  const sourceSite = await startServer((req, res) => {
    if (req.url.startsWith("/redirect")) {
      res.writeHead(302, { location: `${otherSite.url}/steal` });
      res.end();
      return;
    }
    res.writeHead(401, { "content-type": "text/plain" });
    res.end("unauthorized");
  });
  const app = await listen(createApp(undefined, { apiKey: "" }));
  t.after(async () => {
    await app.close();
    await sourceSite.close();
    await otherSite.close();
  });

  const redirectRes = await post(app.url, "/find", {
    query: "secret docs",
    role: null,
    freshness: null,
    source: {
      search_url: `${sourceSite.url}/redirect?q=test`,
      cookie: "auth=secret-cookie-value",
    },
  });
  assert.equal(redirectRes.status, 502);
  assert.equal(redirectRes.json.error.code, "blocked");
  assert.equal(otherOriginHit, false);
  assert.equal(JSON.stringify(redirectRes.json).includes("secret-cookie-value"), false);

  const denied = await post(app.url, "/find", {
    query: "secret docs",
    role: null,
    freshness: null,
    source: {
      search_url: `${sourceSite.url}/private?q=test`,
      cookie: "auth=secret-cookie-value",
    },
  });
  assert.equal(denied.status, 502);
  assert.equal(denied.json.error.code, "blocked");
  assert.equal(JSON.stringify(denied.json).includes("secret-cookie-value"), false);

  const embeddedCreds = await post(app.url, "/find", {
    query: "docs",
    role: null,
    freshness: null,
    source: { search_url: "https://user:pass@example.com/search?q=docs" },
  });
  assert.equal(embeddedCreds.status, 400);
  assert.equal(embeddedCreds.json.error.code, "blocked");
  assert.equal(JSON.stringify(embeddedCreds.json).includes("pass"), false);

  const badCookie = await post(app.url, "/find", {
    query: "docs",
    role: null,
    freshness: null,
    source: { search_url: `${sourceSite.url}/search`, cookie: "a=1\r\nX-Evil: 2" },
  });
  assert.equal(badCookie.status, 400);
  assert.equal(badCookie.json.error.code, "unsupported");
});

test("public-web search adapts query and ranking by role while preserving exact entities and dates", async (t) => {
  const seenQueries = [];
  const exactQuery = 'RFC 9110 "If-Match" 2022-06-01';
  const app = await listen(
    createApp(undefined, {
      apiKey: "mock-key",
      searchFetch: async (_url, init) => {
        const body = JSON.parse(init.body);
        seenQueries.push(body.query);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            results: {
              web: [
                {
                  url: "https://example.com/http-backend",
                  title: 'RFC 9110 "If-Match" 2022-06-01 server endpoint',
                  description: "Backend API server database architecture handling If-Match",
                  page_age: "2025-05-01T00:00:00",
                },
                {
                  url: "https://example.com/http-security",
                  title: 'RFC 9110 "If-Match" 2022-06-01 audit',
                  description: "Security vulnerability authentication compliance threat model",
                  page_age: "2025-05-01T00:00:00",
                },
                {
                  url: "https://example.com/http-frontend",
                  title: 'RFC 9110 "If-Match" 2022-06-01 browser',
                  description: "Frontend UI browser rendering component handling If-Match",
                  page_age: "2025-05-01T00:00:00",
                },
              ],
            },
          }),
        };
      },
    }),
  );
  t.after(app.close);

  const security = await post(app.url, "/find", {
    query: exactQuery,
    role: "security",
    freshness: null,
  });
  const frontend = await post(app.url, "/find", {
    query: exactQuery,
    role: "frontend",
    freshness: null,
  });
  const backend = await post(app.url, "/find", {
    query: exactQuery,
    role: "backend",
    freshness: null,
  });
  const neutral = await post(app.url, "/find", {
    query: exactQuery,
    role: null,
    freshness: null,
  });

  assert.equal(security.json.results[0].url, "https://example.com/http-security");
  assert.equal(frontend.json.results[0].url, "https://example.com/http-frontend");
  assert.equal(backend.json.results[0].url, "https://example.com/http-backend");
  assert.equal(neutral.status, 200);

  for (const querySent of seenQueries) {
    assert.ok(querySent.startsWith(exactQuery));
    assert.ok(querySent.includes('"If-Match"'));
    assert.ok(querySent.includes("2022-06-01"));
    assert.ok(querySent.includes("RFC 9110"));
  }
  assert.match(seenQueries[0], /security/i);
  assert.match(seenQueries[1], /frontend/i);
  assert.match(seenQueries[2], /backend/i);
  assert.equal(seenQueries[3], exactQuery);
});

function startServer(handler) {
  const sockets = new Set();
  const server = http.createServer(handler);
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  return new Promise((resolve, reject) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise((done, fail) => {
            for (const socket of sockets) socket.destroy();
            server.close((error) => (error ? fail(error) : done()));
          }),
      });
    });
    server.once("error", reject);
  });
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
