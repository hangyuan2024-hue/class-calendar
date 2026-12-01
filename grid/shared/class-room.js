// 捞捞 · 课堂弹幕的「教室」：学生扫码打开的网页、学生发弹幕、老师电脑取弹幕
//   两个地方都用它（路径一样，学生网页也一样）：
//     · 捞捞服务器（server/index.js，走 https://dl.… 的 /dl/class/…）：学生用流量、连别的 Wi‑Fi 都能发；老师电脑长轮询取
//     · 老师电脑自己（app/danmaku.js 开的局域网小服务）：学生连同一个 Wi‑Fi 直接发给老师电脑，不经过外面
//   这里只转发，不存：老师下课 / 20 分钟没来取就整个丢掉。挡词、先审后发、拉黑都在老师电脑上做
//
//   GET  /dl/class/<教室>            学生网页
//   GET  /dl/class/<教室>/info       { open, title }
//   POST /dl/class/<教室>/send       { text, nick, sid, kind } 学生发
//   POST /dl/class/new               （只在服务器上）开一个教室 → { room, key }
//   GET  /dl/class/<教室>/poll?k=&after=  老师电脑取（没有新的就等一会儿）
//   POST /dl/class/<教室>/set?k=     { open, title }
//   POST /dl/class/<教室>/close?k=
"use strict";
const crypto = require("crypto");

const ROOM_CH = "23456789abcdefghjkmnpqrstuvwxyz";   // 没有 0 o 1 l i，念出来、抄下来都不会错
const ROOM_RE = /^[23456789a-hjkmnp-z]{6}$/;
const MAX_TEXT = 40, MAX_NICK = 8;

function clean(s, max) {
  s = String(s == null ? "" : s).replace(/\s+/g, " ").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "").replace(/ {2,}/g, " ").trim();
  return [...s].slice(0, max).join("");
}
const h = (s) => crypto.createHash("sha1").update(String(s)).digest("hex").slice(0, 10);

