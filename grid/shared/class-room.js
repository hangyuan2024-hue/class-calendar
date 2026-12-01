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
//   上课听写（老师讲的话变成的文字，学生在手机上画重点）：
//   POST /dl/class/<教室>/feed?k=    { on, lines: [{ n, text }], clear } 老师电脑送文字（n 是老师那边的编号，重复送不会重）
//   GET  /dl/class/<教室>/feed?after= 学生取文字（没有新的就等一会儿）→ { on, lines, n, heat }
//   POST /dl/class/<教室>/mark       { n, on, sid } 学生画 / 取消重点；老师 poll 的时候拿到每句有几个人画了
//   上课实时导图：老师 feed 时带上 map（{ t, c: [...] } 的树），学生 GET feed?mv= 拿到新的导图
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
  const LIM = { rooms: o.maxRooms || 3000, perIp: o.roomsPerIp || 20, idle: o.idleMs || 20 * 60e3, wait: o.waitMs || 25e3, keep: 200, sidGap: o.sidGapMs == null ? 2000 : o.sidGapMs, ipBurst: o.ipBurst || 12, feedWait: o.feedWaitMs || 20e3, lines: 3000, readers: 400 };
  const R = new Map();
  const ipNew = new Map();   // ip → [时间…]（开教室的频率）

  function wake(r) { const l = r.waiters.splice(0); for (const f of l) try { f(); } catch (e) {} }
  function wakeReaders(r) { const l = r.readers.splice(0); for (const f of l) try { f(); } catch (e) {} }
  function sweep() {
    const t = now();
    for (const [id, r] of R) if (t - r.seen > LIM.idle) { R.delete(id); wake(r); wakeReaders(r); }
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
    const r = { id, key: crypto.randomBytes(16).toString("hex"), open: true, title: "", msgs: [], n: 0, waiters: [], seen: now(), sids: new Map(), ips: new Map(),
      feed: { on: false, lines: [], n: 0, map: null, mapVer: 0 }, readers: [], marks: new Map(), markAt: new Map(), markTimer: null };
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
  async function poll(id, k, after, mv) {
    let r = owner(id, k);
    after = Math.max(0, Number(after) || 0); mv = Number(mv) || 0;
    // 有新弹幕马上回；老师上次之后又有人画了重点，也回（但画重点最多 1.5 秒报一次，全班一起画的时候不刷屏）
    const fresh = r.msgs.some((m) => m.n > after), marked = (r.markVer || 0) > mv;
    const gap = marked ? Math.max(0, (r.lastRet || 0) + (o.markGapMs == null ? 1500 : o.markGapMs) - now()) : LIM.wait;
    if (!fresh && (!marked || gap > 0)) await new Promise((ok) => { const tm = setTimeout(ok, marked ? gap : LIM.wait); r.waiters.push(() => { clearTimeout(tm); ok(); }); });
    r = R.get(id); if (!r) return { msgs: [], n: after, gone: true };
    r.seen = now(); r.lastRet = now();
    return { msgs: r.msgs.filter((m) => m.n > after), n: r.n, marks: heat(r), mv: r.markVer || 0 };
  }
  const heat = (r) => { const o2 = {}; for (const [n, s] of r.marks) if (s.size) o2[n] = s.size; return o2; };
  // ---------- 上课听写 ----------
  function feed(id, k, b = {}) {
    const r = owner(id, k), f = r.feed;
    if (b.clear) { f.lines = []; f.n = 0; r.marks.clear(); r.markVer = (r.markVer || 0) + 1; }
    if ("on" in b) f.on = !!b.on;
    for (const x of Array.isArray(b.lines) ? b.lines.slice(0, 500) : []) {
      const n = Math.floor(Number(x && x.n)), text = clean(x && x.text, 300);
      if (!(n > f.n) || !text) continue;   // 老师那边的编号：送过的不再收
      f.lines.push({ n, text }); f.n = n;
    }
    if (f.lines.length > LIM.lines) f.lines.splice(0, f.lines.length - LIM.lines);
    if (b.map !== undefined) {
      const m = b.map == null ? null : slimMap(b.map);
      const js = JSON.stringify(m);
      if (js.length > 120 * 1024) throw Object.assign(new Error("导图太大了"), { status: 413 });
      if (js !== JSON.stringify(f.map)) { f.map = m; f.mapVer++; }
    }
    wakeReaders(r);
    return { n: f.n, on: f.on, mapVer: f.mapVer };
  }
  // 导图只留文字和上下级（t 文字、c 下一级），最多 4 层 600 个节点
  function slimMap(m) {
    let n = 0;
    const walk = (x, d) => { if (!x || typeof x !== "object" || ++n > 600) return null; const t = clean(x.t != null ? x.t : x.text, 60); return { t: t || "（空）", c: d >= 5 ? [] : (Array.isArray(x.c || x.children) ? (x.c || x.children) : []).map((y) => walk(y, d + 1)).filter(Boolean) }; };
    return walk(m, 0);
  }
  async function read(id, after, mv) {
    let r = R.get(id);
    if (!r) throw Object.assign(new Error("这节课已经结束了"), { status: 404 });
    after = Math.max(0, Number(after) || 0); mv = mv == null || mv === "" || isNaN(Number(mv)) ? Infinity : Number(mv);   // 不带 mv：不管导图（老的学生网页）
    if (r.feed.on && r.feed.n <= after && !(r.feed.mapVer > mv) && r.readers.length < LIM.readers) await new Promise((ok) => { const tm = setTimeout(ok, LIM.feedWait); r.readers.push(() => { clearTimeout(tm); ok(); }); });
    r = R.get(id); if (!r) return { on: false, lines: [], n: after, gone: true };
    const lines = r.feed.lines.filter((x) => x.n > after);
    return { on: r.feed.on, lines: after ? lines : lines.slice(-500), n: r.feed.n, heat: heat(r), mv: r.feed.mapVer, ...(r.feed.mapVer > mv ? { map: r.feed.map } : {}) };
  }
  function mark(id, b, ip = "") {
    const r = R.get(id);
    if (!r) throw Object.assign(new Error("这节课已经结束了"), { status: 404 });
    const n = Math.floor(Number(b && b.n));
    if (!r.feed.lines.some((x) => x.n === n)) throw Object.assign(new Error("没有这一句"), { status: 400 });
    const sid = /^[\w-]{6,40}$/.test(String(b && b.sid)) ? String(b.sid) : "ip-" + ip, who = h(id + "|" + sid), t = now();
    if (t - (r.markAt.get(who) || 0) < 150) throw Object.assign(new Error("慢一点"), { status: 429 });
    r.markAt.set(who, t); if (r.markAt.size > 3000) r.markAt.clear();
    if (!r.marks.has(n)) r.marks.set(n, new Set());
    const s2 = r.marks.get(n); if (b && b.on) s2.add(who); else s2.delete(who);
    r.markVer = (r.markVer || 0) + 1;
    // 老师那边不用每画一下就叫醒，攒 1.5 秒一起给
    if (!r.markTimer) r.markTimer = setTimeout(() => { r.markTimer = null; wake(r); }, o.markWakeMs == null ? 1500 : o.markWakeMs);
    return { n, count: s2.size };
  }
  function set(id, k, b) { const r = owner(id, k); if (b && "open" in b) r.open = !!b.open; if (b && "title" in b) r.title = clean(b.title, 30); return { open: r.open, title: r.title }; }
  function close(id, k) { const r = owner(id, k); R.delete(id); wake(r); wakeReaders(r); clearTimeout(r.markTimer); return { ok: true }; }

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
      const m = /^\/dl\/class\/([a-z0-9]{6})(?:\/(info|send|poll|set|close|feed|mark))?\/?$/.exec(p);
      if (!m || !ROOM_RE.test(m[1])) return json(res, 404, { error: "没有这个接口" }), true;
      const [, id, act] = m;
      if (!act && req.method === "GET") {
        if (!R.has(id)) { res.writeHead(404, { "content-type": "text/html; charset=utf-8", "content-security-policy": CSP }); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><p style="font:18px/1.6 system-ui;padding:32px">这节课的弹幕已经结束了（或者二维码过期了）。请老师重新打开。</p>'); return true; }
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": CSP, "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" });
        res.end(o.page ? o.page() : "");
        return true;
      }
      if (act === "info" && req.method === "GET") { const r = R.get(id); return json(res, r ? 200 : 404, r ? { open: r.open, title: r.title, dict: r.feed.on || r.feed.lines.length > 0 || !!r.feed.map } : { error: "这节课已经结束了" }), true; }
      if (act === "send" && req.method === "POST") { const b = await readBody(req); send(id, b, ip); return json(res, 200, { ok: true }), true; }
      if (act === "poll" && req.method === "GET") return json(res, 200, await poll(id, u.searchParams.get("k"), u.searchParams.get("after"), u.searchParams.get("mv"))), true;
      if (act === "set" && req.method === "POST") { const b = await readBody(req); return json(res, 200, set(id, u.searchParams.get("k"), b)), true; }
      if (act === "feed" && req.method === "POST") { const b = await readBody(req, 256 * 1024); return json(res, 200, feed(id, u.searchParams.get("k"), b)), true; }
      if (act === "feed" && req.method === "GET") return json(res, 200, await read(id, u.searchParams.get("after"), u.searchParams.get("mv"))), true;
      if (act === "mark" && req.method === "POST") { const b = await readBody(req); return json(res, 200, mark(id, b, ip)), true; }
      if (act === "close" && req.method === "POST") { req.resume(); return json(res, 200, close(id, u.searchParams.get("k"))), true; }
      return json(res, 404, { error: "没有这个接口" }), true;
    } catch (e) { json(res, e.status || 400, { error: e.message || String(e) }); return true; }
  }
  return { handle, newRoom, send, poll, set, close, feed, read, mark, sweep, rooms: R, clean };
}
module.exports = { create, clean, ROOM_RE };
