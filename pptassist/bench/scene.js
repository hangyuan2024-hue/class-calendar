"use strict";
// 论文实验：场面（node bench/scene.js）——随机生成的界面上，弹窗罩子认得准不准、字的颜色分得对不对（core/sight-scene.js）
//   一、罩子：一半是「盖了半透明罩子 + 中间一个弹窗」（黑罩 / 白罩，透明度 0.3～0.7，盖整个内容区或只盖右边一块），
//       一半是容易认错的：换了一页、列表滚动、鼠标移上去一行变亮、列表刷新、整个换深色 / 浅色主题、角落一小块阴影（下拉菜单）
//       看：认出来的对不对（准确率、召回率）、比例 k 差多少、罩子和弹窗框得准不准（交并比，弹窗按像素对准以后）、每次多久
//   二、字的颜色：每张列表 12 行，歌名随机是正常的、灰的（往底色靠 45%～75%）、彩色的；浅色、深色主题都有
//   为了别太顺：两张图各自加 ±4 的噪点（压缩、字体渲染的抖动），右上角一块 300×200 的「视频」两眼之间整块在变，罩子最淡到 0.2
//   SEEDS（默认 3）× N（默认 120 对 / 40 张）；结果写到 bench/scene.json
const SC = require("../core/sight-scene");
const R = require("../core/raster");
const fs = require("fs"), path = require("path");

const SEEDS = +process.env.SEEDS || 3, N = +process.env.N || 120, NL = +process.env.NL || 40;
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
const W = 1280, H = 800;
const mix = (c, d, t) => c.map((v, i) => Math.round(v * (1 - t) + d[i] * t));
const iou = (a, b) => { if (!a || !b) return 0; const x0 = Math.max(a.x, b.x), y0 = Math.max(a.y, b.y), x1 = Math.min(a.x + a.w, b.x + b.w), y1 = Math.min(a.y + a.h, b.y + b.h); const i = x1 > x0 && y1 > y0 ? (x1 - x0) * (y1 - y0) : 0; return i / (a.w * a.h + b.w * b.h - i); };
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const pct = (a, q) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * q))]; };

// 一个随机的软件界面（像素）：标题栏、侧边栏、列表（每行几段「字」）、几张彩色卡片
function ui(r, o = {}) {
  const dark = o.dark != null ? o.dark : r() < 0.3;
  const bg = dark ? [30 + (r() * 14) | 0, 33, 40] : [246 + (r() * 9) | 0, 246, 248], ink = dark ? [225, 228, 232] : [35, 38, 42];
  const im = R.make(W, H, [60, 90, 130]);
  const win = o.win || { x: 40 + ((r() * 60) | 0), y: 30 + ((r() * 40) | 0), w: 1100 + ((r() * 60) | 0), h: 700 + ((r() * 40) | 0) };
  R.fill(im, win.x, win.y, win.w, win.h, bg);
  R.fill(im, win.x, win.y, win.w, 52, dark ? [22, 24, 30] : [32, 120, 220]);
  for (let i = 0; i < 6; i++) R.fill(im, win.x + 20 + i * 70, win.y + 20, 44, 10, [240, 240, 240]);
  const side = 170 + ((r() * 40) | 0);
  R.fill(im, win.x, win.y + 52, side, win.h - 52, dark ? mix(bg, [0, 0, 0], 0.25) : [236, 237, 240]);
  for (let i = 0; i < 8; i++) R.fill(im, win.x + 24, win.y + 90 + i * 44, 60 + ((r() * 60) | 0), 9, ink);
  const off = o.scroll || 0, rows = [];
  for (let i = 0; i < 16; i++) {
    const y = win.y + 80 + i * 40 - off; if (y < win.y + 60 || y > win.y + win.h - 40) continue;
    if (i % 2) R.fill(im, win.x + side + 10, y - 8, win.w - side - 30, 36, mix(bg, ink, 0.04));
    const seed = o.refresh ? i * 7 + 3 : i;
    for (let k = 0; k < 4; k++) { const len = 40 + ((((seed * 37 + k * 91) % 97) / 97) * 120 | 0); R.fill(im, win.x + side + 40 + k * 190, y + 4, len, 2, ink); R.fill(im, win.x + side + 40 + k * 190, y + 12, len, 2, ink); R.fill(im, win.x + side + 40 + k * 190, y + 4, 2, 10, ink); }
    rows.push({ y, h: 36 });
  }
  for (let i = 0; i < 3; i++) R.fill(im, win.x + win.w - 250, win.y + 90 + i * 150, 210, 120, [(r() * 255) | 0, (r() * 255) | 0, (r() * 255) | 0]);
  return { im, win, side, dark, bg, ink, rows };
}
function copy(im) { return { w: im.w, h: im.h, data: Buffer.from(im.data) }; }
// 噪点：每个像素各通道 ±amp
function noise(im, r, amp = 4) { const d = im.data; for (let i = 0; i < d.length; i += 4) { const n = ((r() * (2 * amp + 1)) | 0) - amp; d[i] = Math.max(0, Math.min(255, d[i] + n)); d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n)); d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n)); } return im; }
// 一块一直在变的「视频」（两眼之间内容完全不同）
const VIDEO = process.env.VIDEO !== "0";   // VIDEO=0：不放「视频」（大多数弹窗底下是不动的内容）
function video(im, win, r) { if (!VIDEO) { r(); return; } const x0 = win.x + win.w - 560, y0 = win.y + 70; for (let y = 0; y < 200; y += 8) for (let x = 0; x < 300; x += 8) R.fill(im, x0 + x, y0 + y, 8, 8, [(r() * 255) | 0, (r() * 255) | 0, (r() * 255) | 0]); }

