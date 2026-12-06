// 慧眼 · 看得更细：一个东西真正长什么样——外面的框（圆角块、胶囊、圆、有没有边框、底色），里面的图标（画出来的笔画 → 矢量轮廓），字的样子
//   · container：框。框外一圈、框里贴边一圈、正好在边上的一圈各取颜色：里外不一样 = 有底色；边上和里外都不一样 = 有边框；
//     从四个角沿对角线往里走，走多远才碰到底色 → 圆角多大（大到半个高度就是胶囊 / 圆）
//   · glyph：图标的笔画。底色用框的底色（没有框就用四周一圈最多的颜色），和底色差得多的像素是笔画；贴着边、像是框的边线的不要
//   · outline：笔画 → 矢量轮廓。沿着笔画和底色之间的像素边走一圈（每一小段都是一条像素边），再把台阶一样的折线拉直：
//     从一个点往前延伸，只要中间的点离连线都不超过 0.65 像素就继续，超过了就在前一个点断开；转弯平缓的点再削一下角（圆的东西画出来是圆的）
//   · code：认图标用的「形状码」，和画法、粗细、颜色、大小无关：
//       g 笔画本身（缩到 16×16 的占比）、s 实心轮廓（洞填上：线条心形和实心心形一样）、o 笔画方向（3×3 块 × 4 个方向）、
//       k 几块、h 几个洞、ar 宽高比——比两个形状码：三样各自比相像程度加权，块数、洞数、宽高比对不上的打折
//   · textStyle：字的颜色、粗细、有没有下划线、像不像链接
"use strict";
const LANG = require("./ui-lang");

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const px = (img, x, y) => { const i = (y * img.w + x) * 4, d = img.data; return [d[i + 2], d[i + 1], d[i]]; };   // BGRA → RGB
const cdist = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
function median3(cs) { if (!cs.length) return [0, 0, 0]; const m = (k) => { const v = cs.map((c) => c[k]).sort((p, q) => p - q); return v[v.length >> 1]; }; return [m(0), m(1), m(2)]; }
// 一组颜色里最多的那种（每个通道按 16 级分桶）
function modeColor(cs) {
  const h = new Map(); let best = null, bn = 0;
  for (const c of cs) { const k = (c[0] >> 4) * 256 + (c[1] >> 4) * 16 + (c[2] >> 4), v = (h.get(k) || 0) + 1; h.set(k, v); if (v > bn) { bn = v; best = k; } }
  if (best == null) return [0, 0, 0];
  const pick = cs.filter((c) => (c[0] >> 4) * 256 + (c[1] >> 4) * 16 + (c[2] >> 4) === best);
  return median3(pick);
}
const sat = (c) => Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);
const lum = (c) => (c[0] * 77 + c[1] * 150 + c[2] * 29) >> 8;

