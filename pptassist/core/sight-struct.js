// 慧眼 · 软件的结构：哪一块能滚、哪一块能打字（能点的早就有了：按钮、图标、链接、列表行，加上「点了会怎样」的经验）
//   人第一次用一个软件，不读说明书：先看一眼窗口大致分几块，哪块像列表、哪块像写字的地方；拿不准就摸一下——
//   鼠标移上去看箭头变没变成「I」，滚一格看哪一块跟着动了，点进那片空白看光标闪不闪。摸过的就记住，下次直接用。
//   1) 看（passive）：先按「长长的分界线」把窗口切成几块（整列都有明暗跳变的地方；横着只认细线，免得列表里选中的那一行把列表切断）。每块里找：
//      · 能滚的样子：间距差不多的一行一行（列表）排到了这块的底边（下面多半还有）；内容一直顶到上下边（聊天记录）；细细的滚动条
//      · 能打字的样子：挨着「发送 / 提交 / 回复」的一大片平的空白（工具栏下面、按钮上面）；输入框（本来就认得）；一整块空白的编辑区
//   2) 摸（只做不改东西的动作；由 pc.js 动手，这里只算）：
//      · motion：滚一格前后两张图，每一竖条的明暗曲线找最像的错位 → 这一块平移了多少像素、哪几行跟着动了（再滚回去）
//      · caret：点进去以后隔 0.35 秒看几眼，有一根细竖线一会儿有一会儿没有 = 光标在闪 = 能打字（软件自己画的光标系统不知道，只能看）
//      · 鼠标形状：「I」= 写字的地方，手 = 链接
//   3) merge：看出来的和经验本里记的（摸过的、老师做过的、用成功过的）合在一起，编号 S1…（能滚）、T1…（能打字）给大脑用
"use strict";
const SC = require("./sight-scene");

const lumOf =(d, i) => (d[i] * 29 + d[i + 1] * 150 + d[i + 2] * 77) >> 8;   // BGRA
const SUBMIT = /^(发\s*送|发送\s*[(（]?\s*[sS]?\s*[)）]?|send|提\s*交|发\s*表|回\s*复|评\s*论|发\s*布|确\s*定)$/i;
const iou = (a, b) => { const x0 = Math.max(a.x, b.x), y0 = Math.max(a.y, b.y), x1 = Math.min(a.x + a.w, b.x + b.w), y1 = Math.min(a.y + a.h, b.y + b.h); if (x1 <= x0 || y1 <= y0) return 0; const i = (x1 - x0) * (y1 - y0); return i / (a.w * a.h + b.w * b.h - i); };
const inside = (p, r, m = 0) => p.x >= r.x - m && p.x <= r.x + r.w + m && p.y >= r.y - m && p.y <= r.y + r.h + m;
const ctr = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
const clip = (r, W, H) => { const x = Math.max(0, Math.round(r.x)), y = Math.max(0, Math.round(r.y)); return { x, y, w: Math.max(0, Math.min(W, Math.round(r.x + r.w)) - x), h: Math.max(0, Math.min(H, Math.round(r.y + r.h)) - y) }; };

