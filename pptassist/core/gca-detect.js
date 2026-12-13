// GCA v1.0 · 界面元素检测模型（gca-detect，可选）：OmniParser 的 icon_detect（YOLO，在 6.7 万张截图上训的「哪里能点」检测器）。
//   有它：没字的图标、按钮、输入框这些「能点的地方」由模型框出来，比 gca-icons 的连通块准得多（细线条的 ‹ › 也框得到）；
//   没它：退回 gca-icons 的连通块，照样能用。
//   跑在 onnxruntime-node 上（Windows 上先试 DirectML 走显卡），输入 640×640，一次几十毫秒。
//   模型不随安装包带，放进模型仓库的 vision 文件夹，名字 ui_detect.onnx。来源见 SOURCES——注意许可证：
//     · icon_detect（YOLOv8，Ultralytics）是 AGPL-3.0；onnx-community 有转好的 ONNX
//     · icon_detect_v3（YOLOv9-E）是 MIT，但官方只给 .pt，要自己导出成 ONNX
//   两种导出格式都认：[1, 4+类数, N]（ultralytics 默认）/ [1, N, 4+类数]（转置的）/ [1, N, 6]（带了 NMS：x1,y1,x2,y2,分数,类）
"use strict";
const fs = require("fs"), path = require("path");

const SOURCES = {
  ui_detect: [
    "https://huggingface.co/onnx-community/OmniParser-icon_detect （onnx/model.onnx，YOLOv8，AGPL-3.0）",
    "https://huggingface.co/microsoft/OmniParser-v2.0 （icon_detect_v3/model.pt，YOLOv9-E，MIT，需自己导出 ONNX）",
  ],
};
const SIZE = 640;

// 窗口那一块 → 640×640 的输入（等比缩放、四周补灰 114，和训练时一样），图是 BGRA
function letterbox(im, R) {
  const x0 = Math.max(0, Math.round(R.x)), y0 = Math.max(0, Math.round(R.y)), w = Math.min(im.w - x0, Math.round(R.w)), h = Math.min(im.h - y0, Math.round(R.h));
  const s = SIZE / Math.max(w, h), nw = Math.round(w * s), nh = Math.round(h * s), px = Math.floor((SIZE - nw) / 2), py = Math.floor((SIZE - nh) / 2);
  const t = new Float32Array(3 * SIZE * SIZE).fill(114 / 255), A = SIZE * SIZE;
  for (let y = 0; y < nh; y++) {
    const sy = y0 + Math.min(h - 1, Math.floor(y / s));
    for (let x = 0; x < nw; x++) {
      const sx = x0 + Math.min(w - 1, Math.floor(x / s)), q = (sy * im.w + sx) * 4, o = (py + y) * SIZE + px + x;
      t[o] = im.data[q + 2] / 255; t[A + o] = im.data[q + 1] / 255; t[2 * A + o] = im.data[q] / 255;
    }
  }
  return { t, s, px, py, x0, y0 };
}

const iou = (a, b) => { const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)), iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)), I = ix * iy; return I / (a.w * a.h + b.w * b.h - I || 1); };
function nms(boxes, thr) { boxes.sort((a, b) => b.score - a.score); const keep = []; for (const b of boxes) if (keep.every((k) => iou(k, b) < thr)) keep.push(b); return keep; }

// 模型输出 → 640 坐标系的框
function decode(data, dims, conf = 0.1) {
  const out = [];
  if (dims.length === 3 && dims[2] === 6 && dims[1] <= 1000) {
    for (let i = 0; i < dims[1]; i++) { const o = i * 6, sc = data[o + 4]; if (sc >= conf) out.push({ x: data[o], y: data[o + 1], w: data[o + 2] - data[o], h: data[o + 3] - data[o + 1], score: sc }); }
    return out;
  }
  const [, a, b] = dims, ch = Math.min(a, b), n = Math.max(a, b), tr = a > b;   // tr：[1, N, 4+类]
  const at = (c, i) => (tr ? data[i * ch + c] : data[c * n + i]);
  for (let i = 0; i < n; i++) {
    let sc = 0; for (let c = 4; c < ch; c++) sc = Math.max(sc, at(c, i));
    if (sc < conf) continue;
    const cx = at(0, i), cy = at(1, i), w = at(2, i), h = at(3, i);
    out.push({ x: cx - w / 2, y: cy - h / 2, w, h, score: sc });
  }
  return out;
}

function create(o = {}) {
  const log = o.log || (() => {});
  let ort = o.ort || null, sess = o.session || null, tried = false, bad = "", inName = "images";
  const stat = { runs: 0, ms: 0, boxes: 0 };
  const now = o.now || Date.now;
  async function load() {
    if (sess) return true;
    if (tried) return false; tried = true;
    try {
      const dir = typeof o.dir === "function" ? o.dir() : o.dir || "";
      const f = path.join(dir, "ui_detect.onnx");
      if (!fs.existsSync(f)) { bad = "没有 ui_detect.onnx"; return false; }
      if (!ort) { try { ort = require("onnxruntime-node"); } catch (e) { bad = "没装 onnxruntime-node"; return false; } }
      const eps = process.platform === "win32" ? ["dml", "cpu"] : ["cpu"];
      try { sess = await ort.InferenceSession.create(f, { executionProviders: eps }); } catch (e) { sess = await ort.InferenceSession.create(f); }
      log("GCA：界面元素检测模型装上了（ui_detect.onnx）");
      return true;
    } catch (e) { bad = String(e.message || e).slice(0, 120); log("GCA：界面元素检测模型没装上：" + bad); return false; }
  }
  // 窗口 R（整屏像素）里能点的地方，返回整屏像素的框
  async function detect(im, R, d = {}) {
    if (!(await load())) return null;
    if (sess.inputNames && sess.inputNames[0]) inName = sess.inputNames[0];
    const L = letterbox(im, R), t0 = now();
    const T = ort.Tensor ? new ort.Tensor("float32", L.t, [1, 3, SIZE, SIZE]) : { data: L.t, dims: [1, 3, SIZE, SIZE] };
    const res = await sess.run({ [inName]: T });
    const outT = res[(sess.outputNames && sess.outputNames[0]) || Object.keys(res)[0]];
    stat.runs++; stat.ms += now() - t0;
    const raw = nms(decode(outT.data, outT.dims, d.conf || 0.1), d.iou || 0.5);
    const boxes = raw.map((b) => ({ x: L.x0 + (b.x - L.px) / L.s, y: L.y0 + (b.y - L.py) / L.s, w: b.w / L.s, h: b.h / L.s, score: b.score })).filter((b) => b.w >= 4 && b.h >= 4);
    stat.boxes += boxes.length;
    return boxes;
  }
  return { detect, load, ready: () => !!sess, why: () => bad, stats: () => ({ ...stat, avgMs: stat.runs ? Math.round(stat.ms / stat.runs) : 0 }) };
}

module.exports = { create, letterbox, decode, nms, iou, SOURCES, SIZE };
