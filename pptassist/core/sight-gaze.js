// 慧眼 · 注视：本机拿不准时才请看图模型，而且只让它看「那一小块」——像人的眼睛：余光扫一眼，再盯住一个地方看清楚
//   以前：整张截图缩到 1280 / 1600 宽发过去（Qwen3-VL 每 28×28 像素一个 token，约 1000～1300 个视觉 token），
//         小显卡、纯 CPU 上光读图就要十几秒到几十秒；找不准再画格子放大问三四轮
//   现在：
//     · 世界模型（sight-world.js）已经说清楚了「在哪一小块、有哪几个候选」→ 只裁这一块，候选标上号，问一次「是几号」
//     · 每次看图花多少 token 由「预算」管：按这台电脑实际看图的速度（毫秒 / token）自动调，目标是一次看图不超过 targetMs
//     · 连哪一块都不知道时：先「扫一眼」整屏的小图（3×3 大格子，约 150 个 token）选出一格，再盯住那一格看
//     · 只是「这几个图标里哪个是设置」：不发整块截图，把每个候选连同它四周一点点裁下来、放大，拼成一张「候选拼图」
//       （12 个候选拼起来才二三百像素见方，约 60～100 个视觉 token）——位置关系世界模型已经算过了，看图模型只需要认长相
//     · 看图模型认出来的图标，告诉图标词典（sight-lexicon.js）记住，下次不用再看
//     · 用哪种看法按「这台电脑看一次图的成本」算：每次看图记下耗时，拟合出「固定开销 + 每个 token 多少毫秒」，挑估计最省时的
"use strict";
const RASTER = require("./raster");

const PATCH = 28;   // Qwen2.5-VL / Qwen3-VL：14 像素一块、2×2 合并 → 28 像素一个视觉 token
const tokens = (w, h) => Math.ceil(w / PATCH) * Math.ceil(h / PATCH) + 2;
// 一块区域在预算内最多能放多大：返回缩放比例（不放大超过 maxUp 倍；太小的图标放大一点，模型看得清）
function fit(w, h, budget, maxUp = 2.5) {
  let k = Math.min(maxUp, Math.sqrt(((budget - 2) * PATCH * PATCH) / Math.max(1, w * h)));
  while (k > 0.05 && tokens(w * k, h * k) > budget) k *= 0.95;
  return k;
}

// 预算控制：记每次看图的耗时，拟合「一次看图的固定开销 a + 每个视觉 token b 毫秒」（最近 20 次的最小二乘），
//   下次按目标时间倒推最多能用多少 token，也用来比较「一次看大块」和「先扫一眼再看小块」哪个省时
function budgeter(o = {}) {
  const targetMs = o.targetMs || 2500, min = o.min || 144, max = o.max || 1024;
  const S = [];
  let a = o.fixedMs || 600, b = o.msPerTok || 4;   // 没量过之前的保守估计（本机 4B 模型、一般显卡）
  function fit() {
    const n = S.length; if (!n) return;
    const mt = S.reduce((s, p) => s + p.tok, 0) / n, mm = S.reduce((s, p) => s + p.ms, 0) / n;
    const vt = S.reduce((s, p) => s + (p.tok - mt) ** 2, 0);
    if (n >= 3 && vt > 1e3) { b = Math.max(0.05, S.reduce((s, p) => s + (p.tok - mt) * (p.ms - mm), 0) / vt); a = Math.max(0, mm - b * mt); }
    else { a = Math.max(0, Math.min(a, mm * 0.5)); b = Math.max(0.05, (mm - a) / Math.max(1, mt)); }   // 点太少：最多一半算固定开销
  }
  return {
    budget: (kind = "fovea") => {
      if (!S.length) return kind === "glance" ? Math.min(256, max) : Math.min(o.start || 400, max);
      const tgt = kind === "glance" ? targetMs * 0.6 : targetMs;
      return Math.max(min, Math.min(max, Math.round((tgt - a) / b)));
    },
    cost: (tok, calls = 1) => calls * a + b * tok,
    record: (ms, tok) => { if (!(ms > 0 && tok > 0)) return; S.push({ ms, tok }); if (S.length > 20) S.shift(); fit(); },
    info: () => ({ fixedMs: Math.round(a), msPerTok: Math.round(b * 100) / 100, samples: S.length, targetMs }),
  };
}