// ---------- 一、罩子 ----------
function scrimCase(r, positive) {
  const base = ui(r), A = base.im;
  video(A, base.win, r);
  const clean = copy(A), B = copy(A), win = base.win;
  video(B, win, r);
  if (positive) {
    const white = base.dark && r() < 0.5, a = 0.2 + r() * 0.5;
    const part = r() < 0.5;   // 只盖右边内容区（像酷狗），还是整个窗口
    const rect = part ? { x: win.x + base.side, y: win.y + 52, w: win.w - base.side, h: win.h - 52 } : { x: win.x, y: win.y, w: win.w, h: win.h };
    R.fill(B, rect.x, rect.y, rect.w, rect.h, white ? [255, 255, 255] : [0, 0, 0], a);
    const pw = 260 + ((r() * 300) | 0), ph = 140 + ((r() * 180) | 0);
    const panel = { x: Math.round(rect.x + (rect.w - pw) / 2 + (r() - 0.5) * 80), y: Math.round(rect.y + (rect.h - ph) / 2 + (r() - 0.5) * 60), w: pw, h: ph };
    const pc = white ? [36, 40, 48] : base.dark ? [52, 56, 66] : [255, 255, 255], pink = white || base.dark ? [230, 230, 235] : [30, 30, 30];
    const lines = [0, 1, 2].map(() => 80 + ((r() * 140) | 0));
    const dlg = (im) => { R.fill(im, panel.x, panel.y, panel.w, panel.h, pc); lines.forEach((L, i) => R.fill(im, panel.x + 30, panel.y + 30 + i * 26, L, 3, pink)); R.fill(im, panel.x + 30, panel.y + panel.h - 56, panel.w - 60, 34, [20, 130, 240]); };
    dlg(B);
    // 第二眼：罩子、弹窗都没动，罩子底下的视频接着在放
    const B2 = copy(clean); video(B2, win, r); R.fill(B2, rect.x, rect.y, rect.w, rect.h, white ? [255, 255, 255] : [0, 0, 0], a); dlg(B2);
    return { A: noise(A, r), B: noise(B, r), B2: noise(B2, r), win, truth: { mode: white ? "light" : "dark", k: 1 - a, rect, panel } };
  }
  const kind = ["page", "scroll", "hover", "refresh", "theme", "shadow", "cards"][(r() * 7) | 0];
  let B2 = B;
  if (kind === "page") B2 = ui(r, { win, dark: base.dark }).im;
  else if (kind === "scroll") B2 = ui(rng((r() * 1e9) | 0), { win, dark: base.dark, scroll: 40 + ((r() * 160) | 0) }).im;
  else if (kind === "hover") { const row = base.rows[(r() * base.rows.length) | 0]; R.fill(B, win.x + base.side + 10, row.y - 8, win.w - base.side - 30, 36, [180, 210, 250], 0.5); }
  else if (kind === "refresh") B2 = ui(rng(1), { win, dark: base.dark, refresh: true }).im;
  else if (kind === "theme") B2 = ui(r, { win, dark: !base.dark }).im;
  else if (kind === "shadow") { const x = win.x + 200 + ((r() * 600) | 0), y = win.y + 100 + ((r() * 400) | 0); R.fill(B, x, y, 160, 90, [0, 0, 0], 0.4); R.fill(B, x + 6, y + 6, 140, 70, [255, 255, 255]); }
  else for (let i = 0; i < 3; i++) R.fill(B, win.x + win.w - 250, win.y + 90 + i * 150, 210, 120, [(r() * 120) | 0, (r() * 120) | 0, (r() * 120) | 0]);   // 三张卡片的图换成深色的
  if (B2 !== B) video(B2, win, r);
  return { A: noise(A, r), B: noise(B2, r), win, truth: null, kind };
}

