// 慧眼 · 广告：人一看就知道「这是广告」——角上写着「广告 / 推广 / 赞助」的图片和卡片、开屏和弹窗上的「跳过 5」、广告自己角上的小 ×。
//   找法（规矩写在 ui-lang.js 的 ADS 里）：
//     1) 先找标识：很短的一段字正好是「广告」「推广」「赞助」「AD」……（一句话里带着「广告」两个字的不算）
//     2) 标识贴着哪一块的角，那一块就是广告（候选块：窗口切出来的面板、框出来的块；标识要在它的角上、它要比标识大得多、不超过半个窗口）
//        找不到这样的一块：只有标识是小字（广告角标都是小字）、旁边有关广告的 × 或者「立即领取」这种按钮、而且不是一列菜单里的一项（设置里就有一项叫「广告」），才算
//     3) 这一块角上（或者紧挨着外面）的小 ×、「关闭」= 关广告的；里面的「立即下载 / 了解详情」= 广告的点击按钮（不要点）
//     4) 只有「跳过 5」「5 秒后关闭」：开屏 / 弹窗广告——从「跳过」往外走，同一种底色走到头就是弹窗的边（色块 + 角标）；
//        走不出一块像样的（底色和窗口一样）再退回挡着的弹窗 / 整个窗口
//        只写「跳过」两个字（没有倒数）：要在那一块的上角才算；挨着「下一步 / 上一步 / 完成」的是安装向导的跳过，不是广告
"use strict";
const LANG = require("./ui-lang");

const RE = Object.fromEntries(LANG.ADS.filter((a) => a.re).map((a) => [a.id, a.re]));
const lab = (e) => String(e.label || e.text || "").replace(/\s+/g, " ").trim();
const area = (b) => Math.max(0, b.w) * Math.max(0, b.h);
const inside = (b, r, m = 0) => b.x >= r.x - m && b.y >= r.y - m && b.x + b.w <= r.x + r.w + m && b.y + b.h <= r.y + r.h + m;
const ctr = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
// 标识在这一块的哪个角上（离角不超过 max(36 像素, 四分之一边长)）
function cornerOf(L, R) {
  const mx = Math.max(36, R.w * 0.25), my = Math.max(36, R.h * 0.3), c = ctr(L);
  const left = c.x - R.x <= mx, right = R.x + R.w - c.x <= mx, top = c.y - R.y <= my, bottom = R.y + R.h - c.y <= my;
  return (top || bottom) && (left || right) ? (left ? "左" : "右") + (top ? "上" : "下") : null;
}
const isX = (e) => /^[×✕xX╳]$|^关闭$|^关闭广告$/.test(lab(e)) || (e.icon && e.icon.id === "close") || (e.icon && e.icon.cands && e.icon.cands[0] && e.icon.cands[0].id === "close" && e.icon.cands[0].sim >= 0.4);

