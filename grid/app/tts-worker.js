// 捞小智 · 语音合成的小进程（Kokoro / 捞捞声音轻量版 Matcha 都用它）（用 Electron 自带的 Node 跑：ELECTRON_RUN_AS_NODE=1）
//   模型只加载一次；一行一个 JSON：{ id, init: {...路径} } 或 { id, text, sid, speed, out } → 一行回复 { id, ok } / { id, error }
//   中文走 JSON（UTF-8），不经过命令行参数（Windows 上命令行里的中文会变成乱码）
"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");
let S = null, tts = null, lite = null, chain = Promise.resolve();
const reply = (o) => process.stdout.write(JSON.stringify(o) + "\n");
// 在服务器上：让着网站和调度中心（CPU 排后面；内存真不够时，系统先关它，不关调度中心）
if (process.env.LG_POLITE) { try { os.setPriority(0, 10); } catch (e) {} try { fs.writeFileSync("/proc/self/oom_score_adj", "800"); } catch (e) {} }
let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => {
  buf += d; let i;
  while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (line.trim()) chain = chain.then(() => handle(line)); }
});
process.stdin.on("end", () => chain.then(() => process.exit(0)));
// 轻量版优先用自己的引擎（整句念，清楚得多）；加载不了再退回 sherpa-onnx
async function loadLite(x, threads) {
  let ort = null;
  // 装了原生版就用原生版（服务器上 voice-setup.sh 装的，快 4 倍）；没有就用自带的 WebAssembly 版
  if (process.env.LG_ORT && fs.existsSync(process.env.LG_ORT)) { try { ort = require(process.env.LG_ORT); } catch (e) { ort = null; process.stderr.write("原生推理组件用不了，改用自带的：" + (e && e.message) + "\n"); } }
  if (!ort) {
    if (os.totalmem() < 3.5e9) throw new Error("内存不到 4G，自带版要占六七百 MB");
    const { pathToFileURL } = require("url"), dir = path.join(__dirname, "ort");
    // 多线程时它会把本地的 .mjs 先取下来、包成 blob 再加载，Node 不认 blob 模块：这两步直接指回本地文件
    const mjs = pathToFileURL(path.join(dir, "ort-wasm-simd-threaded.mjs")).href, net = globalThis.fetch;
    globalThis.fetch = async (u, q) => (String((u && u.href) || (u && u.url) || u).startsWith("file:") ? new Response("") : net(u, q)); URL.createObjectURL = () => mjs; URL.revokeObjectURL = () => {};
    ort = require(path.join(dir, "ort.wasm.min.js"));
    ort.env.wasm.wasmPaths = pathToFileURL(dir).href + "/"; ort.env.wasm.wasmBinary = fs.readFileSync(path.join(dir, "ort-wasm-simd-threaded.wasm")); ort.env.wasm.numThreads = Math.max(1, Math.min(4, threads || 2));
  } else ort.lgNative = true;
  const big = (f) => (ort.lgNative ? f : fs.readFileSync(f));   // 原生版直接读文件，少占一份内存
  return require("./lite-engine").create({ ort, model: big(x.model), vocoder: big(x.vocoder), ...(x.vocoderFast ? { vocoderFast: big(x.vocoderFast) } : {}), tokens: fs.readFileSync(x.tokens, "utf8"), lexicon: fs.readFileSync(x.lexicon, "utf8"), noise: x.noiseScale, length: x.lengthScale, threads });
}
function saveWav(f, x, rate) {
  const b = Buffer.alloc(44 + x.length * 2); b.write("RIFF", 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(x[i] * 32767))), 44 + i * 2); fs.writeFileSync(f, b);
}
async function handle(line) {
  let m; try { m = JSON.parse(line); } catch (e) { return; }
  try {
    if (m.init) {
      if (m.init.matcha && process.env.LG_LITE_ENGINE !== "sherpa") { try { lite = await loadLite(m.init.matcha, m.init.threads); return reply({ id: m.id, ok: true, rate: lite.rate, engine: "ort" }); } catch (e) { lite = null; process.stderr.write("自己的朗读引擎没起来，改用 sherpa-onnx：" + (e && e.message) + "\n"); } }
      S = S || require(process.env.LG_SHERPA || "sherpa-onnx-node");
      // 捞捞声音轻量版（Matcha-TTS + vocos 声码器）：init.matcha 给的是各个文件的路径（模型仓库里下好的那一版）
      if (m.init.matcha) {
        const x = m.init.matcha;
        tts = new S.OfflineTts({
          model: { matcha: { acousticModel: x.model, vocoder: x.vocoder, lexicon: x.lexicon, tokens: x.tokens, ...(x.noiseScale ? { noiseScale: x.noiseScale } : {}), ...(x.lengthScale ? { lengthScale: x.lengthScale } : {}) },
            debug: false, numThreads: m.init.threads || 2, provider: "cpu" },
          maxNumSentences: 1, ...(x.fsts && x.fsts.length ? { ruleFsts: x.fsts.filter((y) => fs.existsSync(y)).join(",") } : {}),
        });
        return reply({ id: m.id, ok: true, rate: tts.sampleRate });
      }
      const d = m.init.dir, f = (n) => path.join(d, n);
      const fsts = ["date-zh.fst", "phone-zh.fst", "number-zh.fst"].map(f).filter((x) => fs.existsSync(x)).join(",");
      tts = new S.OfflineTts({
        model: { kokoro: { model: f("model.onnx"), voices: f("voices.bin"), tokens: f("tokens.txt"), dataDir: f("espeak-ng-data"), lexicon: [f("lexicon-us-en.txt"), f("lexicon-zh.txt")].filter((x) => fs.existsSync(x)).join(","), ...(fs.existsSync(f("dict")) ? { dictDir: f("dict") } : {}) },
          debug: false, numThreads: m.init.threads || 2, provider: "cpu" },
        maxNumSentences: 1, ...(fsts ? { ruleFsts: fsts } : {}),
      });
      return reply({ id: m.id, ok: true, rate: tts.sampleRate });
    }
    if (lite) { const a = await lite.say(String(m.text || ""), +m.speed || 1.0, !!m.fast); saveWav(m.out, a.samples, a.sampleRate); return reply({ id: m.id, ok: true, secs: a.samples.length / a.sampleRate }); }
    if (!tts) throw new Error("还没加载模型");
    // 2.x：tts.generate({ text, generationConfig: new GenerationConfig({ sid, speed }) })；老版本：generate({ text, sid, speed })
    const text = String(m.text || ""), sid = m.sid | 0, speed = +m.speed || 1.0;
    // enableExternalBuffer: false —— Electron 不许原生模块把内存直接交给 JS（报「External buffers are not allowed」），让它复制一份
    const a = S.GenerationConfig ? tts.generate({ text, generationConfig: new S.GenerationConfig({ sid, speed, silenceScale: 0.2 }), enableExternalBuffer: false }) : tts.generate({ text, sid, speed, enableExternalBuffer: false });
    S.writeWave(m.out, { samples: a.samples, sampleRate: a.sampleRate });
    reply({ id: m.id, ok: true, secs: a.samples.length / (a.sampleRate || 1) });
  } catch (e) { reply({ id: m.id, error: String((e && e.message) || e) }); }
}
