import { createApp } from "../src/app.js";
import { once } from "node:events";

const live = process.argv.includes("--live");
if (live && !process.env.YDC_API_KEY) {
  console.error("Set YDC_API_KEY privately in this terminal before running --live.");
  process.exit(1);
}
const app = live ? createApp() : createApp(undefined, { apiKey: "" });
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
async function post(route, body) {
  const response = await fetch(base + route, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ contract: "agent-search/1", ...body }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(JSON.stringify(data));
  return data;
}
try {
  const query = live ? "Node.js fsPromises.readFile official documentation" : "cache";
  console.log("\n1. FIND: rank matching sources");
  const found = await post("/find", { query, role: null, freshness: null });
  console.table(found.results.slice(0, 4).map(({ title, trust, date, url }) => ({ title, trust, date, url })));
  if (!found.results.length) throw new Error("No matching results returned.");
  const preferred = live
    ? found.results.find((r) => r.url.startsWith("https://nodejs.org/api/fs.html"))
    : found.results[0];
  const url = preferred?.url || found.results[0].url;
  console.log("\n2. INSPECT: identify the useful evidence slice");
  const inspected = await post("/inspect", { url, query: live ? "fsPromises.readFile" : query });
  console.log("Source:", url);
  console.log("Outline entries:", inspected.outline.length);
  console.table(inspected.outline.slice(0, 5));
  if (!inspected.outline.length) throw new Error("No evidence slices returned.");
  const slice = inspected.outline[0];
  console.log("\n3. OPEN: read only the chosen slice");
  const opened = await post("/open", { url, slice_id: slice.slice_id });
  console.log("Slice:", opened.slice_id, "| Kind:", opened.kind);
  console.log(opened.content);
  console.log("\nAll three endpoints completed.");
} catch (error) {
  console.error("Demo could not complete:", error.message);
  process.exitCode = 1;
} finally {
  server.close();
}
