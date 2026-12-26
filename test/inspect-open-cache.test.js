import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { createApp } from "../src/app.js";

test("inspect then open uses one fetched HTML snapshot, but inspect refreshes", async (t) => {
  let fetches = 0;
  const fixture = createServer((_req, res) => {
    fetches++;
    res.setHeader("content-type", "text/html");
    res.end("<html><head><title>Test</title></head><body><h2 id='policy'>Policy</h2><p>Policy deadline: June 1.</p></body></html>");
  });
  fixture.listen(0, "127.0.0.1");
  await once(fixture, "listening");
  const server = createApp([], {apiKey:""}).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { fixture.close(); server.close(); });
  const engine = `http://127.0.0.1:${server.address().port}`;
  const url = `http://127.0.0.1:${fixture.address().port}/page`;
  const post = async (route, body) => {
    const res = await fetch(engine+route, {method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
    assert.equal(res.status,200);
    return res.json();
  };
  const first = await post("/inspect",{url,query:"policy deadline"});
  const opened = await post("/open",{url,slice_id:first.outline[0].slice_id});
  assert.match(opened.content,/June 1/);
  assert.equal(fetches,1);
  await post("/inspect",{url,query:"policy deadline"});
  assert.equal(fetches,2);
});
