import { appendFileSync,writeFileSync } from "node:fs";
import { createDiagnosticApp } from "./diagnostic-app.js";
const file="agent-search-diagnostics.jsonl";
writeFileSync(file,"",{mode:0o600});
const port=Number(process.env.PORT||8787);
createDiagnosticApp(record=>appendFileSync(file,JSON.stringify(record)+"\n")).listen(port,"127.0.0.1",()=>{
  console.log("Agent Search diagnostic server listening on "+port);
});
