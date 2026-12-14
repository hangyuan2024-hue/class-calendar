// 截图上画东西（纯 JS，不靠浏览器）：裁、缩放、画框、写编号、画格子、画十字；编码成 PNG
//   图片是 { w, h, data }：data 是 BGRA 的 Buffer（Electron 的 nativeImage.toBitmap() 在 Windows 上就是这个顺序）
//   操作电脑找位置用（core/pc.js 的 pc_find）：给按钮标号让模型挑、画格子让模型说在哪一格、放大再找、画十字问「点在这儿对不对」
"use strict";
const zlib = require("zlib");

// 5×7 点阵字：数字、大写字母、几个符号（每个字 7 行，每行 5 位）
const FONT = {
  0: [14, 17, 19, 21, 25, 17, 14], 1: [4, 12, 4, 4, 4, 4, 14], 2: [14, 17, 1, 2, 4, 8, 31], 3: [31, 2, 4, 2, 1, 17, 14], 4: [2, 6, 10, 18, 31, 2, 2],
  5: [31, 16, 30, 1, 1, 17, 14], 6: [6, 8, 16, 30, 17, 17, 14], 7: [31, 1, 2, 4, 8, 8, 8], 8: [14, 17, 17, 14, 17, 17, 14], 9: [14, 17, 17, 15, 1, 2, 12],
  A: [14, 17, 17, 31, 17, 17, 17], B: [30, 17, 17, 30, 17, 17, 30], C: [14, 17, 16, 16, 16, 17, 14], D: [28, 18, 17, 17, 17, 18, 28], E: [31, 16, 16, 30, 16, 16, 31],
  F: [31, 16, 16, 30, 16, 16, 16], G: [14, 17, 16, 23, 17, 17, 15], H: [17, 17, 17, 31, 17, 17, 17], I: [14, 4, 4, 4, 4, 4, 14], J: [7, 2, 2, 2, 2, 18, 12],
  K: [17, 18, 20, 24, 20, 18, 17], L: [16, 16, 16, 16, 16, 16, 31], M: [17, 27, 21, 21, 17, 17, 17], N: [17, 17, 25, 21, 19, 17, 17], O: [14, 17, 17, 17, 17, 17, 14],
  P: [30, 17, 17, 30, 16, 16, 16], Q: [14, 17, 17, 17, 21, 18, 13], R: [30, 17, 17, 30, 20, 18, 17], S: [15, 16, 16, 14, 1, 1, 30], T: [31, 4, 4, 4, 4, 4, 4],
  U: [17, 17, 17, 17, 17, 17, 14], V: [17, 17, 17, 17, 17, 10, 4], W: [17, 17, 17, 21, 21, 21, 10], X: [17, 17, 10, 4, 10, 17, 17], Y: [17, 17, 10, 4, 4, 4, 4], Z: [31, 1, 2, 4, 8, 16, 31],
  "-": [0, 0, 0, 31, 0, 0, 0], "?": [14, 17, 1, 2, 4, 0, 4], ":": [0, 12, 12, 0, 12, 12, 0], ".": [0, 0, 0, 0, 0, 12, 12], " ": [0, 0, 0, 0, 0, 0, 0],
};
// 颜色 [r, g, b]：标号用几种分得开的颜色
const COLORS = [[230, 25, 75], [60, 120, 216], [0, 150, 70], [245, 130, 48], [145, 30, 180], [0, 130, 140], [200, 20, 160], [128, 100, 0]];

