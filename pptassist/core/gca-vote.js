// GCA v3 · 多帧投票（gca-vote）：同一块像素没变、几次认出来的字却不一样——那是认字的偶然错，不是屏幕变了。
//   每一段字记着它那块像素的指纹（逐像素的精确哈希）和最近几次认出来的字；这一次像素指纹一样、字不一样：
//     最近几次里多数一致的那个算数（「晴天」「晴大」「晴天」→「晴天」）；打平定不下来：标 uncertain（草图上画虚线框、编号加「?」，云端自己看）。
//   为什么有用：两次独立的偶然错撞成同一个错的机会很小（2% × 2%）；为什么不是万能的：同一个字体次次认错（系统性的错）投票救不了，
//     那种靠控件接口和认字两个来源对不上时标不确定（gca-sketch）。
//   只动 OCR 认出来的字；控件接口报的名字不投票（它不是认出来的）。
"use strict";
const TXT = require("./sight-text");

// 那一块像素的指纹：每个像素都算进去的精确哈希（FNV-1a）。只有一模一样的像素才算「没变」——
//   粗指纹（几格平均亮度）会把同一位置换了一行字当成没变（字形相近），投票就会把真变化改回去
function sig(img, win, box) {
  if (!img || !box) return "";
  const kx = img.w / win.w, ky = img.h / win.h, x0 = Math.max(0, Math.round((box.x - win.x) * kx)), y0 = Math.max(0, Math.round((box.y - win.y) * ky));
  const x1 = Math.min(img.w, Math.round((box.x - win.x + box.w) * kx)), y1 = Math.min(img.h, Math.round((box.y - win.y + box.h) * ky));
  if (x1 - x0 < 2 || y1 - y0 < 2) return "";
  let h = 0x811c9dc5;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const q = (y * img.w + x) * 4; h = Math.imul(h ^ img.data[q], 16777619); h = Math.imul(h ^ img.data[q + 1], 16777619); h = Math.imul(h ^ img.data[q + 2], 16777619); }
  return (h >>> 0).toString(16) + ":" + (x1 - x0) + "x" + (y1 - y0);
}

// 一个窗口一份记忆：指纹 → 最近几次认出来的字
function create(o = {}) {
  const keep = o.keep || 5, mem = new Map();   // key = 窗口 + 指纹
  let fixed = 0, unsure = 0;
  // S：这一屏（gca-see 的结果，S.img 是窗口那块的真截图）。就地改：投票改过的段落 e.voted = 原来认的；定不下来 e.uncertain = true
  function apply(S, wkey = "") {
    if (!S || !S.img || !S.els) return S;
    for (const e of S.els) {
      if (e.src !== "ocr" || !e.text) continue;
      const g = sig(S.img, S.win, e.box); if (!g) continue;
      const k = wkey + "|" + Math.round(e.box.x / 4) + "," + Math.round(e.box.y / 4) + "|" + g;
      const h = mem.get(k) || [];
      h.push(e.text); while (h.length > keep) h.shift(); mem.set(k, h);
      if (h.length < 2) continue;
      const cnt = new Map(); for (const t of h) cnt.set(TXT.norm(t), (cnt.get(TXT.norm(t)) || 0) + 1);
      const best = [...cnt.entries()].sort((a, b) => b[1] - a[1]);
      if (best.length === 1) continue;
      if (best[0][1] > best[1][1]) {
        if (TXT.norm(e.text) !== best[0][0]) { const real = h.slice().reverse().find((t) => TXT.norm(t) === best[0][0]); e.voted = e.text; e.text = real; fixed++; }
      } else { e.uncertain = true; unsure++; }
    }
    if (mem.size > 4000) { const ks = [...mem.keys()]; for (const x of ks.slice(0, ks.length - 3000)) mem.delete(x); }
    return S;
  }
  return { apply, stats: () => ({ fixed, unsure, size: mem.size }) };
}

module.exports = { create, sig };
