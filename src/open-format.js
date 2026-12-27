// Keep ranking and slice IDs unchanged. Serialize extracted rows only at open
// time, preserving the original cell values, years, units and surrounding text.
const separator = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/;
const year = /^(?:(?:december|dec|january|jan)\s+\d{1,2},?\s+)?(?:19|20)\d{2}$/i;
const numeric = /^\s*\(?[+−\-$€£₹]?\s*\d[\d,.]*\s*%?\)?\s*\*?\s*$/;
function cells(line) {
  const trimmed = line.trim();
  if (!trimmed.includes(" | ") && !(trimmed.startsWith("|") && trimmed.endsWith("|"))) return null;
  return trimmed.replace(/^\|\s*/, "").replace(/\s*\|$/, "").split(/\s*\|\s*/).map(s=>s.trim());
}
function row(values) {
  return "| " + values.join(" | ") + " |";
}
function makeTable(header, rows) {
  return [row(header), row(header.map(()=> "---")), ...rows.map(row)].join("\n");
}
function namedHeader(a, b) {
  if (!b || a.length !== b.length) return false;
  if (a.slice(1).every(value=>year.test(value))) return true;
  return !a.some(value=>numeric.test(value)) && b.some(value=>numeric.test(value));
}
function renderRun(run) {
  const out = [];
  let i = 0;
  while (i < run.length) {
    const first = run[i];
    const next = run[i + 1];
    // PDF columns often have years but omit the leftmost row-label heading.
    if (next && first.length + 1 === next.length && first.every(value=>year.test(value))) {
      const header = ["Item", ...first];
      i++;
      const data = [];
      while (i < run.length && run[i].length === header.length) data.push(run[i++]);
      out.push(makeTable(header, data));
      continue;
    }
    const width = first.length;
    let header;
    if (namedHeader(first, next)) {
      header = first;
      i++;
    } else {
      // No source header is available. Generic column labels don't invent
      // dates, currencies, units, or meanings that were not in the source.
      header = Array.from({length: width}, (_, j)=> "Column " + (j + 1));
    }
    const data = [];
    while (i < run.length && run[i].length === width) {
      if (data.length && namedHeader(run[i], run[i+1])) break;
      data.push(run[i++]);
    }
    out.push(makeTable(header, data));
  }
  return out.join("\n\n");
}
export function formatOpenTable(text) {
  const lines = String(text ?? "").split("\n");
  const result = [];
  let pending = [];
  const flush = () => {
    if (pending.length) result.push(renderRun(pending));
    pending = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const parsed = cells(line);
    // Preserve already-valid Markdown tables rather than adding a second header.
    if (parsed && separator.test(lines[i+1] || "")) {
      flush();
      const existing = [line, lines[++i]];
      while (i + 1 < lines.length && cells(lines[i+1])) existing.push(lines[++i]);
      result.push(existing.join("\n"));
    } else if (parsed && parsed.length >= 2) {
      pending.push(parsed);
    } else {
      flush();
      if (line.trim()) result.push(line);
    }
  }
  flush();
  return result.join("\n\n");
}

// A parent section can contain a small HTML table, and a PDF section may
// contain just one numeric row. Format those too, without changing source
// code, ordinary prose, or the internal positions used by focused slices.
export function formatMixedOpenText(text, {pdf=false}={}) {
  const lines=String(text ?? "").split("\n");
  const result=[];
  for(let i=0;i<lines.length;){
    if(!cells(lines[i])){
      result.push(lines[i++]);
      continue;
    }
    const run=[];
    while(i<lines.length && cells(lines[i]))run.push(lines[i++]);
    const parsed=run.map(cells);
    const hasNumeric=parsed.some(values=>values.slice(1).some(value=>numeric.test(value)));
    const hasMarkdown=run.some(line=>separator.test(line));
    if(hasNumeric || hasMarkdown || (run.length>=2 && !pdf && parsed.every(values=>values.length===parsed[0].length))){
      result.push("",formatOpenTable(run.join("\n")),"");
    } else {
      // PDF pipes are synthetic horizontal gaps, not original punctuation.
      result.push(...run.map(line=>pdf?line.replace(/ \| /g,"; "):line));
    }
  }
  return result.join("\n").trim();
}
