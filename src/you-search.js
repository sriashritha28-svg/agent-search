import { PageError } from "./page-error.js";

const ENDPOINT = "https://ydc-index.io/v1/search";
const RESULT_LIMIT = 10;

export async function searchWeb(query, { apiKey, searchFetch = fetch, timeoutMs = 8000 } = {}) {
  if (typeof apiKey !== "string" || apiKey.trim() === "") {
    throw new PageError(500, "YDC_API_KEY is not set");
  }

  const signal = AbortSignal.timeout(timeoutMs);
  let response;
  try {
    response = await searchFetch(ENDPOINT, {
      method: "POST",
      redirect: "manual",
      signal,
      headers: {
        "X-API-Key": apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({ query, count: RESULT_LIMIT }),
    });
  } catch (error) {
    if (error?.name === "TimeoutError" || error?.name === "AbortError") {
      throw new PageError(504, "web search timed out");
    }
    throw new PageError(502, "web search unavailable");
  }

  if (response.status >= 300 && response.status < 400) {
    await cancelBody(response);
    throw new PageError(502, "web search redirected");
  }
  if (!response.ok) {
    await cancelBody(response);
    if (response.status === 401 || response.status === 403) {
      throw new PageError(502, "web search rejected the API key", "blocked");
    }
    throw new PageError(502, `web search returned ${response.status}`);
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new PageError(502, "web search returned invalid JSON");
  }

  const web = payload?.results?.web;
  if (!Array.isArray(web)) throw new PageError(502, "web search returned no results list");
  return web.slice(0, RESULT_LIMIT);
}

async function cancelBody(response) {
  try {
    await response.body?.cancel?.();
  } catch {
    // Closing the body avoids keeping the failed response open.
  }
}
