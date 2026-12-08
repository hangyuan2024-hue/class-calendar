// 本机识别画面的小模型：认字用百度飞桨 PP-OCR 的手机版识别模型（PP-OCRv5_mobile_rec，Apache-2.0，官方用知识蒸馏训出来的小模型，十几 MB）
//   世界引擎（lg-world）已经把每一行字框出来了，这里只做「这一行写的是什么」：一行一张小图进去，一次几毫秒，比整屏 OCR 快得多
//   跑在 onnxruntime 上（Windows 上可以用 DirectML 走显卡）。模型和运行库都不随安装包带：
//     · 模型：放在模型仓库的 vision 文件夹里（rec.onnx + dict.txt），第一次用时由模型仓库下载（官方来源见 SOURCES）
//     · 运行库：onnxruntime-node（装了才用）
//   哪样没有都不要紧：世界之眼（world-eye.js）退回 Windows 自带的 OCR，照样能用
"use strict";
const fs = require("fs"), path = require("path");

// 官方来源（下载时以这里为准，国内镜像由模型仓库换成自家存储）
const SOURCES = {
  rec: [
    "https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_rec_onnx",                     // 飞桨官方转好的 ONNX
    "https://www.modelscope.cn/models/RapidAI/RapidOCR （onnx/PP-OCRv5/rec/ch_PP-OCRv5_rec_mobile_infer.onnx）",   // RapidOCR 托管（国内）
  ],
  dict: ["https://github.com/PaddlePaddle/PaddleOCR （ppocr/utils/dict/ppocrv5_dict.txt）"],
  license: "Apache-2.0",
};
const H = 48;   // 识别模型要的行高

function create(o = {}) {
  const log = o.log || (() => {});
  const dir = typeof o.dir === "function" ? o.dir() : o.dir || "";
  let ort = o.ort || null, sess = o.session || null, dict = o.dict || null, tried = false, bad = "";
  async function load() {
    if (sess && dict) return true;
    if (tried) return false; tried = true;
    try {
      const rec = path.join(dir, "rec.onnx"), dt = path.join(dir, "dict.txt");
      if (!dict) { if (!fs.existsSync(dt)) { bad = "没有 dict.txt"; return false; } dict = fs.readFileSync(dt, "utf8").split(/\r?\n/).filter((l, i, a) => l !== "" || i < a.length - 1); }
      if (!sess) {
        if (!fs.existsSync(rec)) { bad = "没有 rec.onnx"; return false; }
        if (!ort) { try { ort = require("onnxruntime-node"); } catch (e) { bad = "没装 onnxruntime-node"; return false; } }
        const eps = process.platform === "win32" ? ["dml", "cpu"] : ["cpu"];
        try { sess = await ort.InferenceSession.create(rec, { executionProviders: eps }); } catch (e) { sess = await ort.InferenceSession.create(rec); }
      }
      log(`本机小模型：认字模型（PP-OCRv5 手机版）装上了，${dict.length} 个字`);
      return true;
    } catch (e) { bad = String(e.message || e).slice(0, 120); log("本机小模型：认字模型没装上：" + bad); return false; }
  }
  // 一行字的小图（RGBA）→ 模型的输入：高缩到 48、宽按比例（8 的倍数、最多 1280），BGR、(x/255-0.5)/0.5，CHW
  function prep(img) {
    const w = Math.max(8, Math.min(1280, Math.ceil((img.w * H) / Math.max(1, img.h) / 8) * 8));
    const out = new Float32Array(3 * H * w), plane = H * w;
    for (let y = 0; y < H; y++) {
      const sy = Math.min(img.h - 1, Math.floor(((y + 0.5) * img.h) / H));
      for (let x = 0; x < w; x++) {
        const sx = Math.min(img.w - 1, Math.floor(((x + 0.5) * img.w) / w)), i = (sy * img.w + sx) * 4;
        out[y * w + x] = (img.data[i + 2] / 255 - 0.5) / 0.5;               // B
        out[plane + y * w + x] = (img.data[i + 1] / 255 - 0.5) / 0.5;       // G
        out[2 * plane + y * w + x] = (img.data[i] / 255 - 0.5) / 0.5;       // R
      }
    }
    return { data: out, w };
  }
  // CTC 贪心解码：每一步取最大的那个，连着一样的并成一个，去掉空白（0）；最后一类是空格
  function decode(probs, T, C) {
    let s = "", prev = -1, sum = 0, n = 0;
    for (let t = 0; t < T; t++) {
      let k = 0, m = -Infinity;
      for (let c = 0; c < C; c++) { const v = probs[t * C + c]; if (v > m) { m = v; k = c; } }
      if (k !== prev && k !== 0) { s += k - 1 < dict.length ? dict[k - 1] : " "; sum += m; n++; }
      prev = k;
    }
    return { text: s.trim(), conf: n ? sum / n : 0 };
  }
  async function read(img) {
    if (!img || img.h < 6 || img.w < 4 || !(await load())) return null;
    const p = prep(img);
    const feeds = { [sess.inputNames ? sess.inputNames[0] : "x"]: new (ort ? ort.Tensor : Tensor0)("float32", p.data, [1, 3, H, p.w]) };
    const r = await sess.run(feeds), out = r[sess.outputNames ? sess.outputNames[0] : Object.keys(r)[0]];
    const [, T, C] = out.dims;
    const d = decode(out.data, T, C);
    return d.conf >= 0.5 && d.text ? d.text : null;
  }
  return { read, load, available: async () => load(), why: () => bad, decode: (p, T, C) => { if (!dict) return null; return decode(p, T, C); }, prep, SOURCES };
}
// 没有 onnxruntime 时测试用的张量
function Tensor0(type, data, dims) { this.type = type; this.data = data; this.dims = dims; }

module.exports = { create, SOURCES };
