// GCA v1.0 · 感知层（gca-see）：只用稳的东西认屏幕——系统 OCR（字 + 每个字的框）、无障碍接口（UIA：控件类型、名字、框）、窗口列表。
//   不再自己从像素里猜「面 / 墨 / 实体」（旧世界模型在真软件上认不全、认错，编号也对不上）。
//   输出一份「屏幕」：每个能点 / 能读的东西一个编号 [n]，框是整屏像素；按区域（顶部 / 左侧 / 主区 / 底部）、按行排好，
//   列表、表格按行编号——云端规划只读这份文字（截图不出这台电脑），2B 只在要「指出在哪」时看裁下来的一小块。
"use strict";
const TXT = require("./sight-text");

const CJK = /[　-〿㐀-鿿豈-﫿＀-￯]/;
const joinWords = (ws) => { let s = ""; for (const w of ws) { if (s && !(CJK.test(s.slice(-1)) || CJK.test(w.t[0]))) s += " "; s += w.t; } return s; };
const UIA_ROLE = { 按钮: "按钮", button: "按钮", 编辑: "输入框", edit: "输入框", 文档: "文档", document: "文档", 复选框: "勾选", checkbox: "勾选", 单选按钮: "单选", radiobutton: "单选", 组合框: "下拉", combobox: "下拉", 列表项: "列表项", listitem: "列表项", 菜单项: "菜单项", menuitem: "菜单项", 选项卡项目: "标签页", tabitem: "标签页", 超链接: "链接", hyperlink: "链接", 树项目: "树项", treeitem: "树项", 滑块: "滑块", slider: "滑块" };
const roleOf = (t) => UIA_ROLE[String(t || "").toLowerCase()] || UIA_ROLE[String(t || "")] || "";
// 一直在变、不代表「到了哪一页」的字：时间、进度、纯数字
const DYNAMIC = /^(\d{1,2}:\d{2}(:\d{2})?|\d+%?|\d+\/\d+|[\d.]+[kKmMwW万]?)$/;
const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };

// 一行 OCR 拆成几段：同一行里隔得远的是不同的东西（「晴天   周杰伦   叶惠美」）
function splitLine(ln, gapK = 1.1) {
  const ws = (ln.ws || []).map((w) => ({ t: String(w[0]), x: w[1], y: w[2], w: w[3], h: w[4] })).filter((w) => w.t.trim());
  if (!ws.length) return ln.t && String(ln.t).trim() ? [{ t: String(ln.t).trim(), x: ln.x, y: ln.y, w: ln.w, h: ln.h, ws: [] }] : [];
  ws.sort((a, b) => a.x - b.x);
  const segs = []; let cur = [ws[0]];
  for (let i = 1; i < ws.length; i++) { const p = cur[cur.length - 1], w = ws[i], h = Math.max(p.h, w.h, 8); if (w.x - (p.x + p.w) > h * gapK) { segs.push(cur); cur = [w]; } else cur.push(w); }
  segs.push(cur);
  return segs.map((s) => { const x0 = Math.min(...s.map((w) => w.x)), y0 = Math.min(...s.map((w) => w.y)), x1 = Math.max(...s.map((w) => w.x + w.w)), y1 = Math.max(...s.map((w) => w.y + w.h)); return { t: joinWords(s), x: x0, y: y0, w: x1 - x0, h: y1 - y0, ws: s }; });
}