// ---------------- 1. 看 ----------------
// 一条长分界线：沿着它，大多数地方两边明暗不一样（竖线：两块底色不同 / 一根细线；横线：只认细线）
function cuts(img, R, vertical) {
  const W = img.w, d = img.data, span = vertical ? R.w : R.h, len = vertical ? R.h : R.w, step = Math.max(2, Math.round(len / 240));
  const at = (k, t) => { const x = vertical ? R.x + k : R.x + t, y = vertical ? R.y + t : R.y + k; return lumOf(d, (y * W + x) * 4); };
  const raw = [];
  for (let k = 2; k < span - 2; k++) {
    let hit = 0, n = 0;
    for (let t = 1; t < len - 1; t += step) {
      const a = at(k - 1, t), b = at(k, t), c = at(k + 1, t), e = at(k + 2, t);
      // 竖线：左右底色跳变，或者一根 1～2 像素的细线（两边一样、中间不一样）；横线只认细线
      const line = Math.abs(b - a) > 6 && (Math.abs(c - a) <= 4 || Math.abs(e - a) <= 4) && Math.abs(b - (Math.abs(c - a) <= 4 ? c : e)) > 6;
      const step2 = vertical && Math.abs(b - a) > 6 && Math.abs(c - b) <= 3 && Math.abs(e - b) <= 3;
      if (line || step2) hit++;
      n++;
    }
    if (n && hit / n >= (vertical ? 0.72 : 0.7)) raw.push((vertical ? R.x : R.y) + k);
  }
  const out = [];
  for (const v of raw) { const l = out[out.length - 1]; if (l && v - l.b <= 3) l.b = v; else out.push({ a: v, b: v }); }
  return out.map((g) => Math.round((g.a + g.b) / 2)).filter((v) => v - (vertical ? R.x : R.y) > 8 && (vertical ? R.x + R.w : R.y + R.h) - v > 8);
}
// 窗口切成几块
function panels(img, win) {
  const R = clip(win, img.w, img.h); if (R.w < 40 || R.h < 40) return [];
  const xs = [R.x, ...cuts(img, R, true), R.x + R.w], out = [];
  for (let i = 0; i < xs.length - 1; i++) {
    const S = { x: xs[i], y: R.y, w: xs[i + 1] - xs[i], h: R.h };
    if (S.w < 24) continue;
    const ys = [S.y, ...cuts(img, S, false), S.y + S.h];
    for (let j = 0; j < ys.length - 1; j++) { const P = { x: S.x, y: ys[j], w: S.w, h: ys[j + 1] - ys[j] }; if (P.h >= 24) out.push(P); }
  }
  return out;
}
// 一块的底色（中位数）
function bgOf(img, P) {
  const W = img.w, d = img.data, v = [];
  for (let y = P.y + 2; y < P.y + P.h - 2; y += Math.max(2, Math.round(P.h / 40))) for (let x = P.x + 2; x < P.x + P.w - 2; x += Math.max(2, Math.round(P.w / 40))) v.push(lumOf(d, (y * W + x) * 4));
  v.sort((a, b) => a - b); return v.length ? v[v.length >> 1] : 0;
}
// 细细的滚动条：这一块最右边 16 像素里，几列连在一起、竖着一段和底色明显不同、左边紧挨着的是底色
function scrollbar(img, P, bg) {
  const W = img.w, d = img.data, x1 = P.x + P.w - 2, x0 = Math.max(P.x + 6, P.x + P.w - 16), runs = [];
  for (let x = x0; x <= x1; x++) {
    let y0 = -1, gap = 0;
    for (let y = P.y + 2; y < P.y + P.h - 2; y++) {
      const on = Math.abs(lumOf(d, (y * W + x) * 4) - bg) >= 10;
      if (on) { if (y0 < 0) y0 = y; gap = 0; } else if (y0 >= 0 && ++gap > 2) { if (y - gap - y0 >= 20) runs.push({ x, y0, y1: y - gap }); y0 = -1; gap = 0; }
    }
    if (y0 >= 0 && P.y + P.h - 2 - y0 >= 20) runs.push({ x, y0, y1: P.y + P.h - 2 });
  }
  // 同一段（上下差不多）的列连起来 3～10 列宽，比这一块矮（整列都是的是边框），左边 4 像素外是底色
  const groups = [];
  for (const r of runs) { const g = groups.find((q) => Math.abs(q.y0 - r.y0) <= 3 && Math.abs(q.y1 - r.y1) <= 3 && r.x - q.x1 <= 1); if (g) { g.x1 = r.x; } else groups.push({ x0: r.x, x1: r.x, y0: r.y0, y1: r.y1 }); }
  for (const g of groups) {
    const wd = g.x1 - g.x0 + 1, hh = g.y1 - g.y0;
    if (wd < 3 || wd > 10 || hh > (P.h - 4) * 0.95) continue;
    const ym = (g.y0 + g.y1) >> 1, left = lumOf(d, (ym * W + Math.max(P.x, g.x0 - 4)) * 4);
    if (Math.abs(left - bg) > 6) continue;
    const pos = P.h - hh > 4 ? (g.y0 - P.y) / (P.h - hh) : 0;
    return { x: g.x0, y: g.y0, w: wd, h: hh, frac: Math.round(hh / P.h * 100) / 100, pos: Math.round(Math.max(0, Math.min(1, pos)) * 100) / 100 };
  }
  return null;
}
// 这一块里的东西按行排（只看这一块里的，左右两栏不混在一起）
function rowsIn(els, P) {
  const pool = els.filter((e) => e.box && inside(ctr(e.box), P) && e.box.h < P.h * 0.4).sort((a, b) => a.box.y - b.box.y);
  const R = [];
  for (const e of pool) { const c = e.box.y + e.box.h / 2, r = R.find((q) => Math.abs(q.cy - c) <= Math.max(6, 0.45 * Math.min(q.h, e.box.h))); if (r) { r.items.push(e); r.y0 = Math.min(r.y0, e.box.y); r.y1 = Math.max(r.y1, e.box.y + e.box.h); r.h = r.y1 - r.y0; r.cy = (r.y0 + r.y1) / 2; } else R.push({ items: [e], y0: e.box.y, y1: e.box.y + e.box.h, h: e.box.h, cy: c }); }
  return R.sort((a, b) => a.y0 - b.y0);
}
// 一组行：主行间距差不多 = 列表；叠在一起的（头像和它旁边的名字）、紧贴在下面的一行小字（名字下面的预览）算同一条
function listOf(rows, P) {
  const main = [];
  for (const r of rows) { const l = main[main.length - 1]; if (l && (r.y0 < l.y1 + 4 || (l.n === 1 && r.y0 - l.y1 < l.h * 0.6 && r.h < l.h * 0.9))) { l.y1 = Math.max(l.y1, r.y1); l.h = l.y1 - l.y0; l.n++; l.x = Math.min(l.x, ...r.items.map((e) => e.box.x)); l.right = l.right && r.items.every((e) => e.box.x > P.x + P.w * 0.45); } else main.push({ y0: r.y0, y1: r.y1, h: r.h, n: 1, x: Math.min(...r.items.map((e) => e.box.x)), right: r.items.every((e) => e.box.x > P.x + P.w * 0.45) }); }
  if (main.length < 3) return null;
  const pit = []; for (let i = 1; i < main.length; i++) pit.push(main[i].y0 - main[i - 1].y0);
  const ps = pit.slice().sort((a, b) => a - b), p = ps[ps.length >> 1];
  const regular = p > 8 && pit.filter((v) => Math.abs(v - p) <= p * 0.25).length >= pit.length * 0.6;
  const xs = main.map((m) => m.x).sort((a, b) => a - b), leftAligned = main.filter((m) => Math.abs(m.x - xs[xs.length >> 1]) <= 12).length >= main.length * 0.7;
  const sides = main.some((m) => m.right) && main.some((m) => !m.right);
  const top = main[0].y0, bot = main[main.length - 1].y1;
  return { n: main.length, pitch: p, regular: regular && leftAligned, chat: sides, toBottom: P.y + P.h - bot <= Math.max(p, 24) * 1.05, toTop: top - P.y <= Math.max(p * 0.7, 20) };
}
const txtOf = (e) => String(e.label || e.text || e.name || "").trim();
// 能打字的一片：挨着「发送」这种按钮；工具栏（图标）下面、按钮上面；除了字以外都是平的
function compose(img, P, els, bg, opt = {}) {
  const inP = els.filter((e) => e.box && inside(ctr(e.box), P));
  const sub = inP.find((e) => SUBMIT.test(txtOf(e).replace(/\s+/g, "")));
  const T = SC.grid(img, 16, 2), cols = Math.ceil(img.w / 16);
  const flatAt = (x, y) => { const i = Math.floor(y / 16) * cols + Math.floor(x / 16); return T.sd[i] < 3 && Math.abs(T.mean[i] - bg) < 8; };
  let top = P.y + 2, bot = P.y + P.h - 2;
  for (const e of inP) if (e.kind !== "text" && e.box.y + e.box.h / 2 < P.y + P.h * 0.4 && e.box.h < P.h * 0.3) top = Math.max(top, e.box.y + e.box.h + 4);
  let single = false;
  if (sub) {
    const sy = sub.box.y + sub.box.h / 2;
    if (sy > P.y + P.h * 0.6) bot = Math.min(bot, sub.box.y - 4);
    else single = sub.box.x > P.x + P.w * 0.55;   // 一行的输入框 + 右边一个「发送」
  }
  const R = single && sub ? { x: P.x + 4, y: Math.max(P.y + 2, sub.box.y - 6), w: sub.box.x - P.x - 12, h: sub.box.h + 12 } : { x: P.x + 4, y: top, w: P.w - 8, h: bot - top };
  if (R.w < 60 || R.h < 18) return null;
  // 字占的地方不算；剩下的九成以上是平的
  const texts = inP.filter((e) => e.kind === "text" && inside(ctr(e.box), R));
  let flat = 0, n = 0;
  for (let y = R.y + 8; y < R.y + R.h - 4; y += 16) for (let x = R.x + 8; x < R.x + R.w - 4; x += 16) { if (texts.some((t) => inside({ x, y }, t.box, 6))) continue; n++; if (flatAt(x, y)) flat++; }
  if (!n || flat / n < 0.85) return null;
  const others = inP.filter((e) => e.kind !== "text" && e !== sub && inside(ctr(e.box), R) && e.box.w * e.box.h > 400);
  if (others.length) return null;
  const big = !sub && !texts.length && R.w * R.h >= P.w * P.h * 0.5 && P.w * P.h >= (opt.winArea || 0) * 0.2 && !inP.some((e) => e.kind === "text");
  if (!sub && !big) return null;
  return { rect: R, conf: sub ? 0.6 : 0.3, why: sub ? `挨着「${txtOf(sub).slice(0, 8)}」的一片空白` : "一整块空白", submit: sub ? txtOf(sub).slice(0, 8) : "", typed: texts.map(txtOf).join("").slice(0, 20) };
}
// 1) 看：{ panels, scroll:[], type:[] }
function passive({ img, win, els = [] } = {}) {
  const out = { panels: [], scroll: [], type: [] };
  if (!img || !img.data || !win) return out;
  const P = panels(img, win); out.panels = P;
  for (const p of P) {
    const bg = bgOf(img, p);
    const sb = scrollbar(img, p, bg), L = listOf(rowsIn(els, p), p);
    let conf = 0, why = [], more = null;
    if (sb) { conf = Math.max(conf, 0.85); why.push("有滚动条"); more = sb.pos <= 0.02 ? "down" : sb.pos >= 0.98 ? "up" : "both"; }
    if (L) {
      if (L.regular && L.toBottom) { conf = Math.max(conf, 0.6); why.push(`列表 ${L.n} 行、排到了底边`); more = more || "down"; }
      else if (L.chat && (L.toTop || L.toBottom)) { conf = Math.max(conf, 0.45); why.push("一条一条的内容顶到了边上"); more = more || "up"; }
      else if (L.regular) { conf = Math.max(conf, 0.15); why.push(`列表 ${L.n} 行，没排满`); }
    }
    if (conf > 0) out.scroll.push({ role: "scroll", rect: { x: p.x, y: p.y, w: p.w, h: p.h }, conf, why: why.join("，"), more, list: L ? (L.regular ? "list" : L.chat ? "chat" : "rows") : "", pitch: L ? L.pitch : 0, bar: sb || null, how: { seen: 1 } });
    const c = compose(img, p, els, bg, { winArea: win.w * win.h });
    if (c) out.type.push({ role: "type", rect: c.rect, conf: c.conf, why: c.why, submit: c.submit, typed: c.typed, how: { seen: 1 } });
  }
  // 输入框：底色是白 / 灰的（四个角取色）；绿绿的气泡、蓝色按钮里有字，长得像框也不是输入框
  const chroma = (b) => { const W = img.w, H = img.h, d = img.data; let m = 0; for (const [x, y] of [[b.x + 3, b.y + 3], [b.x + b.w - 4, b.y + 3], [b.x + 3, b.y + b.h - 4], [b.x + b.w - 4, b.y + b.h - 4]]) { const xi = Math.max(0, Math.min(W - 1, Math.round(x))), yi = Math.max(0, Math.min(H - 1, Math.round(y))), i = (yi * W + xi) * 4; m = Math.max(m, Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2])); } return m; };
  for (const e of els) if ((e.kind === "input" || e.kind === "combo") && e.box && inside(ctr(e.box), win) && chroma(e.box) <= 45) out.type.push({ role: "type", rect: { ...e.box }, conf: 0.85, why: "输入框", field: true, el: e.id, name: txtOf(e).slice(0, 12), how: { seen: 1 } });
  return out;
}