function create(o = {}) {
  const log = o.log || (() => {});
  const now = o.now || (() => Date.now());
  const enc = o.encode || ((im) => RASTER.toDataUrl(im));
  const B = o.budgeter || budgeter(o.budget || {});
  const calls = [];
  // meta：这张图是怎么来的（裁的哪块、缩放多少、几号框是谁）。真的看图模型用不上（只看图和问题）；测试里「知道答案」的假模型靠它回答
  async function ask(look, im, q, tag, meta) {
    const tok = tokens(im.w, im.h), t0 = now();
    let a = "";
    try { a = String((await look([enc(im)], q, { tag, w: im.w, h: im.h, tok, ...(meta || {}) })) || "").replace(/<think>[\s\S]*?<\/think>/g, "").trim(); } catch (e) { log("看图没成：" + e.message); a = ""; }
    const ms = now() - t0; B.record(ms, tok);
    calls.push({ tag, tok, ms, w: im.w, h: im.h });
    if (o.debug) try { o.debug(enc(im), tag, q, a); } catch (e) {}
    return a;
  }
  // 盯住一块：zone 像素（整屏坐标）；marks 要标号的元素（box 像素）。返回 { el（挑中的）, box（模型框的，没挑中号时）, tok, ms }
  async function fovea(look, shot, zone, marks, what, opt = {}) {
    const pad = Math.round(Math.max(16, Math.min(zone.w, zone.h) * 0.08));
    const z = { x: Math.max(0, zone.x - pad), y: Math.max(0, zone.y - pad) };
    z.w = Math.min(shot.w - z.x, zone.w + pad * 2); z.h = Math.min(shot.h - z.y, zone.h + pad * 2);
    const budget = opt.budget || foveaTokens(z, marks);
    const k = fit(z.w, z.h, budget, 1.5);
    let im = RASTER.crop(shot, z.x, z.y, z.w, z.h);
    im = RASTER.scale(im, Math.max(16, Math.round(z.w * k)), Math.max(16, Math.round(z.h * k)));
    const ms = (marks || []).filter((e) => e.box.x + e.box.w / 2 >= z.x && e.box.x + e.box.w / 2 <= z.x + z.w && e.box.y + e.box.h / 2 >= z.y && e.box.y + e.box.h / 2 <= z.y + z.h).slice(0, 12);
    const t0 = calls.length;
    if (ms.length && !opt.noPick) {
      RASTER.marks(im, ms.map((e, i) => ({ n: i + 1, x: (e.box.x - z.x) * k, y: (e.box.y - z.y) * k, w: Math.max(6, e.box.w * k), h: Math.max(6, e.box.h * k) })), Math.max(1, Math.min(3, Math.round(im.w / 260))));
      const a = await ask(look, im, `这是屏幕上的一小块，能点的东西用彩色框标了编号。哪个编号是「${what}」？只回答编号数字；都不是就回答 0。`, "fovea-pick", { crop: z, scale: k, marks: ms.map((e, i) => ({ n: i + 1, id: e.id, box: e.box })) });
      const m = a.match(/\d+/), i = m ? +m[0] : 0;
      if (i >= 1 && i <= ms.length) return { el: ms[i - 1], tok: sumTok(t0), ms: sumMs(t0), crop: z, scale: k };
      if (opt.noBox) return { el: null, tok: sumTok(t0), ms: sumMs(t0), crop: z, scale: k };
      im = RASTER.scale(RASTER.crop(shot, z.x, z.y, z.w, z.h), Math.max(16, Math.round(z.w * k)), Math.max(16, Math.round(z.h * k)));   // 没挑中：换干净的图让它框
    }
    const a = await ask(look, im, `在这张图里找「${what}」，用一个框把它框出来。只回答 JSON：{"bbox_2d":[左,上,右,下]}，坐标按这张图的宽、高都算 1000。图上没有就回答 {"found":false}。`, "fovea-box", { crop: z, scale: k });
    if (/"found"\s*:\s*false/.test(a)) return { el: null, box: null, tok: sumTok(t0), ms: sumMs(t0), crop: z, scale: k };
    const b = parseBox(a);
    if (!b) return { el: null, box: null, tok: sumTok(t0), ms: sumMs(t0), crop: z, scale: k };
    const box = { x: z.x + b.x * z.w, y: z.y + b.y * z.h, w: b.w * z.w, h: b.h * z.h };
    // 吸到最贴合的本地框上（本地框的边准到像素）
    let snap = null, bs = 0;
    for (const e of marks || []) { const s = iou(box, e.box) + (inBox(box.x + box.w / 2, box.y + box.h / 2, e.box) ? 0.25 : 0); if (s > bs) { bs = s; snap = e; } }
    return { el: bs >= 0.45 ? snap : null, box, tok: sumTok(t0), ms: sumMs(t0), crop: z, scale: k };
  }
  // 扫一眼：整屏（或窗口）缩成小图画 3×3 大格子，问在哪一格 → 返回那一格（像素，四周多留三分之一格）
  async function glance(look, shot, what, base, opt = {}) {
    const R0 = base || { x: 0, y: 0, w: shot.w, h: shot.h };
    const budget = opt.budget || B.budget("glance");
    const cols = 3, rows = 3;
    const k = fit(R0.w, R0.h, Math.max(100, budget - 40));
    let im = RASTER.scale(RASTER.crop(shot, R0.x, R0.y, R0.w, R0.h), Math.round(R0.w * k), Math.round(R0.h * k));
    im = RASTER.gridFrame(im, cols, rows);
    const t0 = calls.length;
    const a = await ask(look, im, `图上画了 3 列 × 3 行的格子：上边写列名 A～C，左边写行号 1～3。「${what}」在哪一格？只回答格子名（比如 B2）；跨格就回答它中间所在的那格；图上没有就回答 无。`, "glance", { base: R0, cols, rows });
    const c = RASTER.cellOf(a, cols, rows);
    if (!c) return { zone: null, tok: sumTok(t0), ms: sumMs(t0) };
    const cw = R0.w / cols, ch = R0.h / rows;
    const zone = { x: Math.max(R0.x, R0.x + (c.c - 0.33) * cw), y: Math.max(R0.y, R0.y + (c.r - 0.33) * ch) };
    zone.w = Math.min(R0.x + R0.w - zone.x, cw * 1.66); zone.h = Math.min(R0.y + R0.h - zone.y, ch * 1.66);
    return { zone, tok: sumTok(t0), ms: sumMs(t0) };
  }
  // 候选拼图：每个候选（连同四周一点）裁下来放大到 T 像素，排成格子，格子左上角写编号
  function sheetImage(shot, marks, T = 64) {
    const n = marks.length, cols = Math.ceil(Math.sqrt(n)), rows = Math.ceil(n / cols), gap = 4, lab = 20;
    const cw = T + gap, ch = T + lab + gap, im = RASTER.make(cols * cw + gap, rows * ch + gap, [128, 128, 128]);
    marks.forEach((e, i) => {
      const b = e.box, pad = Math.max(6, Math.round(Math.max(b.w, b.h) * 0.35));
      const x0 = Math.max(0, Math.round(b.x - pad)), y0 = Math.max(0, Math.round(b.y - pad));
      const w0 = Math.max(2, Math.min(shot.w - x0, Math.round(b.w + 2 * pad))), h0 = Math.max(2, Math.min(shot.h - y0, Math.round(b.h + 2 * pad)));
      const k = Math.min(3, T / Math.max(w0, h0));
      const tile = RASTER.scale(RASTER.crop(shot, x0, y0, w0, h0), Math.max(2, Math.min(T, Math.round(w0 * k))), Math.max(2, Math.min(T, Math.round(h0 * k))));
      const cx = gap + (i % cols) * cw, cy = gap + Math.floor(i / cols) * ch, c = RASTER.COLORS[i % RASTER.COLORS.length];
      RASTER.fill(im, cx, cy, T, lab + T, [250, 250, 250]);
      const ox = cx + Math.floor((T - tile.w) / 2), oy = cy + lab + Math.floor((T - tile.h) / 2);
      for (let y = 0; y < tile.h; y++) tile.data.copy(im.data, ((oy + y) * im.w + ox) * 4, y * tile.w * 4, (y + 1) * tile.w * 4);
      RASTER.rect(im, cx, cy, T, lab + T, c, 2);
      RASTER.text(im, cx, cy, String(i + 1), 2, [255, 255, 255], c);
    });
    return im;
  }
  const sheetTokens = (n, T = 64) => { const cols = Math.ceil(Math.sqrt(n)), rows = Math.ceil(n / cols); return tokens(cols * (T + 4) + 4, rows * (T + 24) + 4); };
  async function sheet(look, shot, marks, what) {
    const ms = marks.slice(0, 16);
    if (!ms.length) return { el: null, tok: 0, ms: 0 };
    const im = sheetImage(shot, ms), t0 = calls.length;
    const a = await ask(look, im, `下面是屏幕上几个能点的东西，各自放大成一小格，格子左上角写着编号。哪个编号是「${what}」？只回答编号数字；都不是就回答 0。`, "sheet", { marks: ms.map((e, i) => ({ n: i + 1, id: e.id, box: e.box })) });
    const m = a.match(/\d+/), i = m ? +m[0] : 0;
    return { el: i >= 1 && i <= ms.length ? ms[i - 1] : null, tok: sumTok(t0), ms: sumMs(t0) };
  }
  const sumTok = (from) => calls.slice(from).reduce((s, c) => s + c.tok, 0);
  const sumMs = (from) => calls.slice(from).reduce((s, c) => s + c.ms, 0);
  // 盯一块要多少 token（不放大到看不清以上：最小的候选缩完至少 16 像素，最多放大 1.5 倍）
  function foveaTokens(zone, marks) {
    const minSide = marks && marks.length ? Math.min(...marks.map((e) => Math.min(e.box.w, e.box.h))) : 20;
    const need = Math.min(1.5, Math.max(0.5, 16 / Math.max(4, minSide)));
    return Math.min(B.budget("fovea"), tokens(zone.w * need, zone.h * need));
  }
  return { fovea, glance, sheet, sheetTokens, foveaTokens, ask, budget: (k) => B.budget(k), cost: (tok, n) => B.cost(tok, n), info: () => ({ ...B.info(), calls: calls.length, tokens: sumTok(0) }), calls: () => calls.slice(), record: B.record };
}

