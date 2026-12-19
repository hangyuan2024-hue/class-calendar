// 在服务器上朗读：手机、平板、别人的电脑都能用，不用装东西、不用下模型（网页见 voice.html；以后手机 app 也走这几个接口）
//   GET  /dl/voice/                → 朗读网页
//   GET  /dl/voice/voices          → { on, voices: [{ key, label, version }] }（发布了轻量版、服务器能念的演说人）
//   POST /dl/voice/read            → { text, voice } + Authorization: Bearer <朗读口令> → { id, voice, label, ai: true, parts: [{ text, url, info }] }
//   GET  /dl/voice/a/<id>/<n>.mp3  → 第 n 段声音（播到哪念到哪，顺手先念好下一段）；<n>.json → { ms, levels }（每秒 25 个，给形象对口型）
//   · 口令在服务器的 /etc/laolao-grid.env 里（GRID_VOICE_CODE，用 voice-setup.sh 生成）；没设就不开放：真人的声音不能谁都拿去用
//   · 很多学生一起用：同一句只念一次，念好的 mp3 按内容存在硬盘上（不存文字），后面的人直接拿现成的；排队、限量见 tts.js
//     限量按「每台设备」算，不按 IP 算（一个学校往往共用一个 IP）：网页、app 在 x-lao-device 里带一个自己随机生成的编号
//   GET  /dl/voice/status          → 排队、缓存、内存（要口令）；服务器上跑 voice-setup.sh --status 看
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
  const ttl = o.ttlMs || 2 * 3600e3, maxText = o.maxText || 6000, perHour = o.perHour || +env.GRID_VOICE_PER_HOUR || 60, perIp = o.perIp || +env.GRID_VOICE_PER_IP || 3000, perDay = o.perDay || +env.GRID_VOICE_CHARS_PER_DAY || 60000, now = o.clock || Date.now;
  const speakNums = (t) => require("../app/saynums").speakNums(t);
  const reads = new Map(), hits = new Map(), bad = new Map();
  const code = () => String(env.GRID_VOICE_CODE || "").trim();
  const err = (status, message) => Object.assign(new Error(message), { status });
  const bearer = (req) => { const s = String(req.headers.authorization || "").replace(/^Bearer\s+/i, ""); try { return decodeURIComponent(s); } catch (e) { return s; } };
  const count = (map, k, ms) => { const a = (map.get(k) || []).filter((t) => now() - t < ms); map.set(k, a); if (map.size > 5000) for (const [x, v] of map) if (!v.length || now() - v[v.length - 1] > ms) map.delete(x); return a; };
  function check(given, ip) {
    const c = code(); if (!c) throw err(503, "服务器上的朗读还没开通（在服务器上跑一次 voice-setup.sh）");
    const b = count(bad, ip, 10 * 60e3); if (b.length >= (o.badCodes || 100)) throw err(429, "口令错太多次了，过 10 分钟再试");
    const h = (s) => crypto.createHash("sha256").update(String(s || "").trim()).digest();
    if (!crypto.timingSafeEqual(h(given), h(c))) { b.push(now()); throw err(401, "朗读口令不对"); }
  }
  let held = 0;   // 正在念的文章一共占多少字：太多就先丢最早的
  const drop = (id) => { const r = reads.get(id); if (r) { held -= r.n; reads.delete(id); } };
  const day = new Map();   // 设备 → 今天新念了多少字（拿现成的不算）
  function read(b, given, ip, dev) {
    check(given, ip);
    const me = /^[\w-]{8,40}$/.test(dev || "") ? ip + "/" + dev : ip, u = count(hits, me, 3600e3), v6 = count(hits, "ip:" + ip, 3600e3);
    if (u.length >= perHour || v6.length >= perIp) throw err(429, "这一小时念得太多了，等一会儿再来");
    const text = String((b && b.text) || "").trim(); if (!text) throw err(400, "没有要念的字");
    if (text.length > maxText) throw err(413, `一次最多念 ${maxText} 个字`);
    const vs = tts.voices(); if (!vs.length) throw err(503, "服务器上还没有能念的声音：演说人的轻量版还没训练好、发布");
    const v = b.voice ? vs.find((x) => x.key === b.voice) : vs[0]; if (!v) throw err(404, "没有这个演说人（或者 TA 的轻量版还没发布）");
    const parts = split(text); if (!parts.length) throw err(400, "没有能念的字");
    u.push(now()); v6.push(now());
    for (const [k, r] of reads) { if (now() - r.at > ttl || held > 6e6) drop(k); else break; }
    const id = crypto.randomBytes(16).toString("base64url");
    reads.set(id, { at: now(), ip, me, voice: v.key, version: v.version, parts, n: text.length }); held += text.length;
    ahead(id, 0);
    return { id, voice: v.key, label: v.label, ai: true, parts: parts.map((t, i) => ({ text: t, url: `/dl/voice/a/${id}/${i}.mp3`, info: `/dl/voice/a/${id}/${i}.json` })) };
  }

  // 给「我的课」用的：权限那边已经查过了。几段话进来，每段给一串声音地址；新念的字一样按人算每天的量
  function open(texts, voice, who) {
    const v = tts.voices().find((x) => x.key === voice); if (!v) throw err(404, "没有这个演说人（或者 TA 的轻量版还没发布）"); const me = "u/" + who, u = count(hits, me, 3600e3); if (u.length >= perHour * 2) throw err(429, "这一小时听得太多了，等一会儿再来"); u.push(now());
    const parts = [], of = texts.map((t) => split(String(t)).map((x) => parts.push(x) - 1)), n = parts.reduce((a, x) => a + x.length, 0); if (!parts.length) throw err(400, "没有能念的字");
    for (const [k, r] of reads) { if (now() - r.at > ttl || held > 6e6) drop(k); else break; } const id = crypto.randomBytes(16).toString("base64url"); reads.set(id, { at: now(), ip: "", me, voice: v.key, version: v.version, parts, n }); held += n; ahead(id, 0);
    return { id, label: v.label, parts: of.map((l) => l.map((i) => ({ text: parts[i], url: `/dl/voice/a/${id}/${i}.mp3` }))) };
  }

  // ---------- 念好的声音：按「谁的声音、第几版、哪句话」存，大家共用 ----------
  // 内存里留最近用的（最多 memMB），硬盘上留最多 diskMB；硬盘快满了就不存
  const dir = o.dir || null, memMax = (o.memMB || 24) * 1e6, diskMax = (o.diskMB || +env.GRID_VOICE_CACHE_MB || 1500) * 1e6;
  if (dir) fs.mkdirSync(dir, { recursive: true });
  const mem = new Map(), stat = { memory: 0, disk: 0, made: 0 }; let memSize = 0, disk = -1;
  const hash = (r, t) => crypto.createHash("sha256").update(r.voice + "|" + r.version + "|" + (tts.stamp ? tts.stamp() : "") + "|" + t).digest("hex").slice(0, 32);
  function keep(k, x) { if (mem.has(k)) { memSize -= mem.get(k).buf.length; mem.delete(k); } mem.set(k, x); memSize += x.buf.length; for (const [a, y] of mem) { if (memSize <= memMax) break; mem.delete(a); memSize -= y.buf.length; } return x; }
  function saved(k) {
    const x = mem.get(k); if (x) { mem.delete(k); mem.set(k, x); stat.memory++; return x; }
    if (!dir) return null;
    for (const ext of ["mp3", "wav"]) { const f = path.join(dir, k.slice(0, 2), k + "." + ext); try { const buf = fs.readFileSync(f), info = JSON.parse(fs.readFileSync(path.join(dir, k.slice(0, 2), k + ".json"), "utf8")); if (!buf.length) continue; const d = new Date(); fs.utimes(f, d, d, () => {}); stat.disk++; return keep(k, { buf, type: ext === "mp3" ? "audio/mpeg" : "audio/wav", info }); } catch (e) {} }
    return null;
  }
  const files = () => { const a = []; for (const s of fs.readdirSync(dir)) { let l = []; try { l = fs.readdirSync(path.join(dir, s)); } catch (e) {} for (const f of l) if (!f.endsWith(".json")) { try { const st = fs.statSync(path.join(dir, s, f)); a.push({ f: path.join(dir, s, f), n: st.size, t: st.mtimeMs }); } catch (e) {} } } return a; };
  function save(k, x) {
    if (!dir) return;
    try {
      const free = fs.statfsSync(dir); if (free.bavail * free.bsize < (o.minDiskGB || 2) * 1e9) return;
      if (disk < 0) disk = files().reduce((n, y) => n + y.n, 0);
      if (disk > diskMax) { const a = files().sort((p, r) => p.t - r.t); disk = a.reduce((n, y) => n + y.n, 0); for (const y of a) { if (disk < diskMax * 0.85) break; fs.rmSync(y.f, { force: true }); fs.rmSync(y.f.replace(/\.\w+$/, ".json"), { force: true }); disk -= y.n; } }
      const d = path.join(dir, k.slice(0, 2)), f = path.join(d, k + (x.type === "audio/mpeg" ? ".mp3" : ".wav")); fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, k + ".json"), JSON.stringify(x.info)); fs.writeFileSync(f + ".part", x.buf); fs.renameSync(f + ".part", f); disk += x.buf.length;
    } catch (e) { log("朗读：声音没存下来：" + e.message); }
  }
  // 第 n 段 → { buf, type, info }；live：有人正等着听。res 断开了就不再替 TA 排队
  const finishing = new Map();
  async function audio(id, n, live, res) {
    const r = reads.get(id); if (!r || now() - r.at > ttl) throw err(404, "这段朗读过期了，重新点一次");
    if (!(n >= 0 && n < r.parts.length)) throw err(404, "没有这一段");
    const t = r.parts[n], k = hash(r, t), x = saved(k); if (x) return x;
    const said = speakNums(t);
    const job = tts.make(said, r.voice, { who: r.me, live }), off = () => job.leave && job.leave(); if (res) res.once("close", off);
    try {
      const w = await (job.promise || job);
      if (!finishing.has(k)) {   // 几个人同时等同一段：转 mp3 也只转一次
        const c = (day.get(r.me) || { d: "", n: 0 }), d = new Date(now()).toDateString(); day.set(r.me, { d, n: (c.d === d ? c.n : 0) + t.length }); if (day.size > 20000) day.delete(day.keys().next().value);
        finishing.set(k, (async () => { const M = require("../../pptassist/core/media"), a = M.readWav(w.wav), z = await mp3(w.wav), y = { buf: z || w.wav, type: z ? "audio/mpeg" : "audio/wav", info: { ms: Math.round(a.seconds * 1000), fps: 25, levels: M.lipTrack(a.samples, a.rate, 25) } }; stat.made++; keep(k, y); if (!w.fast) save(k, y); return y; })().finally(() => finishing.delete(k)));
      }
      return await finishing.get(k);
    } finally { if (res) res.off("close", off); }
  }
  const spent = (r) => { const c = day.get(r.me); return c && c.d === new Date(now()).toDateString() ? c.n : 0; };
  const ahead = (id, n) => { const r = reads.get(id); if (r && n < r.parts.length && spent(r) < perDay) audio(id, n, false).catch((e) => { if (![499, 503].includes(e.status)) log("朗读：先念下一段没成：" + e.message); }); };
  // wav → mp3（手机流量省八九倍）；没装 ffmpeg 就直接给 wav，手机一样能放。文件里写明是 AI 合成的。一次只转一个
  let ff = o.ffmpeg !== undefined ? o.ffmpeg : env.GRID_FFMPEG || "ffmpeg", line = Promise.resolve();
  const mp3 = (buf) => { const p = line.then(() => encode(buf)); line = p.catch(() => {}); return p; };
  function encode(buf) {
    if (!ff) return Promise.resolve(null);
    return new Promise((ok) => {
      const out = []; let c; const no = (m) => { if (ff) log("朗读：转不了 mp3，改发 wav（" + m + "）"); ok(null); };
      try { c = spawn(ff, ["-hide_banner", "-loglevel", "error", "-threads", "1", "-f", "wav", "-i", "pipe:0", "-c:a", "libmp3lame", "-b:a", "48k", "-metadata", "title=AI合成语音", "-metadata", "comment=AI生成合成内容（捞小智）", "-f", "mp3", "pipe:1"], { stdio: ["pipe", "pipe", "ignore"] }); } catch (e) { return no(e.message); }
      const t = setTimeout(() => { try { c.kill("SIGKILL"); } catch (e) {} }, 20e3);
      c.on("error", (e) => { clearTimeout(t); no(e.message); if (e.code === "ENOENT") ff = null; });
      c.stdin.on("error", () => {}); c.stdout.on("data", (d) => out.push(d)); c.on("close", (x) => { clearTimeout(t); x === 0 && out.length ? ok(Buffer.concat(out)) : no("退出码 " + x); }); c.stdin.end(buf);
    });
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
      if (req.method === "POST" && p === "/read") { const b = await body(req, 64e3); json(res, 200, read(b, bearer(req), ip, req.headers["x-lao-device"])); return true; }
      if (get && p === "/status") { check(bearer(req), ip); json(res, 200, { ...(tts.state ? tts.state() : {}), reading: reads.size, ready: stat, cacheMB: Math.round(Math.max(0, disk) / 1e6) }); return true; }
      const m = /^\/a\/([\w-]{22})\/(\d{1,4})\.(mp3|json)$/.exec(p);
      if (get && m) {
        const n = +m[2], r = reads.get(m[1]);
        const k = r && hash(r, r.parts[n] || ""); if (r && spent(r) >= perDay && !finishing.has(k) && !saved(k)) throw err(429, "这台设备今天念得够多了，明天再来");
        const x = await audio(m[1], n, true, res); if (m[3] === "mp3") ahead(m[1], n + 1);
        if (res.destroyed) return true;
        if (m[3] === "json") { json(res, 200, x.info); return true; }
        sendAudio(req, res, x.buf, x.type); return true;
      }
      json(res, 404, { error: "没有这个地址" });
    } catch (e) { if (res.destroyed) return true; if (e.retry && !res.headersSent) res.setHeader("retry-after", String(e.retry)); if (!res.headersSent) json(res, e.status || 500, { ...(e.retry ? { retry: e.retry } : {}), error: e.status ? e.message : "没念成：" + e.message }); else res.end(); }
    return true;
  }
  return { handle, read, open, voices: () => (code() ? tts.voices() : []), split };
}
module.exports = { create, split };
