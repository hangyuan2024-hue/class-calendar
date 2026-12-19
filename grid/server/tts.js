// 调度中心帮低配电脑念句子（POST /pub/tts、/dl/tts，{ text, voice } → wav）：用这位演说人最新发布的轻量版（voice + "-lite"，
//   比如 speaker-zhao-lite；不说是谁就是捞捞 laolao-voice-lite），CPU 上念
//   · 老师端先在本机念；本机太慢、念不了才来这里（见 app/litevoice.js）
//   · 要在服务器上装一次 sherpa-onnx-node（装在数据文件夹里，不碰代码目录）：npm install --prefix /var/lib/laolao-grid/sherpa sherpa-onnx-node@2.0.2
//   · 防滥用：一句最多 300 字；同一个 IP 每分钟最多 40 句；排队超过 30 句直接说忙；念过的句子存下来（最多 3000 句），同一句不重念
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
  let queued = 0;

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
      lites[name] = { lite: (o.liteFactory || lite().create)({ model: () => m, sherpa, ort: ortDir(), node: process.execPath, threads: o.threads || 2, log, ...(o.liteOpt || {}) }), version: m.version };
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
      for (const x of fsx.slice(o.keep || 3000)) fs.rmSync(x.f, { force: true });
    } catch (e) {}
  }
  // → { wav: Buffer, version } ；出错抛 { status, message }
  // 现在能念哪些人（发布了轻量版、服务器装了念句子的组件）
  function voices() { return sherpa && o.list ? o.list() : []; }
  // 朗读用（口令、次数在 readaloud.js 里管）：不按句数限制，排队走同一条
  const make = (text, voice) => say(text, null, voice);
  // 开机先把模型拿下来、加载好：第一个人不用等
  async function warm() { for (const v of voices()) { try { const n = v.key + "-lite", m = await model(n); if (m) engine(n, m).warm(); } catch (e) { log("念句子：提前加载没成：" + e.message); } } }
  async function say(text, ip, voice) {
    const t = String(text || "").replace(/\s+/g, " ").trim();
    const err = (status, message) => Object.assign(new Error(message), { status });
    if (!t) throw err(400, "没有要念的字");
    if (t.length > 300) throw err(400, "一次最多念 300 个字");
    if (ip !== null && limited(ip || "?")) throw err(429, "念得太频繁了，等一会儿");
    const v = String(voice || "laolao-voice");
    if (!/^(laolao-voice|speaker-[\w\-]+)$/.test(v) || /-lite$/.test(v)) throw err(400, "没有这个演说人");
    const name = v + "-lite";
    if (!sherpa) throw err(503, "调度中心还没装念句子的组件（sherpa-onnx-node）");
    const m = await model(name);
    if (!m) throw err(503, "这位演说人的轻量版还没发布");
    const cf = path.join(dir, "cache", crypto.createHash("sha1").update(name + "|" + m.version + "|" + require("../app/sayclear").VER + "|" + t).digest("hex").slice(0, 24) + ".wav");
    if (fs.existsSync(cf)) { const now = new Date(); try { fs.utimesSync(cf, now, now); } catch (e) {} return { wav: fs.readFileSync(cf), version: m.version, cached: true }; }
    if (queued >= maxQueue) throw err(503, "调度中心正忙，等一会儿");
    queued++;
    try {
      const r = await engine(name, m).tts(t);
      fs.writeFileSync(cf, r.wav);
      if (Math.random() < 0.02) tidy();
      return { wav: r.wav, version: m.version };
    } finally { queued--; }
  }
  function state() { return { sherpa: !!sherpa, queued, models: Object.fromEntries(Object.entries(lites).map(([k, x]) => [k, { version: x.version, ...x.lite.state() }])) }; }
  function stop() { for (const x of Object.values(lites)) x.lite.stop(); }
  return { say, make, voices, warm, state, stop, model };
}

module.exports = { create };
