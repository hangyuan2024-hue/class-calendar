// 慧眼 · 文字比对：屏幕上读到的字（Windows OCR / UI Automation 的名字 / 图标词典的叫法）和老师说的「要点什么」对不对得上
//   · OCR 读中文常见的毛病：字和字之间插空格（「播 放 全 部」）、全角半角混着、形近字认错（己/已、未/末、0/O、1/l）
//   · 叫法不一样：「放大镜」就是「搜索」，「×」就是「关闭」，「▶」就是「播放」——同义词表
//   全部纯 JS、没有模型，几微秒一次，可以对屏幕上几百个字块挨个比
"use strict";

const CJK = /[\u3000-\u303f\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/;   // 中日韩字 + 全角标点（「、」「：」挨着字时不加空格）
// 全角 → 半角（数字、字母、常见标点）
function half(s) {
  let o = "";
  for (const ch of String(s || "")) {
    const c = ch.codePointAt(0);
    if (c === 0x3000) o += " ";
    else if (c >= 0xff01 && c <= 0xff5e) o += String.fromCodePoint(c - 0xfee0);
    else o += ch;
  }
  return o;
}
// OCR 把中文一个字一个字分开：去掉夹在两个中文字之间的空格（英文单词之间的空格保留）
function compact(s) {
  return half(s).replace(/\s+/g, " ").replace(/([\u3000-\u303f\u3400-\u9fff\uf900-\ufaff\uff00-\uffef])\s+(?=[\u3000-\u303f\u3400-\u9fff\uf900-\ufaff\uff00-\uffef])/g, "$1").trim();
}
// 比对用的样子：小写、去空格和标点（保留中文、字母、数字和几个当图标用的符号）
function norm(s) {
  return compact(s).toLowerCase().replace(/[\s​"“”'‘’「」【】《》()（）\[\]{}<>:：;；,，。.、!！?？·•…~～_\-—|/\\]/g, "");
}

// 形近字 / 形近符号：OCR 最常认混的几组，比对时算「差一半」
const CONFUSE = [
  "0oO〇", "1lI|丨", "5sS", "8B", "2zZ", "6b", "9gq", "uv", "rn", "己已巳", "未末", "人入", "天夫", "土士", "日曰", "刀力", "干千于", "大太犬", "王玉", "戊戌戍",
  "设没", "拔拨", "侯候", "折拆", "冶治", "锡赐", "汩汨", "辨辩辫", "壁璧", "籍藉", "暑署", "既即",
  "置罝", "载栽", "账帐", "须需", "历厉", "贝见", "兑党", "间问", "向问", "目自", "末未", "复夏", "铃钤", "录绿", "索素", "赞替", "歌哥", "单毕",
];
const CMAP = new Map();
CONFUSE.forEach((g, gi) => { for (const ch of g) CMAP.set(ch, gi); });
const near = (a, b) => a === b || (CMAP.has(a) && CMAP.get(a) === CMAP.get(b));

// 编辑距离（形近字替换只算 0.5）
function dist(a, b) {
  const A = [...a], B = [...b], n = A.length, m = B.length;
  if (!n) return m; if (!m) return n;
  let prev = new Float64Array(m + 1), cur = new Float64Array(m + 1);
  for (let j = 0; j <= m; j++) prev[j] = j;
  for (let i = 1; i <= n; i++) {
    cur[0] = i;
    for (let j = 1; j <= m; j++) {
      const sub = A[i - 1] === B[j - 1] ? 0 : near(A[i - 1], B[j - 1]) ? 0.5 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + sub);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[m];
}

// 同义词：一组里的叫法算同一个东西（左边是「标准名」，图标词典也按它存）
const SYN = [
  ["搜索", "查找", "放大镜", "search", "find", "🔍", "⌕"],
  ["关闭", "×", "✕", "✖", "x", "close", "叉", "叉号"],
  ["播放", "▶", "►", "play", "开始播放"],
  ["暂停", "⏸", "pause", "‖"],
  ["下一首", "下一曲", "⏭", "next", "下一个"],
  ["上一首", "上一曲", "⏮", "prev", "previous", "上一个"],
  ["设置", "齿轮", "⚙", "settings", "选项", "偏好设置"],
  ["返回", "后退", "←", "back", "‹", "<"],
  ["前进", "→", "forward", "›"],
  ["发送", "send", "发 送"],
  ["确定", "确认", "ok", "好的", "好", "是"],
  ["取消", "cancel", "否", "不"],
  ["最小化", "—", "minimize", "─"],
  ["最大化", "□", "maximize", "还原"],
  ["更多", "…", "...", "⋯", "☰", "≡", "菜单", "more", "menu"],
  ["刷新", "↻", "⟳", "refresh", "reload", "重新加载"],
  ["下载", "⬇", "download"],
  ["上传", "⬆", "upload"],
  ["收藏", "喜欢", "❤", "♡", "♥", "favorite", "like", "红心"],
  ["分享", "share", "转发"],
  ["主页", "首页", "home", "⌂"],
  ["登录", "登陆", "login", "sign in"],
  ["删除", "🗑", "垃圾桶", "delete", "移除"],
  ["编辑", "✎", "✏", "edit", "修改", "铅笔"],
  ["添加", "+", "＋", "新建", "add", "new", "加号"],
  ["音量", "🔊", "🔈", "volume", "喇叭", "声音"],
  ["全屏", "⛶", "fullscreen"],
  ["评论", "💬", "comment", "留言"],
];
const SYNMAP = new Map();
SYN.forEach((g) => { for (const w of g) SYNMAP.set(norm(w) || w.toLowerCase(), g[0]); });
// 「放大镜」→「搜索」；没有同义词就原样
const canon = (s) => { const n = norm(s) || String(s || "").toLowerCase(); return SYNMAP.get(n) || n; };

// 两段字像不像：0～1
//   1    一模一样（去掉空格标点、全角半角之后）
//   0.92 要找的是读到的开头 / 同义词
//   0.85 要找的整段在读到的里面（「播放」在「播放全部」里：越短越接近 0.85，太长的段落降分）
//   0.7  读到的整段在要找的里面（「搜索」在「搜索框」里，至少两个字）
//   其余 按编辑距离（形近字算半个错）
function sim(want, got) {
  const w = norm(want), g = norm(got);
  if (w && g && w === g) return 1;
  const cw = canon(want), cg = canon(got);              // 「×」「▶」这种去掉标点就没了的符号，按同义词比
  if (cw && cg && cw === cg) return 0.92;
  if (!w || !g) return 0;
  if (g.startsWith(w)) return 0.92 - Math.min(0.1, (g.length - w.length) * 0.01);
  if (g.includes(w)) return Math.max(0.6, 0.85 - Math.max(0, g.length - w.length - 4) * 0.02);
  if (w.includes(g) && [...g].length >= 2) return 0.55 + 0.15 * ([...g].length / [...w].length);
  if ([...w].length === [...g].length) {                // 只差形近字（OCR 把「置」认成「罝」）：基本就是它
    const A = [...w], B = [...g]; let k = 0, ok = true;
    for (let i = 0; i < A.length && ok; i++) if (A[i] !== B[i]) { if (near(A[i], B[i])) k++; else ok = false; }
    if (ok && k && k <= Math.max(1, Math.floor(A.length / 3))) return 0.9 - 0.04 * (k - 1);
  }
  const L = Math.max([...w].length, [...g].length);
  const d = dist(w, g), r = 1 - d / L;
  if (L <= 2) return r >= 0.75 ? r * 0.9 : 0;          // 一两个字：错一个就不是了（形近字除外）
  return r >= 0.6 ? r * 0.9 : 0;
}
// 一段文字里有没有要找的字（OCR 结果整段比）：容忍空格和一两个形近字
function contains(hay, needle) {
  const h = norm(hay), n = norm(needle);
  if (!n) return false;
  if (h.includes(n)) return true;
  const N = [...n].length; if (N < 3) return false;
  const H = [...h];
  for (let i = 0; i + N <= H.length; i++) if (dist(H.slice(i, i + N).join(""), n) <= Math.max(1, Math.floor(N * 0.2)) * 0.5 + 0.01) return true;
  return false;
}

module.exports = { half, compact, norm, dist, sim, contains, canon, SYN, CJK };
