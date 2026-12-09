// 世界引擎 lg-world 1.1.0（scripts/vendor-lg.js 拷来的，别在这里改：改源仓库再拷一次）
"use strict";
// 小工具：颜色、矩形、哈希。全引擎只用这一套，不各写各的。
// 颜色一律是 [r, g, b]（0..255）；矩形一律是 {x, y, w, h}（屏幕像素，左上为原点）。

// 两个颜色差多少：近似人眼的「红均值」加权距离，0..约 765。界面上的颜色分辨够用，比转 Lab 便宜一个数量级
function cdist(r1, g1, b1, r2, g2, b2) {
  const rm = (r1 + r2) >> 1, dr = r1 - r2, dg = g1 - g2, db = b1 - b2;
  return Math.sqrt((((512 + rm) * dr * dr) >> 8) + 4 * dg * dg + (((767 - rm) * db * db) >> 8));
}
const cd = (a, b) => cdist(a[0], a[1], a[2], b[0], b[1], b[2]);
const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const hex = (c) => (c ? "#" + ((1 << 24) | (c[0] << 16) | (c[1] << 8) | c[2]).toString(16).slice(1) : null);
const mix = (a, b, k) => [Math.round(a[0] + (b[0] - a[0]) * k), Math.round(a[1] + (b[1] - a[1]) * k), Math.round(a[2] + (b[2] - a[2]) * k)];

const area = (b) => b.w * b.h;
function inter(a, b) {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
  return x2 > x && y2 > y ? { x, y, w: x2 - x, h: y2 - y } : null;
}
const iarea = (a, b) => { const i = inter(a, b); return i ? i.w * i.h : 0; };
const iou = (a, b) => { const i = iarea(a, b); return i ? i / (area(a) + area(b) - i) : 0; };
const contains = (o, i, tol = 0) => i.x >= o.x - tol && i.y >= o.y - tol && i.x + i.w <= o.x + o.w + tol && i.y + i.h <= o.y + o.h + tol;
const union = (a, b) => { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }; };
const grow = (b, m, W, H) => { const x = Math.max(0, b.x - m), y = Math.max(0, b.y - m); return { x, y, w: Math.min(W, b.x + b.w + m) - x, h: Math.min(H, b.y + b.h + m) - y }; };
const clip = (b, W, H) => { const x = Math.max(0, Math.min(W, b.x)), y = Math.max(0, Math.min(H, b.y)); return { x, y, w: Math.max(0, Math.min(W, b.x + b.w) - x), h: Math.max(0, Math.min(H, b.y + b.h) - y) }; };
const center = (b) => [b.x + b.w / 2, b.y + b.h / 2];
const rnd = (b) => ({ x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h) });

// 把一堆矩形并成少数几块：互相挨着（相距 gap 以内）的并成外接框。界面上变的地方总是成片的，并完再分析省得一块一块重复看
function mergeRects(rs, gap = 0) {
  let out = rs.filter((r) => r.w > 0 && r.h > 0).map((r) => ({ ...r }));
  for (let again = true; again; ) {
    again = false;
    for (let i = 0; i < out.length && !again; i++)
      for (let j = i + 1; j < out.length; j++) {
        const a = out[i], b = out[j];
        if (a.x - gap <= b.x + b.w && b.x - gap <= a.x + a.w && a.y - gap <= b.y + b.h && b.y - gap <= a.y + a.h) { out[i] = union(a, b); out.splice(j, 1); again = true; break; }
      }
  }
  return out;
}

// 外观指纹：64 位差值哈希（9×8 灰度缩略图，左右相邻比亮暗），两个 32 位数。像素小抖动、缩放都不变，换了内容就变
function dhash(px, W, b) {
  const g = new Float32Array(72);
  for (let j = 0; j < 8; j++)
    for (let i = 0; i < 9; i++) {
      const x0 = b.x + Math.floor((i * b.w) / 9), x1 = Math.max(x0 + 1, b.x + Math.floor(((i + 1) * b.w) / 9));
      const y0 = b.y + Math.floor((j * b.h) / 8), y1 = Math.max(y0 + 1, b.y + Math.floor(((j + 1) * b.h) / 8));
      let s = 0, n = 0;
      for (let y = y0; y < y1; y += y1 - y0 > 4 ? 2 : 1)
        for (let x = x0; x < x1; x += x1 - x0 > 4 ? 2 : 1) { const o = (y * W + x) * 4; s += px[o] * 0.299 + px[o + 1] * 0.587 + px[o + 2] * 0.114; n++; }
      g[j * 9 + i] = s / n;
    }
  let hi = 0, lo = 0;
  for (let j = 0; j < 8; j++)
    for (let i = 0; i < 8; i++) {
      const bit = g[j * 9 + i] > g[j * 9 + i + 1] + 1 ? 1 : 0, k = j * 8 + i;
      if (k < 32) hi = (hi | (bit << k)) >>> 0; else lo = (lo | (bit << (k - 32))) >>> 0;
    }
  return (hi.toString(16).padStart(8, "0") + lo.toString(16).padStart(8, "0"));
}
function popc(v) { v = v - ((v >>> 1) & 0x55555555); v = (v & 0x33333333) + ((v >>> 2) & 0x33333333); return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; }
const hamming = (a, b) => (a && b ? popc(parseInt(a.slice(0, 8), 16) ^ parseInt(b.slice(0, 8), 16)) + popc(parseInt(a.slice(8), 16) ^ parseInt(b.slice(8), 16)) : 64);