// 把驱动认出来的字和控件拼成一份屏幕
//   win：{ x, y, w, h（整屏像素）, title, app, id }；ocr：drv.ocr 的结果（相对 win 的框，乘了 k）；uia：drv.uiFast 的结果（框是整屏的 0～1）；scr：整屏 { w, h }
function build(inp) {
  const { win, ocr, k = 1, uia, scr, windows = [], at = 0, icons = [] } = inp;
  const W = win.w, H = win.h, els = [];
  const inWin = (b) => b.x + b.w / 2 >= win.x && b.x + b.w / 2 <= win.x + W && b.y + b.h / 2 >= win.y && b.y + b.h / 2 <= win.y + H;
  for (const ln of (ocr && ocr.lines) || []) for (const s of splitLine(ln)) {
    const box = { x: win.x + s.x / k, y: win.y + s.y / k, w: s.w / k, h: s.h / k };
    const t = TXT.compact(s.t); if (!t) continue;
    els.push({ src: "ocr", role: "", text: t, box, words: s.ws.map((w) => ({ t: w.t, box: { x: win.x + w.x / k, y: win.y + w.y / k, w: w.w / k, h: w.h / k } })) });
  }
  // 控件：名字和某段字对得上 → 给那段字标上控件类型；对不上、又是能点能打的 → 单独一个
  const items = (uia && Array.isArray(uia.items) ? uia.items : []).filter((u) => u && u.w > 0 && u.h > 0 && !u.cover);
  for (const u of items) {
    const box = { x: u.x * scr.w, y: u.y * scr.h, w: u.w * scr.w, h: u.h * scr.h };
    if (!inWin(box) || box.w * box.h > W * H * 0.6) continue;
    const role = roleOf(u.type), name = TXT.compact(String(u.name || "")), val = u.value != null ? TXT.compact(String(u.value)) : "";
    const hit = els.find((e) => e.src === "ocr" && !e.uia && e.box.x + e.box.w / 2 >= box.x - 2 && e.box.x + e.box.w / 2 <= box.x + box.w + 2 && e.box.y + e.box.h / 2 >= box.y - 2 && e.box.y + e.box.h / 2 <= box.y + box.h + 2 && (!name || TXT.sim(name, e.text) >= 0.6 || (val && TXT.sim(val, e.text) >= 0.6)));
    if (hit) { hit.uia = { type: u.type, name }; if (role) hit.role = role; hit.hit = box; continue; }
    if (!role && !name) continue;
    if (!role && els.some((e) => TXT.sim(name, e.text) >= 0.8 && Math.abs(e.box.y - box.y) < 30)) continue;
    els.push({ src: "uia", role, text: name || val, value: val || undefined, box, uia: { type: u.type, name } });
  }
  // 没字的图标（gca-icons 找出来、2B 起了名字的）
  for (const ic of icons) if (inWin(ic.box)) els.push({ src: "icon", role: "图标", text: String(ic.name || ""), box: ic.box, hash: ic.hash, effect: ic.effect || "" });
  // 编号：按行（中心高度差不到半个字高算一行）、行内从左到右
  els.sort((a, b) => a.box.y + a.box.h / 2 - (b.box.y + b.box.h / 2) || a.box.x - b.box.x);
  const rows = [];
  for (const e of els) { const cy = e.box.y + e.box.h / 2, r = rows.find((q) => Math.abs(q.cy - cy) <= Math.max(6, Math.min(q.h, e.box.h) * 0.6)); if (r) { r.els.push(e); r.h = Math.max(r.h, e.box.h); } else rows.push({ cy, h: e.box.h, els: [e] }); }
  rows.sort((a, b) => a.cy - b.cy);
  let n = 0; for (const r of rows) { r.els.sort((a, b) => a.box.x - b.box.x); for (const e of r.els) e.id = ++n; }
  // 区域：顶部条、底部条、左侧导航、主区（主区里连着三行以上、每行几段、行距差不多的 = 列表）
  // 左侧栏：中间那一段里，从左边 5%～40% 之间找一条最宽的竖着的空白（没有任何字 / 控件横跨），左边至少两个东西 = 侧边栏
  //   （不按固定比例切：列表的行号、勾选框挨着左边，不能当成导航）
  const yOf = (e) => (e.box.y + e.box.h / 2 - win.y) / H;
  const mid = els.filter((e) => yOf(e) >= 0.11 && yOf(e) <= 0.9);
  let gutter = null;
  // 左边那一列其实是表格的第一列：每一个都和右边同一行的东西配成对，右边那几组的列又一模一样（侧边栏旁边的内容每行长得不一样）
  const tableLike = (left, g) => {
    const cy = (e) => e.box.y + e.box.h / 2;
    const groups = left.map((l) => mid.filter((r) => r.box.x >= g && Math.abs(cy(r) - cy(l)) < Math.max(l.box.h, r.box.h) * 0.6)).filter((x) => x.length);
    if (groups.length < 3 || groups.length < left.length * 0.8) return false;
    const sig = (gr) => gr.map((r) => Math.round(r.box.x / 12)).sort((p, q) => p - q).join(",");
    return groups.every((gr) => sig(gr) === sig(groups[0]));
  };
  { const iv = mid.map((e) => [e.box.x, e.box.x + e.box.w]).sort((a, b) => a[0] - b[0]), lo = win.x + W * 0.05, hi = win.x + W * 0.4;
    // 从左往右第一条够宽（≥24 像素）的空白：侧边栏和主区之间（主区里面列与列之间也有空白，但在它右边）
    let end = -Infinity;
    for (const [a, b] of iv) { if (a > end && end >= lo && a <= hi && a - end >= 24) { const left = mid.filter((e) => e.box.x + e.box.w <= end); if (left.length >= 2 && new Set(left.map((e) => Math.round(e.box.y / 8))).size >= 2 && !tableLike(left, end)) { gutter = end; break; } } end = Math.max(end, b); } }
  const zoneOf = (e) => { const cy = yOf(e); if (cy < 0.11) return "top"; if (cy > 0.9) return "bottom"; if (gutter != null && e.box.x + e.box.w <= gutter) return "left"; return "main"; };
  for (const e of els) e.zone = zoneOf(e);
  const zrows = { top: [], left: [], main: [], bottom: [] };
  for (const r of rows) { const by = {}; for (const e of r.els) (by[e.zone] = by[e.zone] || []).push(e); for (const z of Object.keys(by)) zrows[z].push({ cy: r.cy, h: r.h, els: by[z] }); }
  const lists = [];
  { const R = zrows.main; let i = 0;
    while (i < R.length) { let j = i; const gap = (a, b) => R[b].cy - R[a].cy;
      // 接得上的下一行：行距差不多，而且「列」对得上（每一段的左边和上一行某一段差不到 24 像素，对上的占 85% 以上）——标题行、表头行就接不进来
      const xsOf = (r) => { const t = r.els.filter((e) => e.src !== "icon"); return (t.length ? t : r.els).map((e) => e.box.x); };   // 图标不算列（鼠标停在哪一行，哪一行就多冒出几个图标）
      const align = (a, b) => { const xa = xsOf(R[a]), xb = xsOf(R[b]); let m = 0; for (const x of xa) if (xb.some((y) => Math.abs(x - y) < 24)) m++; return m / Math.max(xa.length, xb.length); };
      while (j + 1 < R.length && R[j + 1].els.length >= 2 && R[j].els.length >= 2 && align(j, j + 1) >= 0.85 && (j === i || Math.abs(gap(j, j + 1) - gap(j - 1, j)) <= Math.max(6, gap(j - 1, j) * 0.35))) j++;
      if (j - i + 1 >= 3 && R[i].els.length >= 2) { const L = { id: lists.length + 1, rows: R.slice(i, j + 1) }; L.rows.forEach((r, k) => r.els.forEach((e) => { e.list = L.id; e.row = k + 1; })); lists.push(L); i = j + 1; } else i++; } }
  // 表头：列表上面紧挨着的一行，每一段都对得上列表的某一列（左边差不到 40 像素）→ 当表头，列表每一格按列名说
  for (const L of lists) {
    const R0 = L.rows[0], i0 = zrows.main.indexOf(R0), H = i0 > 0 ? zrows.main[i0 - 1] : null;
    if (!H || H.els.length < 2 || H.els.some((e) => e.list) || R0.cy - H.cy > (L.rows.length > 1 ? (L.rows[1].cy - R0.cy) * 1.8 : 60)) continue;
    const cols = R0.els.map((e) => e.box.x);
    if (H.els.every((h) => cols.some((x) => Math.abs(x - h.box.x) < 40))) {
      // 每个列名配给离它最近的那一列（一列一个名；行号这种没名的列不配）
      const names = cols.map(() => "");
      for (const h of H.els) { let bi = -1, bd = 40; cols.forEach((x, ci) => { const d = Math.abs(x - h.box.x); if (d < bd && !names[ci]) { bd = d; bi = ci; } }); if (bi >= 0) names[bi] = h.text; }
      L.head = H.els.map((h) => ({ x: h.box.x, t: h.text })); L.cols = cols; L.names = names; for (const h of H.els) h.head = L.id;
    }
  }
  // 树 / 分级导航：左侧栏里按缩进分级（比最左的多缩进一格算一级）
  { const lx = zrows.left.flatMap((r) => r.els).map((e) => e.box.x); if (lx.length >= 3) { const m = Math.min(...lx); for (const r of zrows.left) for (const e of r.els) e.level = Math.min(4, Math.round((e.box.x - m) / 18)); } }
  const byId = new Map(els.map((e) => [e.id, e]));
  const norms = els.map((e) => TXT.norm(e.text)).filter((t) => t && !DYNAMIC.test(t));
  const landmarks = [...new Set(els.filter((e) => (e.zone === "top" || e.zone === "left") && e.text.length <= 12).map((e) => TXT.norm(e.text)).filter((t) => t && !DYNAMIC.test(t)))].sort();
  const sig = hash([...new Set(norms)].sort().join("|"));
  return { at, win: { ...win }, scr: { ...scr }, els, rows: zrows, lists, byId, sig, landmarks, windows, inp, text: (o) => describe({ win, els, rows: zrows, lists, windows }, o) };
}

