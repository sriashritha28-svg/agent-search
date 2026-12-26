import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { createApp } from "../src/app.js";

const FIXTURE = `<!DOCTYPE html>
<html>
  <head>
    <title>Widget API</title>
    <script>window.secretToken = "super-secret-marker";</script>
  </head>
  <body>
    <nav><a href="/elsewhere">Navigation billing invoices</a></nav>
    <main>
      <h1>Widget API</h1>
      <p>Intro paragraph about widgets.</p>
      <h2 id="install">Install</h2>
      <p>Add the widget package before calling setup.</p>
      <pre><code>npm install widget-kit</code></pre>
      <h2 id="limits">Limits</h2>
      <table>
        <tr><th>Plan</th><th>Calls</th></tr>
        <tr><td>Free</td><td>100</td></tr>
      </table>
      <p>Details about billing invoices stay in this section.</p>
    </main>
  </body>
</html>`;

test("inspect and open a local webpage fixture", async (t) => {
  const fixture = await startFixture();
  const app = await listen(createApp(undefined, { apiKey: "", fetchTimeoutMs: 400 }));
  t.after(async () => {
    await app.close();
    await fixture.close();
  });

  const pageUrl = `${fixture.url}/guide`;
  const inspected = await post(app.url, "/inspect", { url: pageUrl, query: "widget package" });
  assert.equal(inspected.status, 200);
  assert.deepEqual(Object.keys(inspected.json).sort(), ["outline", "warnings"]);
  assert.ok(
    inspected.json.warnings.some((warning) => warning.code === "injection" && /untrusted/i.test(warning.detail)),
  );
  assert.equal(JSON.stringify(inspected.json).includes("super-secret-marker"), false);
  assert.equal(JSON.stringify(inspected.json).includes("Add the widget package"), false);

  const again = await post(app.url, "/inspect", { url: pageUrl, query: "widget package" });
  assert.deepEqual(
    again.json.outline.map((slice) => slice.slice_id),
    inspected.json.outline.map((slice) => slice.slice_id),
  );

  for (const slice of inspected.json.outline) {
    assert.deepEqual(Object.keys(slice).sort(), ["kind", "slice_id", "title", "tokens"]);
    assert.equal(typeof slice.slice_id, "string");
    assert.ok(["section", "table", "chart"].includes(slice.kind));
    assert.ok(Number.isInteger(slice.tokens) && slice.tokens >= 0);
  }

  const install = inspected.json.outline.find((slice) => slice.slice_id === "install");
  const code = inspected.json.outline.find((slice) => slice.slice_id === "install-code");
  const table = inspected.json.outline.find((slice) => slice.kind === "table");
  assert.ok(install);
  assert.equal(inspected.json.outline[0].slice_id, "install");
  assert.equal(code.kind, "section");
  assert.equal(table.slice_id, "limits-table");

  const opened = await post(app.url, "/open", { url: pageUrl, slice_id: install.slice_id });
  assert.equal(opened.status, 200);
  assert.deepEqual(Object.keys(opened.json).sort(), ["content", "date", "kind", "slice_id", "warnings"]);
  assert.equal(opened.json.slice_id, "install");
  assert.equal(opened.json.kind, "section");
  assert.equal(opened.json.date, null);
  assert.match(opened.json.content, /widget package/);
  assert.match(opened.json.content, /npm install widget-kit/);
  assert.doesNotMatch(opened.json.content, /billing invoices/);
  assert.doesNotMatch(opened.json.content, /super-secret-marker/);

  const openedCode = await post(app.url, "/open", { url: pageUrl, slice_id: code.slice_id });
  assert.equal(openedCode.json.kind, "section");
  assert.match(openedCode.json.content, /npm install widget-kit/);
  assert.doesNotMatch(openedCode.json.content, /widget package/);
  assert.doesNotMatch(openedCode.json.content, /billing invoices/);

  const openedTable = await post(app.url, "/open", { url: pageUrl, slice_id: table.slice_id });
  assert.equal(openedTable.json.kind, "table");
  assert.match(openedTable.json.content, /Plan \| Calls/);
  assert.match(openedTable.json.content, /Free \| 100/);
  assert.doesNotMatch(openedTable.json.content, /npm install widget-kit/);

  const missingSlice = await post(app.url, "/open", { url: pageUrl, slice_id: "does-not-exist" });
  assert.equal(missingSlice.status, 404);
  assert.deepEqual(missingSlice.json, { error: { code: "not_found", message: "slice_id not found" } });
});

