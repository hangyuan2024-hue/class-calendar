// 我的课 · 录音转文字的小进程：ffmpeg 解码 → 按停顿切成十几秒一段 → 语音识别（sherpa-onnx，paraformer 小模型，CPU）
//   第二遍（segs 有东西）：按第一遍切好的时间，换一个更准的模型再听一次，两遍对得上的才算听清
//   参数：一个 JSON { file, from, ffmpeg, sherpa, model, kind, segs }；一行一个结果 { t0, t1, text } / { at } 进度 / { done }
//   让着别的程序（CPU 排最后、内存不够时系统先关它）；从 from 秒接着转，重启不用从头来
"use strict";
const fs = require("fs"), os = require("os"), path = require("path"), { spawn } = require("child_process");
const o = JSON.parse(process.argv[2]); if (o.stdin) o.segs = JSON.parse(fs.readFileSync(0, "utf8"));
const SR = 16000, say = (x) => process.stdout.write(JSON.stringify(x) + "\n");
try { os.setPriority(0, 15); } catch (e) {} try { fs.writeFileSync("/proc/self/oom_score_adj", "900"); } catch (e) {}
const S = require(o.sherpa), rec = new S.OfflineRecognizer({ featConfig: { sampleRate: SR, featureDim: 80 }, modelConfig: { [o.kind || "paraformer"]: { model: path.join(o.model, "model.int8.onnx") }, tokens: path.join(o.model, "tokens.txt"), numThreads: 1, provider: "cpu", debug: 0 } });
const ff = spawn(o.ffmpeg || "ffmpeg", ["-hide_banner", "-loglevel", "error", ...(o.from ? ["-ss", String(o.from)] : []), "-i", o.file, "-ac", "1", "-ar", String(SR), "-f", "s16le", "pipe:1"], { stdio: ["ignore", "pipe", "pipe"] });
let err = ""; ff.stderr.on("data", (d) => (err = (err + d).slice(-400)));
const F = SR / 50;   // 20 毫秒一格
let buf = [], n = 0, pos = 0, rest = Buffer.alloc(0), floor = 0.004, quiet = 0, cutAt = -1, cutE = 1, speech = 0;
function hear(seg, e) {
  const g = Math.min(12, 0.08 / (e || 1)), y = g > 1.3 ? Float32Array.from(seg, (x) => Math.max(-1, Math.min(1, x * g))) : Float32Array.from(seg);   // 坐后排录的声音小：拉大一点再认
  const st = rec.createStream(); st.acceptWaveform({ sampleRate: SR, samples: y }); rec.decode(st); return String(rec.getResult(st).text || "").replace(/(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g, "").trim();
}
// 第二遍：时间段是现成的，边解码边切
const Q = (o.segs || []).slice(); let base = (o.from || 0) * SR;
function again(x) {
  buf.push(x); n += x.length; while (Q.length && base + n >= Q[0][2] * SR) take();
  if (n > SR * 40 && (!Q.length || Q[0][1] * SR > base + n)) { buf = []; base += n; n = 0; }
}
function take() {
  const [id, t0, t1] = Q.shift(), all = new Float32Array(n); let k = 0; for (const b of buf) { all.set(b, k); k += b.length; }
  const a = Math.max(0, Math.round(t0 * SR - base)), z = Math.min(n, Math.round(t1 * SR - base)), seg = all.subarray(a, z); let e = 0; for (const v of seg) e += v * v; e = Math.sqrt(e / (seg.length || 1));
  if (seg.length > SR * 0.4) say({ id, text: hear(seg, e) }); say({ at: t1 }); buf = [all.slice(a)]; base += a; n -= a;
}
function flush(upto) {
  const all = new Float32Array(n); let k = 0; for (const b of buf) { all.set(b, k); k += b.length; }
  const seg = all.subarray(0, upto), tail = all.slice(upto), t0 = (o.from || 0) + pos / SR; pos += upto; buf = tail.length ? [tail] : []; n = tail.length; cutAt = -1; cutE = 1;
  let e = 0; for (const x of seg) e += x * x; e = Math.sqrt(e / (seg.length || 1));
  if (seg.length > SR * 0.6 && e > 0.0012 && speech > 12) { const text = hear(seg, e); if (text.replace(/[嗯啊呃哦，。\s]/g, "").length >= 2) say({ t0: +t0.toFixed(1), t1: +(t0 + seg.length / SR).toFixed(1), text }); }
  speech = 0; say({ at: +((o.from || 0) + pos / SR).toFixed(1) });
}
function frame(x) {
  let e = 0; for (const v of x) e += v * v; e = Math.sqrt(e / x.length); floor = e < floor ? floor * 0.9 + e * 0.1 : floor * 0.9995 + e * 0.0005;
  buf.push(x); n += x.length; const loud = e > Math.max(0.003, floor * 2.2); quiet = loud ? 0 : quiet + 1; if (loud) speech++;
  if (n > SR * 6 && e <= cutE) { cutE = e; cutAt = n; }
  if ((n > SR * 8 && quiet >= 18) || (n > SR * 4 && quiet >= 40)) flush(n - Math.floor(quiet / 2) * F); else if (n > SR * 14) flush(cutAt > 0 ? cutAt : n);
}
ff.stdout.on("data", (d) => { rest = rest.length ? Buffer.concat([rest, d]) : d; const m = Math.floor(rest.length / 2 / F); for (let i = 0; i < m; i++) { const x = new Float32Array(F); for (let k = 0; k < F; k++) x[k] = rest.readInt16LE((i * F + k) * 2) / 32768; o.segs ? again(x) : frame(x); } rest = rest.subarray(m * F * 2); });
ff.on("error", (e) => { say({ error: "ffmpeg 打不开：" + e.message }); process.exit(1); });
ff.on("close", (c) => { if (c && !pos && !n && !base) { say({ error: "这个录音打不开" + (err ? "：" + err.split("\n")[0].slice(0, 120) : "") }); process.exit(1); } if (o.segs) while (Q.length && n) take(); else if (n) flush(n); say({ done: true, secs: +((o.from || 0) + pos / SR).toFixed(1) }); process.exit(0); });