// 从一段字（「跳过 3」）往外走：字周围的底色一直走到换了颜色（中间的字、小图标最多跳过 gap 像素），四条边围起来就是这一块
const pxOf = (img, x, y) => { const i = (y * img.w + x) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2]]; };
const sameC = (a, b, t = 18) => Math.abs(a[0] - b[0]) <= t && Math.abs(a[1] - b[1]) <= t && Math.abs(a[2] - b[2]) <= t;
function blockAround(img, b, lim, gap = 24, nth = 0) {
  if (!img || !img.data || !b) return null;
  const L = lim || { x: 0, y: 0, w: img.w, h: img.h }, X0 = Math.max(0, Math.round(L.x)), Y0 = Math.max(0, Math.round(L.y)), X1 = Math.min(img.w - 1, Math.round(L.x + L.w - 1)), Y1 = Math.min(img.h - 1, Math.round(L.y + L.h - 1));
  // 底色：字外面一圈里最多的颜色
  const cnt = new Map(), bx0 = Math.round(b.x) - 3, by0 = Math.round(b.y) - 3, bx1 = Math.round(b.x + b.w) + 2, by1 = Math.round(b.y + b.h) + 2;
  const vote = (x, y) => { if (x < X0 || y < Y0 || x > X1 || y > Y1) return; const c = pxOf(img, x, y), k = (c[0] >> 3) + "," + (c[1] >> 3) + "," + (c[2] >> 3); const v = cnt.get(k) || { n: 0, c }; v.n++; cnt.set(k, v); };
  for (let x = bx0; x <= bx1; x++) { vote(x, by0); vote(x, by1); }
  for (let y = by0; y <= by1; y++) { vote(bx0, y); vote(bx1, y); }
  // 字挨着这一块的边：外面一圈一半是这一块、一半是外面——nth=1 用第二多的颜色再走一遍
  const bg = [...cnt.values()].sort((p, q) => q.n - p.n)[nth];
  if (!bg) return null;
  const C = bg.c, ok = (x, y) => x >= X0 && y >= Y0 && x <= X1 && y <= Y1 && sameC(pxOf(img, x, y), C);
  const run = (x, y, dx, dy) => { let last = null, miss = 0; while (x >= X0 && y >= Y0 && x <= X1 && y <= Y1) { if (ok(x, y)) { last = [x, y]; miss = 0; } else if (++miss > gap) break; x += dx; y += dy; } return last; };
  const cy = Math.round(b.y + b.h / 2), cx = Math.round(b.x + b.w / 2);
  // 字贴着这一块的边：那一边走不出底色，就以字的边为界
  const l = run(bx0, cy, -1, 0) || [Math.round(b.x), cy], r = run(bx1, cy, 1, 0) || [Math.round(b.x + b.w), cy];
  if (l[0] === Math.round(b.x) && r[0] === Math.round(b.x + b.w)) return null;
  const x0 = l[0], x1 = r[0], cols = [x0 + 3, x1 - 3, cx].filter((x) => x >= X0 && x <= X1);
  const tops = cols.map((x) => run(x, by0, 0, -1)).filter(Boolean).map((p) => p[1]), bots = cols.map((x) => run(x, by1, 0, 1)).filter(Boolean).map((p) => p[1]);
  if (!tops.length || !bots.length) return null;
  const y0 = Math.min(...tops), y1 = Math.max(...bots);
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, color: C };
}
// els：世界模型里的东西；rects：候选块（面板、框出来的块，像素）；win：窗口；overlay：现在挡着的弹窗（有的话）
function find({ els = [], rects = [], win = null, overlay = null, img = null } = {}) {
  const out = [], texts = els.filter((e) => e.box && lab(e));
  // 候选块：面板、框出来的块（写着字的也算：横幅自己身上就写着「会员限时 5 折」）；字块本身不算
  const blocks = [...rects, ...els.filter((e) => e.box && e.kind !== "text" && area(e.box) > 2500).map((e) => e.box)];
  const maxA = win ? area(win) * 0.5 : Infinity;
  // 一列菜单里的一项：左边对齐、字一样大的短字，上下还有两个以上
  const inList = (L) => texts.filter((e) => e !== L && Math.abs(e.box.x - L.box.x) <= 4 && Math.abs(e.box.h - L.box.h) <= 2 && Math.abs(e.box.y - L.box.y) <= 220 && lab(e).length <= 8).length >= 2;
  for (const L of texts) {
    const t = lab(L);
    if (!RE["ad-label"].test(t)) continue;
    // 贴着角的、最小的那一块（比标识大 4 倍以上、不超过半个窗口）
    let best = null;
    for (const R of blocks) {
      if (!inside(L.box, R, 2) || area(R) < area(L.box) * 4 || area(R) > maxA) continue;
      const cn = cornerOf(L.box, R); if (!cn) continue;
      if (!best || area(R) < area(best.R)) best = { R, cn };
    }
    if (!best) {
      const zone = { x: L.box.x - 40, y: L.box.y - 40, w: 820, h: 220 };
      const helper = els.some((e) => e.box && e !== L && inside(e.box, zone) && (isX(e) || RE["ad-cta"].test(lab(e))));
      if (L.box.h > 13 || !helper || inList(L)) continue;
    }
    const rect = best ? best.R : { x: L.box.x - 220, y: L.box.y - 10, w: 240, h: 140 };
    out.push({ kind: "banner", rect: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.w), h: Math.round(rect.h) }, label: L, corner: best ? best.cn : "", why: `${best ? best.cn + "角" : "旁边"}写着「${t}」`, sure: !!best });
  }
  // 只有「跳过 5」：开屏 / 弹窗广告
  for (const S of texts) {
    if (!RE["ad-skip"].test(lab(S))) continue;
    const inBanner = out.some((a) => inside(S.box, a.rect, 8));
    const fall = (overlay && overlay.panel) || win || { x: S.box.x - 300, y: S.box.y - 200, w: 400, h: 400 };
    // 弹窗本身：「跳过」所在的那一块底色（比字大得多、比窗口小）；找不到再用挡着的弹窗 / 整个窗口
    let r = fall, how = "";
    const good = (q) => q && q.w >= S.box.w * 3 && q.h >= S.box.h * 4 && q.w >= 120 && q.h >= 90 && (!win || area(q) <= area(win) * 0.8);
    let blk = blockAround(img, S.box, win || null);
    if (!good(blk)) blk = blockAround(img, S.box, win || null, 24, 1);
    if (good(blk)) { r = blk; how = "block"; }
    // 落在一条横幅里、又走不出自己的一块：是那条横幅自己的「跳过」，不另算弹窗
    if (inBanner && (!how || out.some((a) => a.kind === "banner" && inside(r, a.rect, 8)))) continue;
    // 光写「跳过」（没倒数、没写广告）：要在那一块的上角；同一块里有「下一步 / 完成」的是向导
    const plain = /^(跳过|skip)$/i.test(lab(S).replace(/\s+/g, ""));
    const nav = texts.some((e) => e !== S && /^(下一步|上一步|完成|取消|安装|继续|开始|返回|next|back|finish|cancel|install)$/i.test(lab(e)) && inside(e.box, r, 4) && Math.abs(e.box.y - S.box.y) <= 60);
    if (nav) continue;
    if (plain) { const cy = S.box.y + S.box.h / 2, cx = S.box.x + S.box.w / 2; if (!how || cy > r.y + r.h * 0.3 || Math.min(cx - r.x, r.x + r.w - cx) > r.w * 0.3) continue; }
    out.push({ kind: "popup", found: how, rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) }, label: S, skip: S, corner: "", why: `写着「${lab(S)}」`, sure: true });
  }
  // 关广告的小 ×、广告里的点击按钮
  for (const a of out) {
    const R = a.rect, near = { x: R.x - 8, y: R.y - 30, w: R.w + 38, h: R.h + 38 };
    const xs = els.filter((e) => e.box && e !== a.label && isX(e) && inside(e.box, near) && e.box.w <= 48 && e.box.h <= 48);
    // 角上的（离右上、右下、左上角最近的）
    xs.sort((p, q) => { const d = (e) => Math.min(...[[R.x + R.w, R.y], [R.x + R.w, R.y + R.h], [R.x, R.y]].map(([x, y]) => Math.hypot(ctr(e.box).x - x, ctr(e.box).y - y))); return d(p) - d(q); });
    if (xs.length) a.close = xs[0];
    if (!a.skip) { const sk = els.find((e) => e.box && RE["ad-skip"].test(lab(e)) && inside(e.box, near)); if (sk) a.skip = sk; }
    a.cta = els.filter((e) => e.box && RE["ad-cta"].test(lab(e)) && inside(e.box, R, 2)).slice(0, 3);
  }
  return out;
}
// 一个东西在不在广告里（关广告的 ×、跳过不算）
function adOf(ads, el) {
  if (!el || !el.box) return null;
  for (const a of ads || []) {
    if (a.close === el || a.skip === el) return null;
    const c = ctr(el.box);
    if (c.x >= a.rect.x && c.x <= a.rect.x + a.rect.w && c.y >= a.rect.y && c.y <= a.rect.y + a.rect.h) return a;
  }
  return null;
}
// pc_see 里的一句
function say(ads, idOf) {
  if (!ads || !ads.length) return "";
  return "广告：" + ads.slice(0, 4).map((a) => `${a.kind === "popup" ? "弹窗 / 开屏广告" : "广告"}（${a.why}）` + (a.skip ? `，要关点 ${idOf(a.skip)} 号「${lab(a.skip)}」` : a.close ? `，要关点 ${idOf(a.close)} 号小 ×` : "") + (a.cta && a.cta.length ? `；里面的「${lab(a.cta[0])}」是广告的按钮，别点` : "")).join("；") + "——广告里的东西别点（除非老师要）";
}

module.exports = { find, adOf, say, RE };
