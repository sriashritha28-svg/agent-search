import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as cheerio from "cheerio";

const samplesDir = join(dirname(fileURLToPath(import.meta.url)), "..", "samples");

const DOCUMENTS = [
  { file: "auth-guide.html", url: "doc://auth-guide" },
  { file: "cache-guide.html", url: "doc://cache-guide" },
];

export function loadCorpus() {
  return DOCUMENTS.map(({ file, url }) => parseDocument(url, readFileSync(join(samplesDir, file), "utf8")));
}

function parseDocument(url, html) {
  const $ = cheerio.load(html);
  const article = $("article");
  const sections = article
    .find("section")
    .toArray()
    .map((element) => {
      const section = $(element);
      const paragraphs = section
        .find("p")
        .toArray()
        .map((paragraph) => $(paragraph).text().replace(/\s+/g, " ").trim())
        .filter(Boolean);
      return {
        slice_id: section.attr("id"),
        heading: section.find("h2").first().text().replace(/\s+/g, " ").trim(),
        text: paragraphs.join("\n\n"),
      };
    });

  return {
    url,
    title: article.attr("data-title"),
    date: article.attr("data-date"),
    roles: (article.attr("data-roles") || "")
      .split(",")
      .map((role) => role.trim())
      .filter(Boolean),
    sections,
  };
}
