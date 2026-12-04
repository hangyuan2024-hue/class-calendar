// 慧眼 · 听懂「要点哪个」：把老师 / 大模型说的一句话拆成能在屏幕上找的条件（纯规则，没有模型）
//   「播放按钮」            → 字「播放」、种类 按钮
//   「搜索框」              → 字「搜索」、种类 输入框
//   「第二首歌的播放按钮」  → 第 2 行（歌）里的「播放」
//   「第一个搜索结果」      → 搜索结果里的第 1 条（点这一条本身）
//   「搜索框右边的放大镜」  → 先找「搜索框」，再在它右边找「放大镜」（= 搜索图标）
//   「右上角的设置」        → 屏幕 / 窗口右上角那一片里的「设置」
//   「桌面上的网易云音乐」  → 只在桌面图标里找
//   拆出来的条件交给世界模型（sight-world.js 的 resolve）按字、种类、位置关系一起打分
"use strict";
const TXT = require("./sight-text");

const CN = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
function cnNum(s) {
  s = String(s || "");
  if (/^\d+$/.test(s)) return +s;
  if (s === "十") return 10;
  let m = s.match(/^([一二两三四五六七八九])?十([一二三四五六七八九])?$/);
  if (m) return (m[1] ? CN[m[1]] : 1) * 10 + (m[2] ? CN[m[2]] : 0);
  if (s.length === 1 && CN[s] != null) return CN[s];
  return null;
}
const REGION = [
  [/^(左上角|左上方|左上)/, "top-left"], [/^(右上角|右上方|右上)/, "top-right"], [/^(左下角|左下方|左下)/, "bottom-left"], [/^(右下角|右下方|右下)/, "bottom-right"],
  [/^(顶部|顶上|最上面|最上方|上方|上面|顶端|标题栏)/, "top"], [/^(底部|底下|最下面|最下方|下方|下面|底端|状态栏)/, "bottom"],
  [/^(左侧栏|左边栏|侧边栏|导航栏|左侧|左边|最左边)/, "left"], [/^(右侧栏|右边栏|右侧|右边|最右边)/, "right"], [/^(正中间|中间|中央|正中)/, "center"],
];
const REL = [
  [/(右边|右侧|后面|后边|右方)/, "right"], [/(左边|左侧|前面|前边|左方)/, "left"], [/(上面|上方|上边)/, "above"], [/(下面|下方|下边|底下)/, "below"],
  [/(旁边|附近|边上|旁)/, "near"], [/(里面|里边|里|中的|之中|当中|内的|内)/, "in"],
];
// 种类后缀：先长后短
const KIND = [
  [/(搜索框|搜索栏|搜索输入框)$/, "input", "搜索"], [/(地址栏)$/, "input", "地址"], [/(输入框|文本框|编辑框|输入栏|对话框里的输入框)$/, "input", ""],
  [/(下拉框|下拉菜单|下拉列表)$/, "combo", ""], [/(勾选框|复选框|选择框)$/, "check", ""], [/(单选框|单选按钮)$/, "radio", ""],
  [/(按钮|按键|键)$/, "button", ""], [/(小图标|图标|icon)$/i, "icon", ""], [/(选项卡|标签页|标签|tab)$/i, "tab", ""],
  [/(菜单项|菜单里的项)$/, "menu", ""], [/(链接|超链接)$/, "link", ""], [/(开关)$/, "toggle", ""], [/(滑块|进度条)$/, "slider", ""],
  [/(列表项|条目|选项)$/, "item", ""], [/(框)$/, "input", ""],
];
// 「第 N 个 ×」里的 × 是一类东西（不是要找的字）：点这一类里的第 N 个
const GROUP = /^(歌曲?|音乐|视频|结果|搜索结果|文件夹?|文档|图片|照片|选项|条目|项|行|消息|聊天|联系人|好友|群|链接|网页|商品|课程|作业|邮件|笔记|歌单|专辑|评论|节目|章节|标签页?|窗口|按钮|图标|输入框|菜单项?)$/;
const UNIT_GROUP = { 首: "歌", 集: "视频", 封: "邮件", 张: "图片", 篇: "文章" };
const ICONISH = new Set(TXT.SYN.map((g) => g[0]));

function stripKind(t) {
  for (const [re, kind, base] of KIND) {
    if (re.test(t)) { const rest = t.replace(re, "").replace(/的$/, ""); return { target: (rest || base).trim(), kind }; }
  }
  return { target: t, kind: null };
}

