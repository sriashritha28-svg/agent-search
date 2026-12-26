import express from "express";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createApp } from "./app.js";
import { loadCorpus } from "./corpus.js";

export function createPublicDemoApp() {
  const pages = loadCorpus();
  const permitted = new Set(pages.map((page) => page.url));
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "16kb" }));
  app.use((error, _req, res, next) => {
    if (error) return res.status(400).json({ error: { code: "unsupported", message: "Invalid or oversized JSON body" } });
    next();
  });
  app.get("/health", (_req, res) => res.json({ ok: true, mode: "sample" }));
  app.use(express.static(fileURLToPath(new URL("../public/", import.meta.url)), { index: "index.html" }));
  // Public portfolio demos deliberately never use a paid API key, accept
  // credentials, or fetch arbitrary remote URLs. The full engine remains local.
  app.use((req, res, next) => {
    if (req.method !== "POST") return next();
    // Require the canonical route spelling. Express otherwise accepts path
    // case variants and trailing slashes, which must not bypass the guard.
    if (!["/find", "/inspect", "/open"].includes(req.path)) {
      return res.status(404).json({ error: { code: "not_found", message: "Unknown demo route" } });
    }
    const body = req.body || {};
    if (body.account != null || body.source != null) {
      return res.status(400).json({ error: { code: "unsupported", message: "The hosted demo uses bundled sample documents only." } });
    }
    if (req.path === "/find" && typeof body.query === "string" && body.query.length > 500) {
      return res.status(400).json({ error: { code: "unsupported", message: "Keep demo queries below 500 characters." } });
    }
    if (["/inspect", "/open"].includes(req.path) && !permitted.has(body.url)) {
      return res.status(403).json({ error: { code: "blocked", message: "Only bundled demo document URLs are permitted here." } });
    }
    next();
  });
  app.use(createApp(pages, { apiKey: "" }));
  return app;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 3000);
  createPublicDemoApp().listen(port, "0.0.0.0", () => console.log(`Agent Search demo listening on ${port}`));
}
