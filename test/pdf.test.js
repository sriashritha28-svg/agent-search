import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { fetchHtml } from "../src/fetch-html.js";
import { parsePdfPage, extractRows } from "../src/pdf-page.js";
import { inspectPage, openSlice } from "../src/slices.js";

// Minimal, valid PDF containing one financial-style row with separated columns.
function makePdf() {
  const stream = [
    "BT /F1 12 Tf 50 730 Td (Statement of Financial Position) Tj ET",
    "BT /F1 12 Tf 50 710 Td (USD in millions) Tj ET",
    "BT /F1 12 Tf 50 690 Td (Property plant and equipment) Tj ET",
    "BT /F1 12 Tf 350 690 Td (1234) Tj ET",
    "BT /F1 12 Tf 50 670 Td (Total assets) Tj ET",
    "BT /F1 12 Tf 350 670 Td (5678) Tj ET",
  ].join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, i) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const startXref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  offsets.slice(1).forEach((offset) => { pdf += `${String(offset).padStart(10, "0")} 00000 n \n`; });
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${startXref}\n%%EOF\n`;
  return Buffer.from(pdf);
}

test("positioned PDF cells preserve labels and numbers in the same row", () => {
  assert.deepEqual(extractRows([
    { str: "Current assets", transform: [1,0,0,1,50,700], width: 80 },
    { str: "1234", transform: [1,0,0,1,300,700], width: 30 },
  ]), ["Current assets | 1234"]);
});

test("fetch, inspect and open real PDF evidence without web requests", async (t) => {
  const pdf = makePdf();
  const server = createServer((req, res) => {
    res.setHeader("content-type", "application/pdf");
    res.end(pdf);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/statement.pdf`;
  const fetched = await fetchHtml(url);
  assert.ok(Buffer.isBuffer(fetched.pdf));
  const page = await parsePdfPage(url, fetched.pdf);
  const result = inspectPage(page, "property plant equipment").outline[0];
  assert.ok(result.slice_id.startsWith("pdf-page-1-"));
  const opened = openSlice(page, result.slice_id);
  assert.match(opened.content, /USD in millions/);
  assert.match(opened.content, /Property plant and equipment \\| 1234/);
  assert.equal(openSlice(await parsePdfPage(url, fetched.pdf), result.slice_id).content, opened.content);
});
