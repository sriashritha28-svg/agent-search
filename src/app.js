import express from "express";
import { loadCorpus } from "./corpus.js";
import { fetchHtml } from "./fetch-html.js";
import { ERROR_CODES, PageError } from "./page-error.js";
import { adaptSearchQuery, parseFreshness, rankPages, rankWebResults } from "./rank.js";
import { inspectPage, makeWarning, openSlice } from "./slices.js";
import { parseSource, searchSource } from "./source-search.js";
import { parseWebPage } from "./web-page.js";
import { parsePdfPage } from "./pdf-page.js";
import { searchWeb } from "./you-search.js";

const CONTRACT_VERSION = "agent-search/1";
const FIND_INSPECT_MAX_BYTES = 64 * 1024;
const OPEN_MAX_BYTES = 256 * 1024;

export function createApp(pages = loadCorpus(), options = {}) {
  const byUrl = new Map(pages.map((page) => [page.url, page]));
  const pageCache = new Map();
  const app = express();
  app.use(express.json());
  app.use((error, _req, res, next) => {
    if (error) {
      return sendError(res, 400, "unsupported", "invalid JSON body");
    }
    return next();
  });

  app.post("/find", async (req, res) => {
    if (!isPlainObject(req.body)) {
      return sendError(res, 400, "unsupported", "request body must be a JSON object");
    }
    const query = requireNonEmptyString(req.body.query);
    if (!query) return sendError(res, 400, "unsupported", "query is required");

    const roleResult = parseRole(req.body.role);
    if (!roleResult.ok) return sendError(res, 400, "unsupported", roleResult.message);

    const freshnessResult = parseFreshness(req.body.freshness);
    if (!freshnessResult.ok) return sendError(res, 400, "unsupported", freshnessResult.message);

    const sourceResult = parseSource(req.body.source);
    if (!sourceResult.ok) {
      return sendError(res, 400, sourceResult.code, sourceResult.message);
    }

    if (
      req.body.contract !== undefined &&
      req.body.contract !== null &&
      req.body.contract !== CONTRACT_VERSION
    ) {
      return sendError(res, 400, "unsupported", `contract must be ${CONTRACT_VERSION}`);
    }

    if (sourceResult.value) {
      try {
        const hits = await searchSource(query, sourceResult.value, {
          searchFetch: options.searchFetch,
          timeoutMs: options.fetchTimeoutMs,
          maxBytes: options.maxBytes,
        });
        const ranked = rankWebResults(hits, {
          query,
          role: roleResult.value,
          freshness: freshnessResult.value,
        });
        return res.json(fitFindResponse(ranked, FIND_INSPECT_MAX_BYTES));
      } catch (error) {
        return sendPageError(res, error);
      }
    }

    const local = rankPages(pages, {
      query,
      role: roleResult.value,
      freshness: freshnessResult.value,
    });
    const apiKey = resolveApiKey(options);
    if (!apiKey) return res.json(fitFindResponse(local, FIND_INSPECT_MAX_BYTES));

    try {
      const publicQuery = adaptSearchQuery(query, roleResult.value);
      const hits = await searchWeb(publicQuery, {
        apiKey,
        searchFetch: options.searchFetch,
        timeoutMs: options.fetchTimeoutMs,
      });
      const web = rankWebResults(hits, {
        query,
        role: roleResult.value,
        freshness: freshnessResult.value,
      });
      res.json(fitFindResponse(web.length > 0 ? web : local, FIND_INSPECT_MAX_BYTES));
    } catch (error) {
      sendPageError(res, error);
    }
  });

  app.post("/inspect", async (req, res) => {
    if (!isPlainObject(req.body)) {
      return sendError(res, 400, "unsupported", "request body must be a JSON object");
    }
    const url = requireNonEmptyString(req.body.url);
    if (!url) return sendError(res, 400, "unsupported", "url is required");
    const query = requireNonEmptyString(req.body.query);
    if (!query) return sendError(res, 400, "unsupported", "query is required");

    try {
      const page = await loadPage(url, req.body.account);
      const inspected = inspectPage(page, query);
      res.json(fitInspectResponse(inspected, FIND_INSPECT_MAX_BYTES));
    } catch (error) {
      sendPageError(res, error);
    }
  });

  app.post("/open", async (req, res) => {
    if (!isPlainObject(req.body)) {
      return sendError(res, 400, "unsupported", "request body must be a JSON object");
    }
    const url = requireNonEmptyString(req.body.url);
    if (!url) return sendError(res, 400, "unsupported", "url is required");
    const sliceId = requireNonEmptyString(req.body.slice_id);
    if (!sliceId) return sendError(res, 400, "unsupported", "slice_id is required");

    try {
      const page = await loadPage(url, req.body.account, true);
      const slice = openSlice(page, sliceId);
      if (!slice) return sendError(res, 404, "not_found", "slice_id not found");
      res.json(fitOpenResponse(slice, OPEN_MAX_BYTES));
    } catch (error) {
      sendPageError(res, error);
    }
  });

  return app;

  async function loadPage(url, account, reuse = false) {
    if (url.startsWith("doc:")) {
      const page = byUrl.get(url);
      if (!page) throw new PageError(404, "url not found", "not_found");
      return page;
    }
    const cached = !account && reuse && pageCache.get(url);
    if (cached && cached.expires > Date.now()) return cached.page;
    const fetched = await fetchHtml(url, options);
    const page = fetched.pdf
      ? await parsePdfPage(fetched.finalUrl, fetched.pdf)
      : parseWebPage(fetched.finalUrl, fetched.html);
    page.warnings.push(...fetched.extraWarnings);
    if (!account) {
      // Keep the parsed document briefly so inspect/open share stable slice IDs.
      // Inspect still refreshes the snapshot. Requests with credentials bypass it.
      pageCache.delete(url);
      pageCache.set(url, { page, expires: Date.now() + (fetched.pdf ? 120000 : 60000) });
      while (pageCache.size > 10) pageCache.delete(pageCache.keys().next().value);
    }
    return page;
  }
}

