// 捞捞声音轻量版（laolao-voice-lite：捞捞的声音蒸馏成的 Matcha-TTS 小模型，见 recipes/voice_lite.py）
//   · 本机：sherpa-onnx 在 CPU 上念（tts-worker.js 小进程，模型只加载一次），不用显卡、不用 GPT-SoVITS，一句话零点几秒
//   · 本机太慢（念 1 秒话要算 0.8 秒以上，对话会卡）或者本机念不了：自动改成请调度中心念（/pub/tts），每隔一阵再试试本机
//   · 调度中心连不上：本机再慢也用本机
//   调度中心自己也用这个模块（不给 remote）：只在本机念
"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const { spawn } = require("child_process");

const CLEAR = require("./sayclear");   // 英文、符号换成念得出来的字；念完补清晰度、拉平音量
const NEED = ["model", "vocoder", "tokens", "lexicon"];

function create(o) {
  const log = o.log || (() => {});
  const maxRtf = o.maxRtf || 0.8;            // 念 1 秒话要算 0.8 秒以上：对话会卡，改请调度中心念
  const recheckMs = o.recheckMs || 30 * 60e3;   // 改成调度中心念以后，过半小时再试试本机（可能刚才电脑在忙）
  const st = { mode: "auto", rtf: [], why: "", lastLocal: 0, where: null };
  let wk = null, seq = 0, chain = Promise.resolve();

  // 模型文件：{ version, files: { model, vocoder, tokens, lexicon, phonefst, datefst, numberfst, info } }（模型仓库下好的那一版）
  function model() {
    const m = o.model ? o.model() : null;
    if (!m || !m.files || !NEED.every((k) => m.files[k] && fs.existsSync(m.files[k]))) return null;
    return m;
  }
  function info(m) { try { return JSON.parse(fs.readFileSync(m.files.info, "utf8")) || {}; } catch (e) { return {}; } }

  function worker(m) {
    if (wk && wk.version === m.version) return wk;
    stop();
    const un = (f) => f.replace(/app\.asar([\\/])/, "app.asar.unpacked$1");
    const script = o.workerScript || un(path.join(__dirname, "tts-worker.js"));
    const lib = o.sherpa || un(path.join(__dirname, "..", "node_modules", "sherpa-onnx-node"));
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: "1", ...(o.sherpa || fs.existsSync(lib) ? { LG_SHERPA: lib } : {}), ...(o.ort ? { LG_ORT: o.ort } : {}), ...(o.env || {}) };
    const p = (o.spawn || spawn)(o.node || process.execPath, [script], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env });
    const pend = new Map();   // 每个小进程自己的：旧进程退出时只让它自己手上的句子报错
    let buf = "", err = "";
    p.stdout.setEncoding("utf8");
    p.stdout.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); let x; try { x = JSON.parse(l); } catch (e) { continue; } const w = pend.get(x.id); if (w) { pend.delete(x.id); x.error ? w.bad(new Error(x.error)) : w.ok(x); } } });
    p.stderr.on("data", (d) => { err = (err + d).slice(-1500); });
    const dead = (why) => { if (wk && wk.p === p) wk = null; for (const [, w] of pend) w.bad(new Error(why + (err ? "：" + err.trim().split(/\r?\n/).slice(-2).join(" ") : ""))); pend.clear(); };
    p.on("error", (e) => dead("语音合成程序打不开：" + e.message));
    p.on("exit", (c) => dead("语音合成程序退出了（" + c + "）"));
    const ask = (msg, ms) => new Promise((ok, bad) => { const id = ++seq; const t = setTimeout(() => { if (pend.delete(id)) { bad(new Error("语音合成等太久了")); try { p.kill(); } catch (e) {} } }, ms || 30e3); pend.set(id, { ok: (x) => { clearTimeout(t); ok(x); }, bad: (e) => { clearTimeout(t); bad(e); } }); p.stdin.write(JSON.stringify({ id, ...msg }) + "\n"); });
    const f = m.files, inf = info(m);
    const threads = o.threads || Math.max(1, Math.min(4, (os.cpus() || []).length - 1));
    const t0 = Date.now();
    const init = ask({ init: { threads, matcha: { model: f.model, vocoder: f.vocoder, tokens: f.tokens, lexicon: f.lexicon, ...(f.vocoderfast && fs.existsSync(f.vocoderfast) ? { vocoderFast: f.vocoderfast } : {}), fsts: [f.phonefst, f.datefst, f.numberfst].filter(Boolean),
      ...(inf.noiseScale ? { noiseScale: inf.noiseScale } : {}), ...(inf.lengthScale ? { lengthScale: inf.lengthScale } : {}) } } }, 60e3)
      .then((x) => { log(`轻量版声音加载好了（${Date.now() - t0} 毫秒，${threads} 个线程）`); return x; });
    wk = { p, ask, init, version: m.version };
    init.catch(() => { try { p.kill(); } catch (e) {} });
    return wk;
  }
  function stop() { if (wk) { try { wk.p.kill(); } catch (e) {} wk = null; } }
  // 先把模型加载好（打开对话时调一下）：第一句不用等加载
  function warm() { const m = model(); if (!m || (st.mode === "server" && Date.now() - st.lastLocal < recheckMs)) return false; const w = worker(m); if (!w.hot) { w.hot = true; const out = path.join(os.tmpdir(), "laolao-lite-" + crypto.randomBytes(6).toString("hex") + ".wav"); w.init.then(() => w.ask({ text: "你好。", sid: 0, speed: 1, out })).catch(() => {}).finally(() => fs.rm(out, { force: true }, () => {})); } return true; }   // 先悄悄念一句：第一次念比后面慢不少

  // 声音包里带了快声码器的：调度中心忙、或者这台电脑算得慢（念 1 秒要算半秒以上），就用快的，音质略差一点但不用等
  let slowPc = null;
  async function local(m, text, quick) {
    const two = !!(m.files.vocoderfast && fs.existsSync(m.files.vocoderfast)); if (slowPc !== null && slowPc !== m.version) slowPc = null;
    const fast = two && (quick || slowPc === m.version);
    const out = path.join(os.tmpdir(), "laolao-lite-" + crypto.randomBytes(6).toString("hex") + ".wav");
    try {
      const w = worker(m); await w.init;
      const t1 = Date.now();
      const r = await w.ask({ text: String(text || "").slice(0, 400), sid: 0, speed: o.speed || 0.95, out, ...(fast ? { fast: true } : {}) });
      const dt = (Date.now() - t1) / 1000, secs = +r.secs || 0;
      const wav = fs.readFileSync(out);
      if (!w.used) w.used = true;   // 刚加载完的第一句总是慢的：不算进「这台电脑念得慢」
      else if (secs > 0.3 && !(fast && quick)) { st.rtf = [...st.rtf, dt / secs].slice(-3); if (two && !fast && secs > 1.5 && st.rtf.length >= 2 && avg() > (o.fastRtf || 0.5)) { slowPc = m.version; st.rtf = []; log("轻量版声音：这台电脑算得慢，改用快的声码器"); } }
      return Object.assign(wav, { fast });
    } finally { fs.rmSync(out, { force: true }); }
  }
  const avg = () => (st.rtf.length ? st.rtf.reduce((a, b) => a + b, 0) / st.rtf.length : null);

  // 一句话 → { wav: Buffer, where: "local" | "server", version }
  function tts(raw, { fast = false } = {}) {
    const text = CLEAR.readable(raw);
    if (!text) return Promise.reject(new Error("这一句没有能念的字"));
    const job = chain.then(async () => {
      const m = model();
      const serverFirst = !m || (st.mode === "server" && Date.now() - st.lastLocal < recheckMs);
      let err = null;
      if (!serverFirst) {
        try {
          st.lastLocal = Date.now();
          let wav; try { wav = await local(m, text, fast); } catch (e) { log("轻量版声音：这一句没念成（" + e.message + "），重开一次再念"); stop(); wav = await local(m, text, fast); }
          const a = avg();
          if (o.remote && a != null && st.rtf.length >= 2 && a > maxRtf) { st.mode = "server"; st.why = `这台电脑念得慢（念 1 秒话要算 ${a.toFixed(2)} 秒）`; log("轻量版声音：" + st.why + "，下一句起请调度中心念"); stop(); }
          else { st.mode = "local"; st.why = ""; }
          st.where = "local";
          return { wav, where: "local", version: m.version, fast: !!wav.fast };
        } catch (e) {
          err = e; st.mode = o.remote ? "server" : "local"; st.why = "本机念不了：" + e.message; st.lastLocal = Date.now(); log("轻量版声音：" + st.why);
        }
      }
      if (o.remote) {
        try { const r = await o.remote(text); if (r && r.wav) { st.where = "server"; return { wav: r.wav, where: "server", version: r.version || (m && m.version) || 0 }; } }
        catch (e) { err = e; log("轻量版声音：调度中心念不了（" + e.message + "）"); }
      }
      // 调度中心不行：本机再慢也念
      if (m && serverFirst) { const wav = await local(m, text); st.where = "local"; return { wav, where: "local", version: m.version }; }
      throw err || new Error("捞捞的轻量版声音还没下好，调度中心也念不了");
    });
    chain = job.catch(() => {});
    return job.then((r) => ({ ...r, wav: CLEAR.clarify(r.wav) }));
  }
  function state() { const m = model(); const a = avg(); return { local: !!m, version: m ? m.version : null, mode: st.mode, where: st.where, rtf: a == null ? null : Math.round(a * 100) / 100, why: st.why, remote: !!o.remote }; }
  return { tts, warm, stop, state, pid: () => (wk && wk.p && wk.p.pid) || 0, ready: () => !!model() || !!o.remote };
}

