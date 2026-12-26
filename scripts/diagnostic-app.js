import express from "express";
import { createApp } from "../src/app.js";

function siteType(url){
  if(typeof url!=="string")return "none";
  if(url.startsWith("doc:"))return "demo";
  try{
    const parsed=new URL(url);
    if(parsed.hostname.endsWith(".sites.hack.produck.dev"))return "benchmark";
    if(/\.pdf$/i.test(parsed.pathname))return "public-pdf";
    return ["http:","https:"].includes(parsed.protocol)?"public-web":"other";
  }catch{return "invalid";}
}
// Only predefined public providers appear in the diagnostic report. Unknown
// domains and randomized benchmark hostnames are never recorded verbatim.
const PUBLIC_GROUPS=["sec.gov","loc.gov","supremecourt.gov","law.cornell.edu","justia.com","courtlistener.com","findlaw.com","wikipedia.org","britannica.com","github.com","python.org","rfc-editor.org","ietf.org","iana.org","amazon.com","google.com","cloudflare.com","microsoft.com","postgresql.org","sqlite.org","go.dev","ruby-lang.org","djangoproject.com","aclanthology.org","annualreports.com","stocklight.com","bbc.com","bbc.co.uk","theguardian.com"];
function hostGroup(url){
  if(siteType(url)==="benchmark")return "benchmark";
  try{const host=new URL(url).hostname.toLowerCase();return PUBLIC_GROUPS.find(group=>host===group||host.endsWith("."+group))||"other-public"}catch{return "none";}
}
const cleanWarnings=values=>[...new Set((Array.isArray(values)?values:[]).map(x=>x?.code).filter(code=>["injection","login_required","not_found","outdated","partial","other"].includes(code)))];
function errorClass(value){
  if(!value)return null;
  const msg=String(value.message||"");
  if(/timed out/i.test(msg))return "timeout";
  if(/API key/i.test(msg))return "api-key-rejected";
  const status=msg.match(/returned (\d{3})\b/);
  if(status)return "upstream-"+status[1];
  if(/redirect/i.test(msg))return "redirect";
  if(/slice_id not found/i.test(msg))return "missing-slice";
  if(/exceeded size limit/i.test(msg))return "too-large";
  if(/not HTML|PDF could not/i.test(msg))return "unsupported-format";
  if(/unavailable/i.test(msg))return "unavailable";
  return ["unsupported","blocked","not_found","internal"].includes(value.code)?value.code:"other";
}
export function createDiagnosticApp(onRecord,{engine=createApp()}={}){
  const app=express();
  app.use(express.json());
  app.use((req,res,next)=>{
    if(!["/find","/inspect","/open"].includes(req.path)||req.method!=="POST")return next();
    const started=performance.now(),body=req.body||{};
    const base={
      route:req.path,source:!!body.source?.search_url,account:!!body.account,role:!!body.role,
      freshness:!!body.freshness,target:siteType(body.url||body.source?.search_url),hostGroup:hostGroup(body.url||body.source?.search_url)
    };
    const original=res.json;
    res.json=function(value){
      const log={...base,status:res.statusCode,ms:Math.round(performance.now()-started),error:errorClass(value?.error)};
      if(req.path==="/find"){
        log.count=Array.isArray(value?.results)?value.results.length:0;
        log.first=siteType(value?.results?.[0]?.url);
      }else if(req.path==="/inspect"){
        log.count=Array.isArray(value?.outline)?value.outline.length:0;
        const first=value?.outline?.[0];
        log.firstKind=["section","table","chart"].includes(first?.kind)?first.kind:"none";
        log.tokens=Number.isInteger(first?.tokens)?first.tokens:0;
        log.focus=typeof first?.slice_id==="string"&&/~(?:text|rows)~/.test(first.slice_id);
        log.warnings=cleanWarnings(value?.warnings);
      }else{
        log.kind=["section","table","chart"].includes(value?.kind)?value.kind:"none";
        log.tokens=typeof value?.content==="string"?Math.ceil(value.content.length/4):0;
        log.warnings=cleanWarnings(value?.warnings);
      }
      // No raw URLs, queries, titles, response content, account fields,
      // authorization headers, or run handles are persisted.
      try{onRecord(log)}catch{}
      return original.call(this,value);
    };
    next();
  });
  app.use(engine);
  return app;
}
