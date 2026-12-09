// 世界引擎 lg-world 1.2.0（scripts/vendor-lg.js 拷来的，别在这里改：改源仓库再拷一次）
"use strict";
// 流实体（在播放的视频、直播、悬浮画中画）的追踪工具，自己写的，不依赖别的库：
//   卡尔曼滤波（匀速模型）：按前几拍的位置和速度预测这一拍框该在哪。视频被拖着走时，拿预测的框去和新切出来的块比重合（IoU）
//   感知哈希 pHash：缩成 32×32 的灰度，做 8×8 的低频余弦变换，按中位数取 64 位。
//     和大小无关：缩成悬浮窗、挪了地方还是那一段画面，位数差得少；镜头一切（换了场景），一下差很多位

// ---------- 一维匀速卡尔曼：状态 [位置 x, 速度 v]，协方差 [[p00, p01], [p01, p11]] ----------
//   q：过程噪声（速度会变多快），r：量测噪声（切块的框差几像素）。时间单位：秒
function kf1(x) { return { x, v: 0, p00: 400, p01: 0, p11: 400 }; }
function kfPredict(f, dt, q) {
  const x = f.x + f.v * dt;
  const p00 = f.p00 + 2 * dt * f.p01 + dt * dt * f.p11 + (q * dt * dt * dt) / 3, p01 = f.p01 + dt * f.p11 + (q * dt * dt) / 2, p11 = f.p11 + q * dt;
  return { x, v: f.v, p00, p01, p11 };
}
function kfUpdate(f, z, dt, q, r) {
  const p = kfPredict(f, dt, q), s = p.p00 + r, k0 = p.p00 / s, k1 = p.p01 / s, y = z - p.x;
  return { x: p.x + k0 * y, v: p.v + k1 * y, p00: (1 - k0) * p.p00, p01: (1 - k0) * p.p01, p11: p.p11 - k1 * p.p01 };
}
// 一个框：中心 x、y 各一个卡尔曼；宽高变得慢，直接跟着量到的走（缩成悬浮窗那一下由感知哈希认）
const Q = 4e5, R = 9;   // 拖窗口时速度一秒能变几千像素；切块的框差两三像素
function boxTrack(b, t) { return { cx: kf1(b.x + b.w / 2), cy: kf1(b.y + b.h / 2), w: b.w, h: b.h, t }; }
function boxUpdate(k, b, t) {
  const dt = Math.max(0.001, (t - k.t) / 1000);
  return { cx: kfUpdate(k.cx, b.x + b.w / 2, dt, Q, R), cy: kfUpdate(k.cy, b.y + b.h / 2, dt, Q, R), w: b.w, h: b.h, t };
}
function boxPredict(k, t) {
  const dt = Math.max(0, Math.min(1, (t - k.t) / 1000)), cx = k.cx.x + k.cx.v * dt, cy = k.cy.x + k.cy.v * dt;
  return { x: Math.round(cx - k.w / 2), y: Math.round(cy - k.h / 2), w: k.w, h: k.h };
}

