// 世界引擎 lg-world 1.1.0（scripts/vendor-lg.js 拷来的，别在这里改：改源仓库再拷一次）
"use strict";
// 复原：只用世界里记下的东西（形状、颜色、圆角、边框、渐变、字的位置和颜色、图标图片的缩略图）重新画出这个软件。
// 和真画面一比，差得多的地方就是「没认全」——复原图既给人看（引擎看到的是不是这个样子），也给引擎自己找漏。
const { cdist, unb64, mix } = require("./lgw-util");

// 按画的先后排好：父在子前；同一层大的在前
function order(list) {
  return list.filter((e) => e.kind !== "cursor" && e.kind !== "screen" && e.kind !== "window" && e.box && e.box.w > 0 && e.box.h > 0)
    .sort((a, b) => (a.z || 0) - (b.z || 0) || b.box.w * b.box.h - a.box.w * a.box.h);
}

// 形状里一个点（像素坐标）的覆盖率：圆角按到角圆心的距离
function coverAt(px, py, b, r) {
  if (px < b.x || py < b.y || px >= b.x + b.w || py >= b.y + b.h) return 0;
  if (!r) return 1;
  const qx = px < b.x + r ? b.x + r : px > b.x + b.w - r ? b.x + b.w - r : px, qy = py < b.y + r ? b.y + r : py > b.y + b.h - r ? b.y + b.h - r : py;
  return Math.max(0, Math.min(1, r - Math.hypot(px - qx, py - qy) + 0.5));
}
const SS4 = [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]], SS1 = [[0.5, 0.5]];
const thumbs = new WeakMap();
function thumbOf(e) {
  const th = e.look && e.look.thumb; if (!th) return null;
  let t = thumbs.get(th); if (!t) thumbs.set(th, (t = { w: th.w, h: th.h, px: unb64(th.rgb) }));
  return t;
}

// 画到一块 RGB（浮点）缓冲上：区域 R，每格 k×k 像素（k=1 就是原尺寸）。每格在格心取样，圆角格子多取几个样
function raster(list, R, k, bgFill) {
  const bw = Math.ceil(R.w / k), bh = Math.ceil(R.h / k), out = new Float32Array(bw * bh * 3);
  const bg = bgFill || [255, 255, 255];
  for (let i = 0; i < bw * bh; i++) { out[i * 3] = bg[0]; out[i * 3 + 1] = bg[1]; out[i * 3 + 2] = bg[2]; }
  for (const e of order(list)) {
    const b = e.box, x0 = Math.max(0, Math.floor((b.x - R.x) / k)), y0 = Math.max(0, Math.floor((b.y - R.y) / k)), x1 = Math.min(bw, Math.ceil((b.x + b.w - R.x) / k)), y1 = Math.min(bh, Math.ceil((b.y + b.h - R.y) / k));
    if (x1 <= x0 || y1 <= y0) continue;
    const st = e.style || {}, th = thumbOf(e);
    const paint = (i, j, c, a) => { if (a <= 0) return; const o = (j * bw + i) * 3; out[o] += (c[0] - out[o]) * a; out[o + 1] += (c[1] - out[o + 1]) * a; out[o + 2] += (c[2] - out[o + 2]) * a; };
    const shapeR = st.shape === "circle" || st.shape === "pill" ? Math.min(b.w, b.h) / 2 : st.radius || 0;
    const bwid = st.border ? st.border.width : 0, inner = bwid ? { x: b.x + bwid, y: b.y + bwid, w: b.w - 2 * bwid, h: b.h - 2 * bwid } : null;
    const edge = Math.max(shapeR, bwid) + k;           // 离边这么远以内才要细算覆盖率
    for (let j = y0; j < y1; j++)
      for (let i = x0; i < x1; i++) {
        let a = 1, ab = 0;
        const gx = R.x + i * k, gy = R.y + j * k;
        if (gx < b.x + edge || gy < b.y + edge || gx + k > b.x + b.w - edge || gy + k > b.y + b.h - edge) {
          // 边上的格：格内取 2×2 个样（k=1 时取像素中心）
          const ss = k > 1 ? SS4 : SS1;
          a = 0;
          for (const [u, v] of ss) {
            const px = R.x + (i + u) * k, py = R.y + (j + v) * k, c = coverAt(px, py, b, shapeR);
            a += c;
            if (bwid && c > 0) ab += c - coverAt(px, py, inner, Math.max(0, shapeR - bwid));
          }
          a /= ss.length; ab /= ss.length;
        }
        if (a <= 0) continue;
        const cx = R.x + (i + 0.5) * k, cy = R.y + (j + 0.5) * k;
        if (e.kind === "panel" || e.kind === "control" || e.kind === "line") {
          let c = st.fill || [200, 200, 200];
          if (st.gradient) { const g = st.gradient, q = g.dir === "v" ? (cy - b.y) / Math.max(1, b.h) : (cx - b.x) / Math.max(1, b.w); c = mix(g.from, g.to, Math.max(0, Math.min(1, q))); }
          if (e.value != null && st.accent && cx < b.x + b.w * e.value) c = st.accent;
          paint(i, j, c, a - ab);
          if (ab > 0) paint(i, j, st.border.color, ab);
        } else if (th) {
          const tx = Math.max(0, Math.min(th.w - 1, Math.floor(((cx - b.x) / b.w) * th.w))), ty = Math.max(0, Math.min(th.h - 1, Math.floor(((cy - b.y) / b.h) * th.h))), o = (ty * th.w + tx) * 3;
          paint(i, j, [th.px[o], th.px[o + 1], th.px[o + 2]], a);
        } else if (e.kind === "text" || e.kind === "icon" || e.kind === "unknown") {
          // 字：按墨的浓度把底色和墨色调匀（平均色对，细节靠识字器的内容）
          paint(i, j, st.ink || [0, 0, 0], a * Math.min(1, st.density != null ? st.density : 0.3));
        }
      }
  }
  return { bw, bh, k, m: out };
}