// 字的细指纹：dhash（9×8 的明暗梯度）太粗，一样长、一样大的两段字（「轻音乐」→「七里香」、灰的提示字换成黑的打上去的字）
//   常常算出同一个值，识别器就不重认、缓存还会把旧字安到新字上。这里按字的高度切成细格（约 4 像素一格、最多 64×8），
//   每格的平均亮度分 16 级，FNV-1a 成 32 位：画面原样不动时一模一样，字换了一个就会变
function inkSig(px, W, b) {
  const cols = Math.min(64, Math.max(8, Math.ceil(b.w / 4))), rows = Math.min(8, Math.max(3, Math.ceil(b.h / 4)));
  let h = 0x811c9dc5;
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const x0 = b.x + Math.floor((i * b.w) / cols), x1 = Math.max(x0 + 1, b.x + Math.floor(((i + 1) * b.w) / cols));
      const y0 = b.y + Math.floor((j * b.h) / rows), y1 = Math.max(y0 + 1, b.y + Math.floor(((j + 1) * b.h) / rows));
      let s = 0, n = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const o = (y * W + x) * 4; s += px[o] * 0.299 + px[o + 1] * 0.587 + px[o + 2] * 0.114; n++; }
      h ^= (s / n) >> 4; h = Math.imul(h, 0x01000193) >>> 0;
    }
  return h.toString(16);
}
// 缩略图：长边最多 n 格的 RGB，base64。图标、图片、认不出的东西靠它复原
function thumb(px, W, b, n = 16) {
  const s = Math.max(b.w, b.h) / n, tw = Math.max(1, Math.round(b.w / s)), th = Math.max(1, Math.round(b.h / s)), out = new Uint8Array(tw * th * 3);
  for (let j = 0; j < th; j++)
    for (let i = 0; i < tw; i++) {
      const x0 = b.x + Math.floor((i * b.w) / tw), x1 = Math.max(x0 + 1, b.x + Math.floor(((i + 1) * b.w) / tw));
      const y0 = b.y + Math.floor((j * b.h) / th), y1 = Math.max(y0 + 1, b.y + Math.floor(((j + 1) * b.h) / th));
      let r = 0, g = 0, bb = 0, k = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const o = (y * W + x) * 4; r += px[o]; g += px[o + 1]; bb += px[o + 2]; k++; }
      const o = (j * tw + i) * 3; out[o] = r / k; out[o + 1] = g / k; out[o + 2] = bb / k;
    }
  return { w: tw, h: th, rgb: b64(out) };
}
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function b64(u8) {
  let s = "";
  for (let i = 0; i < u8.length; i += 3) {
    const n = (u8[i] << 16) | ((u8[i + 1] || 0) << 8) | (u8[i + 2] || 0);
    s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < u8.length ? B64[(n >> 6) & 63] : "=") + (i + 2 < u8.length ? B64[n & 63] : "=");
  }
  return s;
}
function unb64(s) {
  const n = (s.length / 4) * 3 - (s.endsWith("==") ? 2 : s.endsWith("=") ? 1 : 0), out = new Uint8Array(n);
  for (let i = 0, o = 0; i < s.length; i += 4) {
    const v = (B64.indexOf(s[i]) << 18) | (B64.indexOf(s[i + 1]) << 12) | ((B64.indexOf(s[i + 2]) & 63) << 6) | (B64.indexOf(s[i + 3]) & 63);
    if (o < n) out[o++] = (v >> 16) & 255; if (o < n) out[o++] = (v >> 8) & 255; if (o < n) out[o++] = v & 255;
  }
  return out;
}

module.exports = { cdist, cd, luma, hex, mix, area, inter, iarea, iou, contains, union, grow, clip, center, rnd, mergeRects, dhash, inkSig, hamming, thumb, b64, unb64 };