// ================= 原型光栅化（ui-lang.js 的画法 → 32×32 笔画图）=================
const N = 32, SS = 4, M = N * SS;
function strokeSeg(hi, x1, y1, x2, y2, r, val) {
  const x0 = Math.max(0, Math.floor(Math.min(x1, x2) - r - 1)), xe = Math.min(M - 1, Math.ceil(Math.max(x1, x2) + r + 1));
  const y0 = Math.max(0, Math.floor(Math.min(y1, y2) - r - 1)), ye = Math.min(M - 1, Math.ceil(Math.max(y1, y2) + r + 1));
  const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy || 1e-9, r2 = r * r;
  for (let y = y0; y <= ye; y++) for (let x = x0; x <= xe; x++) {
    const px0 = x + 0.5, py0 = y + 0.5, t = clamp(((px0 - x1) * dx + (py0 - y1) * dy) / L2, 0, 1), qx = x1 + t * dx - px0, qy = y1 + t * dy - py0;
    if (qx * qx + qy * qy <= r2) hi[y * M + x] = val;
  }
}
function fillPoly(hi, P, val) {
  let ymin = Infinity, ymax = -Infinity; for (let i = 1; i < P.length; i += 2) { ymin = Math.min(ymin, P[i]); ymax = Math.max(ymax, P[i]); }
  const n = P.length / 2;
  for (let y = Math.max(0, Math.floor(ymin)); y <= Math.min(M - 1, Math.ceil(ymax)); y++) {
    const cy = y + 0.5, xs = [];
    for (let i = 0; i < n; i++) { const ax = P[i * 2], ay = P[i * 2 + 1], bx = P[((i + 1) % n) * 2], by = P[((i + 1) % n) * 2 + 1]; if ((ay <= cy && by > cy) || (by <= cy && ay > cy)) xs.push(ax + ((cy - ay) / (by - ay)) * (bx - ax)); }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) for (let x = Math.max(0, Math.ceil(xs[k] - 0.5)); x <= Math.min(M - 1, Math.floor(xs[k + 1] - 0.5)); x++) hi[y * M + x] = val;
  }
}
function sdRound(px0, py0, x, y, w, h, rr) { const cx = x + w / 2, cy = y + h / 2, qx = Math.abs(px0 - cx) - (w / 2 - rr), qy = Math.abs(py0 - cy) - (h / 2 - rr); return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rr; }
function rasterOps(ops, sw = 2.2) {
  const hi = new Uint8Array(M * M), k = (N - 4) / 24, T = (v) => (2 + v * k) * SS, rS = (sw * k * SS) / 2;
  for (const op of ops) {
    const cut = op[0][0] === "-", kind = cut ? op[0].slice(1) : op[0], val = cut ? 0 : 1;
    if (kind === "line") strokeSeg(hi, T(op[1]), T(op[2]), T(op[3]), T(op[4]), rS, val);
    else if (kind === "pl" || kind === "pg" || kind === "arc") {
      const p = kind === "arc" ? LANG.arcPts(op[1], op[2], op[3], op[4], op[5], 16) : op[1], n = p.length / 2;
      for (let i = 0; i + 1 < n; i++) strokeSeg(hi, T(p[i * 2]), T(p[i * 2 + 1]), T(p[i * 2 + 2]), T(p[i * 2 + 3]), rS, val);
      if (kind === "pg") strokeSeg(hi, T(p[(n - 1) * 2]), T(p[(n - 1) * 2 + 1]), T(p[0]), T(p[1]), rS, val);
    } else if (kind === "fpg") fillPoly(hi, op[1].map((v) => T(v)), val);
    else if (kind === "ring" || kind === "disk") {
      const cx = T(op[1]), cy = T(op[2]), R = op[3] * k * SS;
      for (let y = Math.max(0, Math.floor(cy - R - rS - 1)); y <= Math.min(M - 1, Math.ceil(cy + R + rS + 1)); y++) for (let x = Math.max(0, Math.floor(cx - R - rS - 1)); x <= Math.min(M - 1, Math.ceil(cx + R + rS + 1)); x++) {
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
        if (kind === "disk" ? d <= R : Math.abs(d - R) <= rS) hi[y * M + x] = val;
      }
    } else if (kind === "rr" || kind === "frr") {
      const x = T(op[1]), y = T(op[2]), w = op[3] * k * SS, h = op[4] * k * SS, rr = Math.min((op[5] || 0) * k * SS, w / 2, h / 2);
      for (let yy = Math.max(0, Math.floor(y - rS - 1)); yy <= Math.min(M - 1, Math.ceil(y + h + rS + 1)); yy++) for (let xx = Math.max(0, Math.floor(x - rS - 1)); xx <= Math.min(M - 1, Math.ceil(x + w + rS + 1)); xx++) {
        const d = sdRound(xx + 0.5, yy + 0.5, x, y, w, h, rr);
        if (kind === "frr" ? d <= 0 : Math.abs(d) <= rS) hi[yy * M + xx] = val;
      }
    }
  }
  const mask = new Uint8Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { let c = 0; for (let j = 0; j < SS; j++) for (let i = 0; i < SS; i++) c += hi[(y * SS + j) * M + x * SS + i]; mask[y * N + x] = c >= SS * SS * 0.45 ? 1 : 0; }
  return { mask, w: N, h: N };
}

