# Public portfolio demo

This is a safe hosted version of Agent Search. It runs the real find, inspect, and open endpoints over the bundled example guides and a fictional financial-report PDF. It intentionally disables external fetching and paid API credentials. The unrestricted engine remains available locally from the main README.

## Preview locally

```bash
node src/public-server.js
```

Open http://localhost:3000 (or the value of PORT) in a browser.

## Free Render deployment

1. Sign in to [Render](https://dashboard.render.com). Create a Web Service using the public GitHub repository.
2. Choose the main branch, Node runtime, and Free instance.
3. Build command: `npm ci`
4. Start command: `node src/public-server.js`
5. Environment variable: `NODE_VERSION=24.24.0`
6. Health check path: `/health` (optional; available in the app).
7. Deploy, wait for the service to become live, then open its onrender.com URL.

The included render.yaml provides equivalent Blueprint configuration. Do not add your You.com API key to this public demo. Free instances can spin down when unused; the first request after inactivity may take about one minute.

The evidence playground indexes the included three-page sample PDF with PDF.js at startup. It reports estimated indexed and extracted token counts (characters divided by four), estimated context savings, and observed request latency. The financial values are deliberately fictional. Regenerate the sample PDF with `node scripts/create-demo-pdf.cjs`.