// 请调度中心念：发布清单的地址 → 念句子的地址（/pub/models/manifest.json → /pub/tts；/dl/models/manifest.json → /dl/tts）
function remoteFrom(sources, opt = {}) {
  const urls = (sources || []).map((u) => String(u).replace(/\/(pub|dl)\/models\/manifest\.json$/, "/$1/tts")).filter((u) => /\/(pub|dl)\/tts$/.test(u));
  const doFetch = opt.fetch || fetch;
  if (!urls.length) return null;
  return async (text) => {
    let last = null;
    for (const u of urls) {
      try {
        const r = await doFetch(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: String(text || "").slice(0, 300), ...(opt.voice ? { voice: opt.voice } : {}) }), signal: AbortSignal.timeout(opt.timeoutMs || 20000) });
        if (!r.ok) { let j = {}; try { j = await r.json(); } catch (e) {} throw new Error(j.error || "HTTP " + r.status); }
        const b = Buffer.from(await r.arrayBuffer());
        if (b.slice(0, 4).toString() !== "RIFF") throw new Error("回来的不是声音");
        return { wav: b, version: +r.headers.get("x-lite-version") || 0 };
      } catch (e) { last = e; }
    }
    throw last || new Error("调度中心念不了");
  };
}

module.exports = { create, remoteFrom, NEED };