// ================= 框 =================
//   box：像素 {x,y,w,h}。返回 { shape: none / rect / round / pill / circle, r 圆角, fill 底色或 null, border {c,w} 或 null, outer 框外的颜色, sat 底色鲜艳 }
function container(img, box) {
  const W = img.w, H = img.h, x0 = Math.round(box.x), y0 = Math.round(box.y), x1 = Math.round(box.x + box.w) - 1, y1 = Math.round(box.y + box.h) - 1;
  const none = (outer) => ({ shape: "none", r: 0, fill: null, border: null, outer: outer || [0, 0, 0], sat: false, grow: 0 });
  if (x1 - x0 < 4 || y1 - y0 < 4) return none();
  const ring = (o) => {   // o>0 往外第 o 圈；o<=0 往里第 -o 圈
    const cs = [], xa = x0 - o, xb = x1 + o, ya = y0 - o, yb = y1 + o, st = Math.max(1, Math.round((xb - xa + yb - ya) / 120));
    for (let x = xa; x <= xb; x += st) for (const y of [ya, yb]) if (x >= 0 && y >= 0 && x < W && y < H) cs.push(px(img, x, y));
    for (let y = ya + 1; y < yb; y += st) for (const x of [xa, xb]) if (x >= 0 && y >= 0 && x < W && y < H) cs.push(px(img, x, y));
    return cs;
  };
  const inner = modeColor([...ring(-2), ...ring(-3)]), rs = [];
  for (let o = 0; o <= 7; o++) rs.push(modeColor(ring(o)));
  // 真正的边：从框往外一圈一圈走，第一圈颜色和里面不一样的地方（本地 CV 框的是「平的那一块」，常常比真的小一两圈）
  let k = -1; for (let o = 0; o <= 5; o++) if (cdist(rs[o], inner) > 24) { k = o; break; }
  if (k < 0) return none(rs[4]);
  const outer = rs[Math.min(7, k + 2)];
  let border = cdist(rs[k], outer) > 30 && cdist(rs[k], inner) > 30 ? { c: rs[k], w: 1 } : null;
  const filled = cdist(inner, outer) > 24;
  if (!filled && !border) { if (cdist(rs[k], inner) > 30) border = { c: rs[k], w: 1 }; else return none(outer); }
  // 圆角：从真正的四个角沿对角线往里走，碰到底色 / 边框的颜色为止
  const target = border ? border.c : inner, rs2 = [], X0 = x0 - k, Y0 = y0 - k, X1 = x1 + k, Y1 = y1 + k, mn = Math.min(X1 - X0 + 1, Y1 - Y0 + 1);
  for (const [cx, cy, dx, dy] of [[X0, Y0, 1, 1], [X1, Y0, -1, 1], [X0, Y1, 1, -1], [X1, Y1, -1, -1]]) {
    let d = 0;
    while (d < mn / 2) { const x = cx + dx * d, y = cy + dy * d; if (x < 0 || y < 0 || x >= W || y >= H) break; if (cdist(px(img, x, y), target) < 40) break; d++; }
    rs2.push(d);
  }
  rs2.sort((a, b) => a - b);
  const d = (rs2[1] + rs2[2]) / 2, r = Math.round(d * 3.41 * 10) / 10;
  const shape = r >= mn * 0.42 ? (Math.abs((X1 - X0) - (Y1 - Y0)) <= mn * 0.15 ? "circle" : "pill") : r >= 2 ? "round" : "rect";
  return { shape, r: Math.min(r, mn / 2), fill: filled ? inner : null, border, outer, sat: filled && sat(inner) > 60, grow: k };
}