// 给云端规划看的文字（每个东西一个 [编号]；列表一行一行写；不写坐标，只写在哪一块）
function describe(S, o = {}) {
  const max = o.max || 260, cut = (t, n = 40) => (t.length > n ? t.slice(0, n) + "…" : t);
  // 图标的名字是本机小模型猜的：写成「像:设置」（不当成屏幕上的字）；严谨模式干脆不写名字，只写在窗口的哪个角
  const posOf = (e) => { const cx = (e.box.x + e.box.w / 2 - S.win.x) / S.win.w, cy = (e.box.y + e.box.h / 2 - S.win.y) / S.win.h; return (cy < 0.33 ? "上" : cy > 0.67 ? "下" : "中") + (cx < 0.33 ? "左" : cx > 0.67 ? "右" : "中"); };
  // 图标：写本机小模型看出来的样子（不写它猜的用途），加上以前点过以后真实出现的变化（从结果学来的用途）；严谨模式只写位置和点过的结果
  const tag = (e) => e.src === "icon" ? `[${e.id}]图标(${o.strict ? posOf(e) : e.text ? cut(e.text, 8) : posOf(e)})${e.effect ? "（点过：" + cut(e.effect, 24) + "）" : ""}` : `[${e.id}]${e.role ? e.role + ":" : ""}${cut(e.text) || "（没字）"}${e.value && e.value !== e.text ? "＝" + cut(e.value, 20) : ""}`;
  const out = [`窗口「${cut(String(S.win.title || ""), 30)}」${S.win.app ? "（" + S.win.app + "）" : ""} ${Math.round(S.win.w)}×${Math.round(S.win.h)}`];
  if (o.legend !== false) out.push(o.strict ? "（字 = 屏幕原文；「输入框:」这类 = 软件自己报的控件类型；分块、列表、表头 = 本机按排列整理的；图标只写位置；「点过：…」= 以前点了以后真实出现的变化）" : "（字 = 屏幕原文；「输入框:」这类 = 软件自己报的控件类型；分块、列表、表头 = 本机按排列整理的；「图标(…)」= 本机小模型看出来的样子，不是屏幕上的字；「点过：…」= 以前点了以后真实出现的变化）");
  if (S.windows && S.windows.length > 1) out.push("别的窗口：" + S.windows.filter((w) => String(w.id) !== String(S.win.id)).slice(0, 6).map((w) => "「" + cut(String(w.title || w.app || ""), 16) + "」").join(" "));
  let used = 0;
  const NAME = { top: "顶部", left: "左侧", main: "主区", bottom: "底部" };
  for (const z of ["top", "left", "main", "bottom"]) {
    const R = S.rows[z]; if (!R.length) continue;
    out.push(`【${NAME[z]}】`);
    let lastList = 0, skipped = 0;
    for (const r of R) {
      const l = r.els[0].list;
      if (used >= max) { skipped += r.els.length; continue; }
      if (l && l !== lastList) { const L = S.lists.find((q) => q.id === l); out.push(`  列表${l}（${L.rows.length} 行${L.head ? "，表头：" + L.head.map((h) => h.t).join(" | ") : ""}）：`); }
      if (!l && r.els.every((e) => e.head)) continue;
      lastList = l || 0;
      if (l && r.els[0].row > (o.rows || 20)) { skipped += r.els.length; continue; }
      const L2 = l ? S.lists.find((q) => q.id === l) : null;
      const colOf = (e) => { if (!L2 || !L2.names) return ""; let bi = -1, bd = 40; L2.cols.forEach((x, ci) => { const d = Math.abs(x - e.box.x); if (d < bd) { bd = d; bi = ci; } }); return bi >= 0 && L2.names[bi] ? L2.names[bi] + "=" : ""; };
      const lead = l ? `    第${r.els[0].row}行 ` : z === "left" && r.els[0].level ? "  " + "  ".repeat(r.els[0].level) + "└" : "  ";
      out.push(lead + r.els.map((e) => colOf(e) + tag(e)).join(l ? " | " : "  "));
      used += r.els.length;
    }
    if (skipped) out.push(`  …还有 ${skipped} 个没列出（要的话滚动或换个说法找）`);
  }
  return out.join("\n");
}

