// 在服务器上朗读：手机、平板、别人的电脑都能用，不用装东西、不用下模型（网页见 voice.html；以后手机 app 也走这几个接口）
//   GET  /dl/voice/                → 朗读网页
//   GET  /dl/voice/voices          → { on, voices: [{ key, label, version }] }（发布了轻量版、服务器能念的演说人）
//   POST /dl/voice/read            → { text, voice } + Authorization: Bearer <朗读口令> → { id, voice, label, ai: true, parts: [{ text, url, info }] }
//   GET  /dl/voice/a/<id>/<n>.mp3  → 第 n 段声音（播到哪念到哪，顺手先念好下一段）；<n>.json → { ms, levels }（每秒 25 个，给形象对口型）
//   · 口令在服务器的 /etc/laolao-grid.env 里（GRID_VOICE_CODE，用 voice-setup.sh 生成）；没设就不开放：真人的声音不能谁都拿去用
//   · 声音地址里的编号猜不到，2 小时后失效；要念的文字只在内存里，不写硬盘（念好的声音按句子缓存，见 tts.js）
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawn } = require("child_process");

// 一段一段念：第一段短一点（早点出声），后面凑到 30～60 字
function split(text) {
  const out = []; let cur = "";
  const push = () => { if (/[\u4e00-\u9fffA-Za-z0-9]/.test(cur)) out.push(cur.trim()); cur = ""; };
  for (const s of String(text).replace(/\r/g, "").match(/[^。！？!?；;\n]+[。！？!?；;\n]*["”’」』）)]*|[。！？!?；;\n]+/g) || []) {
    for (let p = s; p;) {
      let a = p.length;
      if (a > 80) { const k = Math.max(...["，", ",", "、", "：", " "].map((c) => p.lastIndexOf(c, 79))); a = k > 20 ? k + 1 : 80; }
      const x = p.slice(0, a); p = p.slice(a);
      if (cur && (cur + x).length > (out.length ? 60 : 30)) push();
      cur += x;
    }
    if (/\n/.test(s) && cur.length >= 12) push();
  }
  push();
  return out;
}

function create(o) {
  const env = o.env || process.env, tts = o.tts, log = o.log || (() => {});
  const ttl = o.ttlMs || 2 * 3600e3, maxText = o.maxText || 6000, perHour = o.perHour || 60, now = o.clock || Date.now;
  const speakNums = (t) => require("../app/saynums").speakNums(t);
  const reads = new Map(), hits = new Map(), bad = new Map();
  const code = () => String(env.GRID_VOICE_CODE || "").trim();
  const err = (status, message) => Object.assign(new Error(message), { status });
  const bearer = (req) => { const s = String(req.headers.authorization || "").replace(/^Bearer\s+/i, ""); try { return decodeURIComponent(s); } catch (e) { return s; } };
  const count = (map, k, ms) => { const a = (map.get(k) || []).filter((t) => now() - t < ms); map.set(k, a); if (map.size > 5000) for (const [x, v] of map) if (!v.length || now() - v[v.length - 1] > ms) map.delete(x); return a; };
  function check(given, ip) {
    const c = code(); if (!c) throw err(503, "服务器上的朗读还没开通（在服务器上跑一次 voice-setup.sh）");
    const b = count(bad, ip, 10 * 60e3); if (b.length >= 10) throw err(429, "口令错太多次了，过 10 分钟再试");
    const h = (s) => crypto.createHash("sha256").update(String(s || "").trim()).digest();
    if (!crypto.timingSafeEqual(h(given), h(c))) { b.push(now()); throw err(401, "朗读口令不对"); }
  }
  function read(b, given, ip) {
    check(given, ip);
    const u = count(hits, ip, 3600e3); if (u.length >= perHour) throw err(429, "这一小时念得太多了，等一会儿再来");
    const text = String((b && b.text) || "").trim(); if (!text) throw err(400, "没有要念的字");
    if (text.length > maxText) throw err(413, `一次最多念 ${maxText} 个字`);
    const vs = tts.voices(); if (!vs.length) throw err(503, "服务器上还没有能念的声音：演说人的轻量版还没训练好、发布");
    const v = b.voice ? vs.find((x) => x.key === b.voice) : vs[0]; if (!v) throw err(404, "没有这个演说人（或者 TA 的轻量版还没发布）");
    const parts = split(text); if (!parts.length) throw err(400, "没有能念的字");
    u.push(now());
    for (const [k, r] of reads) if (now() - r.at > ttl || reads.size > 500) reads.delete(k);
    const id = crypto.randomBytes(16).toString("base64url");
    reads.set(id, { at: now(), ip, voice: v.key, parts });
    ahead(id, 0);
    return { id, voice: v.key, label: v.label, ai: true, parts: parts.map((t, i) => ({ text: t, url: `/dl/voice/a/${id}/${i}.mp3`, info: `/dl/voice/a/${id}/${i}.json` })) };
  }
  const doing = new Map();   // 同一段只念一次：播放器常常同一个地址连着要两三回
  function wav(id, n) {
    const r = reads.get(id); if (!r || now() - r.at > ttl) return Promise.reject(err(404, "这段朗读过期了，重新点一次"));
    if (!(n >= 0 && n < r.parts.length)) return Promise.reject(err(404, "没有这一段"));
    const k = id + "/" + n; if (doing.has(k)) return doing.get(k);
    const p = tts.make(speakNums(r.parts[n]), r.voice).finally(() => setTimeout(() => doing.delete(k), 60e3).unref());
    p.catch(() => doing.delete(k)); doing.set(k, p); return p;
  }
  const ahead = (id, n) => { const r = reads.get(id); if (r && n < r.parts.length) wav(id, n).catch((e) => log("朗读：先念下一段没成：" + e.message)); };
  // wav → mp3（手机流量省五六倍）；没装 ffmpeg 就直接给 wav，手机一样能放。文件里写明是 AI 合成的
  let ff = o.ffmpeg !== undefined ? o.ffmpeg : env.GRID_FFMPEG || "ffmpeg";
  const mp3s = new Map();
  function mp3(buf) {
    if (!ff) return Promise.resolve(null);
    const k = crypto.createHash("sha1").update(buf).digest("hex"); if (mp3s.has(k)) return mp3s.get(k);
    const p = new Promise((ok) => {
      const out = []; let c; const no = (m) => { if (ff) log("朗读：转不了 mp3，改发 wav（" + m + "）"); ok(null); };
      try { c = spawn(ff, ["-hide_banner", "-loglevel", "error", "-f", "wav", "-i", "pipe:0", "-c:a", "libmp3lame", "-b:a", "64k", "-metadata", "title=AI合成语音", "-metadata", "comment=AI生成合成内容（捞小智）", "-f", "mp3", "pipe:1"], { stdio: ["pipe", "pipe", "ignore"] }); } catch (e) { return no(e.message); }
      c.on("error", (e) => { no(e.message); if (e.code === "ENOENT") ff = null; });
      c.stdin.on("error", () => {}); c.stdout.on("data", (d) => out.push(d)); c.on("close", (x) => (x === 0 && out.length ? ok(Buffer.concat(out)) : no("退出码 " + x))); c.stdin.end(buf);
    });
    mp3s.set(k, p); if (mp3s.size > 200) mp3s.delete(mp3s.keys().next().value); return p;
  }
  // 播放器（尤其 iPhone）会分段要：支持 Range
  function sendAudio(req, res, buf, type) {
    const head = { "content-type": type, "accept-ranges": "bytes", "cache-control": "private, max-age=3600", "access-control-allow-origin": "*", "x-content-type-options": "nosniff" };
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || ""), n = buf.length;
    if (m && (m[1] || m[2])) {
      const a = m[1] ? +m[1] : Math.max(0, n - +m[2]), b = m[1] && m[2] ? Math.min(n - 1, +m[2]) : n - 1;
      if (a > b || a >= n) { res.writeHead(416, { "content-range": `bytes */${n}` }); return res.end(); }
      res.writeHead(206, { ...head, "content-range": `bytes ${a}-${b}/${n}`, "content-length": b - a + 1 }); return res.end(req.method === "HEAD" ? undefined : buf.subarray(a, b + 1));
    }
    res.writeHead(200, { ...head, "content-length": n }); res.end(req.method === "HEAD" ? undefined : buf);
  }
  // 是这里的地址就处理，返回 true
  async function handle(req, res, u, { ip, json, body }) {
    if (!/^\/dl\/voice(\/|$)/.test(u.pathname)) return false;
    const p = u.pathname.slice(9), get = req.method === "GET" || req.method === "HEAD";
    try {
      if (get && p === "") { res.writeHead(302, { location: "/dl/voice/" }); res.end(); return true; }
      if (get && p === "/") { const b = fs.readFileSync(path.join(__dirname, "voice.html")); res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-length": b.length, "cache-control": "no-cache", "x-frame-options": "DENY", "referrer-policy": "no-referrer", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; media-src 'self' blob:; img-src data:; base-uri 'none'; form-action 'none'" }); res.end(b); return true; }
      if (get && p === "/voices") { json(res, 200, { on: !!code(), voices: tts.voices() }); return true; }
      if (req.method === "POST" && p === "/read") { const b = await body(req, 64e3); json(res, 200, read(b, bearer(req), ip)); return true; }
      const m = /^\/a\/([\w-]{22})\/(\d{1,4})\.(mp3|json)$/.exec(p);
      if (get && m) {
        const n = +m[2], r = await wav(m[1], n); ahead(m[1], n + 1);
        if (m[3] === "json") { const M = require("../../pptassist/core/media"), w = M.readWav(r.wav); json(res, 200, { ms: Math.round(w.seconds * 1000), fps: 25, levels: M.lipTrack(w.samples, w.rate, 25) }); return true; }
        const z = await mp3(r.wav); sendAudio(req, res, z || r.wav, z ? "audio/mpeg" : "audio/wav"); return true;
      }
      json(res, 404, { error: "没有这个地址" });
    } catch (e) { if (!res.headersSent) json(res, e.status || 500, { error: e.status ? e.message : "没念成：" + e.message }); else res.end(); }
    return true;
  }
  return { handle, read, split };
}
module.exports = { create, split };
