import { PageError } from "./page-error.js";

const REDIRECT = new Set([301, 302, 303, 307, 308]);
const MAX_HTML_BYTES = 8 * 1024 * 1024;
const MAX_PDF_BYTES = 32 * 1024 * 1024;

export async function fetchHtml(rawUrl, { fetchTimeoutMs = 12000, maxBytes = MAX_HTML_BYTES, maxPdfBytes = MAX_PDF_BYTES, cookie = null, cookieOrigin = null, pageFetch = fetch } = {}) {
  const start = parseHttpUrl(rawUrl);
  const signal = AbortSignal.timeout(fetchTimeoutMs);
  let current = start;

  try {
    for (let redirects = 0; ; redirects += 1) {
      const response = await pageFetch(current, {
        redirect: "manual",
        signal,
        headers: {
          accept: "text/html,application/xhtml+xml;q=0.9,application/pdf;q=0.9,*/*;q=0.1",
          "user-agent": "AgentSearch/0.1",
          ...(cookie && cookieOrigin && new URL(current).origin === cookieOrigin ? {cookie} : {}),
        },
      });

      if (REDIRECT.has(response.status)) {
        const location = response.headers.get("location");
        await cancelBody(response);
        if (!location) throw new PageError(502, "page redirect is missing a location");
        if (redirects >= 5) throw new PageError(502, "page redirected too many times");
        const next = new URL(location, current);
        if (next.username || next.password) throw new PageError(502, "page redirected to credentials", "blocked");
        if (next.protocol !== "http:" && next.protocol !== "https:") {
          throw new PageError(502, "page redirected to a non-http url", "blocked");
        }
        if(cookie && cookieOrigin && next.origin !== cookieOrigin){
          throw new PageError(502, "authenticated page redirected outside its permitted origin", "blocked");
        }
        current = next.href;
        continue;
      }

      if (response.status < 200 || response.status >= 300) {
        await cancelBody(response);
        const code =
          response.status === 404 || response.status === 410
            ? "not_found"
            : response.status === 401 || response.status === 403
              ? "blocked"
              : "internal";
        throw new PageError(502, `page returned ${response.status}`, code);
      }

      const type = response.headers.get("content-type") || "";
      const likelyPdf = /application\/pdf/i.test(type) || (!isHtmlType(type) && /\.pdf$/i.test(new URL(current).pathname));
      const bytes = await readLimited(response, likelyPdf ? maxPdfBytes : maxBytes);
      if (bytes.subarray(0, 1024).includes(Buffer.from("%PDF-"))) {
        return { finalUrl: current, pdf: bytes, extraWarnings: [] };
      }
      if (bytes.byteLength > maxBytes) throw new PageError(413, "page exceeded size limit");
      const html = bytes.toString("utf8");
      if (!isHtmlType(type) && !looksLikeHtml(html)) {
        throw new PageError(415, "page is not HTML", "unsupported");
      }

      const extraWarnings = [];
      if (!isHtmlType(type)) {
        extraWarnings.push({ code: "other", detail: "Response did not declare an HTML content type." });
      }
      return { finalUrl: current, html, extraWarnings };
    }
  } catch (error) {
    if (error instanceof PageError) throw error;
    if (error.name === "TimeoutError" || error.name === "AbortError") {
      throw new PageError(504, "page timed out");
    }
    throw new PageError(502, "page unavailable");
  }
}

function parseHttpUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new PageError(400, "url is not valid");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new PageError(400, "url must be http or https");
  }
  if (parsed.username || parsed.password) {
    throw new PageError(400, "url must not include credentials", "blocked");
  }
  return parsed.href;
}

function isHtmlType(type) {
  return /text\/html|application\/xhtml\+xml/i.test(type);
}

function looksLikeHtml(html) {
  return /^\s*</.test(html);
}

async function readLimited(response, maxBytes) {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await cancelBody(response);
    throw new PageError(413, "page exceeded size limit");
  }
  if (!response.body) {
    const data = Buffer.from(await response.arrayBuffer());
    if (data.byteLength > maxBytes) throw new PageError(413, "page exceeded size limit");
    return data;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new PageError(413, "page exceeded size limit");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
}

async function cancelBody(response) {
  try {
    await response.body?.cancel?.();
  } catch {
    // The body is only cancelled so the socket can close.
  }
}