function parse(q) {
  const out = { raw: String(q || ""), target: "", kind: null, ordinal: null, group: null, anchor: null, rel: null, region: null, scope: null, quoted: null, iconish: false };
  // 去掉开头的动作词。「点击 / 双击 / 找到」不会和后面的字连成词，直接去掉；
  // 「点 / 按 / 找 / 打开 / 选择」会（点赞、点歌、按钮、打开文件、选择题）：去掉以后另外留一个「原样的说法」，世界模型两种都试、原样的略优先
  const lit = TXT.compact(q).replace(/^(请|帮我|麻烦|你)?(用鼠标)?/, "").trim();
  let s = lit.replace(/^(点击一下|点击|点一下|点下|双击|单击|右键点击|右键|找到|找一下|按一下)(一下)?(那个|这个)?/, "").trim();
  if (s === lit) {
    const m0 = lit.match(/^(点|按|找|选中|选择|打开)(那个|这个)?(.+)$/);
    if (m0 && [...m0[3]].length >= 2) { s = m0[3].trim(); out.literal = stripKind(lit).target; }
  }
  s = s.replace(/^(那个|这个)/, "");
  // 引号里的字：一字不差的那几个字（「“下一步”按钮」）
  const qm = s.match(/[“"「『《]([^”"」』》]{1,40})[”"」』》]/);
  if (qm) { out.quoted = qm[1]; s = s.replace(qm[0], qm[1]); }
  // 范围：桌面 / 任务栏 / 窗口里
  const sm = s.match(/^(桌面|任务栏|托盘|系统托盘)(上|里|中)?的?/);
  if (sm) { out.scope = /桌面/.test(sm[1]) ? "desktop" : "taskbar"; s = s.slice(sm[0].length); }
  s = s.replace(/^(窗口|软件|界面|页面|屏幕|程序)(里|上|中)?的?(?=.)/, "");
  // 区域：开头的「右上角的」「顶部的」
  for (const [re, reg] of REGION) { const m = s.match(re); if (m) { out.region = reg; s = s.slice(m[0].length).replace(/^(那里|这里|那块|位置)?(的|那个|里的|上的)?/, ""); break; } }
  // 位置关系：「A 右边的 B」「A 里的 B」（A、B 都不能是空的）
  out.whole = stripKind(s).target;   // 整句当成一个名字（「我的音乐」本身就是按钮上的字）：世界模型两种理解都试
  for (const [re, rel] of REL) {
    const m = s.match(new RegExp("^(.+?)的?" + re.source + "的?(.+)$"));
    if (!m) continue;
    const a = m[1].trim(), b = m[m.length - 1].trim();
    if ([...a].length >= 2 && b && !/^(的|个)$/.test(b)) { out.anchor = parse(a); out.rel = rel; s = b; break; }
  }
  // 第几个：「第二首歌的播放按钮」「第一个搜索结果」「最后一个」
  let m = s.match(/(第([一二两三四五六七八九十\d]{1,3})|最后一)(个|首|条|行|项|张|篇|位|部|集|页|列|封|处|只)?/);
  if (m) {
    out.ordinal = m[1] === "最后一" ? -1 : cnNum(m[2]);
    const unit = m[3] || "";
    let rest = s.slice(m.index + m[0].length).replace(/^的/, "");
    const before = s.slice(0, m.index).replace(/的$/, "").trim();
    const di = rest.indexOf("的");
    if (di > 0) { out.group = rest.slice(0, di); rest = rest.slice(di + 1); }
    else if (GROUP.test(rest)) { out.group = rest; rest = ""; }
    if (!out.group && UNIT_GROUP[unit]) out.group = UNIT_GROUP[unit];
    if (before && !out.anchor) { out.anchor = parse(before); out.rel = out.rel || "in"; }
    s = rest;
    if (out.group) { const g = stripKind(out.group); if (g.kind && !g.target) { out.kind = g.kind; } }
  }
  // 「歌曲晴天的播放按钮」这种「X 的 Y」：X 当成要找的那一行 / 那一块（锚点），Y 是在它里面找的
  if (!out.anchor && out.ordinal == null) {
    const p = s.lastIndexOf("的");
    if (p > 0 && p < s.length - 1) { const a = s.slice(0, p), b = s.slice(p + 1); if ([...a].length >= 2 && !/^(那个|这个)$/.test(a)) { out.anchor = parse(a); out.rel = "near"; s = b; } }
  }
  const k = stripKind(s.replace(/^(那个|这个)/, "").trim());
  out.target = k.target; out.kind = out.kind || k.kind;
  if (out.quoted && !TXT.norm(out.target)) out.target = out.quoted;
  out.iconish = !!out.target && ICONISH.has(TXT.canon(out.target));
  return out;
}

module.exports = { parse, cnNum };