function parseBox(a) {
  const m = String(a || "").match(/(-?\d+(?:\.\d+)?)\s*[,，]\s*(-?\d+(?:\.\d+)?)\s*[,，]\s*(-?\d+(?:\.\d+)?)\s*[,，]\s*(-?\d+(?:\.\d+)?)/);
  if (!m) return null;
  const v = m.slice(1).map(Number), f = (t) => Math.max(0, Math.min(1, t / 1000));
  const x1 = f(Math.min(v[0], v[2])), x2 = f(Math.max(v[0], v[2])), y1 = f(Math.min(v[1], v[3])), y2 = f(Math.max(v[1], v[3]));
  if (x2 - x1 <= 0 || y2 - y1 <= 0 || (x2 - x1) * (y2 - y1) > 0.7) return null;
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}
function iou(a, b) { const x0 = Math.max(a.x, b.x), y0 = Math.max(a.y, b.y), x1 = Math.min(a.x + a.w, b.x + b.w), y1 = Math.min(a.y + a.h, b.y + b.h); if (x1 <= x0 || y1 <= y0) return 0; const i = (x1 - x0) * (y1 - y0); return i / (a.w * a.h + b.w * b.h - i); }
const inBox = (x, y, b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;

module.exports = { create, tokens, fit, budgeter, parseBox, PATCH };