// ---------- 感知哈希 ----------
const N = 32, COS = (() => { const c = new Float32Array(8 * N); for (let u = 0; u < 8; u++) for (let x = 0; x < N; x++) c[u * N + x] = Math.cos(((2 * x + 1) * u * Math.PI) / (2 * N)); return c; })();
function phash(px, W, b) { return pdct(px, W, b).h; }
// 感知哈希的两样：64 位（h，镜头一切差很多位）和 63 个低频系数的单位向量（v，比两段画面像不像用余弦，抗颗粒、和大小无关）
function pdct(px, W, b) {
  const g = new Float32Array(N * N);
  for (let j = 0; j < N; j++) {
    // 每格取 6×6 上下的点平均（颗粒、噪点平均掉，同一个镜头前后两帧差不了几位）
    const y0 = b.y + Math.floor((j * b.h) / N), y1 = Math.max(y0 + 1, b.y + Math.floor(((j + 1) * b.h) / N)), sy = Math.max(1, Math.floor((y1 - y0) / 6));
    for (let i = 0; i < N; i++) {
      const x0 = b.x + Math.floor((i * b.w) / N), x1 = Math.max(x0 + 1, b.x + Math.floor(((i + 1) * b.w) / N)), sx = Math.max(1, Math.floor((x1 - x0) / 6));
      let s = 0, n = 0;
      for (let y = y0; y < y1; y += sy) for (let x = x0; x < x1; x += sx) { const o = (y * W + x) * 4; s += px[o] * 0.299 + px[o + 1] * 0.587 + px[o + 2] * 0.114; n++; }
      g[j * N + i] = n ? s / n : 0;
    }
  }
  // 先按行、再按列做 8 个低频（只算要的 8×8，不做整张 32×32 的变换）
  const rows = new Float32Array(N * 8), c = new Float32Array(64);
  for (let y = 0; y < N; y++) for (let u = 0; u < 8; u++) { let s = 0; for (let x = 0; x < N; x++) s += g[y * N + x] * COS[u * N + x]; rows[y * 8 + u] = s; }
  for (let v = 0; v < 8; v++) for (let u = 0; u < 8; u++) { let s = 0; for (let y = 0; y < N; y++) s += rows[y * 8 + u] * COS[v * N + y]; c[v * 8 + u] = s; }
  const med = Array.from(c.subarray(1)).sort((a, b) => a - b)[31];   // 不算直流分量（整体亮度）
  let hi = 0, lo = 0;
  for (let k = 0; k < 64; k++) { const bit = c[k] > med ? 1 : 0; if (k < 32) hi = (hi | (bit << k)) >>> 0; else lo = (lo | (bit << (k - 32))) >>> 0; }
  const v = new Float32Array(c.subarray(1));
  let n2 = 0; for (let k = 0; k < 63; k++) n2 += v[k] * v[k];
  n2 = Math.sqrt(n2) || 1; for (let k = 0; k < 63; k++) v[k] /= n2;
  return { h: hi.toString(16).padStart(8, "0") + lo.toString(16).padStart(8, "0"), v };
}
// 两段画面的低频像不像：1 一样，0 不相干
function pcos(a, b) { if (!a || !b) return 0; let s = 0; for (let k = 0; k < 63; k++) s += a[k] * b[k]; return s; }

// 一块画面缩成关键帧（最长边不超过 maxW，按块取平均）：RGBA
function shrink(px, W, b, maxW = 480) {
  const s = Math.max(1, Math.max(b.w / maxW, b.h / ((maxW * 9) / 16))), w = Math.max(1, Math.round(b.w / s)), h = Math.max(1, Math.round(b.h / s)), out = new Uint8ClampedArray(w * h * 4);
  for (let j = 0; j < h; j++) {
    const y0 = b.y + Math.floor((j * b.h) / h), y1 = Math.max(y0 + 1, b.y + Math.floor(((j + 1) * b.h) / h));
    for (let i = 0; i < w; i++) {
      const x0 = b.x + Math.floor((i * b.w) / w), x1 = Math.max(x0 + 1, b.x + Math.floor(((i + 1) * b.w) / w));
      let r = 0, g = 0, bb = 0, n = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const o = (y * W + x) * 4; r += px[o]; g += px[o + 1]; bb += px[o + 2]; n++; }
      const o = (j * w + i) * 4; out[o] = r / n; out[o + 1] = g / n; out[o + 2] = bb / n; out[o + 3] = 255;
    }
  }
  return { w, h, data: out, format: "rgba" };
}

// 一块画面的粗签名：16×9 个点的亮度分 8 级，FNV-1a 成 32 位。画面一动就变（拿来数「这一块多久换一次样子」）
function sig(px, W, b) {
  let h = 0x811c9dc5;
  for (let j = 0; j < 9; j++) for (let i = 0; i < 16; i++) {
    const x = b.x + Math.floor(((i + 0.5) * b.w) / 16), y = b.y + Math.floor(((j + 0.5) * b.h) / 9), o = (y * W + x) * 4;
    h = Math.imul(h ^ ((px[o] * 0.299 + px[o + 1] * 0.587 + px[o + 2] * 0.114) >> 5), 16777619) >>> 0;
    h = Math.imul(h ^ (px[o + 1] >> 4), 16777619) >>> 0;
  }
  return h;
}

module.exports = { boxTrack, boxUpdate, boxPredict, phash, pdct, pcos, shrink, sig };