function runScrim(seed) {
  const r = rng(seed * 7919 + 13);
  const out = { tp: 0, fp: 0, fn: 0, tn: 0, kErr: [], rectIou: [], panelIou: [], panelIouCoarse: [], panelIou2: [], stillOk: 0, modeOk: 0, ms: [], fpKinds: {} };
  for (let i = 0; i < N; i++) {
    const c = scrimCase(r, i % 2 === 0);
    const gA = SC.grid(c.A), t0 = process.hrtime.bigint(), gB = SC.grid(c.B);
    const s = SC.scrim(gA, gB, c.win);
    const pan = s && s.panel ? SC.refine(c.B, s.panel, gB.tile) : null;
    out.ms.push(Number(process.hrtime.bigint() - t0) / 1e6);
    if (c.truth) {
      if (!s) { out.fn++; continue; }
      out.tp++; if (s.mode === c.truth.mode) out.modeOk++;
      out.kErr.push(Math.abs(s.k - c.truth.k)); out.rectIou.push(iou(s.rect, c.truth.rect));
      out.panelIouCoarse.push(iou(s.panel, c.truth.panel)); out.panelIou.push(iou(pan, c.truth.panel));
      // 第二眼：还认得罩子还在；弹窗旁边一直在变的剔出去以后再框
      const g2 = SC.grid(c.B2); if (SC.still(s, g2, gA)) out.stillOk++;
      const s2 = { ...s, panel: s.panel, panelMean: s.panelMean };
      if (SC.settlePanel(s2, g2)) s2.panel = SC.refine(c.B2, s2.panel, g2.tile); else if (s2.panel) s2.panel = SC.refine(c.B2, s2.panel, g2.tile);
      out.panelIou2.push(iou(s2.panel, c.truth.panel));
    } else if (s) { out.fp++; out.fpKinds[c.kind] = (out.fpKinds[c.kind] || 0) + 1; } else out.tn++;
  }
  return out;
}

// ---------- 二、字的颜色 ----------
function runTones(seed) {
  const r = rng(seed * 104729 + 7);
  const conf = { gray: { gray: 0, color: 0, "": 0 }, color: { gray: 0, color: 0, "": 0 }, "": { gray: 0, color: 0, "": 0 } };
  for (let n = 0; n < NL; n++) {
    const dark = r() < 0.35, bg = dark ? [32, 34, 40] : [250, 250, 252], ink = dark ? [228, 230, 234] : [30, 32, 36];
    const im = R.make(900, 620, bg), els = [], truth = [];
    for (let i = 0; i < 12; i++) {
      const y = 30 + i * 48, t = i < 2 ? "" : r() < 0.4 ? "gray" : r() < 0.25 ? "color" : "";
      let c = ink;
      if (t === "gray") c = mix(ink, bg, 0.45 + r() * 0.3);
      if (t === "color") { const h = r() * 360, rgb = [0, 120, 240].map((p) => Math.round(128 + 110 * Math.cos(((h + p) * Math.PI) / 180))); c = rgb; }
      const len = 4 + ((r() * 6) | 0);
      for (let k = 0; k < len; k++) { R.fill(im, 60 + k * 17, y, 13, 2, c); R.fill(im, 60 + k * 17, y + 13, 13, 2, c); R.fill(im, 66 + k * 17, y, 2, 15, c); }
      for (let k = 0; k < 3; k++) R.fill(im, 300 + k * 17, y, 13, 2, mix(ink, bg, 0.3));   // 歌手名（一整列一样，带一点灰）
      els.push({ id: i + 1, kind: "text", label: "x".repeat(len), box: { x: 58, y: y - 2, w: len * 17 + 4, h: 19 } });
      els.push({ id: 100 + i, kind: "text", label: "yyy", box: { x: 298, y: y - 2, w: 55, h: 19 } });
      truth.push(t);
    }
    SC.tones(im, els, null);
    for (let i = 0; i < 12; i++) { const e = els[i * 2]; conf[truth[i]][e.tone || ""]++; }
  }
  return conf;
}

