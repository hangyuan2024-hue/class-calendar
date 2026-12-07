// 慧眼 · 每个东西在界面里是干什么的（角色）、和谁是一组、现在是什么状态、颜色算哪一类——
//   只用已经看出来的东西（位置、大小、图标的颜色、字的深浅和颜色、按钮的底色、能滚 / 能打字的块），不再看图，一屏一两毫秒：
//   · 一组：竖着一排大小差不多的图标（侧栏标签）、横着一排图标（工具栏）、能滚的块里一行一行的字（列表第几行）、竖着一列短字（菜单项）
//   · 选中：一组里只有它颜色不一样（侧栏里绿的那个、菜单里蓝的那一项）
//   · 标题（比旁边的字大、在一块的顶上）、输入框和里面的提示字、主按钮（彩色实心）、链接（蓝字）、角标（小红点 / 小数字）、窗口右上角的按钮
//   · 灰掉：同一组里别的都是黑的，它是灰的（多半点不了）
//   · 颜色：这个软件的主色（彩色里最多的那个）、黑字、灰字、彩色字
// 结果写在每个东西上：e.role（角色）、e.group（{ id, kind, i, n }）、e.state（选中 / 灰掉）、e.colorRole、e.roleTag（给模型看的一小段）
"use strict";

const ROLE_CN = { caption: "卡片的名字", card: "卡片", tabV: "侧栏标签", tabH: "标签", tool: "工具栏按钮", row: "列表行", rowSub: "行里的小字", head: "表头", btnText: "按钮上的字", rowIcon: "列表行的图标", menuItem: "菜单项", title: "标题", input: "输入框", hint: "提示字", primary: "主按钮", button: "按钮", link: "链接", badge: "角标", winCtl: "窗口按钮" };
const cx = (b) => b.x + b.w / 2, cy = (b) => b.y + b.h / 2;
const chroma = (c) => (c ? (Math.max(...c) - Math.min(...c)) / 255 : 0);
const cdist = (a, b) => (a && b ? Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) : 999);
const colorOf = (e) => (e.kind === "text" ? (e.ink && e.ink.ink) || null : (e.shape && (e.shape.fg || (e.shape.ct && e.shape.ct.fill))) || (e.sig && e.sig.fg) || null);
const isRed = (c) => c && c[0] > 180 && c[1] < 110 && c[2] < 110;
const isBlue = (c) => c && c[2] > 150 && c[2] > c[0] + 50 && c[2] > c[1] + 10;

// 找一排 / 一列：key 取位置（横排看中心 y、竖排看中心 x），大小差不多、挨得不太远的连成一组
function lines(items, axis, tol, gapMul, min = 3) {
  const out = [], used = new Set();
  const key = (e) => (axis === "h" ? cy(e.box) : cx(e.box)), pos = (e) => (axis === "h" ? cx(e.box) : cy(e.box)), size = (e) => Math.max(e.box.w, e.box.h);
  const sorted = [...items].sort((a, b) => key(a) - key(b));
  for (const e of sorted) {
    if (used.has(e)) continue;
    const same = sorted.filter((q) => !used.has(q) && Math.abs(key(q) - key(e)) <= tol && Math.abs(size(q) - size(e)) <= Math.max(6, size(e) * 0.35)).sort((a, b) => pos(a) - pos(b));
    // 挨得近的连成一段（中间空太大就断开）
    let seg = [];
    const flush = () => { if (seg.length >= min) { out.push(seg); seg.forEach((q) => used.add(q)); } seg = []; };
    for (const q of same) { if (seg.length && pos(q) - pos(seg[seg.length - 1]) > Math.max(size(q) * gapMul, 24)) flush(); seg.push(q); }
    flush();
  }
  return out;
}
// 一组里颜色和别人都不一样的那一个（选中的）：别的颜色彼此接近、它离得远
//   标签一样大：大小不一样的（播放条里大一号的「播放」）不是「选中」，是本来就不一样的按钮
function oddOne(group, sameSize) {
  const cs = group.map(colorOf); if (cs.some((c) => !c)) return -1;
  if (sameSize) { const ws = group.map((e) => Math.max(e.box.w, e.box.h)), mn = Math.min(...ws), mx = Math.max(...ws); if (mx > mn * 1.18 + 1) return -1; }
  let best = -1;
  for (let i = 0; i < group.length; i++) {
    const others = cs.filter((_, j) => j !== i), spread = Math.max(...others.map((c) => Math.max(...others.map((d) => cdist(c, d)))));
    const far = Math.min(...others.map((c) => cdist(c, cs[i])));
    if (far >= 90 && spread <= 60) { if (best >= 0) return -1; best = i; }
  }
  return best;
}