function make(w, h, fill) { const d = Buffer.alloc(w * h * 4); if (fill) for (let i = 0; i < w * h; i++) { d[i * 4] = fill[2]; d[i * 4 + 1] = fill[1]; d[i * 4 + 2] = fill[0]; d[i * 4 + 3] = 255; } return { w, h, data: d }; }
function px(im, x, y, c, a = 1) {
  x |= 0; y |= 0; if (x < 0 || y < 0 || x >= im.w || y >= im.h) return;
  const i = (y * im.w + x) * 4, d = im.data;
  if (a >= 1) { d[i] = c[2]; d[i + 1] = c[1]; d[i + 2] = c[0]; d[i + 3] = 255; return; }
  d[i] = d[i] * (1 - a) + c[2] * a; d[i + 1] = d[i + 1] * (1 - a) + c[1] * a; d[i + 2] = d[i + 2] * (1 - a) + c[0] * a;
}
function fill(im, x, y, w, h, c, a = 1) { for (let j = Math.max(0, y | 0); j < Math.min(im.h, (y + h) | 0); j++) for (let i = Math.max(0, x | 0); i < Math.min(im.w, (x + w) | 0); i++) px(im, i, j, c, a); }
function rect(im, x, y, w, h, c, t = 2) { fill(im, x, y, w, t, c); fill(im, x, y + h - t, w, t, c); fill(im, x, y, t, h, c); fill(im, x + w - t, y, t, h, c); }
// 写字：k 是放大倍数；带底色（看得清）
function text(im, x, y, s, k = 3, fg = [255, 255, 255], bg = [0, 0, 0]) {
  s = String(s).toUpperCase();
  const cw = 6 * k, W = s.length * cw + k, H = 9 * k;
  if (bg) fill(im, x, y, W, H, bg);
  for (let n = 0; n < s.length; n++) {
    const g = FONT[s[n]] || FONT[" "];
    for (let r = 0; r < 7; r++) for (let b = 0; b < 5; b++) if (g[r] & (16 >> b)) fill(im, x + k + n * cw + b * k, y + k + r * k, k, k, fg);
  }
  return { w: W, h: H };
}
function crop(im, x, y, w, h) {
  x = Math.max(0, Math.min(im.w - 1, Math.round(x))); y = Math.max(0, Math.min(im.h - 1, Math.round(y)));
  w = Math.max(1, Math.min(im.w - x, Math.round(w))); h = Math.max(1, Math.min(im.h - y, Math.round(h)));
  const out = make(w, h);
  for (let j = 0; j < h; j++) im.data.copy(out.data, j * w * 4, ((y + j) * im.w + x) * 4, ((y + j) * im.w + x + w) * 4);
  return out;
}
// 双线性缩放
function scale(im, w, h) {
  w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
  const out = make(w, h), sx = im.w / w, sy = im.h / h, s = im.data, d = out.data;
  for (let j = 0; j < h; j++) {
    const fy = Math.max(0, (j + 0.5) * sy - 0.5), y0 = Math.floor(fy), y1 = Math.min(im.h - 1, y0 + 1), ty = fy - y0;
    for (let i = 0; i < w; i++) {
      const fx = Math.max(0, (i + 0.5) * sx - 0.5), x0 = Math.floor(fx), x1 = Math.min(im.w - 1, x0 + 1), tx = fx - x0;
      const a = (y0 * im.w + x0) * 4, b = (y0 * im.w + x1) * 4, c = (y1 * im.w + x0) * 4, e = (y1 * im.w + x1) * 4, o = (j * w + i) * 4;
      for (let k = 0; k < 3; k++) d[o + k] = (s[a + k] * (1 - tx) + s[b + k] * tx) * (1 - ty) + (s[c + k] * (1 - tx) + s[e + k] * tx) * ty;
      d[o + 3] = 255;
    }
  }
  return out;
}
const fitTo = (im, maxEdge) => { const k = maxEdge / Math.max(im.w, im.h); return k >= 1 ? im : scale(im, im.w * k, im.h * k); };
// 画格子：cols 列（A、B、C…）× rows 行（1、2、3…），每格左上角写「B3」
function grid(im, cols, rows, c = [255, 0, 80]) {
  const cw = im.w / cols, ch = im.h / rows, k = Math.max(2, Math.round(Math.min(cw, ch) / 45));
  for (let i = 1; i < cols; i++) fill(im, i * cw - 1, 0, 2, im.h, c, 0.9);
  for (let j = 1; j < rows; j++) fill(im, 0, j * ch - 1, im.w, 2, c, 0.9);
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) text(im, i * cw + 3, j * ch + 3, String.fromCharCode(65 + i) + (j + 1), k, [255, 255, 255], c);
  return { cw, ch };
}
// 画格子但不在格子里写字（字会盖住要找的小图标）：图外面上边写列名 A、B、C…，左边写行号 1、2、3…（像表格的表头），返回新的图
function gridFrame(im, cols, rows, c = [255, 0, 80]) {
  const k = Math.max(3, Math.round(Math.max(im.w, im.h) / 260)), M = 9 * k + 8;
  const out = make(im.w + M, im.h + M, [255, 255, 255]);
  for (let j = 0; j < im.h; j++) im.data.copy(out.data, ((j + M) * out.w + M) * 4, j * im.w * 4, (j + 1) * im.w * 4);
  const cw = im.w / cols, ch = im.h / rows;
  for (let i = 0; i <= cols; i++) fill(out, M + Math.min(im.w - 2, i * cw - 1), M, 2, im.h, c, 0.85);
  for (let j = 0; j <= rows; j++) fill(out, M, M + Math.min(im.h - 2, j * ch - 1), im.w, 2, c, 0.85);
  for (let i = 0; i < cols; i++) { const s0 = String.fromCharCode(65 + i); text(out, M + i * cw + cw / 2 - 3 * k, 4, s0, k, [255, 255, 255], c); }
  for (let j = 0; j < rows; j++) { const s0 = String(j + 1); text(out, 4, M + j * ch + ch / 2 - 4.5 * k, s0, k, [255, 255, 255], c); }
  return out;
}
// 「C2」→ 第几列第几行（0 开始）；认不出返回 null
function cellOf(s, cols, rows) {
  const m = String(s || "").toUpperCase().replace(/\s+/g, "").match(/([A-Z])[-－]?(\d{1,2})/);
  if (!m) return null;
  const c = m[1].charCodeAt(0) - 65, r = +m[2] - 1;
  return c >= 0 && c < cols && r >= 0 && r < rows ? { c, r } : null;
}
// 十字 + 圆圈：问「点在这儿对不对」
function cross(im, x, y, r = 14, c = [255, 0, 0]) {
  for (let a = 0; a < 360; a += 2) { const t = (a * Math.PI) / 180; for (let q = -1; q <= 1; q++) px(im, x + (r + q) * Math.cos(t), y + (r + q) * Math.sin(t), c); }
  fill(im, x - r - 8, y - 1, r * 2 + 16, 3, c); fill(im, x - 1, y - r - 8, 3, r * 2 + 16, c);
}
// 给一组框标号（编号写在框的左上角外面一点），返回画好的图
function marks(im, boxes, k = 2) {
  boxes.forEach((b, i) => {
    const c = COLORS[i % COLORS.length];
    rect(im, b.x, b.y, b.w, b.h, c, 2);
    const t = String(b.n), tw = t.length * 6 * k + k, ty = b.y - 9 * k >= 0 ? b.y - 9 * k : b.y;
    text(im, Math.min(im.w - tw, Math.max(0, b.x)), ty, t, k, [255, 255, 255], c);
  });
  return im;
}

// PNG 编码（没有 nativeImage 时用；BGRA → RGB）
const CRC = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
function crc32(b) { let c = -1; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; }
function png(im) {
  const raw = Buffer.alloc((im.w * 3 + 1) * im.h);
  for (let y = 0; y < im.h; y++) { const o = y * (im.w * 3 + 1); raw[o] = 0; for (let x = 0; x < im.w; x++) { const i = (y * im.w + x) * 4, j = o + 1 + x * 3; raw[j] = im.data[i + 2]; raw[j + 1] = im.data[i + 1]; raw[j + 2] = im.data[i]; } }
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([l, td, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(im.w, 0); ih.writeUInt32BE(im.h, 4); ih[8] = 8; ih[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ih), chunk("IDAT", zlib.deflateSync(raw, { level: 3 })), chunk("IEND", Buffer.alloc(0))]);
}
const toDataUrl = (im) => "data:image/png;base64," + png(im).toString("base64");
const copy = (im) => ({ w: im.w, h: im.h, data: Buffer.from(im.data) });

module.exports = { make, px, fill, rect, text, crop, scale, fitTo, grid, gridFrame, cellOf, cross, marks, png, toDataUrl, copy, COLORS, FONT };