const scr = [], ton = [];
for (let s = 1; s <= SEEDS; s++) { scr.push(runScrim(s)); ton.push(runTones(s)); }
const sum = (k) => scr.reduce((a, o) => a + o[k], 0), cat = (k) => scr.flatMap((o) => o[k]);
const P = sum("tp") / Math.max(1, sum("tp") + sum("fp")), Rc = sum("tp") / Math.max(1, sum("tp") + sum("fn"));
const fpKinds = {}; for (const o of scr) for (const [k, v] of Object.entries(o.fpKinds)) fpKinds[k] = (fpKinds[k] || 0) + v;
const C = { gray: { gray: 0, color: 0, "": 0 }, color: { gray: 0, color: 0, "": 0 }, "": { gray: 0, color: 0, "": 0 } };
for (const c of ton) for (const a of Object.keys(C)) for (const b of Object.keys(C[a])) C[a][b] += c[a][b];
const tot = (a) => C[a].gray + C[a].color + C[a][""];
const grayP = C.gray.gray / Math.max(1, C.gray.gray + C.color.gray + C[""].gray), grayR = C.gray.gray / Math.max(1, tot("gray"));
const res = {
  scrim: { pairs: N * SEEDS, precision: +P.toFixed(3), recall: +Rc.toFixed(3), modeOk: +(sum("modeOk") / Math.max(1, sum("tp"))).toFixed(3),
    kErrMean: +mean(cat("kErr")).toFixed(3), rectIoU: +mean(cat("rectIou")).toFixed(3), panelIoUCoarse: +mean(cat("panelIouCoarse")).toFixed(3), panelIoU: +mean(cat("panelIou")).toFixed(3), panelIoU2: +mean(cat("panelIou2")).toFixed(3), panelIoU2Median: +pct(cat("panelIou2"), 0.5).toFixed(3), stillOk: +(sum("stillOk") / Math.max(1, sum("tp"))).toFixed(3),
    msMedian: +pct(cat("ms"), 0.5).toFixed(2), msP95: +pct(cat("ms"), 0.95).toFixed(2), falsePositives: fpKinds },
  tones: { rows: NL * 12 * SEEDS, grayPrecision: +grayP.toFixed(3), grayRecall: +grayR.toFixed(3), colorRecall: +(C.color.color / Math.max(1, tot("color"))).toFixed(3), normalKept: +(C[""][""] / Math.max(1, tot(""))).toFixed(3), confusion: C },
};
const out = process.env.OUT || path.join(__dirname, "scene.json");
fs.writeFileSync(out, JSON.stringify(res, null, 2));
console.log(`罩子：${res.scrim.pairs} 对，准确率 ${res.scrim.precision}，召回率 ${res.scrim.recall}，黑白罩分对 ${res.scrim.modeOk}，比例 k 平均差 ${res.scrim.kErrMean}，罩子交并比 ${res.scrim.rectIoU}，弹窗交并比 ${res.scrim.panelIoUCoarse} → 按像素对准后 ${res.scrim.panelIoU} → 第二眼剔掉一直在变的以后 ${res.scrim.panelIoU2}（中位数 ${res.scrim.panelIoU2Median}），第二眼认得罩子还在 ${res.scrim.stillOk}，每次 ${res.scrim.msMedian} 毫秒（95% ${res.scrim.msP95}）；认错的：${JSON.stringify(fpKinds)}`);
console.log(`字的颜色：${res.tones.rows} 行，灰字准确率 ${res.tones.grayPrecision}、召回率 ${res.tones.grayRecall}，彩色字认出 ${res.tones.colorRecall}，正常的字没被说成灰 / 彩色 ${res.tones.normalKept}`);
