// 大脑（core/brain.js）：和语言模型说话的那一块。
//   人脑里管运动的、管看的、管想的是不同的区：这里也一样——
//     眼（sight*.js）看出屏幕上有什么、各是干什么的；手（hand.js、humanize.js）怎么走过去、停一下、按下；
//     小脑（sight-cerebellum.js）照着几步一步一步做、每步自己核对；
//     大脑只做语言模型擅长的：读懂这一屏、想清楚要做哪几步。
//   所以和模型之间说的是一种紧凑的「机器语言」，不是给人读的长句子：
//     · 一屏 = 按窗口里的位置分片、按阅读顺序排的一串「#编号 种类 字 标记」，列表一行、菜单、表头、工具栏各成一组；
//       不给坐标（模型拿坐标没用，还会照着坐标去点、点偏）；位置由本机记着，模型只说编号
//     · 做完一段只回变化（+ 新出现、- 不见了、~ 变了），界面大变才整屏重发
//     · 模型回一小段程序（c #12；t "张三" in #29 enter；w +"张三"），本机一口气做完、每步核对，出了意外才停下回报
//   这里不认任何具体的软件：没有「微信的搜索框在左上角」这种话，只有屏幕上看出来的结构。
"use strict";

const WORLD = require("./sight-world");

// 种类的一个字母（字不写字母）
const KIND = { text: "", item: "", bar: "", doc: "", menubar: "", region: "", button: "b", input: "e", icon: "i", tab: "t", menu: "m", link: "l", check: "c", radio: "o", combo: "d", slider: "s" };
const BAND = { 顶部栏: "top", 左侧栏: "left", 主区域: "main", 右侧栏: "right", 底部栏: "bottom" };
const GROUP = { row: "r", menu: "menu", head: "hdr", tabV: "tabs", tabH: "tabs", tool: "tb", card: "cards" };
const clip = (t, n) => String(t == null ? "" : t).replace(/\s+/g, " ").replace(/, /g, "，").trim().slice(0, n);

// 一个东西：#12e 搜索~ →弹出一小块：意见反馈、锁定
function tok(e, mem) {
  let lab = e.label;
  if (!lab && e.role === "winCtl" && e.group && e.group.n === 3) lab = ["最小化", "最大化", "关闭"][e.group.i - 1];
  if (!lab && e.tip) lab = e.tip;   // 凑近看过（鼠标移上去冒出的提示）
  if (!lab && e.icon && e.icon.cn) lab = (e.icon.sure ? "" : "?") + [e.icon.cn, ...(e.icon.sure ? [] : (e.icon.cands || []).map((c) => c.cn || "").filter((c) => c && c !== e.icon.cn))].slice(0, 2).join("/");
  // 字的角色也用一个字母：T 标题、n 角标（红色小数字）
  const k = e.kind === "text" && e.role === "title" ? "T" : e.role === "badge" ? "n" : KIND[e.kind] != null ? KIND[e.kind] : e.kind;
  let s = "#" + e.id + k + (lab ? " " + clip(lab, 28) : "");
  if (e.value) s += "=" + clip(e.value, 16);
  // 一眼就看得出的：颜色和同一组 / 同一列别的不一样（只在真不一样时才标；什么颜色代表什么，每个软件不一样，看后面「我记得」）
  if (e.toneNote && e.tone === "gray") s += "~"; else if (e.toneNote && e.tone === "color") s += "%" + (e.hue || "彩");
  if (e.role === "hint") s += "…";
  if (e.colorRole === "主色" && e.role !== "winCtl") s += "*";
  if (e.state === "选中") s += "^";
  if (e.state === "灰掉" && !e.toneNote) s += "!";
  if (e.inAd) s += " AD"; else if (e.adClose) s += " ADx";
  const m = mem ? mem(e) : null;
  return { sig: s, text: m ? s + " →" + clip(m, 26) : s };
}

