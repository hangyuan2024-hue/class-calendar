// 慧眼 · 图标词典：没写字的图标（▶、齿轮、放大镜、红心…），看图模型认出过一次，就把它的「长相」记下来，
//   下次本机直接认（几十微秒），不再问看图模型——像人一样，见过一次就记得这个按钮长什么样
//   长相 = 几样粗的特征（换个位置、屏幕缩放 125% / 150%、深浅主题稍有不同也认得出）：
//     · 8×8 前景形状 + 64 位差分指纹（缩成 9×8 灰度，比左右亮暗）：形状
//     · 前景色 / 背景色（和图标边上一圈比，差得多的算前景）：颜色
//     · 宽高比、前景占多少：大致样子
//   按软件分开记（同一个齿轮在不同软件里意思一样，但「红心」在音乐软件是收藏、在别处不一定）：同软件优先，别的软件的要更像才算
//   存在本机一个 JSON 里，不上传；最多记 600 个，太久没用、认错过的先丢
"use strict";
const fs = require("fs");
const path = require("path");

// img BGRA；box 像素 → 特征
//   先找出前景（和四周一圈的底色差得多的像素）的范围，在这个范围里取：8×8 前景形状（哪几格有笔画）+ 9×8 灰度差分指纹 +
//   前景色 / 底色 + 宽高比 + 前景占多少。只在前景范围里算：图标在框里偏一点、框大一圈小一圈都不影响
function signature(img, box) {
  const x0 = Math.max(0, Math.round(box.x)), y0 = Math.max(0, Math.round(box.y));
  const w = Math.max(2, Math.min(img.w - x0, Math.round(box.w))), h = Math.max(2, Math.min(img.h - y0, Math.round(box.h)));
  const d = img.data, W = img.w;
  const rgb = (x, y) => { const i = ((y0 + y) * W + (x0 + x)) * 4; return [d[i + 2], d[i + 1], d[i]]; };
  // 底色：框边上一圈的平均
  let br = 0, bg = 0, bb = 0, bn = 0;
  const addB = (c) => { br += c[0]; bg += c[1]; bb += c[2]; bn++; };
  for (let x = 0; x < w; x++) { addB(rgb(x, 0)); addB(rgb(x, h - 1)); }
  for (let y = 1; y < h - 1; y++) { addB(rgb(0, y)); addB(rgb(w - 1, y)); }
  const back = [br / bn, bg / bn, bb / bn];
  const isFg = (c) => Math.abs(c[0] - back[0]) + Math.abs(c[1] - back[1]) + Math.abs(c[2] - back[2]) > 60;
  // 前景范围
  let fx0 = w, fy0 = h, fx1 = -1, fy1 = -1, fr = 0, fg = 0, fb = 0, fn = 0;
  const fgm = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = rgb(x, y);
    if (isFg(c)) { fgm[y * w + x] = 1; fr += c[0]; fg += c[1]; fb += c[2]; fn++; if (x < fx0) fx0 = x; if (x > fx1) fx1 = x; if (y < fy0) fy0 = y; if (y > fy1) fy1 = y; }
  }
  if (fx1 < 0) { fx0 = 0; fy0 = 0; fx1 = w - 1; fy1 = h - 1; }
  const cw = fx1 - fx0 + 1, ch = fy1 - fy0 + 1;
  const gray = (x, y) => { const c = rgb(fx0 + x, fy0 + y); return (c[2] * 29 + c[1] * 150 + c[0] * 77) >> 8; };
  // 8×8 前景形状
  let mhi = 0, mlo = 0;
  for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
    const xa = Math.floor((i * cw) / 8), xb = Math.max(xa + 1, Math.floor(((i + 1) * cw) / 8)), ya = Math.floor((j * ch) / 8), yb = Math.max(ya + 1, Math.floor(((j + 1) * ch) / 8));
    let n = 0, t = 0;
    for (let y = ya; y < yb && y < ch; y++) for (let x = xa; x < xb && x < cw; x++) { t++; n += fgm[(fy0 + y) * w + fx0 + x]; }
    const bit = t && n / t >= 0.35 ? 1 : 0, k = j * 8 + i;
    if (k < 32) mlo = (mlo | (bit << k)) >>> 0; else mhi = (mhi | (bit << (k - 32))) >>> 0;
  }
  // 9×8 灰度差分
  const g = new Float64Array(72);
  for (let j = 0; j < 8; j++) for (let i = 0; i < 9; i++) {
    const xa = Math.floor((i * cw) / 9), xb = Math.max(xa + 1, Math.floor(((i + 1) * cw) / 9)), ya = Math.floor((j * ch) / 8), yb = Math.max(ya + 1, Math.floor(((j + 1) * ch) / 8));
    let sum = 0, n = 0;
    for (let y = ya; y < yb && y < ch; y++) for (let x = xa; x < xb && x < cw; x++) { sum += gray(x, y); n++; }
    g[j * 9 + i] = n ? sum / n : 0;
  }
  let hi = 0, lo = 0;
  for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
    const bit = g[j * 9 + i] > g[j * 9 + i + 1] + 2 ? 1 : 0, k = j * 8 + i;
    if (k < 32) lo = (lo | (bit << k)) >>> 0; else hi = (hi | (bit << (k - 32))) >>> 0;
  }
  const fore = fn ? [fr / fn, fg / fn, fb / fn] : back;
  const hex = (n) => (n >>> 0).toString(16).padStart(8, "0");
  return { m: hex(mhi) + hex(mlo), h: hex(hi) + hex(lo), fg: fore.map((v) => Math.round(v)), bg: back.map((v) => Math.round(v)), ar: Math.round((cw / ch) * 100) / 100, fill: Math.round((fn / Math.max(1, cw * ch)) * 100) / 100, size: [w, h] };
}
function ham(a, b) {
  let n = 0;
  for (let i = 0; i < 16; i += 8) { let x = (parseInt(a.slice(i, i + 8), 16) ^ parseInt(b.slice(i, i + 8), 16)) >>> 0; while (x) { x &= x - 1; n++; } }
  return n;
}
const cdist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / 441.7;
// 两个长相差多少：0 一模一样，越大越不像；0.15 以内算同一个图标
function distance(a, b) {
  if (!a || !b) return 1;
  const shape = a.m && b.m ? (ham(a.m, b.m) / 64) * 0.6 + (ham(a.h, b.h) / 64) * 0.4 : ham(a.h, b.h) / 64;
  const color = cdist(a.fg, b.fg) * 0.7 + cdist(a.bg, b.bg) * 0.3;
  const ar = Math.min(1, Math.abs(Math.log((a.ar || 1) / (b.ar || 1))));
  const fill = Math.abs((a.fill || 0) - (b.fill || 0));
  return Math.round((shape * 0.6 + color * 0.25 + ar * 0.1 + fill * 0.05) * 1000) / 1000;
}

