// 调度中心帮低配电脑念句子（POST /pub/tts、/dl/tts，{ text, voice } → wav）：用这位演说人最新发布的轻量版（voice + "-lite"，
//   比如 speaker-zhao-lite；不说是谁就是捞捞 laolao-voice-lite），CPU 上念
//   · 老师端先在本机念；本机太慢、念不了才来这里（见 app/litevoice.js）
//   · 要在服务器上装一次 sherpa-onnx-node（装在数据文件夹里，不碰代码目录）：npm install --prefix /var/lib/laolao-grid/sherpa sherpa-onnx-node@2.0.2
//   · 防滥用：一句最多 300 字；同一个 IP 每分钟最多 40 句；念过的句子存下来，同一句不重念
//   · 不会被挤爆：一次只念一句，别人轮流来（见下面的 schedule）；要等太久、内存不够就直接说忙，不硬撑；念句子的小进程排在系统最后、内存超了就重开
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
// 本机念的那套在 app/ 里，用到时再加载
let LITE = null;
const lite = () => LITE || (LITE = require("../app/litevoice"));

function create(o) {
  const dir = path.join(o.dataDir, "tts-lite");
  fs.mkdirSync(path.join(dir, "cache"), { recursive: true });
  const log = o.log || (() => {});
  const perMin = o.perMin || 40, maxQueue = o.maxQueue || 30;
  const hits = new Map();   // ip → [时间…]
  let sherpa = o.sherpa || null;
  // 找念句子的组件：装在数据文件夹里的（npm install --prefix <数据文件夹>/sherpa sherpa-onnx-node）、环境变量 GRID_SHERPA 指的、代码旁边的
  if (sherpa == null) {
    const cands = [process.env.GRID_SHERPA, path.join(o.dataDir, "sherpa", "node_modules", "sherpa-onnx-node")].filter(Boolean);
    sherpa = cands.find((d) => fs.existsSync(path.join(d, "package.json"))) || null;
    if (!sherpa) { try { sherpa = path.dirname(require.resolve("sherpa-onnx-node/package.json", { paths: [path.join(__dirname, ".."), __dirname] })); } catch (e) { sherpa = null; } }
  }
  const ready = {}, fetching = {};   // 模型名 → { version, files }
  const err = (status, message, more) => Object.assign(new Error(message), { status, ...(more || {}) });

  // ---------- 排队 ----------
  // 一次只念一句。有人正等着听的先念，「提前准备下一段」的后念；同样急的，谁最久没轮到谁先（一个人贴一大篇，不会挡住全班）
  // 同一句话几个人同时要：只念一次，大家一起拿。等的人都走了，还没开始念的就不念了
  const q = [], jobs = new Map(), turn = new Map();
  const maxWait = o.maxWaitSec || 45, maxAhead = o.maxAhead || 40, stat = { made: 0, fast: 0, shared: 0, busy: 0, dropped: 0, restarts: 0, secs: 0, cpu: 0 };
  let running = null, per = o.secPerChar || 0.06, seq = 0;
  const freeMB = o.freeMB || (() => { try { return +/MemAvailable:\s+(\d+)/.exec(fs.readFileSync("/proc/meminfo", "utf8"))[1] / 1024; } catch (e) { return Infinity; } });
  const need = (j) => 0.15 + j.chars * per;
  // 前面还有多少秒的活
  function waitSec(j) { let t = running ? Math.max(0.2, need(running) - (Date.now() - running.t0) / 1000) : 0; for (const x of q) if (x !== j && x.live) t += need(x); return t; }
  function schedule({ key, chars, who, live, run }) {
    const old = jobs.get(key);
    if (old) { stat.shared++; if (live) { old.live = true; old.waiters++; } return ticket(old, live); }
    if (!live && (q.length >= maxAhead || q.filter((x) => x.live).length >= 3)) return { promise: Promise.reject(err(503, "人多，先不提前准备")), leave() {} };
    if (live && q.filter((x) => x.live && x.who === String(who || "?")).length >= (o.maxEach || 4)) throw err(503, "前面几段还没念完，等几秒", { retry: 4 });   // 一台设备一次要一大堆，不让它把队占满
    const w = waitSec();
    if (live && w > maxWait) { stat.busy++; throw err(503, `现在人比较多，大约要等 ${Math.ceil(w)} 秒`, { retry: Math.min(60, Math.ceil(w / 2)) }); }
    const j = { key, chars, who: String(who || "?"), live, waiters: live ? 1 : 0, run, n: ++seq };
    j.promise = new Promise((ok, bad) => { j.ok = ok; j.bad = bad; }); j.promise.catch(() => {});
    jobs.set(key, j); q.push(j); setImmediate(next);
    return ticket(j, live);
  }
  function ticket(j, live) { let gone = !live; return { promise: j.promise, leave() { if (gone) return; gone = true; if (--j.waiters <= 0 && running !== j) { const i = q.indexOf(j); if (i >= 0) { q.splice(i, 1); jobs.delete(j.key); stat.dropped++; j.bad(err(499, "没人等了")); } } } }; }
  async function next() {
    if (running || !q.length) return;
    q.sort((a, b) => (b.live - a.live) || ((turn.get(a.who) || 0) - (turn.get(b.who) || 0)) || (a.n - b.n));
    const j = running = q.shift(); turn.delete(j.who); turn.set(j.who, ++seq); if (turn.size > 5000) turn.delete(turn.keys().next().value);
    j.t0 = Date.now();
    try {
      if (freeMB() < (o.minFreeMB || 120)) throw err(503, "服务器内存有点紧，等一会儿再来", { retry: 20 });
      const r = await j.run(q.filter((x) => x.live && x.who !== j.who).length >= (o.fastAt || 2) || waitSec() > (o.fastSec || 6)), dt = (Date.now() - j.t0) / 1000;
      stat.made++; stat.cpu += dt; stat.secs += Math.max(0, r.wav.length - 44) / 44100;
      per = per * 0.8 + Math.min(1, Math.max(0, dt - 0.15) / Math.max(4, j.chars)) * 0.2;
      j.ok(r);
    } catch (e) { j.bad(e); } finally { jobs.delete(j.key); running = null; slim(); setImmediate(next); }
  }
  // 念句子的小进程用的内存超了（长句子念多了会涨）：趁空重开，下一句自动再加载
  function slim() { for (const x of Object.values(lites)) { const pid = x.lite.pid && x.lite.pid(); if (!pid) continue; let mb = 0; try { mb = +/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${pid}/status`, "utf8"))[1] / 1024; } catch (e) {} x.mb = Math.round(mb); if (mb > (o.maxWorkerMB || (require("os").totalmem() < 3.5e9 ? 750 : 1300))) { stat.restarts++; log(`念句子：小进程用了 ${Math.round(mb)} M 内存，重开一下`); x.lite.stop(); } } }

  // 最新发布的轻量版：文件从存储拿到本机（换了新版才重新拿）
  async function model(name) {
    const m = o.release(name);
    if (!m) return null;
    if (ready[name] && ready[name].version === m.version) return ready[name];
    if (fetching[name]) return fetching[name];
    fetching[name] = (async () => {
      const vd = path.join(dir, name, String(m.version));
      fs.mkdirSync(vd, { recursive: true });
      const files = {};
      for (const f of m.files) {
        const dest = path.join(vd, f.name + (path.extname(String(f.key || "")) || ""));
        if (!(fs.existsSync(dest) && (!f.size || fs.statSync(dest).size === f.size))) await o.fetchKey(f.key, dest);
        files[f.name] = dest;
      }
      ready[name] = { version: m.version, files };
      for (const old of fs.readdirSync(path.join(dir, name))) if (/^\d+$/.test(old) && old !== String(m.version)) fs.rmSync(path.join(dir, name, old), { recursive: true, force: true });
      log(`念句子：换上「${name}」第 ${m.version} 版`);
      return ready[name];
    })().finally(() => { delete fetching[name]; });
    return fetching[name];
  }
  // 原生推理组件（voice-setup.sh 装的）：比自带的快 3 倍、省一半内存；没装就用自带的
  const ortDir = () => [process.env.GRID_ORT, path.join(o.dataDir, "ort", "node_modules", "onnxruntime-node")].filter(Boolean).find((d) => fs.existsSync(path.join(d, "package.json"))) || null;
  const lites = {};   // 模型名 → { lite, version }
  function engine(name, m) {
    const x = lites[name];
    if (!x || x.version !== m.version) {
      if (x) x.lite.stop();
      lites[name] = { lite: (o.liteFactory || lite().create)({ model: () => m, sherpa, ort: ortDir(), node: process.execPath, threads: o.threads || 2, log, fastRtf: 9, env: { LG_POLITE: "1" }, ...(o.liteOpt || {}) }), version: m.version };
    }
    return lites[name].lite;
  }
  function limited(ip) {
    const now = Date.now(), a = (hits.get(ip) || []).filter((t) => now - t < 60e3);
    a.push(now); hits.set(ip, a);
    if (hits.size > 5000) for (const [k, v] of hits) if (!v.length || now - v[v.length - 1] > 60e3) hits.delete(k);
    return a.length > perMin;
  }
  function tidy() {
    try {
      const d = path.join(dir, "cache"), fsx = fs.readdirSync(d).map((f) => ({ f: path.join(d, f), t: fs.statSync(path.join(d, f)).mtimeMs })).sort((a, b) => b.t - a.t);
      for (const x of fsx.slice(o.keep || 800)) fs.rmSync(x.f, { force: true });
    } catch (e) {}
  }
  // → { wav: Buffer, version } ；出错抛 { status, message }
  // 现在能念哪些人（发布了轻量版、服务器装了念句子的组件）
  function voices() { return sherpa && o.list ? o.list() : []; }
  // 朗读用（口令、次数、缓存在 readaloud.js 里管）：→ { promise, leave() }；who 是谁要的（轮流用），live 是不是正等着听
  function make(text, voice, { who, live = true } = {}) {
    const t = clean(text), name = check(t, voice);
    return schedule({ key: "r|" + name + "|" + t, chars: t.length, who, live, run: (fast) => once(name, t, fast) });
  }
  const clean = (text) => String(text || "").replace(/\s+/g, " ").trim();
  function check(t, voice) {
    if (!t) throw err(400, "没有要念的字");
    if (t.length > 300) throw err(400, "一次最多念 300 个字");
    const v = String(voice || "laolao-voice");
    if (!/^(laolao-voice|speaker-[\w\-]+)$/.test(v) || /-lite$/.test(v)) throw err(400, "没有这个演说人");
    if (!sherpa) throw err(503, "调度中心还没装念句子的组件（sherpa-onnx-node）");
    return v + "-lite";
  }
  async function once(name, t, fast) { const m = await model(name); if (!m) throw err(503, "这位演说人的轻量版还没发布"); const r = await engine(name, m).tts(t, { fast: !!fast }); if (r.fast) stat.fast++; return { wav: r.wav, version: m.version, fast: !!r.fast }; }
  // 声音换了版本、注音或清晰度的办法改了，以前存的就不再用
  const stamp = () => require("../app/sayclear").VER + "|" + require("../app/lite-engine").VER;
  // 开机先把模型拿下来、加载好：第一个人不用等
  async function warm() { for (const v of voices()) { try { const n = v.key + "-lite", m = await model(n); if (m) engine(n, m).warm(); } catch (e) { log("念句子：提前加载没成：" + e.message); } } }
  async function say(text, ip, voice) {
    const t = clean(text), name = check(t, voice);
    if (ip !== null && limited(ip || "?")) throw err(429, "念得太频繁了，等一会儿");
    const m = await model(name);
    if (!m) throw err(503, "这位演说人的轻量版还没发布");
    const cf = path.join(dir, "cache", crypto.createHash("sha1").update(name + "|" + m.version + "|" + stamp() + "|" + t).digest("hex").slice(0, 24) + ".wav");
    if (fs.existsSync(cf)) { const now = new Date(); try { fs.utimesSync(cf, now, now); } catch (e) {} return { wav: fs.readFileSync(cf), version: m.version, cached: true }; }
    const r = await schedule({ key: "r|" + name + "|" + t, chars: t.length, who: "ip:" + ip, live: true, run: (fast) => once(name, t, fast) }).promise;
    if (!r.fast) try { fs.writeFileSync(cf, r.wav); } catch (e) {}
    if (Math.random() < 0.02) tidy();
    return r;
  }
  function state() { return { sherpa: !!sherpa, queued: q.length + (running ? 1 : 0), waiting: q.filter((x) => x.live).length, waitSec: Math.round(waitSec()), freeMB: Math.round(freeMB()), perChar: +per.toFixed(3), ...stat, models: Object.fromEntries(Object.entries(lites).map(([k, x]) => [k, { version: x.version, mb: x.mb || 0, ...x.lite.state() }])) }; }
  function stop() { for (const x of Object.values(lites)) x.lite.stop(); }
  return { say, make, voices, warm, state, stop, model, stamp };
}

module.exports = { create };
