"use strict";
// 论文实验：认界面（node bench/screens.js）：九种情形，老办法（地标集合按个数比，Jaccard ≥ 0.5）和现在的办法（core/exp.js）各认一遍
//   看后一半的观察：同一页有没有被拆成几个、不同页有没有被混成一个
const EXP = require("../core/exp");
const fs = require("fs"), os = require("os"), path = require("path");
const W0 = 1000, H0 = 640, win = { x: 0, y: 0, w: W0, h: H0 };
const A = (label, kind, x, y, w = 0.08, h = 0.04) => ({ label, kind, box: { x: x * W0, y: y * H0, w: w * W0, h: h * H0 } });
const shell4 = [A("搜索框", "input", 0.4, 0.02), A("我的音乐", "text", 0.02, 0.16), A("最近播放", "text", 0.02, 0.23), A("设置", "icon", 0.9, 0.02)];
const shell10 = [A("酷狗音乐", "text", 0.02, 0.025), A("搜索", "input", 0.3, 0.02, 0.28), A("登录", "button", 0.82, 0.025), A("设置", "icon", 0.9, 0.025, 0.03), A("发现音乐", "text", 0.02, 0.125), A("我的音乐", "text", 0.02, 0.19), A("我喜欢", "text", 0.02, 0.25), A("最近播放", "text", 0.02, 0.31), A("上一首", "icon", 0.43, 0.92, 0.03), A("下一首", "icon", 0.52, 0.92, 0.03)];
const home = [A("每日推荐", "text", 0.22, 0.14), A("新歌首发", "text", 0.38, 0.14), A("排行榜", "text", 0.54, 0.14)];
const SONGS = "晴天 稻香 七里香 夜曲 告白气球 简单爱 青花瓷 搁浅 等你下课 说好不哭 枫 兰亭序 发如雪 东风破 菊花台 彩虹 听妈妈的话 不能说的秘密 双截棍 龙卷风 安静 半岛铁盒".split(" ");
const res = (i) => [A("播放全部", "button", 0.22, 0.17), ...[0, 1, 2, 3, 4, 5].map((j) => A(SONGS[(i * 5 + j) % SONGS.length], "text", 0.22, 0.25 + j * 0.056, 0.16))];
const liked = (i) => [A("我喜欢的音乐", "text", 0.22, 0.14, 0.16), ...[0, 1, 2, 3].map((j) => A(SONGS[(i * 2 + j + 7) % SONGS.length], "text", 0.22, 0.25 + j * 0.056, 0.16))];
const settings = [A("设置", "text", 0.02, 0.09), A("通用", "tab", 0.02, 0.16), A("下载", "tab", 0.02, 0.22), A("关于", "tab", 0.02, 0.28)];
const dialog = [A("确定", "button", 0.45, 0.55), A("取消", "button", 0.56, 0.55), A("提示", "text", 0.45, 0.42)];
const NAMES = "张三 李四 王五 赵六 钱七 孙八 周九 吴十 郑一 冯二".split(" ");
const wx = [A("微信", "text", 0.0, 0.02), A("搜索", "input", 0.06, 0.03, 0.2), A("聊天", "icon", 0.0, 0.12, 0.04), A("通讯录", "icon", 0.0, 0.2, 0.04)];
const chat = (i) => [...wx, ...[0, 1, 2, 3, 4].map((j) => A(NAMES[(i + j) % NAMES.length], "text", 0.1, 0.12 + j * 0.08)), A("发送", "button", 0.9, 0.9)];
const cases = [
  ["一页里只有歌名在变", Array.from({ length: 14 }, (_, i) => ["主页", [...shell4, A(SONGS[i], "text", 0.3, 0.33, 0.16)]])],
  ["外壳很多的两页", Array.from({ length: 12 }, (_, i) => (i % 2 ? ["结果", [...shell10, ...res(0)]] : ["主页", [...shell10, ...home]]))],
  ["结果页每次的歌都不一样", Array.from({ length: 16 }, (_, i) => (i % 2 ? ["结果", [...shell10, ...res(i)]] : ["主页", [...shell10, ...home]]))],
  ["主页 / 结果 / 设置", Array.from({ length: 18 }, (_, i) => [["主页", [...shell10, ...home]], ["结果", [...shell10, ...res(i)]], ["设置", settings]][i % 3])],
  ["刚开始：第一眼主页、第二眼结果页", Array.from({ length: 6 }, (_, i) => (i % 2 ? ["结果", [...shell10, ...res(i)]] : ["主页", [...shell10, ...home]]))],
  ["弹出对话框", Array.from({ length: 12 }, (_, i) => (i % 3 === 2 ? ["弹框", [...shell10, ...home, ...dialog]] : ["主页", [...shell10, ...home]]))],
  ["两页都是歌单", Array.from({ length: 16 }, (_, i) => (i % 2 ? ["结果", [...shell10, ...res(i)]] : ["我喜欢", [...shell10, ...liked(i)]]))],
  ["微信换了聊天对象", Array.from({ length: 12 }, (_, i) => ["聊天", chat(i)])],
  ["四页轮着", Array.from({ length: 24 }, (_, i) => [["主页", [...shell10, ...home]], ["结果", [...shell10, ...res(i)]], ["我喜欢", [...shell10, ...liked(i)]], ["设置", settings]][i % 4])],
];
// 老办法：地标集合，按个数比（Jaccard），≥ 0.5 算同一个；认上了就往这一眼收（留下这一眼有的，再留最多 6 个这一眼没有的）
function oldWay() {
  const X = EXP.create({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "old-")) }), scr = []; let seq = 0;
  const anchorish = (e) => e.label && (["button", "input", "tab", "menu", "icon", "check", "link"].includes(e.kind) || (e.kind === "text" && e.label.length <= 6 && !/\d/.test(e.label)));
  return (els) => {
    const keys = new Set(els.filter(anchorish).map((e) => X.keyOf(e, X.relOf(e, win))));
    let best = null, bj = 0;
    for (const s of scr) { const a = new Set(s.anchors); let i = 0; for (const k of keys) if (a.has(k)) i++; const j = i / (keys.size + a.size - i); if (j > bj) { bj = j; best = s; } }
    if (!best || bj < 0.5) { best = { id: "s" + ++seq, anchors: [...keys] }; scr.push(best); return best.id; }
    const both = best.anchors.filter((k) => keys.has(k)), extra = [...keys].filter((k) => !best.anchors.includes(k));
    best.anchors = [...both, ...best.anchors.filter((k) => !keys.has(k)).slice(0, 6), ...extra];
    return best.id;
  };
}
function newWay() { const X = EXP.create({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "new-")) }); return (els) => X.observe({ app: "KuGou", win, els }); }
function judge(seq, see) {
  const ids = seq.map(([tag, els]) => [tag, see(els)]), half = ids.slice(Math.floor(ids.length / 2));
  const by = {}; for (const [t, id] of half) (by[t] = by[t] || new Set()).add(id);
  const split = Object.values(by).filter((s) => s.size > 1).length, firsts = Object.values(by).map((s) => [...s][0]);
  const merged = firsts.length - new Set(firsts).size;
  return { ok: !split && !merged, split, merged, screens: new Set(ids.map((x) => x[1])).size, pages: Object.keys(by).length };
}
const rows = cases.map(([name, seq]) => ({ name, old: judge(seq, oldWay()), now: judge(seq, newWay()) }));
console.log("情形\t页数\t老办法\t现在的办法");
const fmt = (r) => (r.ok ? "对" : (r.split ? `拆开了 ${r.split} 页` : "") + (r.merged ? `混了 ${r.merged + 1} 页` : ""));
for (const r of rows) console.log([r.name, r.now.pages, fmt(r.old), fmt(r.now)].join("\t"));
console.log(`\n认对的情形：老办法 ${rows.filter((r) => r.old.ok).length}/9，现在 ${rows.filter((r) => r.now.ok).length}/9`);
fs.writeFileSync(path.join(__dirname, "screens.json"), JSON.stringify(rows, null, 1));