// ---------------- 2. 摸：算 ----------------
// 滚一格前后：每一行切 12 段取平均明暗（不同的名字、头像在横向上不一样，列表一行一行再像也错不开），整块找最像的上下错位；
//   知道往哪个方向滚的就只在那个方向找；几个错位差不多像时取挪得最少的（滚一格挪不了半屏）。再看哪几行真跟着动了 → 真正能滚的那一块
function blocks(img, R, K) {
  const W = img.w, d = img.data, out = new Float32Array(R.h * K), bw = R.w / K;
  for (let y = 0; y < R.h; y++) { const row = (R.y + y) * W * 4; for (let k = 0; k < K; k++) { const x0 = Math.round(R.x + k * bw), x1 = Math.round(R.x + (k + 1) * bw); let s = 0, n = 0; for (let x = x0; x < x1; x += 2) { s += lumOf(d, row + x * 4); n++; } out[y * K + k] = n ? s / n : 0; } }
  return out;
}
// 新图第 y 行 ≈ 旧图第 y+s 行（s>0：内容往上走了 s 像素，往下滚了）
//   chg：只用这次变了的行（搜索栏、标题这种不跟着动的行不算，免得把错位拉偏）
function nccS(a, b, s, K, h, lo, chg) {
  const y0 = Math.max(0, -s), y1 = Math.min(h, h - s);
  if (y1 - y0 < lo) return -1;
  let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0, rows = 0;
  for (let y = y0; y < y1; y++) { if (chg && (!chg[y] || !chg[y + s])) continue; rows++; const ia = y * K, ib = (y + s) * K; for (let k = 0; k < K; k++) { const u = a[ia + k], v = b[ib + k]; sa += u; sb += v; saa += u * u; sbb += v * v; sab += u * v; n++; } }
  if (rows < Math.min(lo, 24)) return -1;
  const va = saa - sa * sa / n, vb = sbb - sb * sb / n; if (va < n * 0.5 || vb < n * 0.5) return -1;
  return (sab - sa * sb / n) / Math.sqrt(va * vb);
}
function motion(A, B, rect, want) {
  if (!A || !B || A.w !== B.w || A.h !== B.h) return { moved: false, dy: 0, why: "两张图对不上" };
  const R0 = clip(rect, A.w, A.h), R = { ...R0, w: Math.max(0, R0.w - 14) };    // 最右边是滚动条（跟内容反着走），不算
  if (R.w < 30 || R.h < 30) return { moved: false, dy: 0, why: "太小" };
  const K = 12, h = R.h, a = blocks(B, R, K), b = blocks(A, R, K), lo = Math.max(24, h * 0.2), maxS = Math.min(Math.round(h * 0.8), 600);
  const r0 = nccS(a, b, 0, K, h, lo), all = [], chg = new Uint8Array(h);
  let nch = 0; for (let y = 0; y < h; y++) { let e = 0; for (let k = 0; k < K; k++) e += Math.abs(a[y * K + k] - b[y * K + k]); if (e / K >= 0.5) { chg[y] = 1; nch++; } }
  if (nch < 12) return { moved: false, dy: 0, why: "这一块没变" };
  let best = { s: 0, r: -2 };
  for (let s = -maxS; s <= maxS; s++) {
    if (!s || (want === "down" && s < 0) || (want === "up" && s > 0)) continue;
    const r = nccS(a, b, s, K, h, Math.min(lo, nch * 0.5), chg); all.push([s, r]); if (r > best.r) best = { s, r };
  }
  // 够像（0.9），或者比不错位像得多（露出一半的行、新滚进来的行会拉低一点）
  if (!(best.r >= 0.9 && best.r >= r0 + 0.03) && !(best.r >= 0.75 && best.r - r0 >= 0.25)) return { moved: false, dy: 0, r: Math.round(best.r * 1000) / 1000, r0: Math.round(r0 * 1000) / 1000 };
  const s = all.filter(([, r]) => r >= best.r - 0.005).sort((x, y) => Math.abs(x[0]) - Math.abs(y[0]))[0][0];
  let y0 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    const yy = y + s; if (yy < 0 || yy >= h) continue;
    let e1 = 0, e0 = 0; for (let k = 0; k < K; k++) { e1 += Math.abs(a[y * K + k] - b[yy * K + k]); e0 += Math.abs(a[y * K + k] - b[y * K + k]); }
    e1 /= K; e0 /= K;
    if (e1 + 0.5 < e0 || (e1 < 0.6 && e0 >= 0.6)) { if (y0 < 0) y0 = y; y1 = y; }
  }
  const view = y0 >= 0 ? { x: R0.x, y: R0.y + y0, w: R0.w, h: y1 - y0 + 1 + Math.abs(s) } : { ...R0 };
  if (view.y + view.h > R0.y + R0.h) view.h = R0.y + R0.h - view.y;
  return { moved: true, dy: -s, px: Math.abs(s), dir: s > 0 ? "down" : "up", r: Math.round(best.r * 1000) / 1000, view };
}
// 光标在闪：几张图里同一个地方有一根细竖线（1～3 像素宽、8～40 像素高），有的图里有、有的图里没有
function bars(img, R) {
  const W = img.w, d = img.data, out = [];
  for (let x = R.x + 1; x < R.x + R.w - 3; x++) {
    let run = 0, y0 = 0;
    for (let y = R.y; y <= R.y + R.h; y++) {
      const ok = y < R.y + R.h && (() => { const c = lumOf(d, (y * W + x) * 4), l = lumOf(d, (y * W + x - 1) * 4), r2 = lumOf(d, (y * W + x + 2) * 4), r3 = lumOf(d, (y * W + x + 3) * 4); return Math.abs(c - l) > 50 && Math.abs(c - r2) > 50 && Math.abs(l - r3) < 25; })();
      if (ok) { if (!run) y0 = y; run++; } else { if (run >= 8 && run <= 40) out.push({ x, y: y0, h: run }); run = 0; }
    }
  }
  return out;
}
function caret(frames, rect) {
  const F = (frames || []).filter(Boolean); if (F.length < 3) return { found: false, why: "要至少三张" };
  const R = clip(rect, F[0].w, F[0].h); if (R.w < 4 || R.h < 8) return { found: false };
  const B = F.map((f) => bars(f, R)), seen = [];
  for (let i = 0; i < B.length; i++) for (const b of B[i]) { const s = seen.find((q) => Math.abs(q.x - b.x) <= 1 && Math.abs(q.y - b.y) <= 3); if (s) s.in.add(i); else seen.push({ x: b.x, y: b.y, h: b.h, in: new Set([i]) }); }
  const blink = seen.filter((s) => s.in.size >= 1 && s.in.size < B.length);
  if (!blink.length) return { found: false, bars: seen.length };
  blink.sort((a, b) => b.h - a.h);
  const c = blink[0];
  return { found: true, box: { x: c.x, y: c.y, w: 1, h: c.h }, on: c.in.size, of: B.length };
}
const cursorRole = (shape) => (shape === "ibeam" ? "type" : shape === "hand" ? "click" : null);

