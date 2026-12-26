# Agent Search

**Team cyberslay · Hack the Flame 2.0 · TryProduck track**

Agent Search is a lightweight search engine for AI agents. Rather than returning entire web pages, it helps an agent find credible sources, inspect a compact outline, and open only the evidence it needs.

## What it does

- **Find**: ranks search results using the query, role, freshness, title/snippet matches and source credibility. You.com supplies public web results; the engine also supports supplied benchmark search endpoints.
- **Inspect**: extracts HTML and text-based PDFs, ranks relevant sections and tables, and returns a compact outline with stable slice identifiers.
- **Open**: returns the selected evidence with warnings. For numerical questions, the engine can address individual table rows while preserving units and year columns.
- A short-lived in-memory snapshot avoids downloading a document again between inspection and opening, and the engine warns when extracted table years do not match an explicit requested year.

The engine uses Node.js, Express, Cheerio and PDF.js. It does not need another language model to extract or rank evidence.

## Setup

Prerequisites: Node.js 22.13+ (Node.js 24 or newer is recommended), npm, and Git Bash if running the Produck benchmark on Windows.

```bash
npm ci
npm test
npm start
```

The server defaults to port 3000. To enable live public web search in PowerShell, enter your own You.com API key privately:

```powershell
$secure = Read-Host "Enter You.com API key" -AsSecureString
$env:YDC_API_KEY = [System.Net.NetworkCredential]::new("", $secure).Password
npm start
```

Without a key, the engine provides the small built-in demo corpus. Never commit an API key or a private benchmark handle.

## API contract

All endpoints accept JSON over HTTP, following Produck's `agent-search/1` contract.

| Endpoint | Request | Response |
| --- | --- | --- |
| `POST /find` | `query`, `role`, `freshness`, optional `source` | Ranked URLs, titles, dates, trust scores and reasons |
| `POST /inspect` | `url`, `query` | Compact outline with stable slice IDs and warnings |
| `POST /open` | `url`, `slice_id` | Only the requested content, kind, date and warnings |

Example request:

```json
{
  "contract": "agent-search/1",
  "query": "Node.js readFile official documentation",
  "role": "backend",
  "freshness": null
}
```

Use a returned URL with `/inspect`, and then use an outline's `slice_id` with `/open`.

## Quick demo

```bash
node scripts/demo.js
```

For real web results, set the You.com API key in the same terminal first, then run:

```bash
node scripts/demo.js --live
```

The demo starts its own local server, exercises all three endpoints, prints evidence, and shuts down automatically.

## Benchmark

Follow the [official Flame benchmark guide](https://hack.produck.dev/flame/benchmark). The project was developed and checked against Produck's published HTTP contract and iterated using the practice benchmark. The practice leaderboard is not the final judging result.

## Limitations

Search quality depends on the returned sources. Some sites can block automated requests; JavaScript-only content, scanned PDFs requiring OCR and authenticated pages are not fully supported. Trust scores are heuristic indications, not guarantees of correctness. Page content is treated as untrusted evidence.