function fitFindResponse(results, maxBytes) {
  const trimmed = results.slice(0, 10);
  while (trimmed.length > 0 && jsonBytes({ results: trimmed }) > maxBytes) {
    trimmed.pop();
  }
  return { results: trimmed };
}

function fitInspectResponse(payload, maxBytes) {
  const outline = [...payload.outline];
  const warnings = [...payload.warnings];
  if (jsonBytes({ outline, warnings }) <= maxBytes) return { outline, warnings };

  const capWarning = makeWarning("partial", "Outline trimmed to fit 64 KiB response limit.");
  if (!warnings.some((warning) => warning.detail === capWarning.detail)) {
    warnings.push(capWarning);
  }
  while (outline.length > 0 && jsonBytes({ outline, warnings }) > maxBytes) {
    outline.pop();
  }
  while (warnings.length > 1 && jsonBytes({ outline, warnings }) > maxBytes) {
    warnings.shift();
  }
  return { outline, warnings };
}

function fitOpenResponse(payload, maxBytes) {
  if (jsonBytes(payload) <= maxBytes) return payload;

  const warnings = [...payload.warnings, makeWarning("partial", "Content truncated to fit 256 KiB response limit.")];
  const source = payload.content;
  let low = 0;
  let high = source.length;
  let best = "";
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    let end = mid;
    if (end > 0 && end < source.length) {
      const code = source.charCodeAt(end - 1);
      if (code >= 0xd800 && code <= 0xdbff) end -= 1;
    }
    const candidate = source.slice(0, end);
    if (jsonBytes({ ...payload, content: candidate, warnings }) <= maxBytes) {
      best = candidate;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return { ...payload, content: best, warnings };
}

function jsonBytes(value) {
  return Buffer.byteLength(JSON.stringify(value), "utf8");
}

function resolveApiKey(options) {
  if (Object.prototype.hasOwnProperty.call(options, "apiKey")) return options.apiKey || "";
  return process.env.YDC_API_KEY || "";
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requireNonEmptyString(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function parseRole(value) {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== "string" || value.trim() === "") {
    return { ok: false, message: "role must be a non-empty string or null" };
  }
  return { ok: true, value: value.trim() };
}

function sendError(res, status, code, message) {
  const safeCode = ERROR_CODES.has(code) ? code : "internal";
  return res.status(status).json({ error: { code: safeCode, message } });
}

function sendPageError(res, error) {
  if (error instanceof PageError) return sendError(res, error.status, error.code, error.message);
  return sendError(res, 502, "internal", "page unavailable");
}
