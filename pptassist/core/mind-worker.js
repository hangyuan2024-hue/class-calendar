// 「它眼里的样子」的分块线程（core/mind.js 开的）：拿到窗口那一块的像素，切出底色和几大块（标题栏、侧栏、列表、内容……各自什么颜色）。
//   别的（字、按钮、图标、结构）主线程按理解直接画，不在这里。
//   分块要几十毫秒，放在主线程里会让点鼠标、等画面稳的那些步骤跟着慢；画面大体没变（16×12 个点的颜色一样）就用上次的
"use strict";
const { parentPort } = require("worker_threads");
const REDRAW = require("./sight-redraw");

let memo = null;
function sig(img) { const out = []; for (let j = 0; j < 12; j++) for (let i = 0; i < 16; i++) { const x = Math.min(img.w - 1, Math.round((i + 0.5) * img.w / 16)), y = Math.min(img.h - 1, Math.round((j + 0.5) * img.h / 12)), k = (y * img.w + x) * 4; out.push((img.data[k] >> 5) + "" + (img.data[k + 1] >> 5) + (img.data[k + 2] >> 5)); } return img.w + "x" + img.h + ":" + out.join(""); }

function compute(job) {
  const img = { w: job.w, h: job.h, data: job.data }, k = sig(img);
  if (memo && memo.k === k) return { ...memo.out, cached: true };
  const sc = REDRAW.scene({ img, win: { x: 0, y: 0, w: job.w, h: job.h }, els: [] });
  const out = { bg: null, blocks: [] };
  for (const it of sc.items) {
    if (it.t === "rect" && it.src === "window") out.bg = it.fill;
    else if (it.t === "rect" && it.src === "block") out.blocks.push({ x: it.x, y: it.y, w: it.w, h: it.h, c: it.fill });
  }
  memo = { k, out };
  return out;
}

parentPort.on("message", (job) => {
  let res;
  try { res = { id: job.id, ok: true, out: compute(job) }; } catch (e) { res = { id: job.id, ok: false, err: String((e && e.message) || e) }; }
  parentPort.postMessage(res);
});
