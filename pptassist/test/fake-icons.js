// 测试用的图标（和 core/ui-lang.js 的原型分开画：别的画法、别的比例、别的粗细——像不同软件自己的图标）
//   坐标是 0～100 的设计格子；画到截图上带抗锯齿（每个像素 4×4 个采样点）。
//   风格：thin 细线（约 1.3/24）、line 常规线条（约 2/24）、bold 粗线（约 3/24）、solid 实心（有实心画法的用实心画法）
//   用法：draw(img, name, x, y, size, color, style) 直接画进 BGRA 截图；NAMES 是有哪些图标（名字就是 ui-lang 里的意思编号）
"use strict";

const TAU = Math.PI * 2;
// ---- 几何：点到线段距离、点在多边形里、点到圆角框的有符号距离 ----
function segD(px, py, ax, ay, bx, by) { const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy || 1e-9; let t = ((px - ax) * dx + (py - ay) * dy) / L; t = t < 0 ? 0 : t > 1 ? 1 : t; return Math.hypot(ax + t * dx - px, ay + t * dy - py); }
function inPoly(px, py, P) { let c = false; for (let i = 0, j = P.length - 2; i < P.length; j = i, i += 2) { const xi = P[i], yi = P[i + 1], xj = P[j], yj = P[j + 1]; if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) c = !c; } return c; }
function rrD(px, py, x, y, w, h, r) { const qx = Math.abs(px - (x + w / 2)) - (w / 2 - r), qy = Math.abs(py - (y + h / 2)) - (h / 2 - r); return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r; }
const arc = (cx, cy, r, a0, a1, n = 20) => { const o = []; for (let i = 0; i <= n; i++) { const a = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180; o.push(cx + r * Math.cos(a), cy + r * Math.sin(a)); } return o; };

// 一个图标 = 一组「形状」：每个形状给一个函数 (x,y,sw) → 在不在笔画里（x、y 是 0～100 的设计坐标）
const S = {
  line: (a, b, c, d) => (x, y, sw) => segD(x, y, a, b, c, d) <= sw / 2,
  poly: (P, closed = false) => (x, y, sw) => { for (let i = 0; i + 3 < P.length; i += 2) if (segD(x, y, P[i], P[i + 1], P[i + 2], P[i + 3]) <= sw / 2) return true; return closed && segD(x, y, P[P.length - 2], P[P.length - 1], P[0], P[1]) <= sw / 2; },
  fill: (P) => (x, y) => inPoly(x, y, P),
  circ: (cx, cy, r) => (x, y, sw) => Math.abs(Math.hypot(x - cx, y - cy) - r) <= sw / 2,
  dot: (cx, cy, r) => (x, y) => Math.hypot(x - cx, y - cy) <= r,
  box: (bx, by, w, h, r) => (x, y, sw) => Math.abs(rrD(x, y, bx, by, w, h, r)) <= sw / 2,
  fbox: (bx, by, w, h, r) => (x, y) => rrD(x, y, bx, by, w, h, r) <= 0,
};
const cut = (f) => Object.assign((x, y, sw) => f(x, y, sw), { cut: true });   // 挖掉
function heart() { return [50, 86, ...arc(33, 37, 19, 160, 340, 14), ...arc(67, 37, 19, 200, 380, 14)]; }   // 两个圆弧当两瓣、底下一个尖（不是原型那条式子）
function star(cx, cy, R, r, n = 5) { const o = []; for (let i = 0; i < n * 2; i++) { const a = -Math.PI / 2 + (i * Math.PI) / n, k = i % 2 ? r : R; o.push(cx + k * Math.cos(a), cy + k * Math.sin(a)); } return o; }
function gear(cx, cy, R, r, n) { const o = []; for (let i = 0; i < n; i++) { const a = (i / n) * TAU; for (const [d, k] of [[-0.42, r], [-0.22, R], [0.22, R], [0.42, r]]) { const b = a + (d * TAU) / n; o.push(cx + k * Math.cos(b), cy + k * Math.sin(b)); } } return o; }