// 显示列表：给界面用（画布 2D 画真字），和 raster 同一个顺序、同一套含义
function paint(list) {
  const ops = [];
  for (const e of order(list)) {
    const st = e.style || {}, b = e.box;
    if (e.kind === "panel" || e.kind === "control") ops.push({ op: "shape", id: e.id, box: b, fill: st.fill, shape: st.shape || "rect", radius: st.shape === "circle" || st.shape === "pill" ? Math.min(b.w, b.h) / 2 : st.radius || 0, ...(st.border ? { border: st.border } : {}), ...(st.gradient ? { gradient: st.gradient } : {}), ...(e.value != null ? { value: e.value, accent: st.accent } : {}) });
    else if (e.kind === "line") ops.push({ op: "shape", id: e.id, box: b, fill: st.fill, shape: "rect", radius: 0 });
    else if (e.kind === "text") ops.push({ op: "text", id: e.id, box: b, ink: st.ink, bg: st.fill, size: b.h, value: e.text ? e.text.value : null, density: st.density });
    else if (e.look && e.look.thumb) ops.push({ op: "image", id: e.id, box: b, thumb: e.look.thumb, shape: st.shape });
    else ops.push({ op: "ink", id: e.id, box: b, ink: st.ink, bg: st.fill, density: st.density, shape: st.shape });
  }
  return ops;
}

// 真画面和复原比：每格的差（0..1，颜色差 120 以上算完全不对）、总分、差得多的连成片的地方
//   over：整块解释的东西（字）——字里每一格的明暗本来就不在世界里（那是字的内容），按整块平均色比一次，这个差填满它的格子
function compare(real, recon, R, over = []) {
  const { bw, bh, k } = recon, err = new Float32Array(bw * bh);
  for (let i = 0; i < bw * bh; i++) {
    const o = i * 3, d = cdist(Math.round(real.m[o]), Math.round(real.m[o + 1]), Math.round(real.m[o + 2]), Math.round(recon.m[o]), Math.round(recon.m[o + 1]), Math.round(recon.m[o + 2]));
    err[i] = Math.min(1, d / 120);
  }
  for (const v of over) {
    const x0 = Math.max(0, Math.round((v.box.x - R.x) / k)), y0 = Math.max(0, Math.round((v.box.y - R.y) / k)), x1 = Math.min(bw, Math.round((v.box.x + v.box.w - R.x) / k)), y1 = Math.min(bh, Math.round((v.box.y + v.box.h - R.y) / k));
    for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) err[j * bw + i] = Math.min(err[j * bw + i], v.err);
  }
  let sum = 0;
  for (let i = 0; i < bw * bh; i++) sum += err[i];
  // 连成片的大差：缺了的东西
  const seen = new Uint8Array(bw * bh), gaps = [];
  for (let i = 0; i < bw * bh; i++) {
    if (seen[i] || err[i] < 0.35) continue;
    let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1, n = 0, e = 0;
    const st = [i]; seen[i] = 1;
    while (st.length) {
      const q = st.pop(), x = q % bw, y = (q / bw) | 0;
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); n++; e += err[q];
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy, nq = ny * bw + nx; if (nx >= 0 && ny >= 0 && nx < bw && ny < bh && !seen[nq] && err[nq] >= 0.35) { seen[nq] = 1; st.push(nq); } }
    }
    gaps.push({ box: { x: R.x + x0 * k, y: R.y + y0 * k, w: Math.min(R.x + R.w, R.x + (x1 + 1) * k) - (R.x + x0 * k), h: Math.min(R.y + R.h, R.y + (y1 + 1) * k) - (R.y + y0 * k) }, err: Math.round((e / n) * 1000) / 1000, cells: n });
  }
  const score = 1 - sum / (bw * bh);
  return { score: Math.round(score * 10000) / 10000, err, gaps };
}

module.exports = { raster, paint, compare, order };
