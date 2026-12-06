// 慧眼 · 图标是什么意思：几路证据合起来——
//   · 读控件读到的名字、鼠标移上去软件自己弹出来的提示（软件自己说的，最可信）
//   · 在这个软件里学到的（点过以后对不对、老师说的；core/exp.js 的图标记录）
//   · 别的软件里同样子的图标验证过的（融会贯通，打折）
//   · 形状像哪个原型（ui-lang.js 的潜在语言 + sight-shape.js 的形状码；够像、又比第二像的明显像，才算认出来）
//   · 位置（窗口右上角的一道横线是最小化、方框是最大化；别处的一道横线是减号）
//   认出来的给它起名字（找「设置」就能找到那个齿轮，不用问看图模型）；拿不准的只当提示（「可能是 设置 / 调节」），等鼠标移上去看提示、点一下看结果再定
"use strict";
const SH = require("./sight-shape");
const LANG = require("./ui-lang");

const CONF = { sim: 0.5, margin: 0.08 };
const SIZE = { min: 9, max: 72 };
// 一个东西的形状：框、笔画、形状码、轮廓（一个东西只算一次，换了样子才重算）
function shapeOf(img, el) {
  const r = shapeIn(img, el && el.box);
  // 框得太紧（放大以后常见：框正好卡在图标的笔画上）：边上的笔画被当成按钮的底色、少画一笔——放宽一点再看一次，哪次认得更像用哪次
  if (r && r.ct && r.ct.shape && r.ct.shape !== "none" && el.box.w <= 48 && el.box.h <= 48) {
    const b = el.box, m = Math.max(2, Math.round(Math.max(b.w, b.h) * 0.12)), r2 = shapeIn(img, { x: b.x - m, y: b.y - m, w: b.w + 2 * m, h: b.h + 2 * m });
    if (r2 && r2.code && r2.ct && r2.ct.shape === "none") { const top = (c) => { const g = c && c.code ? SH.guess(c.code, { top: 1 }) : []; return g.length ? g[0].sim : 0; }; if (top(r2) > top(r) + 0.15) return r2; }
  }
  return r;
}
function shapeIn(img, b) {
  if (!img || !b) return null;
  const ct = SH.container(img, b);
  if (b.w < SIZE.min || b.h < SIZE.min || b.w > 360 || b.h > 140) return { ct };
  const g = SH.glyphOf(img, b, { container: ct });
  if (!g || g.w > SIZE.max || g.h > SIZE.max) return { ct };
  const code = SH.codeOf(g.mask, g.w, g.h); if (!code) return { ct };
  return { ct, code, key: SH.keyOf(code), path: SH.svgPath(SH.outline(g.mask, g.w, g.h), g.w, g.h), gbox: { x: g.x, y: g.y, w: g.w, h: g.h }, fg: g.fg, bg: g.bg };
}
// 位置对不对得上（where 写了的才管）
function placeOk(ic, el, win) {
  if (!ic || !ic.where || !win) return true;
  const cx = el.box.x + el.box.w / 2, cy = el.box.y + el.box.h / 2;
  if (ic.where === "titleRight") return cy < win.y + 56 && cx > win.x + win.w - 200;
  if (ic.where === "left") return cx < win.x + win.w * 0.4;
  return true;
}
function learnedHow(L) {
  const e = L.ev || {}, t = [];
  if (e.user) t.push(`老师说对 ${e.user} 次`);
  if (e.tip) t.push(`提示写着「${L.tip || "…"}」`);
  if (e.uia) t.push("读控件读到过名字");
  if (e.ok) t.push(`点过 ${e.ok} 次都对上了`);
  if (e.fail) t.push(`${e.fail} 次没对上`);
  if (e.no) t.push(`老师说不对 ${e.no} 次`);
  if (e.shOk) t.push("别的电脑也这么学");
  if (!t.length && e.shape) t.push("形状像（还没验证）");
  return t.join("，");
}
// el：世界模型里的一个东西；sh：shapeOf 的结果；ctx：{ app, win, exp }
//   返回 { id 意思编号（软件自己起的名字时为 null）, cn 中文, p 可信度, sure 认出来了, src 从哪来的, how 一句话, cands 形状像的前几个, risk, key }
function judge(el, sh, ctx = {}) {
  if (!el) return null;
  const cands = sh && sh.code ? SH.guess(sh.code, { top: 6 }).filter((c) => placeOk(LANG.ICON[c.id], el, ctx.win)) : [];
  let pick = null;
  const offer = (o) => { if (o && (!pick || o.p > pick.p)) pick = o; };
  if (el.name) { const id = LANG.meaningOfWords(el.name); if (id) offer({ id, p: 0.88, src: "uia", how: `读控件读到「${String(el.name).slice(0, 12)}」` }); }
  if (el.tip) { const id = LANG.meaningOfWords(el.tip); offer(id ? { id, cn: String(el.tip).slice(0, 16), p: 0.9, src: "tip", how: `鼠标移上去提示「${el.tip}」` } : { id: null, cn: String(el.tip).slice(0, 16), p: 0.86, src: "tip", how: `鼠标移上去提示「${el.tip}」` }); }
  if (sh && sh.code && ctx.exp && ctx.app) {
    let L = null; try { L = ctx.exp.iconOf({ app: ctx.app, code: sh.code, key: sh.key }); } catch (e) { L = null; }
    if (L && L.p >= 0.55) { const named = L.means.startsWith("名:"); offer({ id: named ? null : L.means, cn: named ? L.means.slice(2) : L.tip || undefined, p: L.p, src: "learned", how: learnedHow(L), ekey: L.key }); }
    else if (!L) { let T = null; try { T = ctx.exp.iconAny({ app: ctx.app, code: sh.code, key: sh.key }); } catch (e) { T = null; } if (T) offer({ id: T.means, p: T.p, src: "transfer", how: `在「${T.from}」里学过是「${(LANG.ICON[T.means] || {}).cn || T.means}」` }); }
  }
  if (cands.length) {
    const a = cands[0], b = cands[1], margin = a.sim - (b ? b.sim : 0);
    if (a.sim >= CONF.sim && margin >= CONF.margin) offer({ id: a.id, p: Math.round(Math.min(0.8, 0.56 + (a.sim - 0.5) * 0.8) * 100) / 100, src: "shape", how: `形状像${LANG.ICON[a.id].say}（${a.sim.toFixed(2)}）` });
  }
  // 位置：窗口右上角、弹框右上角的叉——形状差不多像叉就算
  if ((!pick || pick.p < 0.7) && ctx.win && cands.length && cands[0].id === "close" && cands[0].sim >= 0.4) {
    const r = ctx.overlay && ctx.overlay.panel ? ctx.overlay.panel : ctx.win, cx = el.box.x + el.box.w / 2, cy = el.box.y + el.box.h / 2;
    if (cx > r.x + r.w - 70 && cy < r.y + 60) offer({ id: "close", p: 0.8, src: "place", how: "右上角的叉" });
  }
  if (!pick) return cands.length ? { id: null, cn: "", p: 0, sure: false, src: "", how: "", cands: cands.slice(0, 3), risk: "", key: sh && sh.key } : null;
  const ic = pick.id ? LANG.ICON[pick.id] : null;
  return { id: pick.id, cn: pick.cn || (ic ? ic.cn : ""), p: Math.round(pick.p * 100) / 100, sure: pick.p >= 0.6, src: pick.src, how: pick.how, cands: cands.slice(0, 3), risk: ic ? ic.risk : "", key: sh && sh.key, ekey: pick.ekey || null };
}
// 起给世界模型的名字：「菜单 / 更多」→「菜单/更多」（找「更多」「菜单」都对得上）
const nameOf = (j) => (j && j.cn ? j.cn.replace(/\s*\/\s*/g, "/").replace(/（.*?）/g, "") : "");
// 一句话注：pc_see 里每个图标后面附的
function noteOf(j) {
  if (!j) return "";
  if (j.sure) { const ic = j.id ? LANG.ICON[j.id] : null; return (ic && j.src === "shape" ? `${ic.say}，没验证过` : j.how) + (ic && LANG.RISKY.has(ic.risk) ? `；${LANG.RISKCN[ic.risk]}` : ""); }
  if (j.cands && j.cands.length && j.cands[0].sim >= 0.4) return "可能是 " + j.cands.slice(0, 2).map((c) => LANG.ICON[c.id].cn.split(" / ")[0]).join(" / ") + "（鼠标移上去看看提示）";
  return "";
}

module.exports = { shapeOf, judge, nameOf, noteOf, placeOk, CONF };
