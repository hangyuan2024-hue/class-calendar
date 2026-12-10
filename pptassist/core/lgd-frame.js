// 通话字典 lg-dict 2.6.0（scripts/vendor-lg.js 拷来的，别在这里改：改源仓库再拷一次）
// 感官压缩：世界引擎的一帧（lg.world/1）→ 几十行字典词。
//   本机小模型的「这一帧」、找不到时交给云端的页面、微调样本里的画面描述，都是这一种写法：
//     窗口「酷狗音乐」（KuGou.exe）· 有弹窗盖在上面
//     #12 输入框「晴天」有焦点的
//     #41 行「晴天 刘瑞琦 晴天」灰的（双击过 3 次：弹出了一块）
//   元素说法、状态词都来自字典（任何软件都一样）；括号里是学到的经验（也只用字典词记，所以能带到别的软件）
"use strict";
const V = require("./lgd-vocab");
const S = require("./lgd-select");
const E = require("./lgd-explain");
const C = V.DATA.core;
const SHOW = ["disabled", "selected", "checked", "unchecked", "expanded", "collapsed", "focused", "busy", "playing"];
const stName = (id) => { const s = C.states.find((x) => x.id === id); return s ? [].concat(s.cn)[0] : id; };
const KIND = { text: "字", icon: "图标", image: "图片", control: "控件", panel: "一块", line: "线", unknown: "东西" };
function elemOf(e) {
  for (const w of (C.elements && C.elements.words) || []) { const r = w.world || {}; if (e.role && (r.role || []).includes(e.role)) return [].concat(w.cn)[0]; }
  for (const w of (C.elements && C.elements.words) || []) { const r = w.world || {}; if (!e.role && (r.kind || []).includes(e.kind)) return [].concat(w.cn)[0]; }
  return KIND[e.kind] || e.kind || "东西";
}
const BOXY = new Set(["input", "editor", "listitem", "card", "menuitem"]);
// 一行里的字全是灰的：这一行就是灰的（一行写一句，状态也算这一行的）
function kidsGray(e, I) { const ts = []; const walk = (id, d) => { if (d > 6) return; for (const c of I.kids.get(id) || []) { if (c.kind === "text") ts.push(c); walk(c.id, d + 1); } }; walk(e.id, 0); return ts.length > 0 && ts.every((t) => t.state && t.state.disabled); }
const statesOf = (e, I, ctx) => { const st = SHOW.filter((id) => { try { return S.stateOk(e, id, I, ctx || {}); } catch (x) { return false; } }); if (BOXY.has(e.role) && !S.isInput(e) && !st.includes("disabled") && kidsGray(e, I)) st.unshift("disabled"); return st; };
// 一个东西用字典词怎么说（经验按它记）：元素 + 状态词，不带字、不带软件——换个软件，一样的「灰的行」还是「行 灰的」
function keyOf(e, I, ctx) { const st = statesOf(e, I, ctx).filter((s) => s !== "focused" && s !== "playing"); return elemOf(e) + (st.length ? " " + st.map(stName).join(" ") : ""); }
function pickWin(view, within) {
  const ws = (view.entities || []).filter((e) => e.kind === "window" && e.box);
  if (within && within.win != null) { const w = ws.find((e) => e.id === within.win); if (w) return w; }
  if (within && within.app) { const want = V.norm(String(within.app).replace(/\.exe$/i, "")); const hit = ws.filter((e) => V.norm(e.name || "").includes(want) || V.norm(String((e.ext && e.ext.app) || "").replace(/\.exe$/i, "")) === want); if (hit.length) return hit.find((e) => e.state && e.state.focused) || hit[0]; }
  return view.win || ws.find((e) => e.state && e.state.focused) || null;
}
// 学到的经验 → 这一个东西后面的括号：同一种东西（元素 + 状态词）、同一种动作，至少见过 2 次、结果是「有意思」的（不是「变了」）
function lessonOf(key, facts) {
  if (!facts || !facts.length) return "";
  const hit = facts.filter((f) => f.on === key && (f.n || 1) >= 2 && f.effect && f.effect !== "变了").sort((p, q) => (q.n || 1) - (p.n || 1))[0];
  return hit ? `${E.VERB[hit.do] || hit.do}过 ${hit.n || 1} 次：${hit.effect}` : "";
}
function frame(view, o = {}) {
  const I = S.index(view), win = pickWin(view, o.within), max = o.max || 60, maxChars = o.chars || 1800;
  const par = new Map(I.ents.map((e) => [e.id, e.parent]));
  const under = (e, id) => { let p = e.parent, k = 0; while (p != null && k++ < 40) { if (p === id) return true; p = par.get(p); } return false; };
  const hung = !!win && I.ents.some((e) => e.kind !== "window" && under(e, win.id));
  const inWin = (e) => !win || (hung ? under(e, win.id) : S.ptIn(S.mid(e.box), win.box, 0));
  const ov = view.overlay || null, inOv = (e) => !!ov && S.ptIn(S.mid(e.box), ov, 0);
  // 2.6 起：刚点的输入框正下方冒出来的一块（热搜、搜索历史）——执行的一方认成「搜索下拉联想框」（view.dropdown），不是弹窗
  const dd = view.dropdown && view.dropdown.box ? view.dropdown : null, inDd = (e) => !!dd && e.id !== dd.id && S.ptIn(S.mid(e.box), dd.box, 0);
  const ctx = { grayOf: o.grayOf, focusOf: o.focusOf, inAd: o.inAd };
  const items = [];
  // 装在一行、一个框里的字算这一行、这个框的（一行写一句，不拆开）：往上找祖先，O(n·深度)
  const inBoxy = (e) => { let p = I.byId.get(e.parent), k = 0; while (p && k++ < 40) { if (BOXY.has(p.role)) return true; p = I.byId.get(p.parent); } return false; };
  const ents = I.ents.filter((e) => e.kind !== "window" && e.kind !== "cursor" && inWin(e) && !inBoxy(e)).sort(S.reading);
  for (const e of ents) {
    let label = "";
    if (S.isInput(e)) {
      // 框里的字：只算字（不算框里的放大镜）；灰色的提示字不算内容
      const ts = []; const walk = (id, d) => { if (d > 4) return; for (const c of (I.kids.get(id) || []).slice().sort(S.reading)) { if (c.kind === "text" && c.role !== "placeholder" && c.text && c.text.value) ts.push(c.text.value); walk(c.id, d + 1); } }; walk(e.id, 0);
      label = ts.join("").trim(); if (label && o.maskInputs) label = `<${[...label].length} 字>`;
    }
    else if (BOXY.has(e.role)) label = I.deep(e);
    else if (e.kind === "text") { if (S.inInput(e, I)) continue; label = I.own(e); if (!label) continue; }
    else if (e.kind === "icon" || e.kind === "control" || e.kind === "image") {
      label = I.own(e);
      // 没有字的控件也写上（小模型要能说「点 #编号」）：扁长的一块多半是打字的框
      if (!label && e.kind === "control" && !e.role && e.box.w >= e.box.h * 3 && e.box.h <= 60) { items.push({ e, ov: inOv(e), s: `#${e.id} 控件（扁长的一块）${inOv(e) ? "（弹窗里）" : ""}` }); continue; }
      if (!label && e.kind !== "control" && !["button", "toggle", "checkbox", "switch", "tab"].includes(e.role)) continue;
    }
    else continue;
    const st = statesOf(e, I, ctx), les = lessonOf(keyOf(e, I, ctx), o.facts);
    items.push({ e, ov: inOv(e), s: `#${e.id} ${elemOf(e)}${label ? `「${String(label).slice(0, 40)}」` : ""}${st.length ? " " + st.map(stName).join(" ") : ""}${inOv(e) ? "（弹窗里）" : inDd(e) ? "（下拉联想里）" : ""}${les ? `（${les}）` : ""}` });
  }
  // 弹窗里的放前面（挡在最上面，先看它）
  items.sort((p, q) => (q.ov ? 1 : 0) - (p.ov ? 1 : 0));
  const ddNote = dd ? " · 搜索框下面弹出了下拉联想（热搜 / 搜索历史，不是弹窗）" : "";
  const head = win ? `窗口「${String(win.name || "").slice(0, 40)}」${win.ext && win.ext.app ? `（${win.ext.app}）` : ""}${ov ? " · 有弹窗盖在上面" : ddNote}` : ov ? "有弹窗盖在上面" : ddNote ? ddNote.slice(3) : "（没有窗口）";
  const out = [head]; let n = head.length;
  for (let i = 0; i < items.length; i++) { if (out.length > max || n + items[i].s.length > maxChars) { out.push(`…（还有 ${items.length - i} 个）`); break; } out.push(items[i].s); n += items[i].s.length + 1; }
  return out.join("\n");
}
module.exports = { frame, keyOf, elemOf, statesOf, pickWin, lessonOf };
