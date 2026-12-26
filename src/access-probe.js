import {lookup} from "node:dns/promises";
import {request} from "node:https";
import {isIP} from "node:net";
import {parseEvidenceSnapshot,evidenceFit} from "./source-evidence.js";

export function publicIPv4(value){
  if(isIP(value)!==4)return false;
  const [a,b,c]=value.split(".").map(Number);
  return !(a===0||a===10||a===127||a>=224||
    (a===100&&b>=64&&b<=127)||(a===169&&b===254)||
    (a===172&&b>=16&&b<=31)||(a===192&&b===168)||
    (a===192&&b===0&&(c===0||c===2))||(a===192&&b===88&&c===99)||
    (a===198&&(b===18||b===19))||(a===198&&b===51&&c===100)||
    (a===203&&b===0&&c===113));
}
function safeUrl(value){
  try{
    const u=new URL(value);
    if(u.protocol!=="https:"||u.username||u.password||u.port||isIP(u.hostname)||
       !u.hostname.includes(".")||/(?:\.local|\.internal|\.localhost|\.sites\.hack\.produck\.dev)$/i.test(u.hostname))return null;
    u.hash="";return u;
  }catch{return null;}
}

// Check at most a few already-returned public links, in parallel. No cookies,
// credentials, redirects or access-control workarounds. DNS is pinned to
// a validated public IPv4 address; unknown or timed-out status is neutral.
async function networkProbe(value,{timeoutMs=3200,dnsLookup=lookup,httpRequest=request,readEvidence=true}={}){
  const url=safeUrl(value);
  if(!url)return null;
  const signal=AbortSignal.timeout(timeoutMs);
  try{
    const addresses=await Promise.race([
      dnsLookup(url.hostname,{family:4,all:true}),
      new Promise((_,reject)=>signal.addEventListener("abort",()=>reject(signal.reason),{once:true}))
    ]);
    if(signal.aborted||!addresses.length||addresses.some(a=>!publicIPv4(a.address)))return null;
    const address=addresses[0].address;
    return await new Promise(resolve=>{
      let done=false;
      function finish(status){if(done)return;done=true;resolve(status);}
      let observed=null;
      const req=httpRequest(url,{
        method:"GET",signal,agent:false,family:4,
        lookup:(_name,_opts,cb)=>cb(null,address,4),
        headers:{accept:"text/html,application/xhtml+xml;q=0.9,application/pdf;q=0.9,*/*;q=0.1",
          "user-agent":"AgentSearch/0.1"}
      },res=>{
        const status=res.statusCode||0;
        observed={status};
        const type=String(res.headers?.["content-type"]||"");
        const encoding=String(res.headers?.["content-encoding"]||"identity");
        if(!readEvidence||status!==200||!/text\/html|application\/xhtml\+xml/i.test(type)||encoding!=="identity"){
          finish(observed);res.destroy();return;
        }
        const chunks=[],limit=384*1024;let size=0;
        const snapshot=complete=>({status,complete,html:Buffer.concat(chunks).toString("utf8")});
        res.on("data",chunk=>{
          const bytes=Buffer.from(chunk),remaining=limit-size;
          if(remaining>0){const part=bytes.subarray(0,remaining);chunks.push(part);size+=part.length;}
          if(size>=limit){observed=snapshot(false);finish(observed);res.destroy();}
        });
        res.once("end",()=>finish(snapshot(true)));
        res.once("aborted",()=>finish(size?snapshot(false):observed));
        res.once("error",()=>finish(size?snapshot(false):observed));
      });
      req.once("error",()=>finish(observed));
      req.end();
    });
  }catch{return null;}
}

export async function probeAccess(value,options={}){
  const result=await networkProbe(value,{...options,readEvidence:false});
  return result?.status??null;
}
export async function probeEvidence(value,options={}){
  return networkProbe(value,{...options,readEvidence:true});
}

const BLOCKED=new Set([401,403,404,410,451]);
function key(value){try{const u=new URL(value);u.hash="";return u.href}catch{return value}}
export function createAvailabilityRanker({probe=probeEvidence,maxProbes=3}={}){
  const memo=new Map(), pages=new Map();
  function remember(url,status){
    if(!Number.isInteger(status))return;
    memo.delete(key(url));memo.set(key(url),{status,expires:Date.now()+180000});
    if(BLOCKED.has(status))pages.delete(key(url));
    while(memo.size>400)memo.delete(memo.keys().next().value);
  }
  function cached(url){const entry=memo.get(key(url));return entry&&entry.expires>Date.now()?entry.status:null;}
  function record(url,value){
    if(Number.isInteger(value)){remember(url,value);return;}
    if(!value||!Number.isInteger(value.status))return;
    remember(url,value.status);
    if(value.status===200&&value.html){
      const page=parseEvidenceSnapshot(url,value);
      if(page){
        pages.delete(key(url));pages.set(key(url),{page,complete:!!value.complete,expires:Date.now()+90000});
        while(pages.size>24)pages.delete(pages.keys().next().value);
      }
    }
  }
  async function rank(results,{query="",role=null,facets=[]}={}){
    const top=results.filter(x=>safeUrl(x.url)&&cached(x.url)===null).slice(0,maxProbes);
    await Promise.allSettled(top.map(async x=>record(x.url,await probe(x.url))));
    return results.map(x=>{
      const status=cached(x.url);
      if(BLOCKED.has(status))return {...x,trust:Math.round(x.trust*.35*100)/100,why:(`Public access check returned HTTP ${status}; prefer accessible alternatives. `+x.why).slice(0,300)};
      const snapshot=pages.get(key(x.url));
      if(!snapshot||snapshot.expires<=Date.now()||!query)return x;
      const questions=facets.length?[...facets]:[query];
      if(x.why.startsWith("Related question:")){
        const related=x.why.split(";")[0].slice("Related question:".length).trim();
        if(related)questions.push(related);
      }
      let evidence=null;
      for(const question of [...new Set(questions)]){
        const fit=evidenceFit(snapshot.page,question,role,snapshot.complete);
        if(!evidence||fit.adjust>evidence.adjust)evidence=fit;
      }
      if(!evidence?.reason)return x;
      return {...x,trust:Math.round(Math.max(0,Math.min(1,x.trust+evidence.adjust))*100)/100,why:(evidence.reason+"; "+x.why).slice(0,300)};
    }).sort((a,b)=>b.trust-a.trust);
  }
  function takePage(url){
    const entry=pages.get(key(url));
    if(!entry||entry.expires<=Date.now()||!entry.complete||entry.used||entry.page.warnings?.some(w=>w.code==="login_required"))return null;
    entry.used=true;
    return entry.page;
  }
  return {rank,remember,takePage};
}
