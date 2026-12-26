import {lookup} from "node:dns/promises";
import {request} from "node:https";
import {isIP} from "node:net";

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
export async function probeAccess(value,{timeoutMs=2200,dnsLookup=lookup,httpRequest=request}={}){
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
      const req=httpRequest(url,{
        method:"GET",signal,agent:false,family:4,
        lookup:(_name,_opts,cb)=>cb(null,address,4),
        headers:{accept:"text/html,application/xhtml+xml;q=0.9,application/pdf;q=0.9,*/*;q=0.1",
          "user-agent":"AgentSearch/0.1"}
      },res=>{
        const status=res.statusCode||0;finish(status);res.destroy();
      });
      req.once("error",()=>finish(null));
      req.end();
    });
  }catch{return null;}
}

const BLOCKED=new Set([401,403,404,410,451]);
function key(value){try{const u=new URL(value);u.hash="";return u.href}catch{return value}}
export function createAvailabilityRanker({probe=probeAccess,maxProbes=3}={}){
  const memo=new Map();
  function remember(url,status){
    if(!Number.isInteger(status))return;
    memo.delete(key(url));memo.set(key(url),{status,expires:Date.now()+180000});
    while(memo.size>400)memo.delete(memo.keys().next().value);
  }
  function cached(url){const entry=memo.get(key(url));return entry&&entry.expires>Date.now()?entry.status:null;}
  async function rank(results){
    const top=results.filter(x=>safeUrl(x.url)&&cached(x.url)===null).slice(0,maxProbes);
    await Promise.allSettled(top.map(async x=>remember(x.url,await probe(x.url))));
    return results.map(x=>{
      const status=cached(x.url);
      return BLOCKED.has(status)?{...x,trust:Math.round(x.trust*.35*100)/100,why:(`Public access check returned HTTP ${status}; prefer accessible alternatives. `+x.why).slice(0,300)}:x;
    }).sort((a,b)=>b.trust-a.trust);
  }
  return {rank,remember};
}