// ---------------- 3. 合：看出来的 + 记下来的 ----------------
const HOWCN = { seen: "看样子", wheel: "滚过", caret: "点进去光标闪过", cursor: "鼠标变成 I", teacher: "老师做过", uia: "软件自己说的", use: "用过", shared: "别的电脑学的" };
function confOf(how = {}, ok = 0, fail = 0, base = 0) {
  let c = base;
  if (how.wheel) c = Math.max(c, 0.95);
  if (how.caret) c = Math.max(c, 0.95);
  if (how.teacher) c = Math.max(c, 0.9);
  if (how.uia) c = Math.max(c, 0.9);
  if (how.cursor) c = Math.max(c, Math.min(0.85, Math.max(c, 0.5) + 0.25));
  if (how.shared) c = Math.max(c, 0.5);
  if (how.use && ok) c = Math.max(c, 0.9);       // 用过、核对过真成了（字打进去了、滚到了要找的东西）
  if (ok) c = Math.min(0.99, c + 0.02 * ok);
  if (fail) c = c * Math.pow(0.6, fail);
  return Math.round(c * 100) / 100;
}
function merge(cands, learned = []) {
  const out = [];
  for (const c of [...cands.scroll || [], ...cands.type || []]) out.push({ ...c, how: { ...(c.how || {}) } });
  for (const L of learned) {
    if (!L || !L.rect) continue;
    const m = out.filter((c) => c.role === L.role).map((c) => ({ c, j: iou(c.rect, L.rect) })).sort((a, b) => b.j - a.j)[0];
    if (m && m.j >= 0.45) {
      const c = m.c; for (const [k, v] of Object.entries(L.how || {})) c.how[k] = (c.how[k] || 0) + v;
      c.key = L.key; c.ok = L.ok || 0; c.fail = L.fail || 0; if (L.step) c.step = L.step; if (L.more) c.more = L.more; if (L.end) c.end = L.end; if (L.name) c.name = c.name || L.name;
      if (L.view && L.role === "scroll") c.rect = { ...L.view };
      c.conf = Math.max(c.conf, confOf(c.how, c.ok, c.fail, c.conf));
    } else if (L.here) out.push({ role: L.role, rect: { ...(L.view || L.rect) }, conf: confOf(L.how, L.ok, L.fail, 0.3), why: L.why || "记得这里", how: { ...(L.how || {}) }, key: L.key, ok: L.ok || 0, fail: L.fail || 0, step: L.step || 0, more: L.more || null, end: L.end || null, name: L.name || "", learned: true });
  }
  // 一个输入框和「一片空白」是同一个地方：留输入框（编号清楚）
  for (let i = out.length - 1; i >= 0; i--) { const a = out[i]; if (a.role === "type" && !a.field && out.some((b) => b !== a && b.role === "type" && b.field && iou(a.rect, b.rect) > 0.5)) out.splice(i, 1); }
  const S = out.filter((r) => r.role === "scroll" && r.conf >= 0.4).sort((a, b) => b.conf - a.conf || a.rect.x - b.rect.x);
  const T = out.filter((r) => r.role === "type" && r.conf >= 0.4).sort((a, b) => (b.field ? 0 : 1) - (a.field ? 0 : 1) || b.conf - a.conf || a.rect.y - b.rect.y);
  S.forEach((r, i) => { r.id = "S" + (i + 1); }); T.forEach((r, i) => { r.id = "T" + (i + 1); });
  return [...S, ...T, ...out.filter((r) => !r.id)];   // 拿不准的（没编号）也留着：pc_explore 要摸它们
}
// 在窗口的哪儿（给人看的说法）
function whereOf(r, win) {
  if (!win || !(win.w > 0)) return "";
  const cx = (r.x + r.w / 2 - win.x) / win.w, cy = (r.y + r.h / 2 - win.y) / win.h, tall = r.h >= win.h * 0.6, wide = r.w >= win.w * 0.6;
  const h = cx < 0.36 ? "左边" : cx > 0.64 ? "右边" : "中间", v = cy < 0.33 ? "上面" : cy > 0.67 ? "下面" : "中间";
  if (tall && !wide) return h + "一栏";
  if (wide && !tall) return v + "一块";
  if (tall && wide) return "大块";
  return h === v ? "正中间" : (h === "中间" ? "" : h) + (v === "中间" ? "" : v) || "中间";
}
function evid(r) {
  const h = r.how || {}, w = [];
  for (const k of ["wheel", "caret", "teacher", "uia", "cursor", "use", "shared"]) if (h[k]) w.push(k === "use" ? `用过 ${h[k]} 次` : HOWCN[k]);
  if (!w.length) w.push("看样子");
  if (r.fail) w.push(`失败过 ${r.fail} 次`);
  return w.slice(0, 3).join("、");
}
function line(r, win) {
  const sure = r.conf >= 0.7 ? "能" : "可能能";
  if (r.role === "scroll") {
    const what = r.list === "list" ? "列表" : r.list === "chat" ? "内容" : "";
    const more = r.end === "bottom" ? "，到底了" : r.end === "top" ? "，在最上面" : r.more === "down" ? "，往下还有" : r.more === "up" ? "，往上还有" : "";
    return `${r.id} ${sure}滚：${whereOf(r.rect, win)}${what ? "（" + what + "）" : ""}${more} —— ${evid(r)}${r.step ? `，一格约 ${r.step} 像素` : ""}`;
  }
  const what = r.field ? (r.name ? `输入框「${r.name}」` : "输入框") : r.submit ? `一片空白（挨着「${r.submit}」）` : "一片空白";
  return `${r.id} ${sure}打字：${what}，在${whereOf(r.rect, win)}${r.typed ? `，里面已经有「${r.typed}」` : ""} —— ${evid(r)}`;
}
function describe(regions, win) {
  const R = (regions || []).filter((r) => r.id);
  if (!R.length) return "";
  return "结构（编号可以给 pc_scroll 的 where、pc_type 的 into）：\n" + R.slice(0, 8).map((r) => "  " + line(r, win)).join("\n");
}
// 「输入框」「聊天框」「消息框」「打字的地方」→ 能打字的那一块；「列表」「左边」「消息」→ 能滚的那一块
function pickRegion(regions, role, what, win) {
  const R = (regions || []).filter((r) => r.role === role && r.id);
  if (!R.length) return null;
  const w = String(what || "").trim();
  const byId = R.find((r) => r.id.toLowerCase() === w.toLowerCase()); if (byId) return byId;
  if (!w) return R[0];
  if (role === "type") {
    if (/搜索|查找/.test(w)) return R.find((r) => r.field && /搜索|search/i.test(r.name || "")) || R.find((r) => r.field) || null;
    if (/聊天|消息|发消息|回复|评论|打字|写字|输入区|编辑|正文|输入框/.test(w)) return R.find((r) => !r.field) || (/输入框/.test(w) ? R.find((r) => r.field) : null) || null;
    return null;
  }
  const pos = /左/.test(w) ? (r) => whereOf(r.rect, win).startsWith("左") : /右/.test(w) ? (r) => whereOf(r.rect, win).startsWith("右") : /中/.test(w) ? (r) => /中间/.test(whereOf(r.rect, win)) : null;
  const kind = /列表|会话|联系人|歌单|结果/.test(w) ? (r) => r.list === "list" : /消息|聊天记录|记录|内容/.test(w) ? (r) => r.list === "chat" || r.list === "rows" : null;
  return R.find((r) => (!pos || pos(r)) && (!kind || kind(r))) || R.find((r) => (pos && pos(r)) || (kind && kind(r))) || null;
}

module.exports = { rowsIn, listOf, panels, passive, scrollbar, compose, motion, caret, bars, cursorRole, confOf, merge, describe, line, whereOf, pickRegion, iou, SUBMIT, HOWCN };