// ================= 图标的笔画 =================
//   返回 { mask, w, h, x, y（笔画框在截图里的位置）, fg 笔画颜色, bg 底色, n 笔画像素数 } 或 null（框里没有像样的笔画）
function glyphOf(img, box, opt = {}) {
  const ct = opt.container || container(img, box);
  const g = glyphIn(img, box, ct);
  // 实心的图标把框塞满了（框又贴得紧）：外框那一步会把它自己当成「有底色的按钮」，往里缩一圈就什么都抠不出——当它没有外框再抠一次
  //   只认有结构的（几道杠、几块，或者没塞满）：一整块平的色块（头像、色卡）、一个实心圆点不算图标
  if (!g && (ct.fill || ct.border)) {
    const g2 = glyphIn(img, box, { ...ct, fill: null, border: null });
    if (g2 && (components(g2.mask, g2.w, g2.h).length >= 2 || g2.n / (g2.w * g2.h) < 0.7)) { g2.container = ct; return g2; }
    return null;
  }
  return g;
}
function glyphIn(img, box, ct) {
  const W = img.w, H = img.h;
  const inset = ct.fill || ct.border ? Math.max(2, Math.round(Math.min(box.w, box.h) * 0.08)) + (ct.border ? 1 : 0) : 0;
  const pad = ct.fill || ct.border ? -inset : 2;
  const rx = clamp(Math.round(box.x - pad), 0, W - 1), ry = clamp(Math.round(box.y - pad), 0, H - 1);
  const rw = clamp(Math.round(box.w + pad * 2), 2, W - rx), rh = clamp(Math.round(box.h + pad * 2), 2, H - ry);
  if (rw < 4 || rh < 4) return null;
  let bg = ct.fill;
  if (!bg) { const cs = []; for (let x = 0; x < rw; x++) { cs.push(px(img, rx + x, ry)); cs.push(px(img, rx + x, ry + rh - 1)); } for (let y = 1; y < rh - 1; y++) { cs.push(px(img, rx, ry + y)); cs.push(px(img, rx + rw - 1, ry + y)); } bg = modeColor(cs); }
  const D = new Uint16Array(rw * rh), ds = [];
  for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) { const v = cdist(px(img, rx + x, ry + y), bg); D[y * rw + x] = v; ds.push(v); }
  ds.sort((a, b) => a - b);
  const top = ds[Math.floor(ds.length * 0.98)] || 0;
  if (top < 48) return null;
  const t = Math.max(36, top * 0.42), mask = new Uint8Array(rw * rh);
  let n = 0, fr = 0, fg2 = 0, fb = 0, fn = 0;
  for (let i = 0; i < D.length; i++) if (D[i] > t) { mask[i] = 1; n++; if (D[i] > top * 0.7) { const c = px(img, rx + (i % rw), ry + ((i / rw) | 0)); fr += c[0]; fg2 += c[1]; fb += c[2]; fn++; } }
  // 贴着这一小块边的、细长的一团（框的边线、旁边东西露进来的一截）不要
  const comps = components(mask, rw, rh, true);
  for (const c of comps) {
    const touch = c.x0 === 0 || c.y0 === 0 || c.x1 === rw - 1 || c.y1 === rh - 1, long = c.x1 - c.x0 > rw * 0.85 || c.y1 - c.y0 > rh * 0.85;
    if ((touch && long && c.n < (c.x1 - c.x0 + c.y1 - c.y0 + 2) * 2.2) || c.n < 2) for (const i of c.px) { mask[i] = 0; n--; }
  }
  if (n < 6) return null;
  // 笔画框
  let gx0 = rw, gy0 = rh, gx1 = -1, gy1 = -1;
  for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) if (mask[y * rw + x]) { if (x < gx0) gx0 = x; if (x > gx1) gx1 = x; if (y < gy0) gy0 = y; if (y > gy1) gy1 = y; }
  const gw = gx1 - gx0 + 1, gh = gy1 - gy0 + 1, out = new Uint8Array(gw * gh);
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) out[y * gw + x] = mask[(gy0 + y) * rw + gx0 + x];
  return { mask: out, w: gw, h: gh, x: rx + gx0, y: ry + gy0, fg: fn ? [Math.round(fr / fn), Math.round(fg2 / fn), Math.round(fb / fn)] : [0, 0, 0], bg, n, container: ct };
}

// 连通块（8 邻接）；keepPx 时带上每块的像素
function components(mask, w, h, keepPx, conn4) {
  const lab = new Int32Array(w * h).fill(-1), out = [], st = [];
  for (let s = 0; s < w * h; s++) {
    if (!mask[s] || lab[s] >= 0) continue;
    const c = { x0: w, y0: h, x1: -1, y1: -1, n: 0, px: keepPx ? [] : null }; lab[s] = out.length; st.push(s);
    while (st.length) {
      const p = st.pop(), x = p % w, y = (p / w) | 0; c.n++; if (keepPx) c.px.push(p);
      if (x < c.x0) c.x0 = x; if (x > c.x1) c.x1 = x; if (y < c.y0) c.y0 = y; if (y > c.y1) c.y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if ((!dx && !dy) || (conn4 && dx && dy)) continue;
        const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const q = ny * w + nx; if (mask[q] && lab[q] < 0) { lab[q] = out.length; st.push(q); }
      }
    }
    out.push(c);
  }
  return out;
}
// 洞：底色里不和外面连着的块
function holesOf(mask, w, h) {
  const inv = new Uint8Array((w + 2) * (h + 2)); inv.fill(1);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x]) inv[(y + 1) * (w + 2) + x + 1] = 0;
  const cs = components(inv, w + 2, h + 2, true, true), outerI = cs.findIndex((c) => c.x0 === 0 && c.y0 === 0);
  return cs.filter((c, i) => i !== outerI && !(c.x0 === 0 || c.y0 === 0 || c.x1 === w + 1 || c.y1 === h + 1)).map((c) => ({ n: c.n, px: c.px.map((p) => { const x = (p % (w + 2)) - 1, y = ((p / (w + 2)) | 0) - 1; return y * w + x; }) }));
}

