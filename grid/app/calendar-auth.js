// 捞捞课程表的账号登录（和网站 auth.js 一样的登录方式）：账号 → 账号@calendar.test，换一张课程表的登录凭证（access_token）
//   拿到的凭证马上交给调度中心（/api/cal/login）换调度中心自己的口令；密码、课程表的凭证捞小智都不存
//   地址和匿名密钥和网站 config.js 一样（匿名密钥本来就是公开的）；国内连不上走海外中转
"use strict";
const URLS = ["https://br-brave-deer-5873ae6f.supabase2.aidap-global.cn-beijing.volces.com", "https://laolao-relay.hangyuan2024.workers.dev"];
const ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJleHAiOjMzNzEwOTUyNjksInJvbGUiOiJhbm9uIn0.WaD9_FSQy0vUU7Vi6H-PtzC-kTU8wNvE5R9yVJU5Mhk";
const ACCOUNT_RE = /^[a-z0-9_]{3,20}$/;

async function signIn(account, password, o = {}) {
  account = String(account || "").trim().toLowerCase().replace(/@calendar\.test$/, "");
  if (!ACCOUNT_RE.test(account)) throw new Error("账号是捞捞课程表的登录账号：3~20 位小写字母、数字或下划线");
  if (!password) throw new Error("填一下密码");
  const f = o.fetch || fetch;
  let last = null;
  for (const u of o.urls || URLS) {
    let r;
    try { r = await f(u + "/auth/v1/token?grant_type=password", { method: "POST", headers: { apikey: o.anon || ANON, "content-type": "application/json" }, body: JSON.stringify({ email: account + "@calendar.test", password }), signal: AbortSignal.timeout(15000) }); }
    catch (e) { last = new Error("连不上捞捞课程表：" + e.message); continue; }
    const j = await r.json().catch(() => ({}));
    if (r.status === 400 || r.status === 401) throw new Error(/confirm/i.test(j.error_description || j.msg || "") ? "这个账号还没激活" : "账号或密码不对（用的是捞捞课程表的账号密码）");
    if (!r.ok || !j.access_token) { last = new Error("捞捞课程表登录出错（" + r.status + "）"); continue; }
    return { access_token: j.access_token, account };
  }
  throw last || new Error("连不上捞捞课程表");
}

module.exports = { signIn, URLS, ANON };