function create(o = {}) {
  const now = o.now || Date.now;
  const LIM = { rooms: o.maxRooms || 3000, perIp: o.roomsPerIp || 20, idle: o.idleMs || 20 * 60e3, wait: o.waitMs || 25e3, keep: 200, sidGap: o.sidGapMs == null ? 2000 : o.sidGapMs, ipBurst: o.ipBurst || 12 };
  const R = new Map();
  const ipNew = new Map();   // ip → [时间…]（开教室的频率）

  function wake(r) { const l = r.waiters.splice(0); for (const f of l) try { f(); } catch (e) {} }
  function sweep() {
    const t = now();
    for (const [id, r] of R) if (t - r.seen > LIM.idle) { R.delete(id); wake(r); }
    for (const [ip, l] of ipNew) { const k = l.filter((x) => t - x < 3600e3); if (k.length) ipNew.set(ip, k); else ipNew.delete(ip); }
  }
  function newRoom(ip = "", want) {
    sweep();
    if (R.size >= LIM.rooms) throw Object.assign(new Error("现在开的课堂太多了，过一会儿再试"), { status: 503 });
    const l = ipNew.get(ip) || [];
    if (!o.local && l.length >= LIM.perIp) throw Object.assign(new Error("开得太频繁了，过一会儿再试"), { status: 429 });
    l.push(now()); ipNew.set(ip, l);
    let id = want && ROOM_RE.test(want) && !R.has(want) ? want : null;
    while (!id) { const b = crypto.randomBytes(6); const c = [...b].map((x) => ROOM_CH[x % ROOM_CH.length]).join(""); if (!R.has(c)) id = c; }
    const r = { id, key: crypto.randomBytes(16).toString("hex"), open: true, title: "", msgs: [], n: 0, waiters: [], seen: now(), sids: new Map(), ips: new Map() };
    R.set(id, r);
    return { room: id, key: r.key };
  }
  // 学生发一条（服务器上和老师电脑上都走这里）
  function send(id, b, ip = "") {
    const r = R.get(id);
    if (!r) throw Object.assign(new Error("这节课已经结束了"), { status: 404 });
    if (!r.open) throw Object.assign(new Error("老师暂时关了弹幕"), { status: 403 });
    const text = clean(b && b.text, MAX_TEXT);
    if (!text) throw Object.assign(new Error("写点什么再发"), { status: 400 });
    const sid = /^[\w-]{6,40}$/.test(String(b && b.sid)) ? String(b.sid) : "ip-" + ip;
    const t = now();
    if (t - (r.sids.get(sid) || 0) < LIM.sidGap) throw Object.assign(new Error("发得太快了，歇两秒"), { status: 429 });
    const il = (r.ips.get(ip) || []).filter((x) => t - x < 10e3);
    if (il.length >= LIM.ipBurst) throw Object.assign(new Error("这个网络发得太快了，歇一下"), { status: 429 });
    il.push(t); r.ips.set(ip, il); r.sids.set(sid, t);
    if (r.sids.size > 2000) r.sids.clear();
    const m = { n: ++r.n, text, nick: clean(b && b.nick, MAX_NICK), kind: ["text", "react"].includes(b && b.kind) ? b.kind : "text", who: h(id + "|" + sid), net: h(id + "|" + ip), t };
    r.msgs.push(m); if (r.msgs.length > LIM.keep) r.msgs.shift();
    wake(r);
    if (o.onMsg) try { o.onMsg(id, m); } catch (e) {}
    return m;
  }
  function owner(id, k) {
    const r = R.get(id);
    if (!r || typeof k !== "string" || k.length !== r.key.length || !crypto.timingSafeEqual(Buffer.from(k), Buffer.from(r.key))) throw Object.assign(new Error("不是这节课的老师"), { status: 403 });
    r.seen = now();
    return r;
  }
  async function poll(id, k, after) {
    let r = owner(id, k);
    after = Math.max(0, Number(after) || 0);
    if (!r.msgs.some((m) => m.n > after)) await new Promise((ok) => { const tm = setTimeout(ok, LIM.wait); r.waiters.push(() => { clearTimeout(tm); ok(); }); });
    r = R.get(id); if (!r) return { msgs: [], n: after, gone: true };
    r.seen = now();
    return { msgs: r.msgs.filter((m) => m.n > after), n: r.n };
  }
  function set(id, k, b) { const r = owner(id, k); if (b && "open" in b) r.open = !!b.open; if (b && "title" in b) r.title = clean(b.title, 30); return { open: r.open, title: r.title }; }
  function close(id, k) { const r = owner(id, k); R.delete(id); wake(r); return { ok: true }; }

  const readBody = (req, max = 4096) => new Promise((ok, bad) => {
    let s = "", n = 0;
    req.on("data", (c) => { n += c.length; if (n > max) { bad(Object.assign(new Error("太长了"), { status: 413 })); req.destroy(); } else s += c; });
    req.on("end", () => { try { ok(s ? JSON.parse(s) : {}); } catch (e) { bad(Object.assign(new Error("格式不对"), { status: 400 })); } });
    req.on("error", bad);
  });
  const json = (res, code, d) => { res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" }); res.end(JSON.stringify(d)); };
  const CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

  // 处理 /dl/class/…；不是这个路径就返回 false
  async function handle(req, res, u, ip = "") {
    const p = u.pathname;
    if (p !== "/dl/class/new" && !p.startsWith("/dl/class/")) return false;
    try {
      if (p === "/dl/class/new") {
        if (o.local || req.method !== "POST") return json(res, 404, { error: "没有这个接口" }), true;
        req.resume();
        return json(res, 200, newRoom(ip)), true;
      }
      const m = /^\/dl\/class\/([a-z0-9]{6})(?:\/(info|send|poll|set|close))?\/?$/.exec(p);
      if (!m || !ROOM_RE.test(m[1])) return json(res, 404, { error: "没有这个接口" }), true;
      const [, id, act] = m;
      if (!act && req.method === "GET") {
        if (!R.has(id)) { res.writeHead(404, { "content-type": "text/html; charset=utf-8", "content-security-policy": CSP }); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><p style="font:18px/1.6 system-ui;padding:32px">这节课的弹幕已经结束了（或者二维码过期了）。请老师重新打开。</p>'); return true; }
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": CSP, "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" });
        res.end(o.page ? o.page() : "");
        return true;
      }
      if (act === "info" && req.method === "GET") { const r = R.get(id); return json(res, r ? 200 : 404, r ? { open: r.open, title: r.title } : { error: "这节课已经结束了" }), true; }
      if (act === "send" && req.method === "POST") { const b = await readBody(req); send(id, b, ip); return json(res, 200, { ok: true }), true; }
      if (act === "poll" && req.method === "GET") return json(res, 200, await poll(id, u.searchParams.get("k"), u.searchParams.get("after"))), true;
      if (act === "set" && req.method === "POST") { const b = await readBody(req); return json(res, 200, set(id, u.searchParams.get("k"), b)), true; }
      if (act === "close" && req.method === "POST") { req.resume(); return json(res, 200, close(id, u.searchParams.get("k"))), true; }
      return json(res, 404, { error: "没有这个接口" }), true;
    } catch (e) { json(res, e.status || 400, { error: e.message || String(e) }); return true; }
  }
  return { handle, newRoom, send, poll, set, close, sweep, rooms: R, clean };
}
module.exports = { create, clean, ROOM_RE };
