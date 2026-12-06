// 「它眼里的样子」的计算线程（core/mind.js 开的）：拿到窗口那一块的像素和看懂的东西，算出要画什么。
//   在另一个线程里算：分块找底色、每段字的颜色这些要几十毫秒，放在主线程里会让点鼠标、等画面稳的那些步骤跟着慢
"use strict";
const { parentPort } = require("worker_threads");
const REDRAW = require("./sight-redraw");
const SH = require("./sight-shape");
const r1 = (v) => Math.round(v * 10) / 10;

// 省时间：分块（最慢的一步）只在画面大体变了时重算——按 16×12 个点的颜色比，一样就用上次的；
//   同一段字（同一个编号、同一个位置、同样的字）颜色不重新量
let blocksMemo = null; const styleMemo = new Map();
function sig(img) { const out = []; for (let j = 0; j < 12; j++) for (let i = 0; i < 16; i++) { const x = Math.min(img.w - 1, Math.round((i + 0.5) * img.w / 16)), y = Math.min(img.h - 1, Math.round((j + 0.5) * img.h / 12)), k = (y * img.w + x) * 4; out.push((img.data[k] >> 5) + "" + (img.data[k + 1] >> 5) + (img.data[k + 2] >> 5)); } return img.w + "x" + img.h + ":" + out.join(""); }
function blocksOf(img, W0) {
  const k = sig(img);
  if (blocksMemo && blocksMemo.k === k) { stat.blockHits++; return blocksMemo.b; }
  const b = REDRAW.blocks(img, W0); blocksMemo = { k, b }; return b;
}
function styleOf(img, e) {
  const k = e.id + "|" + Math.round(e.box.x) + "," + Math.round(e.box.y) + "," + Math.round(e.box.w) + "|" + (e.text || e.label || "");
  if (styleMemo.has(k)) { stat.styleHits++; return styleMemo.get(k); }
  const st = SH.textStyle(img, e.box); if (styleMemo.size > 600) styleMemo.clear(); styleMemo.set(k, st); return st;
}
const stat = { blockHits: 0, styleHits: 0 };
function compute(job) {
  const img = { w: job.w, h: job.h, data: job.data };
  const sc = REDRAW.scene({ img, win: { x: 0, y: 0, w: job.w, h: job.h }, els: job.els, panels: [], regions: job.regions, ads: job.ads, overlay: job.overlay, blocksOf, styleOf });
  const out = { bg: null, blocks: [], boxes: [], texts: [], glyphs: [], marks: sc.marks, counts: sc.counts, hits: { ...stat } };
  for (const it of sc.items) {
    if (it.t === "rect" && it.src === "window") out.bg = it.fill;
    else if (it.t === "rect" && it.src === "block") out.blocks.push({ x: it.x, y: it.y, w: it.w, h: it.h, c: it.fill });
    else if (it.t === "rect") out.boxes.push({ x: it.x, y: it.y, w: it.w, h: it.h, r: it.r || 0, fill: it.fill, stroke: it.stroke });
    else if (it.t === "text") out.texts.push({ x: it.x, y: it.y, w: it.w, h: it.h, s: String(it.s).slice(0, 40), c: it.color, b: it.bold ? 1 : 0 });
    else if (it.t === "glyph") out.glyphs.push({ x: r1(it.x), y: r1(it.y), w: r1(it.w), h: r1(it.h), d: it.d, c: it.fill, named: it.means ? 1 : 0, label: it.means || "", src: it.src || "" });
  }
  return out;
}

parentPort.on("message", (job) => {
  let res;
  try { res = { id: job.id, ok: true, out: compute(job) }; } catch (e) { res = { id: job.id, ok: false, err: String((e && e.message) || e) }; }
  parentPort.postMessage(res);
});
