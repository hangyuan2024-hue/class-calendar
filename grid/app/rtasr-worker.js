// 捞小智 · 实时听写的小进程（Electron 当 Node 跑：ELECTRON_RUN_AS_NODE=1）
//   一行一个 JSON：{ init: { dir, threads, endSil } } → { ready }；{ pcm: base64 的 16k 单声道 float32 } → 字变了就回 { text, final:false }，
//   一句说完（停顿 endSil 秒）回 { text, final:true }；{ flush } 把正在说的这句收尾；出错回 { error }
"use strict";
const fs = require("fs");
const path = require("path");
let S = null, rec = null, st = null, last = "";
const reply = (o) => process.stdout.write(JSON.stringify(o) + "\n");
let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => {
  buf += d; let i;
  while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (line.trim()) handle(line); }
});
process.stdin.on("end", () => process.exit(0));
function result() { const r = rec.getResult(st); return String((r && r.text) || "").trim(); }
function endUtt() {
  // 流式模型句尾要补一点静音，最后几个字才出得来
  st.acceptWaveform({ sampleRate: 16000, samples: new Float32Array(16000 * 0.3) });
  while (rec.isReady(st)) rec.decode(st);
  const t = result();
  if (t) reply({ text: t, final: true });
  rec.reset(st); last = "";
}
function handle(line) {
  let m; try { m = JSON.parse(line); } catch (e) { return; }
  try {
    if (m.init) {
      S = S || require(process.env.LG_SHERPA || "sherpa-onnx-node");
      const d = m.init.dir, f = (n) => path.join(d, n);
      if (!fs.existsSync(f("model.int8.onnx"))) throw new Error("实时听写模型不在：" + d);
      rec = new S.OnlineRecognizer({
        featConfig: { sampleRate: 16000, featureDim: 80 },
        modelConfig: { zipformer2Ctc: { model: f("model.int8.onnx") }, tokens: f("tokens.txt"), numThreads: m.init.threads || 2, provider: "cpu", debug: 0 },
        decodingMethod: "greedy_search",
        enableEndpoint: true,
        // 规则 1：一直没说话 2.4 秒；规则 2：说过话以后停顿 endSil 秒（命令要快）；规则 3：一句最长 20 秒
        rule1MinTrailingSilence: 2.4, rule2MinTrailingSilence: m.init.endSil || 0.6, rule3MinUtteranceLength: 20,
        ...(fs.existsSync(f("itn_zh_number.fst")) ? { ruleFsts: f("itn_zh_number.fst") } : {}),
      });
      st = rec.createStream();
      return reply({ ready: true });
    }
    if (!rec) throw new Error("还没加载模型");
    if (m.pcm) {
      const b = Buffer.from(m.pcm, "base64");
      const f32 = new Float32Array(b.buffer, b.byteOffset, Math.floor(b.byteLength / 4));
      st.acceptWaveform({ sampleRate: 16000, samples: Float32Array.from(f32) });
      while (rec.isReady(st)) rec.decode(st);
      if (rec.isEndpoint(st)) { const t = result(); if (t) reply({ text: t, final: true }); rec.reset(st); last = ""; return; }
      const t = result();
      if (t && t !== last) { last = t; reply({ text: t, final: false }); }
      return;
    }
    if (m.flush) return endUtt();
  } catch (e) { reply({ error: String((e && e.message) || e), soft: !m.init }); }
}