// 一屏：@窗口 / ! 弹窗 / 一片一行（片名后面括号里是能滚 S、能打字 T 的那几块）
function scene(o) {
  const base = o.base, has = o.has || (() => false);
  // 没字、没种类、没认出意思的（一块空的底色）不说：模型拿它没用
  const els = (o.els || []).filter((e) => !(e.kind === "text" && e.owner && has(e.owner)) && (e.label || e.icon || (KIND[e.kind] && KIND[e.kind] !== "")));
  const sigs = new Map(), lines = [];
  const w = o.win || null, ws = w ? (w.max ? " [最大化]" : w.min ? " [最小化]" : ` [${Math.round((w.fw || 0) * 100)}x${Math.round((w.fh || 0) * 100)}%]`) : "";
  lines.push("@" + clip(o.title || "?", 40) + ws + (o.wins && o.wins.length ? " | 还开着: " + o.wins.map((x) => clip(x, 16)).join(", ") : ""));
  const ov = o.overlay || null;
  const live = ov ? els.filter((e) => e.inPanel) : els.filter((e) => !e.blocked);
  if (ov) lines.push(`! 弹窗${ov.say ? ' "' + clip(ov.say, 30) + '"' : ""}（背后点不了${els.filter((e) => e.blocked).length ? "，挡着 " + els.filter((e) => e.blocked).length + " 个" : ""}）`);
  // 能滚、能打字的那几块：标在它所在的那一片后面
  const regs = (o.regions || []).filter((r) => r.id);
  const zone = (b) => WORLD.zoneOf({ box: b }, base);
  // 一组（一个列表的所有行、一个菜单、一排工具……）整组放在它大多数东西所在的那一片，不拆开
  const votes = new Map();
  for (const e of live) { if (!(e.group && GROUP[e.group.kind])) continue; const v = votes.get(e.group.id) || new Map(), z = zone(e.box); v.set(z, (v.get(z) || 0) + 1); votes.set(e.group.id, v); }
  const gzone = new Map([...votes].map(([id, v]) => [id, [...v].sort((a, b) => b[1] - a[1])[0][0]]));
  const byZone = new Map();
  for (const e of live) { const z = ov ? "弹窗里" : e.group && gzone.has(e.group.id) ? gzone.get(e.group.id) : zone(e.box); if (!byZone.has(z)) byZone.set(z, []); byZone.get(z).push(e); }
  const order = ov ? ["弹窗里"] : WORLD.ZONES;
  for (const z of order) {
    const list = (byZone.get(z) || []).slice().sort((a, b) => (a.box.y - b.box.y) || (a.box.x - b.box.x));
    const rz = ov ? [] : regs.filter((r) => zone(r.rect) === z).map((r) => r.id);
    if (!list.length && !rz.length) continue;
    const parts = [], done = new Set();
    for (const e of list) {
      if (done.has(e.id)) continue;
      const g = e.group && GROUP[e.group.kind] ? e.group : null;
      if (!g) { const t = tok(e, o.mem); sigs.set(e.id, t.sig); parts.push(t.text); done.add(e.id); continue; }
      // 一组一起说：列表的一行（同一行的字、小字、图标）；菜单、表头、标签、工具栏、卡片
      const same = (q) => q.group && q.group.id === g.id && q.group.kind === g.kind && (g.kind !== "row" || q.group.i === g.i);   // 表头和各行同一个编号、种类不同
      const mem = list.filter(same).sort((a, b) => (a.box.x - b.box.x) || (a.box.y - b.box.y));
      const ts = mem.map((q) => { const t = tok(q, o.mem); sigs.set(q.id, t.sig); done.add(q.id); return t.text; });
      // 一行的主字颜色和别的行不一样：标在行上（r3~）
      const main = g.kind === "row" ? mem.find((q) => q.kind === "text" && q.toneNote) : null;   // 这一行里颜色和别的行不一样的那段字（多半是歌名、标题）
      const rowMark = main && main.toneNote ? (main.tone === "gray" ? "~" : main.tone === "color" ? "%" + (main.hue || "彩") : "") : "";
      parts.push((g.kind === "row" ? "r" + g.i + rowMark : GROUP[g.kind]) + "[" + ts.join(", ") + "]");
    }
    lines.push((BAND[z] || z) + (rz.length ? "(" + rz.join(",") + ")" : "") + ": " + parts.join(", "));
  }
  return { text: lines.join("\n"), sigs, title: o.title || "", ov: !!ov };
}

