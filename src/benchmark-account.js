import * as cheerio from "cheerio";

// Account material may only be used on the exact supplied, temporary
// benchmark origin. Never log credentials or follow cross-origin redirects.
function scopedAccount(account,targetUrl){
  if(!account||typeof account!=="object"||typeof account.login_url!=="string")return null;
  try{
    const login=new URL(account.login_url),target=new URL(targetUrl);
    if(!isBenchmarkSite(login.href)||login.username||login.password||target.username||target.password||login.origin!==target.origin)return null;
    return {origin:login.origin,login};
  }catch{return null;}
}
export function benchmarkCookie(account,targetUrl){
  const scope=scopedAccount(account,targetUrl);
  if(!scope||typeof account.cookie!=="string")return null;
  const cookie=account.cookie.trim();
  if(!cookie||cookie.length>4096||/[\r\n]/.test(cookie))return null;
  return {cookie,origin:scope.origin};
}
export function isBenchmarkSite(url){
  try{const u=new URL(url);return u.protocol==="https:"&&!u.username&&!u.password&&!u.port&&/^[a-z0-9-]+\.sites\.hack\.produck\.dev$/i.test(u.hostname)}catch{return false;}
}
export function hasBenchmarkLogin(account,targetUrl){
  return !!scopedAccount(account,targetUrl)&&["username","password"].every(k=>typeof account[k]==="string"&&account[k].length>0&&account[k].length<=1024);
}

const MAX_LOGIN_BYTES=256*1024;
function updateCookies(jar,response){
  const header=response.headers;
  const values=typeof header.getSetCookie==="function"?header.getSetCookie():[header.get("set-cookie")].filter(Boolean);
  for(const value of values){
    const pair=value.split(";")[0].trim(),idx=pair.indexOf("=");
    if(idx<=0||!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(pair.slice(0,idx))||/[\r\n]/.test(pair))continue;
    if(/(?:^|;)\s*max-age=0(?:;|$)/i.test(value))jar.delete(pair.slice(0,idx));
    else jar.set(pair.slice(0,idx),pair.slice(idx+1));
  }
}
function cookieString(jar){return [...jar].map(([k,v])=>k+"="+v).join("; ").slice(0,4096);}
async function cancel(response){try{await response.body?.cancel()}catch{}}
async function limitedText(response){
  const length=Number(response.headers.get("content-length"));
  if(length>MAX_LOGIN_BYTES){await cancel(response);return null;}
  if(!response.body)return "";
  const reader=response.body.getReader(),parts=[];let size=0;
  for(;;){
    const {done,value}=await reader.read();if(done)break;
    size+=value.byteLength;
    if(size>MAX_LOGIN_BYTES){await reader.cancel();return null;}
    parts.push(Buffer.from(value));
  }
  return Buffer.concat(parts).toString("utf8");
}

// Only a normal same-origin POST password form is supported. No guesswork,
// script execution, credentialed external redirects or brute-force retries.
export async function loginBenchmark(account,targetUrl,{request=fetch,timeoutMs=4000}={}){
  if(!hasBenchmarkLogin(account,targetUrl))return null;
  const scope=scopedAccount(account,targetUrl),jar=new Map(),signal=AbortSignal.timeout(timeoutMs);
  try{
    let url=scope.login.href,response;
    for(let i=0;i<3;i++){
      response=await request(url,{redirect:"manual",signal,headers:{accept:"text/html",...(jar.size?{cookie:cookieString(jar)}:{})}});
      updateCookies(jar,response);
      if(response.status>=300&&response.status<400){
        const location=response.headers.get("location");await cancel(response);
        if(!location||i===2)return null;
        const next=new URL(location,url);if(next.origin!==scope.origin||next.username||next.password)return null;
        url=next.href;continue;
      }
      break;
    }
    if(!response?.ok){if(response)await cancel(response);return null;}
    const html=await limitedText(response);if(html===null)return null;
    const $=cheerio.load(html);
    const form=$("form").filter((_,f)=>$(f).find('input[type="password"][name]').length===1).first();
    if(!form.length||String(form.attr("method")||"get").toLowerCase()!=="post")return null;
    const action=new URL(form.attr("action")||url,url);
    if(action.origin!==scope.origin||action.username||action.password)return null;
    const user=form.find('input[name]').filter((_,e)=>{
      const type=String($(e).attr("type")||"text").toLowerCase(),name=$(e).attr("name");
      return (type==="text"||type==="email")&&/(?:user|login|email|name|account)/i.test(name);
    }).first();
    const pass=form.find('input[type="password"][name]').first();
    if(!user.length||!pass.length)return null;
    const body=new URLSearchParams();
    form.find('input[type="hidden"][name]').each((_,e)=>body.append($(e).attr("name"),$(e).attr("value")||""));
    body.set(user.attr("name"),account.username);
    body.set(pass.attr("name"),account.password);
    const reply=await request(action.href,{method:"POST",redirect:"manual",signal,headers:{
      accept:"text/html","content-type":"application/x-www-form-urlencoded",origin:scope.origin,referer:url,
      ...(jar.size?{cookie:cookieString(jar)}:{})
    },body:body.toString()});
    if(reply.status>=300&&reply.status<400){
      const location=reply.headers.get("location");
      if(!location){await cancel(reply);return null;}
      const next=new URL(location,action.href);
      if(next.origin!==scope.origin||next.username||next.password){await cancel(reply);return null;}
    }else if(!reply.ok){await cancel(reply);return null;}
    updateCookies(jar,reply);await cancel(reply);
    const cookie=cookieString(jar);
    return cookie?{cookie,origin:scope.origin}:null;
  }catch{return null;}
}
