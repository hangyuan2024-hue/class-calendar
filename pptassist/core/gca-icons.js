// GCA v1.0 · 没字的图标（gca-icons）：OCR 认不出图标，控件接口在自绘界面（酷狗、很多国产软件）里又读不出来——
//   这里只做两件小事：① 在窗口里找「小块、方的、和周围不一样、又不是字」的东西当图标候选（不认它是什么，也不拼成复杂的世界）；
//   ② 每个新图标裁一小块（64×64）问 2B 一句「这是什么图标」，答案按图标的样子（缩成 8×8 的指纹）记住，同一个图标以后不再问。
//   有名字的图标进清单：[14]图标:设置。名字只是提示：点之前照样走定位、点完照样核对。
"use strict";
const fs = require("fs");
const path = require("path");
const RASTER = require("./raster");

// 缩一半的灰度图
function gray2(im, R) {
  const x0 = Math.max(0, Math.round(R.x)), y0 = Math.max(0, Math.round(R.y)), w = Math.max(2, Math.floor(Math.min(im.w - x0, Math.round(R.w)) / 2)), h = Math.max(2, Math.floor(Math.min(im.h - y0, Math.round(R.h)) / 2));
  const g = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) { const q = ((y0 + y * 2 + dy) * im.w + x0 + x * 2 + dx) * 4; s += im.data[q] * 0.114 + im.data[q + 1] * 0.587 + im.data[q + 2] * 0.299; } g[y * w + x] = s / 4; }
  return { g, w, h, x0, y0 };
}
// 局部背景（积分图上的 15×15 平均）
function blur(G, r) {
  const { g, w, h } = G, I = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) { let s = 0; for (let x = 0; x < w; x++) { s += g[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + s; } }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const a = Math.max(0, x - r), b = Math.max(0, y - r), c = Math.min(w, x + r + 1), d = Math.min(h, y + r + 1); out[y * w + x] = (I[d * (w + 1) + c] - I[b * (w + 1) + c] - I[d * (w + 1) + a] + I[b * (w + 1) + a]) / ((c - a) * (d - b)); }
  return out;
}