// 线条版（line/thin/bold 共用，笔画粗细不同）和实心版（没有就用粗线条版）
const ICONS = {
  search: { l: [S.circ(42, 42, 25), S.line(61, 61, 86, 86)], s: null },
  settings: { l: [S.poly(gear(50, 50, 40, 30, 6), true), S.circ(50, 50, 12)], s: [S.fill(gear(50, 50, 40, 30, 6)), cut(S.dot(50, 50, 13))] },
  close: { l: [S.line(24, 24, 76, 76), S.line(76, 24, 24, 76)], s: null },
  menu: { l: [S.line(18, 28, 82, 28), S.line(18, 50, 82, 50), S.line(18, 72, 82, 72)], s: null },
  more: { l: [S.dot(22, 50, 7.5), S.dot(50, 50, 7.5), S.dot(78, 50, 7.5)], s: null },
  back: { l: [S.poly([62, 18, 30, 50, 62, 82])], s: null },
  forward: { l: [S.poly([38, 18, 70, 50, 38, 82])], s: null },
  add: { l: [S.line(50, 18, 50, 82), S.line(18, 50, 82, 50)], s: null },
  send: { l: [S.poly([10, 46, 90, 12, 56, 90, 44, 56], true), S.line(44, 56, 90, 12)], s: [S.fill([10, 46, 90, 12, 56, 90, 44, 56])] },
  delete: { l: [S.line(16, 26, 84, 26), S.poly([38, 26, 40, 14, 60, 14, 62, 26]), S.poly([24, 26, 30, 88, 70, 88, 76, 26]), S.line(42, 40, 43, 74), S.line(58, 40, 57, 74)], s: [S.fbox(16, 20, 68, 9, 3), S.fbox(38, 11, 24, 8, 2), S.fill([24, 32, 76, 32, 70, 88, 30, 88])] },
  edit: { l: [S.poly([16, 84, 20, 64, 64, 20, 80, 36, 36, 80], true), S.line(56, 28, 72, 44)], s: [S.fill([16, 84, 20, 64, 64, 20, 80, 36, 36, 80])] },
  like: { l: [S.poly(heart(), true)], s: [S.fill(heart())] },
  star: { l: [S.poly(star(50, 53, 42, 18), true)], s: [S.fill(star(50, 53, 42, 18))] },
  bell: { l: [S.poly([18, 72, 26, 62, ...arc(50, 44, 24, 180, 360, 14), 74, 62, 82, 72], true), S.poly(arc(50, 74, 10, 0, 180, 8))], s: [S.fill([18, 72, 26, 62, ...arc(50, 44, 24, 180, 360, 14), 74, 62, 82, 72]), S.dot(50, 80, 9)] },
  home: { l: [S.poly([12, 48, 50, 16, 88, 48]), S.poly([24, 40, 24, 84, 76, 84, 76, 40]), S.poly([42, 84, 42, 62, 58, 62, 58, 84])], s: [S.fill([50, 13, 90, 49, 79, 49, 79, 86, 21, 86, 21, 49, 10, 49]), cut(S.fbox(42, 60, 16, 28, 2))] },
  user: { l: [S.circ(50, 32, 17), S.poly(arc(50, 92, 33, 196, 344, 16))], s: [S.dot(50, 32, 18), S.fill([16, 90, ...arc(50, 90, 34, 180, 360, 16)])] },
  mail: { l: [S.box(12, 22, 76, 56, 6), S.poly([14, 26, 50, 54, 86, 26])], s: [S.fbox(12, 22, 76, 56, 6), cut(S.poly([14, 26, 50, 54, 86, 26]))] },
  chat: { l: [S.box(12, 16, 76, 54, 14), S.poly([62, 70, 72, 88, 48, 70])], s: [S.fbox(12, 16, 76, 54, 14), S.fill([60, 66, 74, 90, 44, 66])] },
  phone: { l: [S.poly([22, 14, 38, 12, 46, 32, 36, 42, 58, 64, 68, 54, 88, 62, 86, 82, 72, 88, 46, 76, 26, 56, 14, 32], true)], s: [S.fill([22, 14, 38, 12, 46, 32, 36, 42, 58, 64, 68, 54, 88, 62, 86, 82, 72, 88, 46, 76, 26, 56, 14, 32])] },
  video: { l: [S.box(10, 28, 54, 44, 8), S.poly([64, 44, 90, 28, 90, 72, 64, 56], true)], s: [S.fbox(10, 28, 54, 44, 8), S.fill([64, 44, 90, 28, 90, 72, 64, 56])] },
  camera: { l: [S.poly([12, 32, 30, 32, 38, 20, 62, 20, 70, 32, 88, 32, 88, 80, 12, 80], true), S.circ(50, 54, 15)], s: [S.fill([12, 32, 30, 32, 38, 20, 62, 20, 70, 32, 88, 32, 88, 80, 12, 80]), cut(S.dot(50, 54, 18)), S.dot(50, 54, 10)] },
  mic: { l: [S.box(38, 10, 24, 46, 12), S.poly(arc(50, 44, 26, 0, 180, 12)), S.line(50, 70, 50, 88)], s: [S.fbox(38, 10, 24, 46, 12), S.poly(arc(50, 44, 26, 0, 180, 12)), S.line(50, 70, 50, 88)] },
  volume: { l: [S.poly([14, 38, 32, 38, 54, 20, 54, 80, 32, 62, 14, 62], true), S.poly(arc(54, 50, 16, -48, 48, 8)), S.poly(arc(54, 50, 30, -48, 48, 10))], s: [S.fill([14, 38, 32, 38, 54, 20, 54, 80, 32, 62, 14, 62]), S.poly(arc(54, 50, 16, -48, 48, 8)), S.poly(arc(54, 50, 30, -48, 48, 10))] },
  play: { l: [S.poly([30, 18, 80, 50, 30, 82], true)], s: [S.fill([30, 18, 80, 50, 30, 82])] },
  pause: { l: [S.box(26, 18, 16, 64, 3), S.box(58, 18, 16, 64, 3)], s: [S.fbox(26, 18, 16, 64, 3), S.fbox(58, 18, 16, 64, 3)] },
  next: { l: [S.poly([20, 22, 62, 50, 20, 78], true), S.line(74, 22, 74, 78)], s: [S.fill([20, 22, 62, 50, 20, 78]), S.fbox(68, 22, 11, 56, 2)] },
  prev: { l: [S.poly([80, 22, 38, 50, 80, 78], true), S.line(26, 22, 26, 78)], s: [S.fill([80, 22, 38, 50, 80, 78]), S.fbox(21, 22, 11, 56, 2)] },
  download: { l: [S.line(50, 14, 50, 62), S.poly([30, 44, 50, 64, 70, 44]), S.poly([18, 70, 18, 86, 82, 86, 82, 70])], s: null },
  upload: { l: [S.line(50, 64, 50, 16), S.poly([30, 36, 50, 16, 70, 36]), S.poly([18, 70, 18, 86, 82, 86, 82, 70])], s: null },
  share: { l: [S.circ(74, 22, 11), S.circ(26, 50, 11), S.circ(74, 78, 11), S.line(36, 44, 64, 28), S.line(36, 56, 64, 72)], s: [S.dot(74, 22, 13), S.dot(26, 50, 13), S.dot(74, 78, 13), S.line(36, 44, 64, 28), S.line(36, 56, 64, 72)] },
  refresh: { l: [S.poly(arc(50, 50, 31, -30, 270, 24)), S.fill([70, 8, 88, 30, 62, 34])], s: null },
  folder: { l: [S.poly([12, 24, 38, 24, 46, 34, 88, 34, 88, 80, 12, 80], true)], s: [S.fill([12, 24, 38, 24, 46, 34, 88, 34, 88, 80, 12, 80])] },
  emoji: { l: [S.circ(50, 50, 37), S.dot(37, 41, 5.5), S.dot(63, 41, 5.5), S.poly(arc(50, 52, 20, 30, 150, 10))], s: [S.dot(50, 50, 39), cut(S.dot(37, 41, 6)), cut(S.dot(63, 41, 6)), cut(S.poly(arc(50, 52, 20, 30, 150, 10)))] },
  lock: { l: [S.box(20, 44, 60, 44, 8), S.poly([32, 44, 32, 32, ...arc(50, 32, 18, 180, 360, 10), 68, 44])], s: [S.fbox(20, 44, 60, 44, 8), S.poly([32, 44, 32, 32, ...arc(50, 32, 18, 180, 360, 10), 68, 44])] },
  info: { l: [S.circ(50, 50, 37), S.line(50, 44, 50, 72), S.dot(50, 30, 5)], s: [S.dot(50, 50, 39), cut(S.fbox(46, 43, 8, 30, 2)), cut(S.dot(50, 30, 5.5))] },
  help: { l: [S.circ(50, 50, 37), S.poly([38, 38, 42, 30, 50, 27, 59, 30, 62, 38, 56, 46, 50, 50, 50, 58]), S.dot(50, 70, 5)], s: null },
  check: { l: [S.poly([18, 52, 40, 72, 82, 28])], s: null },
  expand: { l: [S.poly([24, 36, 50, 62, 76, 36])], s: null },
  filter: { l: [S.poly([12, 20, 88, 20, 58, 54, 58, 84, 42, 76, 42, 54], true)], s: [S.fill([12, 20, 88, 20, 58, 54, 58, 84, 42, 76, 42, 54])] },
  grid: { l: [S.box(16, 16, 28, 28, 4), S.box(56, 16, 28, 28, 4), S.box(16, 56, 28, 28, 4), S.box(56, 56, 28, 28, 4)], s: [S.fbox(16, 16, 28, 28, 4), S.fbox(56, 16, 28, 28, 4), S.fbox(16, 56, 28, 28, 4), S.fbox(56, 56, 28, 28, 4)] },
  location: { l: [S.poly([50, 88, ...arc(50, 38, 26, 140, 400, 18)], true), S.circ(50, 38, 10)], s: [S.fill([50, 88, ...arc(50, 38, 26, 140, 400, 18)]), cut(S.dot(50, 38, 10))] },
  calendar: { l: [S.box(14, 20, 72, 66, 7), S.line(14, 40, 86, 40), S.line(32, 12, 32, 28), S.line(68, 12, 68, 28)], s: null },
  clock: { l: [S.circ(50, 50, 37), S.poly([50, 28, 50, 50, 66, 60])], s: null },
  image: { l: [S.box(12, 18, 76, 64, 7), S.poly([14, 70, 36, 48, 52, 64, 64, 54, 86, 74]), S.dot(66, 36, 6.5)], s: null },
  file: { l: [S.poly([24, 12, 58, 12, 78, 32, 78, 88, 24, 88], true), S.poly([58, 12, 58, 32, 78, 32])], s: null },
  cart: { l: [S.poly([10, 18, 22, 18, 32, 64, 76, 64, 84, 32, 26, 32]), S.dot(36, 80, 6), S.dot(70, 80, 6)], s: null },
  power: { l: [S.poly(arc(50, 52, 32, -58, 238, 22)), S.line(50, 12, 50, 46)], s: null },
  scissors: { l: [S.circ(28, 70, 11), S.circ(72, 70, 11), S.line(35, 61, 72, 14), S.line(65, 61, 28, 14)], s: null },
  minimize: { l: [S.line(22, 52, 78, 52)], s: null },
  maximize: { l: [S.box(24, 24, 52, 52, 2)], s: null },
};
const NAMES = Object.keys(ICONS);
const SW = { thin: 5.5, line: 8.5, bold: 12.5, solid: 8.5 };