// ================= 形状码 =================
function resample(mask, w, h, G, fit) {
  // 每个原像素撒 sub×sub 个点（放大时撒得密一些，免得目标格子漏掉）；一格完全盖满 = 1
  const out = new Float32Array(G * G), s = fit / Math.max(w, h), ox = (G - w * s) / 2, oy = (G - h * s) / 2, sub = Math.max(2, Math.ceil(s * 2)), wt = 1 / (sub * sub);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!mask[y * w + x]) continue;
    for (let j = 0; j < sub; j++) for (let i = 0; i < sub; i++) { const tx = Math.floor(ox + (x + (i + 0.5) / sub) * s), ty = Math.floor(oy + (y + (j + 0.5) / sub) * s); if (tx >= 0 && ty >= 0 && tx < G && ty < G) out[ty * G + tx] += wt; }
  }
  const k = s * s; for (let i = 0; i < out.length; i++) out[i] = Math.min(1, out[i] * k);
  return out;
}
function blur(v, G) { const o = new Float32Array(G * G); for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) { let a = 0, n = 0; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const xx = x + i, yy = y + j; if (xx < 0 || yy < 0 || xx >= G || yy >= G) continue; const k = (i ? 1 : 2) * (j ? 1 : 2); a += v[yy * G + xx] * k; n += k; } o[y * G + x] = a / n; } return o; }
function unit(v) { let s = 0; for (const x of v) s += x * x; s = Math.sqrt(s) || 1; return Float32Array.from(v, (x) => x / s); }
const cos = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
// 边：缩到 32×32（长边 28）以后，笔画里挨着底色的那些点；距离变换：每一格离最近的边有多远（两遍扫，3-4 近似欧氏距离）
const GC = 32;
function edgeMap(mask, w, h) {
  const occ = resample(mask, w, h, GC, 28), B = new Uint8Array(GC * GC), E = new Uint8Array(GC * GC);
  for (let i = 0; i < occ.length; i++) B[i] = occ[i] >= 0.35 ? 1 : 0;
  for (let y = 0; y < GC; y++) for (let x = 0; x < GC; x++) { const i = y * GC + x; if (B[i] && (x === 0 || y === 0 || x === GC - 1 || y === GC - 1 || !B[i - 1] || !B[i + 1] || !B[i - GC] || !B[i + GC])) E[i] = 1; }
  return E;
}
function distT(E) {
  const D = new Float32Array(GC * GC); for (let i = 0; i < D.length; i++) D[i] = E[i] ? 0 : 1e6;
  for (let y = 0; y < GC; y++) for (let x = 0; x < GC; x++) { const i = y * GC + x; let v = D[i]; if (x > 0) v = Math.min(v, D[i - 1] + 3); if (y > 0) { v = Math.min(v, D[i - GC] + 3); if (x > 0) v = Math.min(v, D[i - GC - 1] + 4); if (x < GC - 1) v = Math.min(v, D[i - GC + 1] + 4); } D[i] = v; }
  for (let y = GC - 1; y >= 0; y--) for (let x = GC - 1; x >= 0; x--) { const i = y * GC + x; let v = D[i]; if (x < GC - 1) v = Math.min(v, D[i + 1] + 3); if (y < GC - 1) { v = Math.min(v, D[i + GC] + 3); if (x < GC - 1) v = Math.min(v, D[i + GC + 1] + 4); if (x > 0) v = Math.min(v, D[i + GC - 1] + 4); } D[i] = v; }
  for (let i = 0; i < D.length; i++) D[i] /= 3;
  return D;
}
const edgePts = (E) => { const o = []; for (let i = 0; i < E.length; i++) if (E[i]) o.push(i); return Int16Array.from(o); };
// 一个形状的边，平均离另一个形状的边多远（每个点最多算 6 格）
function chamfer(a, b) { if (!a.e.length) return 6; let s = 0; for (const i of a.e) s += Math.min(6, b.dt[i]); return s / a.e.length; }
const W = { base: 0.25, cham: 0.75, sigma: 1.2 };
function codeOf(mask0, w0, h0) {
  // 先裁到笔画的范围（原型画在 32×32 的整张里，四周有空白；截图里的图标已经裁好了——两边要一样才比得了）
  let x0 = w0, y0 = h0, x1 = -1, y1 = -1, n = 0;
  for (let y = 0; y < h0; y++) for (let x = 0; x < w0; x++) if (mask0[y * w0 + x]) { n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (n < 4) return null;
  const w = x1 - x0 + 1, h = y1 - y0 + 1, mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) mask[y * w + x] = mask0[(y0 + y) * w0 + x0 + x];
  const G = 16, g = unit(blur(resample(mask, w, h, G, 14), G));
  const fillM = Uint8Array.from(mask), holes = holesOf(mask, w, h).filter((c) => c.n >= Math.max(2, w * h * 0.008));
  for (const c of holes) for (const p of c.px) fillM[p] = 1;
  const s = unit(blur(resample(fillM, w, h, G, 14), G));
  // 笔画方向：24×24 的占比图上算梯度，3×3 块 × 4 个方向（0°、45°、90°、135°，相邻的两格按角度分）
  const G2 = 24, m2 = blur(resample(mask, w, h, G2, 21), G2), o = new Float32Array(36);
  for (let y = 1; y < G2 - 1; y++) for (let x = 1; x < G2 - 1; x++) {
    const gx = m2[y * G2 + x + 1] - m2[y * G2 + x - 1], gy = m2[(y + 1) * G2 + x] - m2[(y - 1) * G2 + x], mag = Math.hypot(gx, gy);
    if (mag < 0.04) continue;
    let a = Math.atan2(gy, gx); if (a < 0) a += Math.PI; const f = (a / Math.PI) * 4, b0 = Math.floor(f) % 4, b1 = (b0 + 1) % 4, wb = f - Math.floor(f);
    const cell = Math.min(2, Math.floor(y / 8)) * 3 + Math.min(2, Math.floor(x / 8));
    o[cell * 4 + b0] += mag * (1 - wb); o[cell * 4 + b1] += mag * wb;
  }
  const k = components(mask, w, h, false).filter((c) => c.n >= Math.max(3, n * 0.03)).length;
  const E = edgeMap(mask, w, h);
  return { g, s, o: unit(o), k, h: holes.length, ar: w / h, fill: n / (w * h), e: edgePts(E), dt: distT(E) };
}
function sim(a, b) {
  if (!a || !b) return 0;
  const base = 0.3 * cos(a.g, b.g) + 0.3 * cos(a.s, b.s) + 0.4 * cos(a.o, b.o), cham = a.e && b.e ? Math.exp(-((chamfer(a, b) + chamfer(b, a)) / 2) / W.sigma) : base;
  const topo = Math.exp(-0.28 * Math.min(3, Math.abs(a.k - b.k))) * Math.exp(-0.22 * Math.min(3, Math.abs(a.h - b.h))) * Math.exp(-1.1 * Math.abs(Math.log(a.ar / b.ar)));
  return (W.base * base + W.cham * cham) * topo;
}
// 存起来 / 分享出去用的紧凑形状码（几百字节，只有形状，没有颜色、没有截图）
//   e 是 32×32 的边（每格一位，128 字节）；取出来时距离变换重新算
function pack(c) {
  if (!c) return null; const q = (v) => Buffer.from(Uint8Array.from(v, (x) => Math.round(clamp(x, 0, 1) * 255))).toString("base64");
  const E = Buffer.alloc(GC * GC / 8); if (c.e) for (const i of c.e) E[i >> 3] |= 1 << (i & 7);
  return { g: q(c.g), s: q(c.s), o: q(c.o), e: E.toString("base64"), k: c.k, h: c.h, ar: Math.round(c.ar * 100) / 100 };
}
function unpack(p) {
  if (!p || !p.g) return null; const u = (s) => Float32Array.from(Buffer.from(s, "base64"), (x) => x / 255);
  const c = { g: unit(u(p.g)), s: unit(u(p.s)), o: unit(u(p.o)), k: p.k || 1, h: p.h || 0, ar: p.ar || 1 };
  if (typeof p.e === "string") { const B = Buffer.from(p.e, "base64"), E = new Uint8Array(GC * GC); for (let i = 0; i < E.length && (i >> 3) < B.length; i++) E[i] = (B[i >> 3] >> (i & 7)) & 1; c.e = edgePts(E); c.dt = distT(E); }
  return c;
}
// 短编号：实心轮廓 8×8 有没有笔画 → 16 位十六进制（同一个图标换个大小、粗细多半一样；对不上的再按形状码比）
function keyOf(c) { if (!c) return ""; let bits = ""; for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { const v = c.s[(y * 2) * 16 + x * 2] + c.s[(y * 2) * 16 + x * 2 + 1] + c.s[(y * 2 + 1) * 16 + x * 2] + c.s[(y * 2 + 1) * 16 + x * 2 + 1]; bits += v > 0.18 ? "1" : "0"; } let h = ""; for (let i = 0; i < 64; i += 4) h += parseInt(bits.slice(i, i + 4), 2).toString(16); return h + c.k + c.h; }