test("webpage failures stay explicit", async (t) => {
  const fixture = await startFixture();
  const closed = await listen(http.createServer());
  await closed.close();
  const app = await listen(createApp(undefined, { apiKey: "", fetchTimeoutMs: 300 }));
  t.after(async () => {
    await app.close();
    await fixture.close();
  });

  const timedOut = await post(app.url, "/inspect", { url: `${fixture.url}/slow`, query: "install" });
  assert.equal(timedOut.status, 504);
  assert.equal(timedOut.json.error.code, "internal");
  assert.match(timedOut.json.error.message, /timed out/i);

  const unavailable = await post(app.url, "/open", {
    url: `${closed.url}/guide`,
    slice_id: "install",
  });
  assert.equal(unavailable.status, 502);
  assert.equal(unavailable.json.error.code, "internal");
  assert.match(unavailable.json.error.message, /unavailable/i);

  const missingPage = await post(app.url, "/inspect", { url: `${fixture.url}/missing`, query: "install" });
  assert.equal(missingPage.status, 502);
  assert.equal(missingPage.json.error.code, "not_found");
  assert.match(missingPage.json.error.message, /returned 404/);

  const notHtml = await post(app.url, "/inspect", { url: `${fixture.url}/plain`, query: "install" });
  assert.equal(notHtml.status, 415);
  assert.equal(notHtml.json.error.code, "unsupported");
  assert.match(notHtml.json.error.message, /not HTML/);

  const tooLarge = await post(app.url, "/inspect", { url: `${fixture.url}/too-large`, query: "install" });
  assert.equal(tooLarge.status, 413);
  assert.equal(tooLarge.json.error.code, "unsupported");
  assert.equal(tooLarge.json.error.message, "page exceeded size limit");
});

test("inspect and open a large documentation page fixture", async (t) => {
  const fixture = await startFixture();
  const app = await listen(createApp(undefined, { apiKey: "", fetchTimeoutMs: 2000 }));
  t.after(async () => {
    await app.close();
    await fixture.close();
  });

  const pageUrl = `${fixture.url}/large`;
  const inspected = await post(app.url, "/inspect", {
    url: pageUrl,
    query: "quantum needle rotation",
  });
  assert.equal(inspected.status, 200);
  assert.deepEqual(Object.keys(inspected.json).sort(), ["outline", "warnings"]);
  assert.ok(inspected.json.outline.length <= 36);
  assert.equal(inspected.json.outline[0].slice_id, "section-235");
  assert.ok(Buffer.byteLength(JSON.stringify(inspected.json), "utf8") <= 64 * 1024);
  assert.ok(
    inspected.json.warnings.some(
      (warning) => warning.code === "partial" && /limited to [0-9]+ of [0-9]+ slices/i.test(warning.detail),
    ),
  );

  for (const slice of inspected.json.outline) {
    assert.deepEqual(Object.keys(slice).sort(), ["kind", "slice_id", "title", "tokens"]);
    assert.ok(slice.slice_id.length >= 1 && slice.slice_id.length <= 200);
    assert.ok(["section", "table", "chart"].includes(slice.kind));
    assert.ok(Number.isInteger(slice.tokens) && slice.tokens >= 0);
  }

  const again = await post(app.url, "/inspect", {
    url: pageUrl,
    query: "quantum needle rotation",
  });
  assert.deepEqual(
    again.json.outline.map((slice) => slice.slice_id),
    inspected.json.outline.map((slice) => slice.slice_id),
  );

  const opened = await post(app.url, "/open", { url: pageUrl, slice_id: "section-235" });
  assert.equal(opened.status, 200);
  assert.equal(opened.json.slice_id, "section-235");
  assert.equal(opened.json.kind, "section");
  assert.equal(opened.json.date, null);
  assert.match(opened.json.content, /quantum needle rotation/i);
  assert.doesNotMatch(opened.json.content, /Boilerplate documentation entry 1\./);
});

const LARGE_FILLER = "Boilerplate documentation text for reference coverage. ".repeat(110);
const LARGE_FIXTURE = (() => {
  const sections = [];
  for (let i = 1; i <= 240; i += 1) {
    const body =
      i === 235
        ? `Special guidance for quantum needle rotation in production. ${LARGE_FILLER}`
        : `Boilerplate documentation entry ${i}. ${LARGE_FILLER}`;
    sections.push(`<h2 id="section-${i}">Section ${i}</h2><p>${body}</p>`);
  }
  return `<!DOCTYPE html><html><head><title>Large Docs</title></head><body><main><h1>Large Docs</h1>${sections.join("")}</main></body></html>`;
})();

function startFixture() {
  const sockets = new Set();
  const server = http.createServer((req, res) => {
    if (req.url === "/slow") return;
    if (req.url === "/missing") {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("missing");
      return;
    }
    if (req.url === "/plain") {
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
      res.end("not a page");
      return;
    }
    if (req.url === "/large") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(LARGE_FIXTURE);
      return;
    }
    if (req.url === "/too-large") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      const chunk = Buffer.alloc(1024 * 1024, "a");
      let sent = 0;
      res.write("<!DOCTYPE html><html><body>");
      const sendNext = () => {
        while (sent < 9 && !res.destroyed) {
          sent += 1;
          if (!res.write(chunk)) {
            res.once("drain", sendNext);
            return;
          }
        }
        if (!res.destroyed) res.end("</body></html>");
      };
      sendNext();
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(FIXTURE);
  });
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

async function listen(serverOrApp) {
  const server = serverOrApp.listen ? serverOrApp.listen(0, "127.0.0.1") : null;
  const listening = server ?? serverOrApp;
  if (!server) {
    await new Promise((resolve, reject) => {
      listening.listen(0, "127.0.0.1", resolve);
      listening.once("error", reject);
    });
  } else {
    await new Promise((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
  }
  const address = (server ?? listening).address();
  const active = server ?? listening;
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise((resolve, reject) => {
        active.close((error) => (error ? reject(error) : resolve()));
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