// 两份屏幕比：新冒出来的字、不见了的字（同样的字算个数）
function diff(a, b) {
  if (!a || !b) return { appear: [], gone: [], same: false };
  const cnt = (S) => { const m = new Map(); for (const e of S.els) { const t = TXT.norm(e.text); if (!t || DYNAMIC.test(t)) continue; m.set(t, (m.get(t) || 0) + 1); } return m; };
  const A = cnt(a), B = cnt(b), show = new Map();
  for (const e of [...a.els, ...b.els]) { const t = TXT.norm(e.text); if (t && !show.has(t)) show.set(t, e.text); }
  const appear = [], gone = [];
  for (const [t, n] of B) if (n > (A.get(t) || 0)) appear.push(show.get(t));
  for (const [t, n] of A) if (n > (B.get(t) || 0)) gone.push(show.get(t));
  return { appear, gone, same: a.sig === b.sig && !appear.length && !gone.length };
}

// 这份屏幕里有没有这段字（容忍 OCR 的一两个错字）
function has(S, text) { const t = String(text || "").trim(); if (!t || !S) return false; return S.els.some((e) => TXT.sim(t, e.text) >= 0.85 || TXT.contains(e.text, t)); }

// 按字找东西：完全一样的最好；一样好的几个用 near（旁边有某段字）/ nth（第几个）/ zone 挑
function findText(S, q = {}) {
  const want = String(q.text || "").trim(); if (!want) return [];
  let c = S.els.map((e) => ({ e, s: Math.max(TXT.sim(want, e.text), e.uia && e.uia.name ? TXT.sim(want, e.uia.name) : 0) })).filter((x) => x.s >= 0.6);
  if (q.role) c = c.filter((x) => !x.e.role || x.e.role === q.role || x.s >= 0.95);
  if (q.zone) { const z = c.filter((x) => x.e.zone === q.zone); if (z.length) c = z; }
  c.sort((a, b) => b.s - a.s || a.e.id - b.e.id);
  if (q.near && c.length > 1) {
    const nears = S.els.filter((e) => TXT.sim(q.near, e.text) >= 0.8 || TXT.contains(e.text, q.near));
    if (nears.length) {
      for (const x of c) { const cx = x.e.box.x + x.e.box.w / 2, cy = x.e.box.y + x.e.box.h / 2, ds = nears.filter((m) => m !== x.e).map((m) => Math.abs(m.box.y + m.box.h / 2 - cy) * 3 + Math.abs(m.box.x + m.box.w / 2 - cx) * 0.3); x.d = ds.length ? Math.min(...ds) : 1e9; }
      const top = c[0].s; c = c.filter((x) => x.s >= top - 0.1).sort((a, b) => a.d - b.d);
    }
  }
  if (q.nth && c.length >= q.nth) return [c[q.nth - 1].e];
  return c.map((x) => x.e);
}

const withIcons = (S, icons) => (icons && icons.length ? build({ ...S.inp, icons }) : S);

module.exports = { build, withIcons, describe, diff, has, findText, splitLine, roleOf, hash, DYNAMIC };