function annotate({ els = [], win = null, regions = [], W = 1920, H = 1080 } = {}) {
  const w = win || { x: 0, y: 0, w: W, h: H };
  for (const e of els) { delete e.role; delete e.group; delete e.state; delete e.colorRole; delete e.roleTag; }
  const vis = els.filter((e) => e.box && !e.blocked);
  const icons = vis.filter((e) => e.kind === "icon" || (e.kind === "button" && !e.label)), texts = vis.filter((e) => e.kind === "text" && !(e.owner && els.some((q) => q.id === e.owner && q.kind === "input")));
  let gid = 0;
  const setGroup = (g, kind) => { gid++; g.forEach((e, i) => { e.group = { id: gid, kind, i: i + 1, n: g.length }; }); };
  // 窗口右上角的按钮（最小化 / 最大化 / 关闭）
  for (const e of icons) if (cy(e.box) - w.y <= 30 && w.x + w.w - cx(e.box) <= 150 && e.box.w <= 30) e.role = "winCtl";
  // 列表（能滚、够宽的块）里的图标是每一行的头像 / 小图标，不是侧栏：先放一边，下面按行认
  const scrolls = regions.filter((R) => R && R.rect && R.role === "scroll" && R.rect.w > 120);
  const inR = (e, r) => cx(e.box) >= r.x && cx(e.box) <= r.x + r.w && cy(e.box) >= r.y && cy(e.box) <= r.y + r.h;
  const listIcon = new Set(icons.filter((e) => !e.role && scrolls.some((R) => inR(e, R.rect))));
  // 按钮上的字：归到按钮（不再当成列表里的字）
  //   只算按钮大小的（矮于 64、窄于 420）：弹窗、卡片这种大框不算，不然框里的字全成了「按钮上的字」
  const btns = vis.filter((e) => e.kind === "button" && e.box.h <= 64 && e.box.w <= 420);
  for (const e of texts) if (!e.role && btns.some((b) => inR(e, b.box))) e.role = "btnText";
  // 标题：比这个窗口里一般的字高出一截（先认标题，列表里的大字标题不算成第一行）
  const hs0 = texts.map((e) => e.box.h).sort((a, b) => a - b), mh0 = hs0.length ? hs0[Math.floor(hs0.length / 2)] : 0;
  for (const e of texts) if (!e.role && mh0 && e.box.h >= mh0 * 1.2 && String(e.label || e.text || "").length <= 20 && /[\p{L}\p{N}]{2}|\p{Script=Han}/u.test(String(e.label || e.text || ""))) e.role = "title";   // 「×」「—」这种单个符号不是标题
  // 能滚的块里的字：一行一行（主字 / 小字），记第几行；这一行的图标（头像）也归到这一行
  for (const R of scrolls) {
    // 窗口顶上那一条（标题栏、软件名）不算列表里的
    const ts = texts.filter((e) => !e.role && inR(e, R.rect) && cy(e.box) - w.y > 40).sort((a, b) => a.box.y - b.box.y);
    if (ts.length < 2) continue;
    // 窄的一列短字、没有小字、没有头像：是导航菜单（发现音乐、我的音乐……），不是列表
    const short = ts.every((e) => String(e.label || e.text || "").length <= 6 && e.tone !== "gray"), xs = ts.map((e) => e.box.x), oneCol = Math.max(...xs) - Math.min(...xs) <= 12;
    if (short && oneCol && ![...listIcon].some((q) => inR(q, R.rect))) { gid++; const k = oddOne(ts); ts.forEach((e, i) => { e.role = "menuItem"; e.group = { id: gid, kind: "menu", i: i + 1, n: ts.length }; if (i === k) e.state = "选中"; }); continue; }
    // 一行一行：同一高度的字是一行（行号、时长这些灰字和主字在同一高度的，也是这一行的格子）
    const bands = [];
    for (const e of ts) { const r = bands.find((q) => Math.abs(cy(q[0].box) - cy(e.box)) <= Math.max(6, e.box.h * 0.6)); if (r) r.push(e); else bands.push([e]); }
    // 整行都是灰字、在最上面、有三格以上：表头
    let head = null;
    const firstMain = bands.findIndex((b) => b.some((e) => e.tone !== "gray"));
    for (let i = firstMain - 1; i >= 0; i--) if (bands[i].length >= 3 && bands[i].every((e) => e.tone === "gray")) { head = bands.splice(i, 1)[0]; break; }
    let rows = bands.filter((b) => b.some((e) => e.tone !== "gray")); const subs = bands.filter((b) => b.every((e) => e.tone === "gray"));
    // 隔得特别远的（列表下面的播放条、状态字）不算这个列表里的一行
    if (rows.length >= 4) { const gaps = rows.slice(1).map((r, i) => cy(r[0].box) - cy(rows[i][0].box)).sort((a, b) => a - b), mg = gaps[Math.floor(gaps.length / 2)]; while (rows.length >= 3 && cy(rows[rows.length - 1][0].box) - cy(rows[rows.length - 2][0].box) > mg * 2.5) rows.pop(); while (rows.length >= 3 && cy(rows[1][0].box) - cy(rows[0][0].box) > mg * 2.5) rows.shift(); }
    if (rows.length < 2) continue;
    gid++;
    if (head) head.forEach((e, i) => { e.role = "head"; e.group = { id: gid, kind: "head", i: i + 1, n: head.length }; });
    rows.forEach((r, i) => r.forEach((e) => { e.role = "row"; e.group = { id: gid, kind: "row", i: i + 1, n: rows.length }; }));
    // 表格：每一格是哪一列（「周杰伦」在「歌手」那一列）——按表头的左边界分列
    if (head) { const hs = [...head].sort((a, b) => a.box.x - b.box.x); for (const r of rows) for (const e of r) { let c = null; for (const h of hs) if (e.box.x >= h.box.x - 12) c = h; if (c && e.box.x - c.box.x < 260) e.col = String(c.label || c.text || ""); } }
    for (const b of subs) for (const e of b) { const r = rows.findIndex((q) => e.box.y > q[0].box.y && e.box.y - q[0].box.y < q[0].box.h * 2.6); if (r >= 0) { e.role = "rowSub"; e.group = { id: gid, kind: "row", i: r + 1, n: rows.length }; } }
    const k = oddOne(rows.map((r) => r[0])); if (k >= 0) rows[k].forEach((e) => { e.state = "选中"; });
    for (const e of [...listIcon].filter((q) => inR(q, R.rect))) { const r = rows.findIndex((q) => Math.abs(cy(q[0].box) - cy(e.box)) <= Math.max(e.box.h, q[0].box.h * 1.6)); if (r >= 0) { e.role = "rowIcon"; e.group = { id: gid, kind: "row", i: r + 1, n: rows.length }; } }
  }
  // 一排一排的图标（列表里每一行的头像、小图标上面已经归到行里了；剩下的才看是不是侧栏、工具栏）
  // 竖着一排图标：侧栏标签（选中的那个颜色不一样）
  // 一排一样大的大块（歌单封面、商品图）：卡片，不是工具栏
  for (const g of lines(vis.filter((e) => !e.role && e.kind !== "text" && Math.min(e.box.w, e.box.h) >= 60), "h", 10, 1.8)) { setGroup(g, "card"); g.forEach((e) => { e.role = "card"; }); }
  for (const g of lines(icons.filter((e) => !e.role), "v", 6, 3.2)) { setGroup(g, "tabV"); const k = oddOne(g, true); g.forEach((e, i) => { e.role = "tabV"; if (i === k) e.state = "选中"; }); }
  // 横着一排图标：工具栏（有一个颜色不一样的：标签）
  //   挨着的两个一样大的小图标（顶上的「前进 / 刷新」、右上的「菜单 / 设置」）也算一排
  for (const g of lines(icons.filter((e) => !e.role && Math.max(e.box.w, e.box.h) <= 48), "h", 5, 3.5, 2)) { const k = g.length >= 3 ? oddOne(g, true) : -1; setGroup(g, k >= 0 ? "tabH" : "tool"); g.forEach((e, i) => { e.role = k >= 0 ? "tabH" : "tool"; if (i === k) e.state = "选中"; }); }
  // 卡片下面的字是这张卡片的名字；按钮上的字是按钮的名字（按钮自己没认出名字的话）
  for (const c of vis.filter((e) => e.role === "card")) { const t = texts.find((e) => !e.role && cx(e.box) >= c.box.x && cx(e.box) <= c.box.x + c.box.w && e.box.y >= c.box.y + c.box.h - 4 && e.box.y - (c.box.y + c.box.h) <= 30); if (t) { t.role = "caption"; t.of = c.id; c.caption = String(t.label || t.text || ""); } }
  for (const b of btns) { const t = texts.find((e) => e.role === "btnText" && inR(e, b.box)); if (t) { t.of = b.id; b.caption = String(t.label || t.text || ""); } }   // 按钮上的字就是它的名字（已经有名字的也记上：是哪行字给的）
  // 竖着一列短字（左边的菜单、设置里的分类）：菜单项，颜色不一样的是选中的
  for (const g of lines(texts.filter((e) => !e.role && String(e.label || e.text || "").length <= 8), "v", 10, 3.2)) { const k = oddOne(g); setGroup(g, "menu"); g.forEach((e, i) => { e.role = "menuItem"; if (i === k) e.state = "选中"; }); }
  // 输入框、里面的提示字
  for (const e of vis) if (e.kind === "input") e.role = "input";
  for (const e of vis) if (e.kind === "text" && e.owner && els.some((q) => q.id === e.owner && q.kind === "input") && e.tone === "gray") e.role = "hint";
  // 按钮：彩色实心的是主按钮
  for (const e of vis) if (!e.role && e.kind === "button") { const f = e.shape && e.shape.ct && e.shape.ct.fill; e.role = f && chroma(f) >= 0.35 ? "primary" : "button"; }
  // 链接：蓝字（不是标题、不在菜单里）
  for (const e of texts) if (!e.role && e.tone === "color" && isBlue(e.ink && e.ink.ink)) e.role = "link";
  // 角标：很小、红的
  for (const e of vis) if (!e.role && Math.max(e.box.w, e.box.h) <= 16 && isRed(colorOf(e))) e.role = "badge";
  // 灰掉：同一组里别的不灰、它灰（字）
  for (const e of texts) if (e.toneNote && e.tone === "gray" && e.role !== "hint" && e.role !== "rowSub" && !e.state) e.state = "灰掉";
  // 颜色：主色（彩色里最多的那一种）、黑字、灰字、彩色
  const bins = new Map();
  for (const e of vis) { const c = colorOf(e); if (!c || chroma(c) < 0.3) continue; const k = c.map((v) => v >> 5).join(","); bins.set(k, (bins.get(k) || []).concat([c])); }
  const top = [...bins.values()].sort((a, b) => b.length - a.length)[0];
  const accent = top && top.length >= 2 ? top[0] : null;
  for (const e of vis) {
    const c = colorOf(e); if (!c) continue;
    e.colorRole = accent && cdist(c, accent) <= 60 ? "主色" : e.kind === "text" ? (e.tone === "gray" ? "灰字" : e.tone === "color" ? "彩色字" : "黑字") : chroma(c) >= 0.3 ? "彩色" : "灰黑";
  }
  // 给模型看的一小段
  let facts = 0;
  for (const e of vis) {
    const t = [];
    if (e.role) { const g = e.group; t.push(e.role === "row" || e.role === "rowSub" || e.role === "rowIcon" ? (g ? `列表第${g.i}行` + (e.role === "rowSub" ? "的小字" : e.role === "rowIcon" ? "的图标" : "") : ROLE_CN[e.role]) : ROLE_CN[e.role] + (g && g.n >= 2 ? `${g.i}/${g.n}` : "")); }
    if (e.col) t.push(e.col + "列");
    if (e.caption && e.caption !== String(e.label || e.text || "")) t.push("「" + e.caption.slice(0, 10) + "」");
    if (e.state && !(e.state === "灰掉" && e.toneNote)) t.push(e.state);   // 已经说了「灰字」就不重复
    if (e.colorRole === "主色" && e.role !== "winCtl") t.push("主色");
    if (t.length) e.roleTag = t.join("·");
    facts += (e.role ? 1 : 0) + (e.group ? 1 : 0) + (e.state ? 1 : 0) + (e.colorRole ? 1 : 0) + (e.col ? 1 : 0) + (e.caption || e.of ? 1 : 0);
  }
  return { accent, groups: gid, facts };
}

module.exports = { annotate, ROLE_CN, colorOf };