// 找候选：S 是 gca-see 的屏幕（字的框用来排除），返回整屏像素的框
function detect(im, S, o = {}) {
  const W = S.win, G = gray2(im, W), B = blur(G, 7), { g, w, h } = G, thr = o.thr || 30;
  const m = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) if (Math.abs(g[i] - B[i]) > thr) m[i] = 1;
  // 字的框（放大一点）里的不算
  for (const e of S.els) { if (e.src !== "ocr") continue; const x0 = Math.max(0, Math.floor((e.box.x - G.x0) / 2) - 2), y0 = Math.max(0, Math.floor((e.box.y - G.y0) / 2) - 2), x1 = Math.min(w, Math.ceil((e.box.x + e.box.w - G.x0) / 2) + 2), y1 = Math.min(h, Math.ceil((e.box.y + e.box.h - G.y0) / 2) + 2); for (let y = y0; y < y1; y++) m.fill(0, y * w + x0, y * w + x1); }
  // 连通块
  const lab = new Int32Array(w * h), comps = [], st = [];
  let n = 0;
  for (let i = 0; i < w * h; i++) {
    if (!m[i] || lab[i]) continue;
    n++; let x0 = w, y0 = h, x1 = 0, y1 = 0, cnt = 0; st.push(i); lab[i] = n;
    while (st.length) { const j = st.pop(), x = j % w, y = (j / w) | 0; cnt++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const k of [j - 1, j + 1, j - w, j + w]) { if (k < 0 || k >= w * h || lab[k] || !m[k]) continue; if ((k === j - 1 && x === 0) || (k === j + 1 && x === w - 1)) continue; lab[k] = n; st.push(k); } }
    if (cnt >= 4) comps.push({ x0, y0, x1, y1, cnt });
  }
  // 挨得很近的几块并成一个（一个图标常常是几笔）
  const boxes = comps.filter((c) => c.x1 - c.x0 < 40 && c.y1 - c.y0 < 40).map((c) => ({ ...c }));
  let merged = true;
  while (merged) { merged = false; for (let i = 0; i < boxes.length && !merged; i++) for (let j = i + 1; j < boxes.length; j++) { const a = boxes[i], b = boxes[j]; if (a.x0 - 2 <= b.x1 && b.x0 - 2 <= a.x1 && a.y0 - 2 <= b.y1 && b.y0 - 2 <= a.y1 && Math.max(a.x1, b.x1) - Math.min(a.x0, b.x0) <= 28 && Math.max(a.y1, b.y1) - Math.min(a.y0, b.y0) <= 28) { a.x0 = Math.min(a.x0, b.x0); a.y0 = Math.min(a.y0, b.y0); a.x1 = Math.max(a.x1, b.x1); a.y1 = Math.max(a.y1, b.y1); a.cnt += b.cnt; boxes.splice(j, 1); merged = true; break; } } }
  const out = [];
  for (const b of boxes) {
    const bw = b.x1 - b.x0 + 1, bh = b.y1 - b.y0 + 1, fill = b.cnt / (bw * bh);
    if (bw < 3 || bh < 3 || bw * bh < 16 || bw > 28 || bh > 28 || bw / bh > 3 || bh / bw > 3 || fill < 0.08) continue;
    const box = { x: G.x0 + b.x0 * 2 - 2, y: G.y0 + b.y0 * 2 - 2, w: bw * 2 + 4, h: bh * 2 + 4 };
    if (S.els.some((e) => e.src !== "ocr" && e.box.x <= box.x + box.w / 2 && e.box.x + e.box.w >= box.x + box.w / 2 && e.box.y <= box.y + box.h / 2 && e.box.y + e.box.h >= box.y + box.h / 2 && e.box.w < 80)) continue;   // 控件接口已经给了
    out.push(box);
  }
  out.sort((a, b) => a.y - b.y || a.x - b.x);
  return out.slice(0, o.max || 40);
}

// 图标的样子：缩成 8×8 灰度、和平均比，64 位
function dhash(im, b) {
  const c = RASTER.crop(im, Math.max(0, Math.round(b.x)), Math.max(0, Math.round(b.y)), Math.max(4, Math.round(b.w)), Math.max(4, Math.round(b.h))), t = RASTER.scale(c, 8, 8);
  const v = []; for (let i = 0; i < 64; i++) v.push(t.data[i * 4] * 0.114 + t.data[i * 4 + 1] * 0.587 + t.data[i * 4 + 2] * 0.299);
  const avg = v.reduce((s, x) => s + x, 0) / 64; return v.map((x) => (x > avg ? "1" : "0")).join("");
}

