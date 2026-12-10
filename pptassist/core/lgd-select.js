// 通话字典 lg-dict 2.6.0（scripts/vendor-lg.js 拷来的，别在这里改：改源仓库再拷一次）
// 指代落地之后的通用部分：硬条件（写着什么字、什么状态、在谁里面）、第几个、唯一、点哪一点。
//   「描述的是哪一个」不在这里判断——那是执行一方的本地视觉模型的事（env.ground）；这里只做任何软件都一样的事
"use strict";
const V = require("./lgd-vocab");

const N = V.norm;
const mid = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
const ptIn = (p, b, pad = 0) => p.x >= b.x - pad && p.x <= b.x + b.w + pad && p.y >= b.y - pad && p.y <= b.y + b.h + pad;
const inBox = (a, b, pad = 2) => a.x >= b.x - pad && a.y >= b.y - pad && a.x + a.w <= b.x + b.w + pad && a.y + a.h <= b.y + b.h + pad;
// 阅读顺序：一行一行（中心差半个字高以内算同一行），行里从左到右
function reading(a, b) { const ma = mid(a.box), mb = mid(b.box), band = Math.max(6, Math.min(a.box.h, b.box.h) * 0.5); if (Math.abs(ma.y - mb.y) > band) return ma.y - mb.y; return ma.x - mb.x || a.id - b.id; }