function create(o = {}) {
  const file = typeof o.file === "function" ? o.file : () => o.file || null;
  const now = o.now || (() => Date.now());
  const MAX = o.max || 600;
  let entries = null, saveT = null;
  function load() {
    if (entries) return entries;
    entries = [];
    try { const f = file(); if (f && fs.existsSync(f)) { const j = JSON.parse(fs.readFileSync(f, "utf8")); if (Array.isArray(j.entries)) entries = j.entries.filter((e) => e && e.sig && e.label); } } catch (e) { entries = []; }
    return entries;
  }
  function save() {
    clearTimeout(saveT);
    saveT = setTimeout(() => { try { const f = file(); if (!f) return; fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify({ v: 1, entries })); } catch (e) {} }, o.saveMs == null ? 800 : o.saveMs);
    if (saveT.unref) saveT.unref();
  }
  // 认：返回 { label, dist, entry } 或 null
  function lookup(sig, app) {
    const L = load(); let best = null, bd = 1;
    for (const e of L) {
      if (e.bad >= 3 && e.bad > e.hits) continue;
      let dd = distance(sig, e.sig);
      if (app && e.app && e.app !== app) dd += 0.06;                        // 别的软件里记的：要更像
      if (dd < bd) { bd = dd; best = e; }
    }
    const lim = o.limit || 0.15;
    return best && bd <= lim ? { label: best.label, dist: bd, entry: best } : null;
  }
  // 记：看图模型 / 端口 / 老师告诉的
  function learn(sig, label, app, how = "vlm") {
    if (!sig || !label) return null;
    const L = load();
    const same = L.find((e) => e.label === label && (e.app || "") === (app || "") && distance(sig, e.sig) < 0.08);
    if (same) { same.hits = (same.hits || 0) + 1; same.at = now(); save(); return same; }
    const e = { sig, label: String(label).slice(0, 30), app: app || "", how, hits: 1, bad: 0, at: now() };
    L.push(e);
    if (L.length > MAX) { L.sort((a, b) => (b.hits - b.bad * 2) * 1e13 + b.at - ((a.hits - a.bad * 2) * 1e13 + a.at)); L.length = MAX; }
    save(); return e;
  }
  // 用词典认出来的点了、结果不对：记一笔，认错多了就不信它
  function blame(entry) { if (entry) { entry.bad = (entry.bad || 0) + 1; save(); } }
  function praise(entry) { if (entry) { entry.hits = (entry.hits || 0) + 1; entry.at = now(); save(); } }
  return { lookup, learn, blame, praise, size: () => load().length, all: () => load(), flush: () => { clearTimeout(saveT); try { const f = file(); if (f) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify({ v: 1, entries: load() })); } } catch (e) {} } };
}

module.exports = { create, signature, distance, ham };