function create(o = {}) {
  // 指纹 → 样子（2B 只说长什么样，不猜用途；"" = 问过、说不上来）；软件|指纹 → 点过以后真实出现的变化（从结果里学用途）
  //   存在本机 gca/icons.json（只存字，不存图）
  const file = o.workdir ? path.join(typeof o.workdir === "function" ? o.workdir() : o.workdir, "gca", "icons.json") : null;
  const names = new Map(), effects = new Map();
  if (file) { try { const j = JSON.parse(fs.readFileSync(file, "utf8")); for (const [k, v] of Object.entries(j.shapes || {})) names.set(k, v); for (const [k, v] of Object.entries(j.effects || {})) effects.set(k, v); } catch (e) {} }
  let saveT = null;
  const save = () => { if (!file || saveT) return; saveT = setTimeout(() => { saveT = null; try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify({ shapes: Object.fromEntries([...names].slice(-2000)), effects: Object.fromEntries([...effects].slice(-2000)) })); } catch (e) {} }, 300); if (saveT.unref) saveT.unref(); };
  const ekey = (app, h) => String(app || "").toLowerCase() + "|" + h;
  // 点了一个图标以后真实发生了什么（下次清单里写「点过：…」）
  function learn(app, h, effect) { if (!h || !effect) return; effects.set(ekey(app, h), String(effect).slice(0, 40)); if (effects.size > 2000) effects.delete(effects.keys().next().value); save(); }
  const stat = { found: 0, asked: 0, cached: 0 };
  const encode = (im) => { try { const u = o.encode ? o.encode(im) : null; if (u) return u; } catch (e) {} return RASTER.toDataUrl(im); };
  async function name(im, b) {
    const k = dhash(im, b);
    if (names.has(k)) { stat.cached++; return names.get(k); }
    if (!o.vlm) return "";
    const pad = 6, R = { x: Math.max(0, b.x - pad), y: Math.max(0, b.y - pad), w: b.w + pad * 2, h: b.h + pad * 2 };
    const c = RASTER.scale(RASTER.crop(im, Math.round(R.x), Math.round(R.y), Math.round(Math.min(R.w, im.w - R.x)), Math.round(Math.min(R.h, im.h - R.y))), 64, 64);
    let t = "";
    try { stat.asked++; t = String((await o.vlm([encode(c)], "这是软件界面上的一个小图标。只说它长什么样（形状、图案），两到六个字，比如：齿轮、三角形、爱心、放大镜、电视形状、三个点、向下箭头。不要猜它是干什么用的。看不出就回：无", { temperature: 0, maxTokens: 10, gui: true, region: R })) || ""); } catch (e) { return ""; }
    t = t.replace(/[\s"'“”。.，,：:]/g, "").slice(0, 8);
    if (/^(无|不知道|看不出|none)/i.test(t)) t = "";
    names.set(k, t); if (names.size > 2000) names.delete(names.keys().next().value); save(); gen++;
    return t;
  }
  // 把图标加进屏幕（每屏最多问 o.ask 个新图标；问不了的也列出来，只是没名字）
  let gen = 0;   // 认出了新的样子就加一（清单要不要重写）
  const pend = new Set();
  async function add(S, im, SEE, ao = {}) {
    if (!im || !S) return S;
    // 有界面元素检测模型就用它框（准，细线条也框得到）；没有就用连通块
    let boxes = null;
    if (ao.detector) { try { const raw = await ao.detector.detect(im, S.win); if (raw) { boxes = raw.filter((b) => b.w <= 160 && b.h <= 160 && !S.els.some((e) => { const cx = e.box.x + e.box.w / 2, cy = e.box.y + e.box.h / 2; return (e.src !== "ocr" || e.text) && cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h && (e.src !== "ocr" || e.box.w * e.box.h > b.w * b.h * 0.15); })); stat.model = (stat.model || 0) + 1; } } catch (e) { boxes = null; } }
    if (!boxes) { try { boxes = detect(im, S, o); } catch (e) { return S; } }
    stat.found += boxes.length;
    let asked = 0;
    const icons = [];
    for (const b of boxes) {
      let nm = ""; const k = dhash(im, b);
      if (names.has(k)) { nm = names.get(k); stat.cached++; }
      else if (asked < (ao.ask != null ? ao.ask : o.ask || 12) && !pend.has(k)) {
        asked++;
        // 2B 快：当场等；慢：放后台认，这一屏先写位置，认出来以后下一次看屏幕就有了
        const wait = typeof o.waitNames === "function" ? o.waitNames() : o.waitNames !== false;
        if (wait) nm = await name(im, b);
        else { pend.add(k); stat.bgAsk = (stat.bgAsk || 0) + 1; name(im, b).then((t) => { pend.delete(k); if (t) gen++; }).catch(() => pend.delete(k)); }
      }
      icons.push({ box: b, name: nm, hash: k, effect: effects.get(ekey(S.win && (S.win.app || S.win.title), k)) || "" });
    }
    return SEE.withIcons(S, icons);
  }
  return { add, detect, name, learn, gen: () => gen, stats: () => ({ ...stat, known: names.size, learned: effects.size }) };
}

module.exports = { create, detect, dhash };
