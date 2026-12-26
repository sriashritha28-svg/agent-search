import express from "express";
import { loadCorpus } from "./corpus.js";
import { fetchHtml } from "./fetch-html.js";
import { PageError } from "./page-error.js";
import { isFreshness, mergeResults, rankPages, rankWebResults } from "./rank.js";
import { inspectPage, openSlice } from "./slices.js";
import { parseWebPage } from "./web-page.js";
import { searchWeb } from "./you-search.js";

export function createApp(pages = loadCorpus(), options = {}) {
  const byUrl = new Map(pages.map((page) => [page.url, page]));
  const app = express();
  app.use(express.json());

  app.post("/find", async (req, res) => {
    const missing = missingField(req.body, ["query", "role", "freshness"]);
    if (missing) return res.status(400).json({ error: `${missing} is required` });
    if (!isFreshness(req.body.freshness)) {
      return res.status(400).json({ error: "freshness must be any, recent, or stable" });
    }
    const local = rankPages(pages, {
      query: req.body.query,
      role: req.body.role,
      freshness: req.body.freshness,
    });
    const apiKey = resolveApiKey(options);
    if (!apiKey) return res.json({ results: local });
    try {
      const hits = await searchWeb(req.body.query, {
        apiKey,
        searchFetch: options.searchFetch,
        timeoutMs: options.fetchTimeoutMs,
      });
      const web = rankWebResults(hits, {
        query: req.body.query,
        freshness: req.body.freshness,
      });
      res.json({ results: mergeResults(local, web) });
    } catch (error) {
      sendPageError(res, error);
    }
  });

  app.post("/inspect", async (req, res) => {
    const missing = missingField(req.body, ["url", "query"]);
    if (missing) return res.status(400).json({ error: `${missing} is required` });
    try {
      const page = await loadPage(req.body.url);
      const inspected = inspectPage(page, req.body.query);
      res.json({
        url: inspected.url,
        title: inspected.title,
        ...(inspected.date ? { date: inspected.date } : {}),
        outline: inspected.outline,
        warnings: inspected.warnings,
      });
    } catch (error) {
      sendPageError(res, error);
    }
  });

  app.post("/open", async (req, res) => {
    const missing = missingField(req.body, ["url", "slice_id"]);
    if (missing) return res.status(400).json({ error: `${missing} is required` });
    try {
      const page = await loadPage(req.body.url);
      const slice = openSlice(page, req.body.slice_id);
      if (!slice) return res.status(404).json({ error: "slice_id not found" });
      res.json(slice);
    } catch (error) {
      sendPageError(res, error);
    }
  });

  return app;

  async function loadPage(url) {
    if (url.startsWith("doc:")) {
      const page = byUrl.get(url);
      if (!page) throw new PageError(404, "url not found");
      return page;
    }
    const fetched = await fetchHtml(url, options);
    const page = parseWebPage(fetched.finalUrl, fetched.html);
    page.warnings.push(...fetched.extraWarnings);
    return page;
  }
}

function resolveApiKey(options) {
  if (Object.prototype.hasOwnProperty.call(options, "apiKey")) return options.apiKey || "";
  return process.env.YDC_API_KEY || "";
}

function missingField(body, fields) {
  for (const field of fields) {
    if (typeof body?.[field] !== "string" || body[field].trim() === "") return field;
  }
  return null;
}

function sendPageError(res, error) {
  if (error instanceof PageError) return res.status(error.status).json({ error: error.message });
  return res.status(502).json({ error: "page unavailable" });
}