// 和上一次报的比：+ 新出现、- 不见了、~ 变了
function delta(prev, cur, curText) {
  const add = [], del = [], chg = [];
  for (const [id, s] of cur.sigs) { if (!prev.sigs.has(id)) add.push(s); else if (prev.sigs.get(id) !== s) chg.push(s); }
  for (const id of prev.sigs.keys()) if (!cur.sigs.has(id)) del.push("#" + id);
  const n = add.length + del.length + chg.length;
  return { n, text: n ? [add.length ? "+ " + add.join(", ") : "", del.length ? "- " + del.join(", ") : "", chg.length ? "~ " + chg.join(", ") : ""].filter(Boolean).join("\n") : "= 没变" };
}

function create() {
  let last = null;
  // 这一屏怎么说：第一次、换了窗口、弹窗出来 / 没了、变得太多 → 整屏；不然只说变化
  function look(o, force) {
    const cur = scene(o);
    let out;
    if (force || !last || last.title !== cur.title || last.ov !== cur.ov) out = { full: true, text: cur.text };
    else {
      const d = delta(last, cur);
      out = d.n > Math.max(8, cur.sigs.size * 0.5) ? { full: true, text: cur.text } : { full: false, text: d.text, n: d.n };
    }
    last = cur;
    return out;
  }
  return { look, reset: () => { last = null; }, title: () => (last ? last.title : null) };
}

// 给模型的规矩：这门「机器语言」怎么读、怎么写
const GRAMMAR = `屏幕（pc_do 的结果）这样读：
  @窗口名 [最大化 / 占屏幕宽x高] | 还开着: 别的窗口；然后一片一行：top / left / main / right / bottom（括号里 S1 是能滚的一块、T1 是能打字的地方）；! 开头是挡着的弹窗
  #12 张三 = 编号 12 的字；编号后的字母：T 标题 b 按钮 e 输入框 i 图标 t 标签 m 菜单项 l 链接 c 勾选 d 下拉 s 滑块 n 角标
  #27i ?文件夹/聊天 = 没写字的图标，按形状猜的（凑近看过的就写着提示的字）
  一眼看得出的：~ 比同一组 / 同一列别的灰  %红 颜色和同一组别的不一样  … 提示字  * 主色  ^ 选中  ! 灰掉  AD 广告里的（别点）  ADx 关广告用的
  →… = 我在这个软件里记得的：点它会怎样、和它一样的（同颜色、同一列）点了怎样
  r1[…] 列表第 1 行（一行里的字、小字、图标）；r3~[…] 这一行的字比别的行灰  hdr[…] 表头  menu[…] 菜单  tabs[…] 标签  tb[…] 工具栏  cards[…] 卡片
  做完一段只回变化：+ 新出现  - 不见了  ~ 变了  = 没变；界面大变才整屏重发
steps 一行一步（或用 ; 隔开）；目标写 #编号（最准，挪了地方也找得到）或一句描述（「第二首歌的播放按钮」），能打字 / 能滚的地方写 T1 / S1：
  o 微信（打开：开着就切过去，不会再开一个）  f 标题（切到这个窗口）
  c #12 点  dc #12 双击  rc #12 右键  z #12 凑近看（鼠标移上去：冒出什么提示、能不能点、能不能打字）
  dr #12 > #30 拖（按住 #12、挪到 #30 松开）  dr #12 > +200,0 按住往右拖 200 像素  #12@0.7 = #12 里从左往右 70% 的地方（进度条、滑块：c #40@0.3、dr #41 > #40@0.8）
  ctrl c #12  shift c #20  ctrl dr #3 > S1（按住 Ctrl / Shift / Alt 再点、再拖：多选、连选、复制着拖）
  t "字" in #29 enter（往那里打字，enter 打完回车；不写 in 就打在现在的光标处）
  k ctrl+a  k down 3x  s down 3 at S1  w +"字" 5s（等它出现）  w -"字"（等它消失）  w 2s
  back（关掉刚点开的）  win max / min / restore / left / right（窗口）
  任何一步后面可以写 => +"字"（做完应该看到它）；本机一步一步做、每步核对，不对就停下，告诉你停在哪一步、屏幕现在什么样`;

module.exports = { create, scene, delta, tok, GRAMMAR, KIND };