// 画一个图标进 BGRA 截图：x、y 左上角，size 像素，color [r,g,b]，style thin / line / bold / solid；
//   opt.box：外面套一个按钮（{ fill:[r,g,b], shape:"round"|"circle", pad }）
function draw(img, name, x, y, size, color, style = "line", opt = {}) {
  const ic = ICONS[name]; if (!ic) throw new Error("没有这个图标：" + name);
  const shapes = style === "solid" && ic.s ? ic.s : ic.l, sw = style === "solid" && !ic.s ? SW.bold : SW[style] || SW.line;
  if (opt.box) {
    const p = opt.box.pad || Math.round(size * 0.35), bx = x - p, by = y - p, bw = size + p * 2, rad = opt.box.shape === "circle" ? bw / 2 : Math.round(bw * 0.22);
    for (let j = 0; j < bw; j++) for (let i = 0; i < bw; i++) { let c = 0; for (let sj = 0; sj < 4; sj++) for (let si = 0; si < 4; si++) if (rrD(i + (si + 0.5) / 4, j + (sj + 0.5) / 4, 0, 0, bw, bw, rad) <= 0) c++; if (c) blend(img, bx + i, by + j, opt.box.fill, c / 16); }
  }
  const k = 100 / size;
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    let c = 0;
    for (let sj = 0; sj < 4; sj++) for (let si = 0; si < 4; si++) {
      const u = (i + (si + 0.5) / 4) * k, v = (j + (sj + 0.5) / 4) * k;
      let on = false; for (const f of shapes) { if (f(u, v, sw)) on = !f.cut; }
      if (on) c++;
    }
    if (c) blend(img, x + i, y + j, color, c / 16);
  }
}
function blend(img, x, y, c, a) { if (x < 0 || y < 0 || x >= img.w || y >= img.h) return; const i = (y * img.w + x) * 4, d = img.data; d[i] = Math.round(d[i] * (1 - a) + c[2] * a); d[i + 1] = Math.round(d[i + 1] * (1 - a) + c[1] * a); d[i + 2] = Math.round(d[i + 2] * (1 - a) + c[0] * a); d[i + 3] = 255; }

module.exports = { draw, NAMES, ICONS, SW };
