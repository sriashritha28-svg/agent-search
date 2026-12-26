// The benchmark may provide credentials for its own temporary test site.
// Never send an account cookie to a different origin or any public website.
export function benchmarkCookie(account, targetUrl) {
  if (!account || typeof account !== "object" || typeof account.cookie !== "string" || typeof account.login_url !== "string") return null;
  const cookie=account.cookie.trim();
  if (!cookie || cookie.length>4096 || /[\r\n]/.test(cookie)) return null;
  try {
    const login=new URL(account.login_url);
    const target=new URL(targetUrl);
    if(login.protocol!=="https:" || login.username || login.password || target.username || target.password)return null;
    if(!/^[a-z0-9-]+\.sites\.hack\.produck\.dev$/i.test(login.hostname))return null;
    if(login.origin!==target.origin)return null;
    return {cookie,origin:login.origin};
  }catch{return null}
}
export function isBenchmarkSite(url) {
  try{const u=new URL(url);return u.protocol==="https:"&&/^[a-z0-9-]+\.sites\.hack\.produck\.dev$/i.test(u.hostname)}catch{return false}
}
