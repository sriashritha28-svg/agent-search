import { createApp } from "../src/app.js";
import { once } from "node:events";
if (!process.env.YDC_API_KEY) {
  console.error("Set YDC_API_KEY privately in this terminal first.");
  process.exit(1);
}
const query=process.argv.slice(2).join(" ").trim() || "When did the architect of the Sydney Opera House die and when was the Guggenheim Museum Bilbao opened?";
const app=createApp();
const server=app.listen(0,"127.0.0.1");await once(server,"listening");
try{
  const started=performance.now();
  const response=await fetch(`http://127.0.0.1:${server.address().port}/find`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({contract:"agent-search/1",query,role:null,freshness:null})});
  const data=await response.json();
  if(!response.ok)throw new Error(JSON.stringify(data));
  console.log(query);
  console.log("Elapsed ms:",Math.round(performance.now()-started));
  for(const result of data.results)console.log("\n",result.title,"\n",result.url,"\n",result.why);
  console.log("\nComplementary sources returned:",data.results.filter(r=>r.why.startsWith("Related question:")).length);
}catch(error){console.error(error.message);process.exitCode=1}finally{server.close()}
