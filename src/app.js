import express from "express";
import {createHash} from "node:crypto";
import {createAvailabilityRanker} from "./access-probe.js";
import { loadCorpus } from "./corpus.js";
import { fetchHtml } from "./fetch-html.js";
import { ERROR_CODES, PageError } from "./page-error.js";
import { adaptSearchQuery, parseFreshness, rankPages, rankWebResults } from "./rank.js";
import { inspectPage, makeWarning, openSlice } from "./slices.js";
import { parseSource, searchSource } from "./source-search.js";
import { parseWebPage } from "./web-page.js";
import { parsePdfPage } from "./pdf-page.js";
import { searchWeb } from "./you-search.js";
import { chooseMissingFacet, mergeFacetResults, splitIndependentQuestions, rankIndependentResults, chooseMissingIdentifierQuery } from "./search-plan.js";
import { benchmarkCookie, isBenchmarkSite, hasBenchmarkLogin, loginBenchmark } from "./benchmark-account.js";

const CONTRACT_VERSION = "agent-search/1";
const FIND_INSPECT_MAX_BYTES = 64 * 1024;
const OPEN_MAX_BYTES = 256 * 1024;

export function createApp(pages = loadCorpus(), options = {}) {
  const byUrl = new Map(pages.map((page) => [page.url, page]));
  const pageCache = new Map();
  const sessions = new Map();
  const availability=createAvailabilityRanker({probe:options.accessProbe});
  const enableAvailability=options.enableAccessProbe??!options.searchFetch;
  const accessible=(results,params)=>enableAvailability?availability.rank(results,params):Promise.resolve(results);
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
        const source = sourceResult.value;
        const scoped = await getSession(req.body.account, source.searchUrl);
        if (scoped && !source.cookie) source.cookie = scoped.cookie;
        const runSource=()=>searchSource(query,source,{
          searchFetch:options.searchFetch,
          timeoutMs:options.fetchTimeoutMs,
          maxBytes:options.maxBytes,
        });
        let hits;
        try{hits=await runSource();}
        catch(error){
          if(!hasBenchmarkLogin(req.body.account,source.searchUrl)||!(/returned (401|403)$/.test(error.message)))throw error;
          const renewed=await getSession(req.body.account,source.searchUrl,true);
          if(!renewed)throw error;
          source.cookie=renewed.cookie;
          hits=await runSource();
        }
        const params = { query, role: roleResult.value, freshness: freshnessResult.value };
        let ranked = rankWebResults(hits, params);
        // A supplied test-site search may return a broad list. A short
        // role-specific query can reveal an otherwise missed viewpoint.
        if (isBenchmarkSite(source.searchUrl) && roleResult.value && !options.searchFetch) {
          const variant = adaptSearchQuery(query, roleResult.value);
          if (variant !== query) {
            try {
              const extra = await searchSource(variant, source, {timeoutMs:4000,maxBytes:options.maxBytes});
              // Role-specific hits should compete directly for the first
              // result, not be treated as lower-trust complementary sources.
              if(extra.length)ranked=rankWebResults([...extra,...hits],params);
            } catch {}
          }
        }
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
      const enableFacet = options.enableFacetSearch ?? !options.searchFetch;
      const params = { query, role: roleResult.value, freshness: freshnessResult.value };
      const independent = enableFacet && splitIndependentQuestions(query, roleResult.value);
      if (independent) {
        const searches = await Promise.allSettled(independent.map(q=>searchWeb(q,{
          apiKey,searchFetch:options.searchFetch,timeoutMs:Math.min(options.fetchTimeoutMs ?? 8000,8000)
        })));
        if(searches.every(result=>result.status==="rejected"))throw searches[0].reason;
        const ranked = rankIndependentResults(searches.map(result=>result.status==="fulfilled"?result.value:[]), independent, params);
        return res.json(fitFindResponse(ranked.length?await accessible(ranked,{query,role:roleResult.value,facets:independent}):local,FIND_INSPECT_MAX_BYTES));
      }
      const hits = await searchWeb(publicQuery, {
        apiKey,
        searchFetch: options.searchFetch,
        timeoutMs: options.fetchTimeoutMs,
      });
      let web = rankWebResults(hits, params);
      // One additional search for an uncovered independent query facet.
      // Keep existing single-call behavior for injected test providers unless
      // the test explicitly enables the feature.
      if (enableFacet) {
        const identifier=chooseMissingIdentifierQuery(query,hits);
        const facet = identifier || chooseMissingFacet(query, hits, roleResult.value);
        if (facet && facet !== publicQuery) {
          try {
            const secondary = await searchWeb(facet, {
              apiKey, searchFetch: options.searchFetch,
              timeoutMs: Math.min(options.fetchTimeoutMs ?? 4000, 4000),
            });
            web = identifier&&secondary.length?rankWebResults([...secondary,...hits],params):mergeFacetResults(web, secondary, facet, params);
          } catch {
            // Primary results remain usable even when the extra search fails.
          }
        }
      }
      res.json(fitFindResponse(web.length > 0 ? await accessible(web,{query,role:roleResult.value}) : local, FIND_INSPECT_MAX_BYTES));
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

  function accountKey(account,url){
    if(!benchmarkCookie(account,url)&&!hasBenchmarkLogin(account,url))return null;
    return createHash("sha256").update(JSON.stringify([account.login_url,account.username,account.password,account.cookie])).digest("hex");
  }

  async function getSession(account,url,force=false){
    const key=accountKey(account,url);
    if(!key)return null;
    const existing=sessions.get(key);
    if(!force&&existing&&existing.expires>Date.now())return existing.session;
    const supplied=benchmarkCookie(account,url);
    if(!force&&supplied)return supplied;
    if(!hasBenchmarkLogin(account,url))return supplied;
    const session=await loginBenchmark(account,url,{request:options.pageFetch||fetch});
    if(session){
      sessions.set(key,{session,expires:Date.now()+120000});
      while(sessions.size>12)sessions.delete(sessions.keys().next().value);
    }
    return session;
  }

  async function loadPage(url, account, reuse = false) {
    if (url.startsWith("doc:")) {
      const page = byUrl.get(url);
      if (!page) throw new PageError(404, "url not found", "not_found");
      return page;
    }
    const identity=accountKey(account,url);
    // Authenticated snapshots are keyed by account as well as URL and never
    // exposed to a request without that same benchmark-provided account.
    const cacheKey=identity?identity+"|"+url:account?null:url;
    const cached = cacheKey && reuse && pageCache.get(cacheKey);
    if (cached && cached.expires > Date.now()) return cached.page;
    // If /find already downloaded a complete, public snapshot to verify
    // evidence, use that same snapshot once instead of downloading it again.
    const verified=!account&&!reuse&&availability.takePage(url);
    if(verified){
      pageCache.set(url,{page:verified,expires:Date.now()+60000});
      while(pageCache.size>10)pageCache.delete(pageCache.keys().next().value);
      return verified;
    }
    let scoped = await getSession(account,url);
    const download=async()=>{
      try{
        const response=await fetchHtml(url,{...options,...(scoped?{cookie:scoped.cookie,cookieOrigin:scoped.origin}:{})});
        if(!account)availability.remember(url,200);
        return response;
      }catch(error){
        const status=String(error.message).match(/page returned (\d{3})$/);
        if(status&&!account)availability.remember(url,Number(status[1]));
        throw error;
      }
    };
    let fetched;
    try{fetched=await download();}
    catch(error){
      if(!hasBenchmarkLogin(account,url)||!(/returned (401|403)$/.test(error.message)))throw error;
      scoped=await getSession(account,url,true);
      if(!scoped)throw error;
      fetched=await download();
    }
    let page=fetched.pdf?await parsePdfPage(fetched.finalUrl,fetched.pdf):parseWebPage(fetched.finalUrl,fetched.html);
    // A valid HTTP page may still be a login gate. Retry once using the
    // explicitly supplied account rather than scraping a partial response.
    if(!fetched.pdf&&page.warnings.some(w=>w.code==="login_required")&&hasBenchmarkLogin(account,url)){
      const renewed=await getSession(account,url,true);
      if(renewed){
        scoped=renewed;fetched=await download();
        page=fetched.pdf?await parsePdfPage(fetched.finalUrl,fetched.pdf):parseWebPage(fetched.finalUrl,fetched.html);
      }
    }
    page.warnings.push(...fetched.extraWarnings);
    if (cacheKey) {
      pageCache.delete(cacheKey);
      pageCache.set(cacheKey,{page,expires:Date.now()+(fetched.pdf?120000:60000)});
      while(pageCache.size>10)pageCache.delete(pageCache.keys().next().value);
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