// ================= 原型（第一次用时算好）=================
let PROTOS = null;
function protos() {
  if (PROTOS) return PROTOS;
  PROTOS = [];
  for (const ic of LANG.ICONS) {
    const vs = [[ic.draw, 1.6], [ic.draw, 2.3], [ic.draw, 3.2]];
    if (ic.solid) vs.push([ic.solid, 2.3]);
    for (const a of ic.alts || []) vs.push([a, 2.3], [a, 3.2]);
    for (const [ops, sw] of vs) { const r = rasterOps(ops, sw), c = codeOf(r.mask, r.w, r.h); if (c) PROTOS.push({ id: ic.id, c }); }
  }
  return PROTOS;
}
// 这个形状像哪些图标：[{ id, sim }]，按像的程度排（每个意思取它最像的那种画法）
function guess(code, opt = {}) {
  if (!code) return [];
  const best = new Map();
  for (const p of protos()) { const v = sim(code, p.c); if (v > (best.get(p.id) || 0)) best.set(p.id, v); }
  return [...best.entries()].map(([id, v]) => ({ id, sim: Math.round(v * 1000) / 1000 })).sort((a, b) => b.sim - a.sim).slice(0, opt.top || 5);
}

// ================= 矢量轮廓 =================
//   沿笔画和底色之间的像素边走：每个笔画像素的上、右、下、左边，外面是底色的就是一条边（顺时针方向）；从一条边接着走到下一条，直到回到起点
function outline(mask, w, h) {
  const at = (x, y) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x];
  const edges = new Map(), key = (x, y) => y * (w + 1) + x;
  const addE = (ax, ay, bx, by) => { const k = key(ax, ay); if (!edges.has(k)) edges.set(k, []); edges.get(k).push({ ax, ay, bx, by, used: false }); };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!mask[y * w + x]) continue;
    if (!at(x, y - 1)) addE(x, y, x + 1, y);
    if (!at(x + 1, y)) addE(x + 1, y, x + 1, y + 1);
    if (!at(x, y + 1)) addE(x + 1, y + 1, x, y + 1);
    if (!at(x - 1, y)) addE(x, y + 1, x, y);
  }
  const loops = [];
  for (const list of edges.values()) for (const e0 of list) {
    if (e0.used) continue;
    const pts = []; let e = e0, guard = 0;
    while (e && !e.used && guard++ < 20000) {
      e.used = true; pts.push(e.ax, e.ay);
      const nx = edges.get(key(e.bx, e.by)) || [], free = nx.filter((q) => !q.used);
      if (!free.length) break;
      if (free.length === 1) { e = free[0]; continue; }
      // 两个笔画像素只碰着一个角：往右拐（让两块分开走）
      const dx = e.bx - e.ax, dy = e.by - e.ay; e = free.find((q) => q.bx - q.ax === -dy && q.by - q.ay === dx) || free[0];
    }
    if (pts.length >= 8) loops.push(pts);
  }
  return loops.map((p) => smooth(straighten(p)));
}
// 台阶拉直：离连线都不超过 tol 就继续往前，超过了就在前一个点断开
function straighten(p, tol = 0.65) {
  const n = p.length / 2; if (n < 4) return p;
  const out = [p[0], p[1]]; let a = 0;
  for (let j = 2; j <= n; j++) {
    const jj = j % n, ax = p[a * 2], ay = p[a * 2 + 1], bx = p[jj * 2], by = p[jj * 2 + 1], L = Math.hypot(bx - ax, by - ay) || 1;
    let ok = true;
    for (let i = a + 1; i < j; i++) { const ii = i % n, d = Math.abs((bx - ax) * (ay - p[ii * 2 + 1]) - (ax - p[ii * 2]) * (by - ay)) / L; if (d > tol) { ok = false; break; } }
    if (!ok) { const k = (j - 1) % n; out.push(p[k * 2], p[k * 2 + 1]); a = j - 1; }
  }
  return out;
}
// 转弯平缓的点削一下角（圆的画成圆的）；拐得急的角（× 的四个尖、三角形的顶点）留着
function smooth(p) {
  const n = p.length / 2; if (n < 5) return p;
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = (i - 1 + n) % n, b = (i + 1) % n, x = p[i * 2], y = p[i * 2 + 1];
    const ux = x - p[a * 2], uy = y - p[a * 2 + 1], vx = p[b * 2] - x, vy = p[b * 2 + 1] - y;
    const ang = Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy));
    if (ang < 0.9) { out.push(x - ux * 0.25, y - uy * 0.25, x + vx * 0.25, y + vy * 0.25); } else out.push(x, y);
  }
  return out;
}
// 轮廓 → SVG 路径（坐标是笔画框里的 0～1，画的时候放大到哪个框都行；奇偶规则填，洞自然是空的）
function svgPath(loops, w, h) {
  const f = (v, s) => Math.round((v / s) * 1000) / 1000;
  return loops.map((p) => { let s = ""; for (let i = 0; i < p.length; i += 2) s += (i ? "L" : "M") + f(p[i], w) + " " + f(p[i + 1], h); return s + "Z"; }).join("");
}