// 一屏的索引：谁装着谁、每个东西的字
function index(view) {
  const ents = (view.entities || []).filter((e) => e && e.box && e.kind !== "cursor" && e.kind !== "screen");
  const byId = new Map(ents.map((e) => [e.id, e]));
  const kids = new Map();
  for (const e of ents) { if (!kids.has(e.parent)) kids.set(e.parent, []); kids.get(e.parent).push(e); }
  const own = (e) => (e.text && e.text.value) || (e.kind !== "window" && e.kind !== "panel" ? e.name : "") || "";
  const memo = new Map();
  const deep = (e) => {
    if (memo.has(e.id)) return memo.get(e.id);
    let s = own(e);
    for (const c of (kids.get(e.id) || []).slice().sort(reading)) if (c.kind !== "window") { const t = deep(c); if (t) s += (s ? " " : "") + t; }
    memo.set(e.id, s); return s;
  };
  // 还没认出来的字：text.value 是 null（lg.world/1：识别器是异步的，还在认）——自己，或者装在里面的
  const unread = (e) => (e.kind === "text" && !!e.text && e.text.value == null) || (kids.get(e.id) || []).some((c) => c.kind !== "window" && unread(c));
  return { ents, byId, kids, own, deep, unread };
}
function textScore(s, t) {
  const a = N(s); if (!a) return 0;
  if (t.re != null) { try { return new RegExp(t.re, "i").test(s) ? 0.85 : 0; } catch (e) { return 0; } }
  const want = N(t.is != null ? t.is : t.has); if (!want) return 0;
  if (a === want) return 1;
  if (t.has != null) return a.includes(want) ? 0.9 : 0;
  if (a.includes(want)) return 0.75;
  if (a.length === want.length && a.length >= 2) { let d = 0; for (let i = 0; i < a.length; i++) if (a[i] !== want[i]) d++; if (d === 1) return 0.7; }   // 认字差一个
  return 0;
}
// 能打字了：控件自己说有焦点，或者里面有一闪一闪的竖线，或者执行的一方另有办法
function focused(e, I, ctx = {}) {
  if (e.state && e.state.focused) return true;
  if (ctx.focusOf) { const r = ctx.focusOf(e); if (r != null) return !!r; }
  return I.ents.some((c) => (c.role === "caret" || (c.kind === "line" && c.anim && c.anim.kind === "blink")) && ptIn(mid(c.box), e.box, 2));
}
function stateOk(e, id, I, ctx = {}) {
  const st = e.state || {}, gray = () => st.disabled === true || (ctx.grayOf ? !!ctx.grayOf(e) : false);
  switch (id) {
    case "enabled": return !gray();
    case "disabled": return gray();
    case "selected": return st.selected === true;
    case "checked": return st.checked === true;
    case "unchecked": return st.checked === false;
    case "expanded": return st.expanded === true;
    case "collapsed": return st.expanded === false;
    case "focused": return focused(e, I, ctx);
    case "hover": return st.hover === true;
    case "empty": return st.empty === true || (I.kids.get(e.id) || []).every((c) => c.role === "placeholder");
    case "busy": return !!(e.anim && e.anim.active && e.anim.kind === "spin");
    case "playing": return !!((e.flow && e.flow.kind === "stream") || (e.anim && e.anim.active && (e.anim.kind === "video" || e.anim.kind === "progress")) || (e.motion && e.motion.moving));
    case "new": return ctx.since != null && e.born != null && e.born >= ctx.since;
    case "ad": return ctx.inAd ? !!ctx.inAd(e) : false;
    default: return false;
  }
}
// 能往里打字的：输入框（一行）、文本编辑区（2.6 起：记事本正文这类大块的，世界引擎 role editor）
const isInput = (e) => !!e && (e.role === "input" || e.role === "editor");
// 框里的字（刚打的字、灰色的提示字）是框的内容：只有要找的就是那段字时才算它
function inInput(e, I, known) { if (e.role === "placeholder") return true; let p = I.byId.get(e.parent), n = 0; while (p && n++ < 8) { if (isInput(p) || (known && known.has(p.id))) return true; p = I.byId.get(p.parent); } return false; }
// 点哪一点：一般正中；扁长的框里有图标的（搜索框里的放大镜），点离图标远的那一侧——那里才是打字的地方
function pointOf(e, I) {
  const b = e.box, m = mid(b);
  // 文本编辑区：空的点正中（点进去就有光标）；有字的点最后一行字下面一点（光标落在末尾，接着往后打，不插到中间去）
  if (e.role === "editor") {
    const ts = []; const walk = (id, d) => { if (d > 4) return; for (const c of I.kids.get(id) || []) { if (c.kind === "text" && c.box) ts.push(c); walk(c.id, d + 1); } }; walk(e.id, 0);
    if (!ts.length) return { x: Math.round(m.x), y: Math.round(m.y) };
    const last = ts.reduce((a, c) => (c.box.y + c.box.h > a.box.y + a.box.h ? c : a));
    const y = last.box.y + last.box.h + Math.max(8, Math.round(last.box.h * 0.6));
    return y <= b.y + b.h - 4 ? { x: Math.round(Math.min(b.x + b.w - 8, Math.max(b.x + 8, last.box.x + last.box.w + 4))), y: Math.round(y) } : { x: Math.round(last.box.x + last.box.w + 2), y: Math.round(last.box.y + last.box.h / 2) };
  }
  if (e.role === "input" || (e.kind === "control" && e.role !== "editor" && b.w >= b.h * 3)) {
    const ics = I.ents.filter((c) => c.kind === "icon" && c.id !== e.id && ptIn(mid(c.box), b, 1));
    if (ics.length) { const right = ics.some((c) => mid(c.box).x > m.x), left = ics.some((c) => mid(c.box).x <= m.x); if (right && !left) return { x: Math.round(b.x + b.w * 0.35), y: Math.round(m.y) }; if (left && !right) return { x: Math.round(b.x + b.w * 0.62), y: Math.round(m.y) }; }
  }
  return { x: Math.round(m.x), y: Math.round(m.y) };
}
const brief = (e, I) => ({ id: e.id, kind: e.kind, role: e.role || "", name: String((I ? I.own(e) || I.deep(e) : (e.text && e.text.value) || e.name) || "").slice(0, 24), box: e.box });

module.exports = { index, textScore, focused, stateOk, inInput, isInput, pointOf, reading, mid, ptIn, inBox, brief };