// ================= 字的样子 =================
function textStyle(img, box) {
  const W = img.w, H = img.h, x0 = clamp(Math.round(box.x), 0, W - 1), y0 = clamp(Math.round(box.y), 0, H - 1), w = clamp(Math.round(box.w), 1, W - x0), h = clamp(Math.round(box.h), 1, H - y0);
  const cs = []; for (let x = x0; x < x0 + w; x += 2) { cs.push(px(img, x, y0)); if (y0 + h < H) cs.push(px(img, x, Math.min(H - 1, y0 + h + 1))); }
  for (let y = y0; y < y0 + h; y += 2) { if (x0 > 0) cs.push(px(img, x0 - 1, y)); if (x0 + w < W) cs.push(px(img, x0 + w, y)); }
  const bg = modeColor(cs);
  let fr = 0, fgg = 0, fb = 0, fn = 0; const runs = [];
  for (let y = y0; y < y0 + h; y++) { let run = 0; for (let x = x0; x < x0 + w; x++) { const c = px(img, x, y); if (cdist(c, bg) > 90) { run++; fr += c[0]; fgg += c[1]; fb += c[2]; fn++; } else if (run) { runs.push(run); run = 0; } } if (run) runs.push(run); }
  if (!fn) return null;
  const color = [Math.round(fr / fn), Math.round(fgg / fn), Math.round(fb / fn)];
  runs.sort((a, b) => a - b);
  const stroke = runs.length ? runs[Math.floor(runs.length * 0.5)] : 1;
  // 下划线：字下面 0～3 行里，一整行（八成以上）都是字的颜色
  let underline = false;
  for (let y = y0 + h - 2; y <= Math.min(H - 1, y0 + h + 3); y++) { let on = 0; for (let x = x0; x < x0 + w; x++) if (cdist(px(img, x, y), color) < 70) on++; if (on >= w * 0.8) { underline = true; break; } }
  const blue = color[2] > color[0] + 40 && color[2] > color[1] + 5 && sat(color) > 70;
  return { color, bg, bold: stroke >= Math.max(2, h * 0.16), underline, link: blue || underline, ink: Math.round((fn / (w * h)) * 100) / 100, gray: sat(color) < 30 && lum(color) > 120 && lum(bg) > 180 };
}

module.exports = { W, rasterOps, container, glyphOf, components, holesOf, codeOf, sim, pack, unpack, keyOf, protos, guess, outline, svgPath, textStyle, modeColor, cdist, N };
