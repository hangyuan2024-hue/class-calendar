// 捞小智 · 经验库：用软件的时候边做边学（不另外「探索」一遍，就在替老师做事的过程中学）
//
//   每个软件一本经验本（存在「慧眼记忆/经验/软件名.json」）：
//     · 东西：界面上做成过事的东西——名字、种类、角色、在窗口里的相对位置、图标长相签名
//     · 界面：靠「地标」认——界面上那些固定的字和按钮（会变的内容不算），和以前见过的地标集合比相像程度（不靠截图）
//     · 路线：在哪个界面点了什么、到了哪个界面、画面多久稳下来
//     · 脾气：这个软件的列表要双击才打开、点完要等多久……
//
//   每条经验都带证据，合成一个可信度：
//     亲眼看到成功 / 失败分量最重；大模型说的只算一点点（它常常猜错）；老师点的「对 / 不对」分量最大；
//     别的电脑分享来的打个折；旧证据慢慢变淡（软件会改版）。
//     所以不完全听大模型的——大模型要点的东西，要是在这个界面以前点了好几次都没反应，就提醒它、换别的。
//
//   融会贯通（同类软件之间迁移）：
//     每个东西标上「角色」（搜索框、播放、发送……），软件归到大类（听歌、聊天、办公、浏览器……）。
//     新软件第一次用：按同类软件里这个角色通常在哪、什么种类去挑；「列表项要双击」这种脾气也带过去——
//     只当参考，做成了才记成这个软件自己的经验。
//
//   预测下一屏（见 predict()）：点一个东西以前，先按经验猜「点了会怎样」——没反应 / 只是这里变 / 别处变（比如播放条换歌）/
//     换了一页 / 弹出个框挡住（背后变暗）/ 把框关掉。一个东西点过的按它自己算；没点过的按「长得像的一类」算
//     （种类 + 颜色：灰字 / 彩色字 / 正常 + 第几列 + 在窗口哪一带）——点过两首灰色的歌都弹「暂无音源」，第三首灰的不用再点就知道。
//     弹出来的框最后只能关掉（点 ×、取消、按 Esc）、回到原来的界面：这一下就是「走了冤枉路」，记在打开它的那个东西和那一类头上；
//     猜得准的「冤枉路」点之前先拦一下（大模型确定要点可以 force）。点完再和猜的比：一样就放心往下走，不一样就记下来、看仔细。
//   看老师做（见 demo()）：老师打断我、自己动手的时候，老师每点一下，点之前在哪个界面、点了什么、点完到了哪个界面都记下来
//     （老师的证据分量最大）；整串记成一条「路线」，下次在同一个界面就提醒「上次老师在这里是这么做的」。
//
//   每个按钮后面是什么（见 reveal()）：每点一下，记下点完新冒出来的东西（界面上的短字、按钮名）和点了几次——
//     「点 ≡ → 冒出 设置 / 意见反馈 / 锁定（3/3 次）」。没按记忆冒出来就记一笔失败，下次就不那么信。
//   按记忆规划（见 plan()）：要找的东西屏幕上没有，从它倒着找「点什么会冒出它」，一直找到现在屏幕上就有的东西，
//     得到一条路（点「张三」→ 点「表情」），每一步都有「几次里几次」的依据；pc.js 照着走、每步核对，没冒出来就换一条。
//   软件的逻辑（见 logic()）：从这些记录里说成人话——「表情、发送 要先点会话列表里的一项才出现」。
//   换了窗口大小：东西的编号是「名字@格子」，窗口一变宽格子会挪；名字一样、种类一样、只挪了一两格的认作同一个（见 canonKey）。
//
//   能分享的只有软件的「结构」：东西的角色和位置、界面地标、路线、脾气；不含屏幕上的内容（歌名、聊天、文件名）、
//     不含打的字、不含截图（见 share()）。
"use strict";
const fs = require("fs");
const path = require("path");
const TXT = require("./sight-text");

// ---------- 角色：不同软件里干同一件事的东西 ----------
const ROLES = [
  ["search", /^(搜索|搜一搜|查找|search)/i], ["play", /^(播放|play|▶)$/i], ["pause", /^(暂停|pause)$/i],
  ["next", /^(下一首|下一曲|下一个|next)$/i], ["prev", /^(上一首|上一曲|上一个|prev)/i], ["playall", /^(播放全部|全部播放)$/],
  ["send", /^(发送|send)$/i], ["attach", /^(文件|附件|发送文件|attach)$/i], ["emoji", /^(表情)$/],
  ["new", /^(新建|new)$/i], ["save", /^(保存|save)$/i], ["open", /^(打开|open)$/i], ["close", /^(关闭|×|close)$/i],
  ["settings", /^(设置|选项|settings)$/i], ["back", /^(返回|后退|back)$/i], ["ok", /^(确定|确认|好的|ok)$/i], ["cancel", /^(取消|cancel)$/i],
  ["login", /^(登录|login)$/i], ["home", /^(首页|主页|发现音乐|home)$/i], ["mine", /^(我的|我的音乐)$/], ["like", /^(喜欢|我喜欢|收藏)$/],
  ["download", /^(下载|本地与下载)$/], ["recent", /^(最近播放|最近)$/], ["nowplaying", /^正在播放/],
];
function roleOf(name, kind) {
  const n = TXT.norm(name || "").replace(/(按钮|图标|框)$/, "");
  for (const [r, re] of ROLES) if (re.test(n)) return r;
  if (kind === "input" && /搜/.test(name || "")) return "search";
  return "";
}
// 大类：按软件名 + 见过的角色猜
const CATS = [["music", /kugou|kgmusic|qqmusic|cloudmusic|kwmusic|spotify|酷狗|网易云|qq音乐|酷我|音乐/i], ["chat", /weixin|wechat|^qq$|dingtalk|feishu|lark|微信|钉钉|飞书/i],
  ["office", /winword|excel|powerpnt|wps|word|ppt|文档|表格/i], ["browser", /chrome|msedge|firefox|360se|qqbrowser|浏览器/i], ["files", /explorer|资源管理器/i]];
function catOf(app, roles = []) {
  for (const [c, re] of CATS) if (re.test(app || "")) return c;
  const has = (r) => roles.includes(r);
  if (has("play") || has("next") || has("nowplaying")) return "music";
  if (has("send") && has("attach")) return "chat";
  return "other";
}

// ---------- 证据 → 可信度 ----------
//   一个 Beta 分布：成功和失败各自按来源加权（亲眼 1、大模型 0.35、老师 3 / 5、别的电脑 0.5 / 0.7），整体按 45 天半衰期变淡
const W = { ok: 1, fail: 1.4, llm: 0.35, user: 3, no: 5, shOk: 0.5, shFail: 0.7 };
const HALF = 45 * 86400e3;
function belief(ev = {}, at, now) {
  const d = at ? Math.pow(0.5, Math.max(0, now - at) / HALF) : 1;
  const a = 1 + d * (W.ok * (ev.ok || 0) + W.llm * (ev.llm || 0) + W.user * (ev.user || 0) + W.shOk * (ev.shOk || 0));
  const b = 1 + d * (W.fail * (ev.fail || 0) + W.no * (ev.no || 0) + W.shFail * (ev.shFail || 0));
  return { p: a / (a + b), n: a + b - 2 };
}

const KINDCN = { text: "列表里的字", item: "列表项", icon: "图标", button: "按钮", input: "输入框", tab: "标签页", menu: "菜单", link: "链接", check: "勾选框" };
const kcn = (k) => KINDCN[k] || k;
const UI_KINDS = new Set(["button", "tab", "menu", "icon", "input", "link", "check", "radio", "combo", "slider"]);
const G = 8;   // 位置格子：窗口分成 8×8，同名的东西按格子分开
const clamp01 = (v) => Math.max(0, Math.min(1, v));

function create(o = {}) {
  const now = o.now || (() => Date.now());
  const log = o.log || (() => {});
  const dir = typeof o.dir === "function" ? o.dir : () => o.dir || null;
  const books = new Map();   // 软件名（小写）→ 经验本
  const dirty = new Set(); let saveT = null;
  const stat = { picks: 0, vetoes: 0, outcomes: 0, transfers: 0, dbl: 0 };

  let LANGI = null; const LANG_ICON = () => (LANGI || (LANGI = require("./ui-lang").ICON));
  const fileOf = (app) => { const d = dir(); return d ? path.join(d, String(app).toLowerCase().replace(/[^\w一-龥.-]/g, "_").slice(0, 60) + ".json") : null; };
  function book(app) {
    const k = String(app || "").toLowerCase(); if (!k) return null;
    if (books.has(k)) return books.get(k);
    let b = null;
    try { const f = fileOf(k); if (f && fs.existsSync(f)) b = JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { b = null; }
    if (!b || typeof b !== "object" || !b.els) b = { app: String(app), cat: "", v: 1, n: 0, created: now(), at: now(), els: {}, scr: {}, edges: {}, quirks: { dbl: {} }, seq: 0 };
    if (!b.cls) b.cls = {};          // 长得像的一类东西点了会怎样（预测用）
    if (!b.routes) b.routes = [];    // 老师示范过的路线
    if (!b.st) b.st = {};            // 软件的结构：哪块能滚、哪块能打字（凭什么知道的、用成过几次）
    if (!b.snd) b.snd = {};          // 这个软件的提示音（指纹）：听到以后屏幕上出了什么
    if (!b.ico) b.ico = {};          // 这个软件的图标：形状码 → 意思（形状像、悬停提示、读控件的名字、点了以后对不对、老师说的）
    if (!b.lang) b.lang = {};        // 电脑的潜在语言（ui-lang.js）每条规矩在这个软件里验证了几次、对了几次
    // f7caab1 那一版留下的、已经不用的：「为了找什么点它没用」（推断错了）、没名字的图标按「?种类~形状@格子」记的（现在叫 ico:形状码）。读进来就丢掉，下次存盘就没了
    for (const [k, E] of Object.entries(b.els)) { if (/^\?[^@]*~/.test(k)) delete b.els[k]; else delete E.goal; }
    for (const k of Object.keys(b.cls)) if (/^[^|]*\|(gray|color)\|/.test(k)) delete b.cls[k];   // 以前按「本身是灰的」分类（整列都灰的行号也算进去，预测串了）：丢掉，按「比旁边灰」重新记
    books.set(k, b);
    return b;
  }
  // 硬盘上所有经验本（迁移、经验地图用）
  function all() {
    const d = dir();
    if (d) { try { for (const f of fs.readdirSync(d)) if (f.endsWith(".json")) book(f.slice(0, -5)); } catch (e) {} }
    const has = (o) => !!o && Object.keys(o).length > 0;   // 只学到结构、声音、图标、规矩的软件也算
    return [...books.values()].filter((b) => has(b.els) || has(b.scr) || has(b.ico) || has(b.st) || has(b.snd) || has(b.lang));
  }
  function touch(b) { b.at = now(); dirty.add(b.app.toLowerCase()); clearTimeout(saveT); saveT = setTimeout(flush, 1500); if (saveT.unref) saveT.unref(); }
  function flush() {
    clearTimeout(saveT); saveT = null;
    for (const k of dirty) { const b = books.get(k), f = fileOf(k); if (!b || !f) continue; try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(b)); } catch (e) {} }
    dirty.clear();
  }

  // ---------- 一个东西在经验本里叫什么 ----------
  const relOf = (el, win) => {
    if (!el || !el.box || !win || !(win.w > 0) || !(win.h > 0)) return null;
    const b = el.box;
    return { x: clamp01((b.x - win.x) / win.w), y: clamp01((b.y - win.y) / win.h), w: clamp01(b.w / win.w), h: clamp01(b.h / win.h) };
  };
  const qkey = (E) => E.kind + "@" + (E.rel ? Math.min(G - 1, Math.floor((E.rel.x + E.rel.w / 2) * G)) : "?");
  const cell = (rel) => (rel ? `${Math.min(G - 1, Math.floor((rel.x + rel.w / 2) * G))},${Math.min(G - 1, Math.floor((rel.y + rel.h / 2) * G))}` : "?");
  const rawOf = (el) => String((el && (el.label || el.name || el.lex)) || "").replace(/\s+/g, " ").trim().slice(0, 16);
  //   没名字的图标按形状叫「ico:形状码」（和「点了以后冒出来什么」里记的一样）：能按记忆走到它、两个没名字的图标不混在一起
  const nameOf = (el) => { const n = TXT.norm((el && (el.label || el.name || el.lex)) || "").slice(0, 24); if (n) return n; return el && el.kind && el.kind !== "text" && el.shape && el.shape.key ? "ico:" + el.shape.key : ""; };
  //   没名字的图标带上形状码（同一块地方的两个图标——最小化和「⋯」——不混成一个）
  const keyOf = (el, rel) => { const n = nameOf(el); return (n || "?" + ((el && el.kind) || "")) + "@" + cell(rel); };
  // 窗口换了大小、比例：靠左的东西相对位置会变，格子挪一两格。名字一样、都是控件（或都是字）、只挪了两格以内的，认作已经认识的那个
  //   taken：这一眼里已经用掉的编号（同一眼里两个同名的不合成一个）
  const cellXY = (k) => { const m = /@(\d),(\d)$/.exec(k); return m ? [+m[1], +m[2]] : null; };
  function knownKeys(b) {
    const m = new Map(), add = (k, kind) => { const nm = k.split("@")[0]; if (!nm || nm.startsWith("?")) return; if (!m.has(nm)) m.set(nm, new Map()); if (!m.get(nm).has(k)) m.get(nm).set(k, kind); };
    for (const E of Object.values(b.els)) add(E.key, E.kind);
    for (const [k, v] of Object.entries(b.seen || {})) add(k, v.kind);
    for (const sc of Object.values(b.scr)) for (const [k, kind] of Object.entries(sc.kind || {})) add(k, kind);
    return m;
  }
  //   只在窗口大小和记这本经验时不一样（差 5% 以上）才这么认；一样大的时候照原来的编号（不把本来不同的东西并在一起）
  const resized = (b, win) => !!(b && win && b.win0 && (Math.abs(win.w / b.win0.w - 1) > 0.05 || Math.abs(win.h / b.win0.h - 1) > 0.05));
  function canonKey(b, el, rel, taken, idx, win) {
    const k = keyOf(el, rel), nm = k.split("@")[0];
    if (!resized(b, win)) return k;
    if (!b || !rel || !nm || nm.startsWith("?") || b.els[k] || (b.seen && b.seen[k])) return k;
    const cands = (idx || knownKeys(b)).get(nm); if (!cands) return k;
    if (cands.has(k)) return k;
    const c = cellXY(k), ui = isUi((el && el.kind) || "text");
    let best = null, bd = 9;
    for (const [k2, kind2] of cands) { if (taken && taken.has(k2)) continue; if (isUi(kind2 || "text") !== ui) continue; const c2 = cellXY(k2); if (!c2) continue; const d = Math.abs(c2[0] - c[0]) + Math.abs(c2[1] - c[1]); if (d <= 2 && d < bd) { bd = d; best = k2; } }
    return best || k;
  }
  // 长得像的一类（融会贯通用）：种类 + 颜色（灰字 / 彩色字 / 正常）+ 第几列 + 在窗口哪一带（上 / 中 / 下）
  //   第几列：一行字按左边对齐算（歌名有长有短，按中间算会落到不同的列）；按钮、图标按中间
  const clsOf = (el, rel) => {
    const band = rel ? (rel.y + rel.h / 2 < 0.15 ? "t" : rel.y + rel.h / 2 > 0.85 ? "b" : "m") : "?";
    const kind = (el && el.kind) || "?", cx = rel ? (kind === "text" ? rel.x + Math.min(rel.w, 0.02) / 2 : rel.x + rel.w / 2) : 0;
    // 颜色只算「和同一列 / 同一组别的不一样」的（dim 比旁边灰、hue 颜色和旁边不同）：整列都灰的（行号）和别的行一样，不算一类
    const tone = el && el.toneNote ? (el.tone === "gray" ? "dim" : el.tone === "color" ? "hue" : "-") : "-";
    return `${kind}|${tone}|${rel ? Math.min(G - 1, Math.floor(cx * G)) : "?"}|${band}`;
  };
  const TONECN = { dim: "比旁边灰的", hue: "颜色和旁边不一样的", "-": "" };
  const clsCn = (ck) => { const [k, t, c, band] = String(ck).split("|"); return `${TONECN[t] || ""}${kcn(k)}（${band === "t" ? "顶上" : band === "b" ? "底下" : ""}第 ${(+c || 0) + 1} 列）`; };
  // 地标：会跟着内容变的字（歌名、聊天、数字）不算
  const anchorish = (el) => { const n = nameOf(el); if (!n || n.length > 8 || /\d/.test(n)) return false; return UI_KINDS.has(el.kind) || (el.kind === "text" && n.length <= 6); };

  // ---------- 看一眼：现在在哪个界面（地标集合和见过的比） ----------
  const cur = new Map();   // 软件 → { scr, pending: [{from, key, at}] }
  // 认界面像人一样看（test/exp.test.js 里有九种情形，参数是在那九种上都对的）：
  //   · 外壳分量小：侧边栏、标题栏、播放条每一页都在，两页的地标大半是重合的，按个数比会把不同的页认成同一个。
  //     已经认出两个以上的界面后，几个界面都有的地标就是外壳（都有 → 只算 0.2）；还没认出来时按位置猜（窗口边上一圈只算 0.3）
  //   · 界面里的地标按「常在」的程度算：每次都在的算满，换来换去的（歌名、联系人）算得很少，见得太少的慢慢丢掉
  //   · 这一眼新冒出来的地标：字出现在这个界面「常放字的格子」里 = 原位换了内容（歌单换了一批歌），只算 0.2；
  //     出现在空地方、或者是按钮 = 新结构，算 0.9；新冒出两个以上的按钮（弹框、新面板）算换了状态
  const SHELL_N = 6, EDGE = 0.3, LAM_LO = 0.2, LAM_HI = 0.9, TEXT_W = 0.75, PRUNE = 0.3, SAME = 0.5;
  const isUi = (kind) => UI_KINDS.has(kind);
  const cellOfKey = (k) => { const m = /@(\d),(\d)$/.exec(k); return m ? [+m[1], +m[2]] : null; };
  const edgeKey = (k) => { const c = cellOfKey(k); return !!c && (c[0] === 0 || c[1] === 0 || c[1] === G - 1); };
  function scrOf(s) {   // 老版本的界面（只有 anchors）补上计数
    if (!s.cnt) { s.cnt = {}; for (const k of s.anchors || []) s.cnt[k] = Math.max(1, s.n || 1); }
    if (!s.kind) s.kind = {};
    if (!s.slot) s.slot = {};
    return s;
  }
  // 每个地标「在几成界面里都有」一次算好记下（以前每问一个地标就把所有界面过一遍：
  //   经验地图自查「这两个界面很像」两两比，235 个界面 × 两两 × 每个地标再过一遍全部界面，主线程卡几十秒，窗口「未响应」）。
  //   又看了一眼（obs 变了）、界面多了，或者过了 5 秒，才重算；不存盘（不可枚举）
  function shellTable(b) {
    const c = b._shellT, obs = b.obs || 0;
    // 命中时只比一个数（每 1024 次再看一眼过没过 5 秒：别的电脑分享来的界面不涨 obs）
    if (c && c.obs === obs && ((++c.hits & 1023) || now() - c.at < 5000)) return c;
    const big = Object.values(b.scr).filter((s) => s.n >= 2), on = big.length >= 2 && obs >= SHELL_N, many = new Map();
    if (on) for (const s of big) { const cnt = scrOf(s).cnt; for (const k in cnt) if ((cnt[k] || 0) / s.n >= 0.5) many.set(k, (many.get(k) || 0) + 1); }
    const T = { at: now(), obs, hits: 0, on, big: big.length, many, w: new Map() };
    Object.defineProperty(b, "_shellT", { value: T, writable: true, configurable: true, enumerable: false });
    return T;
  }
  function shellW(b, k) {
    const T = shellTable(b);
    if (!T.on) return edgeKey(k) ? EDGE : 1;
    let v = T.w.get(k);
    if (v === undefined) { const fr = (T.many.get(k) || 0) / T.big; v = 1 - 0.8 * Math.max(0, (fr - 0.5) / 0.5); T.w.set(k, v); }
    return v;
  }
  // 这一眼（obs：key → kind）像不像界面 s：0 ~ 1
  function likeScr(b, obs, s) {
    s = scrOf(s);
    const w = (k, kind) => (isUi(kind) ? 1 : TEXT_W) * shellW(b, k);
    const cellK = (k) => { const c = cellOfKey(k); return c ? c.join(",") : "?"; };
    const sSlots = new Set(Object.entries(s.slot).filter(([, c]) => c / Math.max(1, s.n) >= PRUNE).map(([c]) => c));
    const oSlots = new Set([...obs].filter(([, kind]) => !isUi(kind)).map(([k]) => cellK(k)));
    let both = 0, all = 0, newUi = 0;
    for (const [k, c] of Object.entries(s.cnt)) {
      const kind = s.kind[k] || "text"; let x = w(k, kind) * Math.min(1, c / Math.max(1, s.n));
      if (obs.has(k)) both += x; else if (!isUi(kind) && oSlots.has(cellK(k))) x *= LAM_LO;
      all += x;
    }
    for (const [k, kind] of obs) if (!s.cnt[k]) { const inPlace = !isUi(kind) && sSlots.has(cellK(k)); all += w(k, kind) * (inPlace ? LAM_LO : LAM_HI); if (isUi(kind) && !edgeKey(k)) newUi++; }
    const r = all > 0 ? both / all : 0;
    return newUi >= 2 ? Math.min(SAME - 0.01, r) : r;
  }
  function learnScr(s, obs) {
    s = scrOf(s); s.n++;
    for (const [k, kind] of obs) { s.cnt[k] = (s.cnt[k] || 0) + 1; s.kind[k] = kind; }
    for (const [k, kind] of obs) if (!isUi(kind)) { const c = cellOfKey(k); if (c) s.slot[c.join(",")] = (s.slot[c.join(",")] || 0) + 1; }
    if (s.n >= 3) for (const k of Object.keys(s.cnt)) if (s.cnt[k] / s.n < PRUNE) { delete s.cnt[k]; delete s.kind[k]; }
    const ks = Object.keys(s.cnt).sort((p, q) => s.cnt[q] - s.cnt[p]);
    for (const k of ks.slice(60)) { delete s.cnt[k]; delete s.kind[k]; }
    s.anchors = ks.slice(0, 40);
    // 计数别一直涨（老经验要能被新的盖过）：到 200 眼就整体减半
    if (s.n >= 200) { s.n = Math.round(s.n / 2); for (const k of Object.keys(s.cnt)) s.cnt[k] = Math.max(1, Math.round(s.cnt[k] / 2)); for (const c of Object.keys(s.slot)) s.slot[c] = Math.round(s.slot[c] / 2); }
  }
  // 界面叫什么：它最有区分度的地标（外壳排后面），不然每一页都叫「酷狗音乐 · 搜索 · 登录」
  const labelOf = (b, s) => {
    const all = [...(s.anchors || [])].sort((p, q) => shellW(b, q) - shellW(b, p) || (scrOf(s).cnt[q] || 0) - (s.cnt[p] || 0));
    const own = all.filter((k) => shellW(b, k) > 0.4);
    return (own.length ? own : all).slice(0, 3);
  };
  // 两个界面有多像（自查用）：按外壳打折后的地标重合
  function scrSimSet(b, a, c) {
    let both = 0, all = 0;
    for (const k of a) { const x = shellW(b, k); all += x; if (c.has(k)) both += x; }
    for (const k of c) if (!a.has(k)) all += shellW(b, k);
    return all > 0 ? both / all : 0;
  }
  // 看到过、没点过的地标也记下位置（只在本机，经验地图画背景用；不分享）
  function seenAdd(b, els, win) {
    b.obs = (b.obs || 0) + 1; b.seen = b.seen || {};
    for (const it of els) { const e = Array.isArray(it) ? it[0] : it, r = relOf(e, win); if (!r) continue; const k = Array.isArray(it) ? it[1] : canonKey(b, e, r, null, null, win); const o2 = b.seen[k] || (b.seen[k] = { name: nameOf(e), kind: e.kind, n: 0 }); o2.rel = { x: +r.x.toFixed(3), y: +r.y.toFixed(3), w: +r.w.toFixed(3), h: +r.h.toFixed(3) }; o2.n++; }
    const ks = Object.keys(b.seen); if (ks.length > 240) ks.sort((p, q) => b.seen[p].n - b.seen[q].n).slice(0, ks.length - 240).forEach((k) => delete b.seen[k]);
  }
  function observe({ app, win, els, overlay } = {}) {
    const b = book(app); if (!b || !win) return null;
    if (!b.win0 && win.w > 0 && win.h > 0) b.win0 = { w: Math.round(win.w), h: Math.round(win.h) };   // 记这本经验时窗口多大
    const obs = new Map(), anc = [], idx = resized(b, win) ? knownKeys(b) : null;
    // 弹窗挡着：背后的东西现在点不了，这一屏只按弹窗里的东西认（再加一个「弹窗」记号，和背后那一页分开记）
    const panel = overlay && overlay.panel ? overlay.panel : null;
    const pool = panel ? (els || []).filter((e) => e.inPanel) : els || [];
    for (const e of pool) { if (!anchorish(e)) continue; const r = relOf(e, win); if (!r) continue; const k = canonKey(b, e, r, obs, idx, win); if (!obs.has(k)) { obs.set(k, e.kind || "text"); anc.push([e, k]); } if (obs.size >= 60) break; }
    const pr = panel ? relOf({ box: panel }, win) : null;
    if (pr) obs.set("▣弹窗@" + cell(pr), "button");
    if (obs.size < 2) return (cur.get(b.app) || {}).scr || null;
    seenAdd(b, anc, win);
    let best = null, bj = 0;
    for (const s of Object.values(b.scr)) { const j = likeScr(b, obs, s); if (j > bj) { bj = j; best = s; } }
    let s = best && bj >= SAME ? best : null;
    if (!s) { const id = "s" + (++b.seq); s = b.scr[id] = { id, anchors: [], cnt: {}, kind: {}, slot: {}, n: 0, at: now(), created: now() }; stat.screens = (stat.screens || 0) + 1; }
    learnScr(s, obs); s.at = now();
    if (pr) { const ov = s.ov || { n: 0 }; s.ov = { n: ov.n + 1, k: overlay.k, mode: overlay.mode, panel: pr, rect: relOf({ box: overlay.rect }, win) || ov.rect || null, say: overlay.say ? String(overlay.say).slice(0, 24) : ov.say || "" }; }
    const c = cur.get(b.app) || { scr: null, pending: [] };
    // 上一步点完要去哪：这一眼就知道了
    for (const p of c.pending) if (now() - p.at < 20000 && p.from && p.from !== s.id) {
      const e = b.edges[p.from + ">" + p.key] || (b.edges[p.from + ">" + p.key] = { from: p.from, key: p.key, to: {}, n: 0, ms: 0 });
      e.to[s.id] = (e.to[s.id] || 0) + 1; e.n++; if (p.ms > 0) e.ms = e.ms ? Math.round(e.ms * 0.7 + p.ms * 0.3) : p.ms;
    }
    c.pending = []; c.scr = s.id; cur.set(b.app, c);
    touch(b);
    return s.id;
  }
  const screen = (app) => ((cur.get((book(app) || {}).app) || {}).scr) || null;
  // 认得出的弹窗：这一眼没看到「罩子变暗」的过程（刚开始看、老师接手以后），但屏幕上正好有以前见过的那个弹窗里的字和按钮
  //   → 按以前记下的位置还原出弹窗和罩子（像素）。弹窗里的东西至少两样、八成都在原来的格子里才算
  function knownOverlay({ app, win, els } = {}) {
    const b = book(app); if (!b || !win) return null;
    const here = new Set();
    for (const e of els || []) { if (!anchorish(e)) continue; const r = relOf(e, win); if (r) here.add(keyOf(e, r)); }
    let best = null, bf = 0;
    for (const sc of Object.values(b.scr)) {
      if (!sc.ov || !sc.ov.panel || !sc.ov.rect) continue;
      const a = sc.anchors.filter((k) => !k.startsWith("▣"));
      if (a.length < 2) continue;
      const f = a.filter((k) => here.has(k)).length / a.length;
      if (f >= 0.8 && f > bf) { bf = f; best = sc; }
    }
    if (!best) return null;
    const px = (r) => ({ x: win.x + r.x * win.w, y: win.y + r.y * win.h, w: r.w * win.w, h: r.h * win.h });
    return { panel: px(best.ov.panel), rect: px(best.ov.rect), k: best.ov.k, mode: best.ov.mode || "dark", say: best.ov.say || "", learned: true, scr: best.id };
  }

  function upsert(b, el, win) {
    const rel = relOf(el, win) || (el && el.rel) || null;
    const key = canonKey(b, el, rel, null, null, win);
    let E = b.els[key];
    if (!E) E = b.els[key] = { key, name: nameOf(el), ...(rawOf(el) && rawOf(el) !== nameOf(el) ? { show: rawOf(el) } : {}), kind: (el && el.kind) || "", role: roleOf(nameOf(el), el && el.kind), rel, ev: { ok: 0, fail: 0, llm: 0, user: 0, no: 0 }, dbl: { ok: 0, fail: 0 }, at: now(), created: now() };
    if (rel && E.rel) E.rel = { x: E.rel.x * 0.7 + rel.x * 0.3, y: E.rel.y * 0.7 + rel.y * 0.3, w: E.rel.w * 0.7 + rel.w * 0.3, h: E.rel.h * 0.7 + rel.h * 0.3 };
    else if (rel) E.rel = rel;
    if (el && el.sig && !E.sig) E.sig = el.sig;
    if (!E.role) E.role = roleOf(E.name, E.kind);
    return E;
  }

  // ---------- 做完一下：记成败 ----------
  //   el：点的东西（慧眼世界里的元素，或者至少 {label, kind, box}）；changed：画面有没有变；act："click" / "double"
  //   how："user"（老师改过来的）/ "llm"（大模型自己定的坐标）/ 其他（慧眼找的）；ms：画面多久稳下来
  function outcome({ app, win, el, act = "click", changed, ms, how, res, say } = {}) {
    const b = book(app); if (!b || !el) return null;
    const E = upsert(b, el, win);
    if (res) learnRes(b, E, el, win, res, say, how === "user" ? 2 : 1);
    // 点它以后画面多久稳下来（变了的那几次）：下次等的时候照这个来，不白等
    if (changed === true && how !== "user" && Number.isFinite(ms) && ms > 0) { E.rt = E.rt ? Math.round(E.rt * 0.7 + ms * 0.3) : Math.round(ms); E.rtN = Math.min(50, (E.rtN || 0) + 1); }
    if (how === "user") { if (changed === false) E.ev.no++; else E.ev.user++; }
    else if (changed === true) E.ev.ok++;
    else if (changed === false) E.ev.fail++;
    if (how === "llm") E.ev.llm++;
    if (act === "double") { if (changed) E.dbl.ok++; else if (changed === false) E.dbl.fail++; }
    else if (changed === false) E.single = (E.single || 0) + 1;
    // 单击没反应、紧接着双击就好了：东西本身是好的，错的是点法——那次「失败」不记在它头上（记在脾气里）
    if (act === "double" && changed === true && how !== "user" && E.sfAt && now() - E.sfAt < 30000 && E.ev.fail > 0) { E.ev.fail--; E.sfAt = 0; stat.method = (stat.method || 0) + 1; }
    else if (act !== "double" && changed === false && how !== "user") E.sfAt = now();
    // 一类东西的脾气：这个软件里某一列的列表项单击没反应、双击才行（按「种类 + 第几列」分：标题栏的字和歌单里的字不是一回事）
    if (E.kind) {
      const qk = qkey(E), q = b.quirks.dbl[qk] || (b.quirks.dbl[qk] = { ok: 0, fail: 0, single: 0 });
      if (act === "double" && changed) q.ok++; else if (act === "double" && changed === false) q.fail++; else if (changed === false) q.single++;
    }
    E.at = now(); stat.outcomes++;
    const c = cur.get(b.app) || { scr: null, pending: [] };
    if (changed && c.scr) c.pending.push({ from: c.scr, key: E.key, ms: ms || 0, at: now() });
    cur.set(b.app, c);
    if (!b.cat || b.cat === "other") b.cat = catOf(b.app, Object.values(b.els).map((x) => x.role));
    touch(b);
    return E;
  }
  // ---------- 点了以后是什么局面：none 没反应 / local 只是点的地方变了 / away 别处变了 / page 换了一页 / overlay 弹框挡住 / closed 框关掉回到原来那页 ----------
  const RES = ["none", "local", "away", "page", "overlay", "closed"];
  const RESCN = { none: "没反应", local: "只是点的地方变了一下", away: "别处变了（比如播放条）", page: "换了一页", overlay: "弹出一个框挡住", closed: "框关掉了" };
  const CLOSEY = /^(×|x|✕|✖|╳|关闭|取消|知道了|我知道了|以后再说|稍后再说|暂不|不了|close|cancel)$/i;
  const closey = (E, el) => !!(E && (E.role === "close" || E.role === "cancel" || CLOSEY.test(E.name || ""))) || !!(el && el.closeGuess);
  function learnRes(b, E, el, win, res, say, wt = 1) {
    if (!RES.includes(res)) return;
    const rel = relOf(el, win) || E.rel || null, ck = clsOf(el, rel);
    const C = b.cls[ck] || (b.cls[ck] = { n: 0, res: {}, ov: 0, detour: 0, at: 0 });
    E.res = E.res || {}; E.res[res] = (E.res[res] || 0) + wt; E.cls = ck;
    C.res[res] = (C.res[res] || 0) + wt; C.n += wt; C.at = now();
    const c = cur.get(b.app) || { scr: null, pending: [] };
    if (res === "overlay") {
      E.ovN = (E.ovN || 0) + 1; C.ov = (C.ov || 0) + 1;
      if (say) { E.say = String(say).slice(0, 24); C.say = E.say; }
      c.ov = { key: E.key, ck, at: now() };
    } else if (c.ov && now() - c.ov.at < 120000) {
      // 框是谁打开的、最后怎么收场：点 × / 取消回到原来那页 = 冤枉路；点了框里别的、去了别处 = 不算
      if (res === "closed" && closey(E, el)) detourOf(b, c.ov);
      if (res === "closed" || res === "page") c.ov = null;
    }
    cur.set(b.app, c);
  }
  function detourOf(b, ov) {
    const E = b.els[ov.key]; if (E) E.detour = (E.detour || 0) + 1;
    const C = b.cls[ov.ck]; if (C) C.detour = (C.detour || 0) + 1;
    stat.detours = (stat.detours || 0) + 1;
  }
  // 按 Esc（或者老师点了取消）把框关掉了：打开它的那一下算冤枉路
  function closed({ app } = {}) {
    const b = book(app); if (!b) return false;
    const c = cur.get(b.app); if (!c || !c.ov || now() - c.ov.at > 120000) return false;
    detourOf(b, c.ov); c.ov = null; touch(b); return true;
  }

  // ---------- 预测：点这个东西会怎样 ----------
  //   它自己点过的按它自己的（分量 2），长得像的一类按那一类的（分量 1），别的电脑分享来的打对折；狄利克雷平滑（每种结果先给 0.3）
  //   返回 { res, sure, seen, local, via, say, detour, to, appear, why }；完全没见过返回 null
  const sumOf = (o) => Object.values(o || {}).reduce((a, v) => a + v, 0);
  function predict({ app, el, win } = {}) {
    const b = book(app); if (!b || !el) return null;
    const rel = relOf(el, win) || el.rel || null, key = canonKey(b, el, rel, null, null, win), ck = clsOf(el, rel);
    const E = b.els[key], C = b.cls[ck], S = C && C.sh;
    const nE = E && E.res ? sumOf(E.res) : 0, nC = C ? sumOf(C.res) : 0, nS = S ? sumOf(S.res) : 0;
    if (!nE && !nC && nS < 2) return null;
    const dist = {};
    const add = (o, w) => { for (const [r, v] of Object.entries(o || {})) if (RES.includes(r)) dist[r] = (dist[r] || 0) + v * w; };
    if (nE) add(E.res, 2); if (nC) add(C.res, 1); if (nS) add(S.res, 0.5);
    const top = Object.entries(dist).sort((p, q) => q[1] - p[1])[0]; if (!top) return null;
    const tot = sumOf(dist) + 0.3 * RES.length, sure = (top[1] + 0.3) / tot, res = top[0];
    const ovN = (E ? E.ovN || 0 : 0) * 2 + (C ? C.ov || 0 : 0) + (S ? S.ov || 0 : 0) * 0.5;
    const dN = (E ? E.detour || 0 : 0) * 2 + (C ? C.detour || 0 : 0) + (S ? S.detour || 0 : 0) * 0.5;
    const detour = ovN ? Math.min(1, (dN + 0.2) / (ovN + 0.6)) : 0;
    const via = nE && E.res[res] ? "this" : "class";
    const say = (E && E.say) || (C && C.say) || (S && S.say) || "";
    const seen = Math.round((Math.max(nE, nC) + nS * 0.5) * 10) / 10;
    // 这个界面点它以前到过哪一屏、那一屏上会冒出什么（给人看、给大模型看）
    let to = null, appear = [];
    const c = cur.get(b.app);
    const e = c && c.scr ? b.edges[c.scr + ">" + key] : null;
    if (e && e.n) {
      to = Object.entries(e.to).sort((p, q) => q[1] - p[1])[0][0];
      const A = new Set(((b.scr[c.scr] || {}).anchors) || []);
      appear = (((b.scr[to] || {}).anchors) || []).filter((k) => !A.has(k) && !k.startsWith("▣")).map((k) => k.split("@")[0]).filter(Boolean).slice(0, 4);
    }
    const what = via === "this" ? `点「${(E && E.name) || "它"}」` : `点${clsCn(ck)}`;
    let why = res === "overlay" ? `以前${what}，多半弹出${say ? "「" + say + "」" : "一个框"}` : `以前${what}，多半${RESCN[res]}`;
    if (res === "overlay" && detour >= 0.5) why += "，最后只能关掉（白跑一趟）";
    why += `（${seen} 次里约 ${Math.round(sure * 100)}%）`;
    // local：本机自己见过几次（只靠别的电脑分享来的，能提醒，拦人至少要本机见过一次：pc.js 的 gate）
    return { res, sure: Math.round(sure * 100) / 100, seen, local: Math.round(Math.max(nE, nC) * 10) / 10, via, say, detour: Math.round(detour * 100) / 100, to, appear, cls: ck, why };
  }
  // 屏幕说明里每个东西后面附的一小句（只说拿得准、又有用的）
  function hint({ app, el, win } = {}) {
    const b = book(app); if (!b || !el) return "";
    const p = predict({ app, el, win }), out = [];
    if (p && p.seen >= 2 && p.sure >= 0.55) {
      if (p.res === "overlay") out.push((p.say ? `点了多半弹「${String(p.say).slice(0, 10)}」` : "点了多半弹框") + (p.detour >= 0.5 ? "、白跑" : ""));
      else if (p.res === "none") out.push("点了多半没反应");
    }
    const E = b.els[keyOf(el, relOf(el, win))];
    if (E && E.tch) out.push("老师点过");
    return out.join("，");
  }
  // ---------- 看老师做 ----------
  //   steps：[{ el（像素框，至少 {label, kind, box}）, act: "click"|"double", from, to, res, say }]（老师一下一下点的，hand.js 记的）
  //   intent：老师打断我的时候我要做的（一句话）
  function demo({ app, win, steps = [], intent } = {}) {
    const b = book(app); if (!b || !steps.length) return null;
    const keys = [], names = [];
    for (const st of steps) {
      if (!st || !st.el) continue;
      const E = upsert(b, st.el, win);
      E.ev.user++; E.tch = (E.tch || 0) + 1; E.at = now();
      if (st.act === "double") E.dbl.ok++;
      if (st.res) learnRes(b, E, st.el, win, st.res, st.say, 1);
      if (st.from && st.to && st.from !== st.to) {
        const ek = st.from + ">" + E.key, e = b.edges[ek] || (b.edges[ek] = { from: st.from, key: E.key, to: {}, n: 0, ms: 0 });
        e.to[st.to] = (e.to[st.to] || 0) + 1; e.n++; e.tch = (e.tch || 0) + 1;
      }
      keys.push(E.key); names.push((st.act === "double" ? "双击" : "点") + "「" + (E.show || E.name || kcn(E.kind)) + "」");
    }
    if (!keys.length) return null;
    const from = steps[0].from || null, to = steps[steps.length - 1].to || null;
    const same = b.routes.find((r) => r.from === from && r.keys.join("\n") === keys.join("\n"));
    if (same) { same.n++; same.at = now(); if (to) same.to = to; }
    else { b.routes.unshift({ from, keys, names, to, intent: intent ? String(intent).slice(0, 30) : "", n: 1, at: now() }); if (b.routes.length > 16) b.routes.length = 16; }
    stat.demos = (stat.demos || 0) + 1;
    touch(b);
    return { steps: keys.length, say: names.join(" → "), from, to };
  }
  // 现在这一屏，老师示范过怎么走
  function routeHere(app) {
    const b = book(app); const c = b && cur.get(b.app); if (!c || !c.scr) return null;
    return b.routes.find((r) => r.from === c.scr) || null;
  }

  // ---------- 每个按钮后面是什么：点完新冒出来的东西 ----------
  //   appeared：点完新出现的东西的名字（界面上的短字、按钮名，不要歌名聊天这种内容）；记在点的那个东西头上，几次里几次
  const okName = (n) => !!n && ((n.startsWith("ico:") && n.length <= 26) || (n.length <= 8 && !/\d{2,}/.test(n)));
  // 点了以后是哪一种（软件的操作逻辑）：
  //   menu 弹出一小块（菜单、下拉、表情面板：原来的大多还在）；page 换页（原来的一大半没了、冒出一大批）；dialog 弹窗（上面盖了一层）；
  //   window 换了个窗口（标题变了）；toggle 只是这里变了（选中、展开、开关）；none 画面没变
  const EFF = ["menu", "page", "dialog", "window", "toggle", "none"];
  const EFF_CN = { menu: "弹出一小块（菜单 / 面板）", page: "换一页（中间那块整个换掉）", dialog: "弹出一个框，盖在上面", window: "换到另一个窗口", toggle: "只是这里变了（选中 / 展开 / 开关）", none: "画面没变" };
  //   spread：没了的那些东西铺得多开（占窗口宽、高的几成）——换页是一大块整个换掉，不看占全窗口东西的几成（左边列表没动也算换页）
  function effOf({ appeared = [], gone = [], before = 0, overlay = false, winChanged = false, spread = null } = {}) {
    if (winChanged) return "window";
    if (overlay) return "dialog";
    const a = appeared.length, g = gone.length;
    if (!a && !g) return "none";
    if (g >= 4 && a >= 3 && spread && spread.w >= 0.3 && spread.h >= 0.35) return "page";
    if (before && g >= Math.max(4, before * 0.35)) return "page";
    if (a >= 2 && g <= Math.max(1, a * 0.3)) return "menu";
    return "toggle";
  }
  function reveal({ app, win, el, appeared = [], eff = null } = {}) {
    const b = book(app); if (!b || !el) return null;
    const E = upsert(b, el, win), rv = E.rv || (E.rv = {});
    E.rvN = (E.rvN || 0) + 1;
    if (eff && EFF.includes(eff)) { const F = E.eff || (E.eff = {}); F[eff] = (F[eff] || 0) + 1; const tot = Object.values(F).reduce((x, y) => x + y, 0); if (tot > 30) for (const k of Object.keys(F)) { F[k] = Math.round(F[k] / 2); if (!F[k]) delete F[k]; } }
    const raw = E.rvRaw || (E.rvRaw = {});
    for (const t of new Set(appeared.map(String))) { const n = t.startsWith("ico:") ? t : TXT.norm(t); if (!okName(n) || n === E.name) continue; rv[n] = (rv[n] || 0) + 1; if (!t.startsWith("ico:") && t !== n && !raw[n]) raw[n] = t.replace(/\s+/g, " ").slice(0, 16); }
    for (const k of Object.keys(raw)) if (!rv[k]) delete raw[k];
    const ks = Object.keys(rv); if (ks.length > 40) ks.sort((p, q) => rv[p] - rv[q]).slice(0, ks.length - 40).forEach((k) => delete rv[k]);
    // 次数别一直涨：老的要能被新的盖过（软件改版了）
    if (E.rvN > 30) { E.rvN = Math.round(E.rvN / 2); for (const k of Object.keys(rv)) { rv[k] = Math.round(rv[k] / 2); if (!rv[k]) delete rv[k]; } if (E.rvF) for (const k of Object.keys(E.rvF)) { E.rvF[k] = Math.round(E.rvF[k] / 2); if (!E.rvF[k]) delete E.rvF[k]; } }
    E.rvAt = now(); E.cls = clsOf(el, relOf(el, win) || E.rel); touch(b);
    return { key: E.key, n: E.rvN };
  }
  // 它点开的东西按 Esc 关不关得上（关得上的，学的时候放心点开；关不上的换页类，学的时候别碰）
  function escNote({ app, win, el, ok } = {}) {
    const b = book(app); if (!b || !el) return null;
    const E = upsert(b, el, win), X = E.esc || (E.esc = { ok: 0, fail: 0 }); if (ok) X.ok++; else X.fail++; touch(b);
    return { key: E.key, ...X };
  }
  // 这个东西点了通常是哪一种（次数最多的那种，至少点过 2 次、过半才算）
  function effMain(E) { const F = E && E.eff; if (!F) return null; const tot = Object.values(F).reduce((x, y) => x + y, 0); if (tot < 2) return null; const [k, n] = Object.entries(F).sort((p, q) => q[1] - p[1])[0]; return n / tot > 0.5 ? k : null; }
  function effOfEl({ app, win, el } = {}) { const b = book(app); if (!b || !el) return null; const k = canonKey(b, el, relOf(el, win), null, null, win); const E = b.els[k]; return E ? { eff: effMain(E), esc: E.esc || null } : null; }
  // ---------- 点了它以后找到了要的：把要的记进「点了以后冒出来的」 ----------
  //   只记成功（正面的证据）。「点它对找 X 没用」不另外记：点它冒出来什么已经记着，用的时候一比就知道，
  //   而且东西常常藏在两层以下（≡ → 设置 → 消息通知），第一层里没有不等于点它没用。
  //   用要找的那几个字记（屏幕上把字认错一两个——「设罝」——下次照样按记忆走得到）
  function foundVia({ app, win, el, goal } = {}) {
    const b = book(app), g = TXT.norm(String(goal || "")).slice(0, 16); if (!b || !el || !g) return null;
    const E = upsert(b, el, win), rv = E.rv || (E.rv = {});
    rv[g] = (rv[g] || 0) + 1; if (!E.rvN || E.rvN < rv[g]) E.rvN = rv[g];
    const raw = E.rvRaw || (E.rvRaw = {}); if (!raw[g]) raw[g] = String(goal).slice(0, 16);
    touch(b); return rv[g];
  }
  // 点开的东西怎么关最快：esc 按 Esc / reclick 再点它一下 / back 点「返回」/ close 点新冒出来的那个 ×
  const UNDO = ["esc", "reclick", "close", "back"];
  function undoNote({ app, win, el, how, ok } = {}) {
    const b = book(app); if (!b || !el || !UNDO.includes(how)) return null;
    const E = upsert(b, el, win), U = E.undo || (E.undo = {}), X = U[how] || (U[how] = { ok: 0, fail: 0 }); if (ok) X.ok++; else X.fail++; touch(b); return { ...X };
  }
  function undoPlan({ app, win, el } = {}) {
    const b = book(app); const E = b && el ? b.els[canonKey(b, el, relOf(el, win), null, null, win)] : null;
    const U = (E && E.undo) || {}, eff = E ? effMain(E) : null, sc = (h) => (U[h] ? U[h].ok * 2 - U[h].fail * 3 : 0) + (h === "esc" ? (E && E.esc ? E.esc.ok - E.esc.fail : 0.5) : 0) + (h === "reclick" && eff === "toggle" ? 0.8 : 0) + (h === "back" && eff === "page" ? 1 : 0);
    return [...UNDO].sort((p, q) => sc(q) - sc(p));
  }
  // 屏幕上这个东西是干什么的（一句话，给模型看）：点开是什么、为了找什么点过没用
  function meaning({ app, win, el } = {}) {
    const b = book(app); if (!b || !el) return null;
    const E = b.els[canonKey(b, el, relOf(el, win), null, null, win)]; if (!E) return null;
    const parts = [];
    const ef = effMain(E);
    const shown = E.rv ? [...new Set(Object.entries(E.rv).filter(([n]) => rvP(E, n) >= 0.5).sort((p, q) => q[1] - p[1]).map(([n]) => showName(b, n, E)).filter((n) => n !== "一个图标"))].slice(0, 4) : [];
    if (ef === "page") parts.push("换到另一页" + (shown.length ? "（" + shown.slice(0, 3).join("、") + "…）" : ""));
    else if (ef === "menu" || ef === "dialog") parts.push((ef === "menu" ? "弹出一小块" : "弹出一个框") + (shown.length ? "：" + shown.join("、") : "") + (E.esc ? (E.esc.ok >= E.esc.fail ? "，Esc 能关" : "，Esc 关不上") : ""));
    else if (ef === "window") parts.push("换到另一个窗口");
    else if (ef === "none" || (E.ev && E.ev.no + E.ev.fail >= 2 && !(E.ev.ok + E.ev.user))) parts.push("点了没反应");
    else if (shown.length) parts.push("点开有：" + shown.join("、"));
    return parts.length ? parts.join("；") : null;
  }
  // 点它以后多久稳下来、点了几次都管用：{ ms, n, ok }
  function reactOf({ app, win, el } = {}) {
    const b = book(app); if (!b || !el) return null;
    const E = b.els[canonKey(b, el, relOf(el, win), null, null, win)]; if (!E || !E.rtN) return null;
    return { ms: E.rt, n: E.rtN, ok: E.ev.ok + E.ev.user, fail: E.ev.fail + E.ev.no };
  }
  // 点它以后，按记忆会冒出什么（「它眼里的样子」里，要点的东西旁边先画出它猜会出现的）
  function expectShows({ app, win, el } = {}) {
    const b = book(app); if (!b || !el) return [];
    const E = b.els[canonKey(b, el, relOf(el, win), null, null, win)]; if (!E || !E.rv) return [];
    return [...new Set(Object.keys(E.rv).filter((n) => rvP(E, n) >= 0.5).sort((p, q) => E.rv[q] - E.rv[p]).map((n) => showName(b, n, E)).filter((n) => n !== "一个图标"))].slice(0, 5);
  }
  // ---------- 这个软件长什么样（底色、几大块的位置和颜色、主色）：画「它心里的样子」时先按记忆画，越看越像 ----------
  function lookNote(app, look) {
    const b = book(app); if (!b || !look) return null;
    const L = b.look || (b.look = { n: 0 });
    L.n = Math.min(50, (L.n || 0) + 1);
    const mix = (a, c) => (a ? a.map((v, i) => Math.round(v * 0.7 + c[i] * 0.3)) : c.slice());
    if (look.bg) L.bg = mix(L.bg, look.bg);
    if (look.accent) L.accent = mix(L.accent, look.accent);
    if (Array.isArray(look.blocks) && look.blocks.length) L.blocks = look.blocks.slice(0, 16).map((q) => ({ x: +q.x.toFixed(3), y: +q.y.toFixed(3), w: +q.w.toFixed(3), h: +q.h.toFixed(3), c: q.c }));
    if (look.aspect) L.aspect = +look.aspect.toFixed(3);
    L.at = now(); touch(b);
    return L;
  }
  const lookOf = (app) => { const b = book(app); return (b && b.look) || null; };
  // ---------- 窗口本身（Windows 的窗口逻辑）：从哪拖得动、怎么最大化管用 ----------
  function winNote(app, what, ok, data = {}) {
    const b = book(app); if (!b) return null;
    const W0 = b.win || (b.win = {}), X = W0[what] || (W0[what] = { ok: 0, fail: 0 });
    if (ok) X.ok++; else X.fail++;
    if (ok && data.rx != null) { X.rx = +data.rx.toFixed(3); X.ry = Math.round(data.ry); }
    touch(b); return X;
  }
  const winOf = (app) => { const b = book(app); return (b && b.win) || {}; };
  // ---------- 打字：这个软件里一个字一个字打（keys）和粘贴（paste）哪个打得对 ----------
  function typeNote(app, how, ok) {
    const b = book(app); if (!b || ok == null) return null;
    const T = b.typing || (b.typing = {}), X = T[how] || (T[how] = { ok: 0, fail: 0 }); if (ok) X.ok++; else X.fail++;
    if (X.ok + X.fail > 20) { X.ok = Math.round(X.ok / 2); X.fail = Math.round(X.fail / 2); }
    touch(b); return X;
  }
  const typeOf = (app) => { const b = book(app); return (b && b.typing) || {}; };
  // 按记忆点了它、该冒出来的没冒出来：记一笔（下次这条路就不那么信）
  function revealFail({ app, win, el, want } = {}) {
    const b = book(app); if (!b || !el || !want) return null;
    const E = upsert(b, el, win), w = TXT.norm(want); E.rvF = E.rvF || {}; E.rvF[w] = (E.rvF[w] || 0) + 1; E.rvN = (E.rvN || 0) + 1; E.at = now(); touch(b);
    return { key: E.key, fail: E.rvF[w] };
  }
  // 没写字的图标按形状码记（ico:编号）；后来学会它是什么意思了（悬停提示、点过、老师说的），就按那个意思的叫法认
  const icoNames = (b, n) => { const I = b.ico && b.ico[n.slice(4)]; if (!I) return []; const B = icoBest(I, now()); if (!B || B.p < 0.55) return []; const ic = LANG_ICON()[B.means]; return [...(ic ? String(ic.cn).split(/\s*\/\s*/) : B.means.startsWith("名:") ? [B.means.slice(2)] : []), ...(I.tip ? [I.tip] : [])].map((t) => TXT.norm(t)).filter(Boolean); };
  const showName = (b, n, E) => (n.startsWith("ico:") ? (icoNames(b, n)[0] || "一个图标") : (E && E.rvRaw && E.rvRaw[n]) || n);
  //   没名字的图标（ico:形状码）说成「窗口右上角的图标」这样（按它在窗口里的位置）
  const iconSay = (E) => { const r = E.rel; if (!r) return "一个图标"; const x = r.x + (r.w || 0) / 2, y = r.y + (r.h || 0) / 2; return "窗口" + (y < 0.2 ? "上" : y > 0.8 ? "下" : "中") + (x < 0.33 ? "左" : x > 0.67 ? "右" : "中") + "那个图标"; };
  const showEl = (E) => E.show || (String(E.name || "").startsWith("ico:") ? iconSay(E) : E.name);
  // 一条记录叫什么：没写字的图标（ico:编号）学会意思以后按意思的叫法；同一样东西可能记成了好几条（先是形状码、后来认出了名字），合在一起数
  const namesOfEntry = (b, n) => (n.startsWith("ico:") ? icoNames(b, n) : [n]);
  const matchW = (b, n, w) => namesOfEntry(b, n).some((x) => like(x, w) >= 0.85);
  const cntFor = (b, E, w) => { let c = 0; for (const [n, v] of Object.entries(E.rv || {})) if (matchW(b, n, w)) c += v; return Math.min(c, E.rvN || c); };
  // 点 E 能冒出 w 的把握（几次里几次，加一点先验；失败的额外扣）
  const rvPw = (b, E, w) => { const c = cntFor(b, E, w); if (!c) return 0; const f = (E.rvF && E.rvF[w]) || 0; return (c + 0.3) / ((E.rvN || 1) + f * 1.5 + 0.6); };
  const rvP = (E, n) => ((E.rv && E.rv[n]) || 0) ? ((E.rv[n] + 0.3) / ((E.rvN || 1) + ((E.rvF && E.rvF[n]) || 0) * 1.5 + 0.6)) : 0;
  const like = (a, w) => { if (!a || !w) return 0; if (a === w) return 1; let s = TXT.sim(a, w); if (w.length >= 2 && a.length <= w.length + 4 && a.includes(w)) s = Math.max(s, 0.86); for (const part of a.split("/")) if (part === w) s = Math.max(s, 0.95); return s; };
  // ---------- 按记忆规划：要的东西屏幕上没有，倒着找「点什么会冒出它」，找到现在就看得见的为止 ----------
  //   visible：现在屏幕上看得见的名字；返回 { steps:[{ name, key, kind, rel, p, reveals, why }], target, p, why } 或 null
  function plan({ app, what, visible = [], avoid = [], maxDepth = 4 } = {}) {
    const b = book(app); if (!b) return null;
    const w = TXT.norm(String(what || "")).replace(/(按钮|图标|那个|一下)$/g, ""); if (!w) return null;
    const vis = visible.map((t) => (String(t).startsWith("ico:") ? String(t) : TXT.norm(t))).filter(Boolean);   // 没名字的图标按形状码比（不能 norm，冒号会被去掉）
    const seenNow = (n) => vis.some((v) => like(v, n) >= 0.85);
    const bad = new Set(avoid.map((t) => (String(t).startsWith("ico:") ? String(t) : TXT.norm(t))));
    const rev = Object.values(b.els).filter((E) => E.rv && E.rvN && E.name && !bad.has(E.name) && !(E.show && bad.has(TXT.norm(E.show))));
    // 倒着走：每一层是「要让它冒出来的东西」（按名字），记下最好的那条路
    let front = new Map([[w, { p: 1, path: [] }]]), best = null;
    for (let depth = 0; depth < maxDepth && front.size; depth++) {
      const next = new Map();
      for (const [need, info] of front) for (const E of rev) {
        const q = rvPw(b, E, need); if (q < 0.25 || info.path.some((st) => st.key === E.key)) continue;
        const c = cntFor(b, E, need), f = (E.rvF && E.rvF[need]) || 0, shown = info.path.length ? info.path[0].name : what;
        const p = info.p * q, st = { name: showEl(E), id: E.name, key: E.key, kind: E.kind, rel: E.rel, p: Math.round(q * 100) / 100, reveals: need, why: `点「${showEl(E)}」以后出现「${shown}」（${c}/${E.rvN} 次${f ? "，没出来过 " + f + " 次" : ""}）` };
        const path = [st, ...info.path];
        if (seenNow(E.name) || (E.show && seenNow(TXT.norm(E.show)))) { if (!best || p > best.p || (p === best.p && path.length < best.steps.length)) best = { p, steps: path }; }
        else if (!next.has(E.name) || next.get(E.name).p < p) next.set(E.name, { p, path });
      }
      if (best) break;   // 最短的先用（多一步多一分不确定）
      front = next;
    }
    if (!best) return null;
    return { target: String(what), p: Math.round(best.p * 100) / 100, steps: best.steps, why: best.steps.map((st) => st.why).join("；") };
  }
  // ---------- 软件的逻辑：说成人话 ----------
  //   点什么以后出现什么；一样东西要先点「一类」东西里的任意一个才出现（会话列表里的任意一项）——不是某一个特定的
  function logic(app) {
    const b = book(app); if (!b) return [];
    const out = [], by = new Map();
    for (const E of Object.values(b.els)) {
      if (!E.rv || !E.rvN) continue;
      const shown = [...new Set(Object.entries(E.rv).filter(([n]) => rvP(E, n) >= 0.5).sort((p, q) => q[1] - p[1]).map(([n]) => showName(b, n, E)).filter((n) => n !== "一个图标"))];
      const failed = Object.entries(E.rvF || {}).filter(([n, f]) => f >= 1 && rvP(E, n) < 0.5).map(([n]) => showName(b, n, E));
      const ef = effMain(E);
      if (ef && ef !== "none" && ef !== "menu") out.push({ kind: "eff", key: E.key, by: showEl(E), eff: ef, say: `点「${showEl(E)}」是${EFF_CN[ef]}` + (E.esc && E.esc.fail > E.esc.ok ? "，按 Esc 回不去" : "") });
      else if (ef === "menu") out.push({ kind: "eff", key: E.key, by: showEl(E), eff: ef, say: `点「${showEl(E)}」${EFF_CN.menu}` + (E.esc ? (E.esc.ok >= E.esc.fail ? "，按 Esc 能关" : "，按 Esc 关不上") : "") });
      if (shown.length || failed.length) out.push({ kind: "reveal", key: E.key, by: showEl(E), shows: shown.slice(0, 6), gone: failed.slice(0, 4), n: E.rvN, say: (shown.length ? `点「${showEl(E)}」以后出现「${shown.slice(0, 4).join("、")}」（${E.rvN} 次）` : `点「${showEl(E)}」`) + (failed.length ? `；以前还会出「${failed.join("、")}」，最近没有了` : "") });
      if (ef !== "page") for (const n of shown) { if (!by.has(n)) by.set(n, []); by.get(n).push(E); }   // 换页的会冒出一整页东西：不拿来归纳「要先点什么才出现」
    }
    // 同一样东西，同一类里好几个都能让它出现：那是「先点这一类里的任意一个」
    const group = new Map();
    for (const [n, Es] of by) {
      // 同一列里的一项一项（会话列表第一行在窗口「顶上那一带」、后面的在「中间」）：按种类 + 颜色 + 第几列算一类，不分上中下
      const cls = new Map(); for (const E of Es) { const c = E.cls ? E.cls.split("|").slice(0, 3).join("|") + "|?" : "?"; if (!cls.has(c)) cls.set(c, []); if (!cls.get(c).includes(E)) cls.get(c).push(E); }
      for (const [c, list] of cls) if (list.length >= 2 && c !== "?") { const gk = c + "|" + list.map((E) => E.name).sort().join(","); if (!group.has(gk)) group.set(gk, { cls: c, eg: list.map(showEl), shows: [] }); group.get(gk).shows.push(n); }
    }
    for (const g of group.values()) out.unshift({ kind: "needs", cls: g.cls, eg: g.eg.slice(0, 3), shows: g.shows.slice(0, 6), say: `「${g.shows.slice(0, 4).join("、")}」要先点${clsCn(g.cls)}里的一项（比如「${g.eg[0]}」）才出现` });
    return out.slice(0, 40);
  }

  // 大模型 / 看图模型说「这个就是」：只记一点点（真点下去成没成才算数）
  function llmSaid({ app, win, el } = {}) { const b = book(app); if (!b || !el) return; const E = upsert(b, el, win); E.ev.llm += 1; E.at = now(); touch(b); }
  // 老师在经验地图上点「对 / 不对」：分量最大
  function verdict({ app, key, ok } = {}) {
    const b = book(app);
    // 判一类东西的预测（经验地图「点了会怎样」那一栏）：不对 → 这一类的统计整个忘掉（每个东西自己点过的还留着）；对 → 记一笔老师确认过
    if (b && b.cls && b.cls[key]) { if (ok) b.cls[key].ok = (b.cls[key].ok || 0) + 1; else delete b.cls[key]; touch(b); return { key, cls: true, ok: !!ok }; }
    // 判一个声音的意思（经验地图「声音」那一栏）：对 → 记一笔；不对 → 忘掉
    if (b && b.snd && b.snd[key]) { if (ok) b.snd[key].vok = (b.snd[key].vok || 0) + 1; else delete b.snd[key]; touch(b); return { key, snd: true, ok: !!ok }; }
    // 判一个图标的意思（经验地图「图标」那一栏）：对 → 老师确认；不对 → 记一笔「不是这个意思」（别的意思还可以慢慢学出来）
    if (b && b.ico && b.ico[key]) { const I = b.ico[key], B = icoBest(I, now()); if (B) { const ev = I.ev[B.means]; if (ok) ev.user = (ev.user || 0) + 1; else ev.no = (ev.no || 0) + 1; } I.at = now(); touch(b); return { key, ico: true, ok: !!ok, means: B ? B.means : null }; }
    // 判一块结构（经验地图「结构」那一栏）：对 → 记一笔老师确认过；不对 → 这一块忘掉
    if (b && b.st && b.st[key]) { if (ok) b.st[key].vok = (b.st[key].vok || 0) + 1; else delete b.st[key]; touch(b); return { key, st: true, ok: !!ok }; }
    const E = b && b.els[key]; if (!E) return null;
    if (ok) E.ev.user++; else E.ev.no++;
    E.at = now(); touch(b); return { key, ...belief(E.ev, E.at, now()) };
  }

  // ---------- 结构：哪块能滚、哪块能打字（sight-struct.js 看出来、pc.js 摸出来、老师做过、用成过）----------
  //   按「软件」记，位置是相对窗口的；记着在哪几屏见过（这一屏见过的直接用，别的屏要看起来对得上才用：聊天换了个人，输入区还在老地方）
  const relIou = (a, b) => { if (!a || !b) return 0; const x0 = Math.max(a.x, b.x), y0 = Math.max(a.y, b.y), x1 = Math.min(a.x + a.w, b.x + b.w), y1 = Math.min(a.y + a.h, b.y + b.h); if (x1 <= x0 || y1 <= y0) return 0; const i = (x1 - x0) * (y1 - y0); return i / (a.w * a.h + b.w * b.h - i); };
  const r3 = (v) => Math.round(v * 1000) / 1000;
  const STRUCT_HOW = ["seen", "wheel", "caret", "cursor", "teacher", "uia", "use", "shared"];
  function structNote({ app, win, rect, role, how, ok, fail, step, more, end, name, why } = {}) {
    const b = book(app); if (!b || !win || !rect || !(role === "scroll" || role === "type")) return null;
    const rel = relOf({ box: rect }, win); if (!rel || rel.w < 0.02 || rel.h < 0.02) return null;
    const sid = screen(b.app);
    let R = null, bj = 0;
    for (const x of Object.values(b.st)) { if (x.role !== role) continue; const j = relIou(x.rel, rel); if (j > bj) { bj = j; R = x; } }
    if (!R || bj < 0.45) { const key = role + "@" + cell(rel) + "#" + (++b.seq); R = b.st[key] = { key, role, rel: { x: r3(rel.x), y: r3(rel.y), w: r3(rel.w), h: r3(rel.h) }, how: {}, n: 0, ok: 0, fail: 0, scr: [], at: now(), created: now() }; stat.struct = (stat.struct || 0) + 1; }
    else if (how === "wheel" || how === "caret" || how === "teacher") R.rel = { x: r3(rel.x), y: r3(rel.y), w: r3(rel.w), h: r3(rel.h) };   // 摸出来的边界比看出来的准
    if (how && STRUCT_HOW.includes(how)) R.how[how] = (R.how[how] || 0) + 1;
    R.n++; if (ok) R.ok++; if (fail) R.fail++;
    if (step > 0) R.step = Math.round(step);
    if (more) { R.more = more; if (end === undefined) R.end = null; }   // 往这边滚动了：不在头上了
    if (end !== undefined) { R.end = end || null; if (end === "top") R.more = "down"; else if (end === "bottom") R.more = "up"; }
    if (name && /^[一-龥A-Za-z ]{1,8}$/.test(name)) R.name = name;
    if (why) R.why = String(why).slice(0, 40);
    if (sid && !R.scr.includes(sid)) R.scr = [...R.scr, sid].slice(-6);
    R.at = now(); touch(b); return { key: R.key, n: R.n };
  }
  function structOf({ app, win } = {}) {
    const b = book(app); if (!b || !win) return [];
    const sid = screen(b.app);
    return Object.values(b.st).map((R) => ({ key: R.key, role: R.role, rect: { x: win.x + R.rel.x * win.w, y: win.y + R.rel.y * win.h, w: R.rel.w * win.w, h: R.rel.h * win.h }, how: { ...R.how, ...(R.vok ? { teacher: (R.how.teacher || 0) + R.vok } : {}) }, ok: R.ok, fail: R.fail, step: R.step || 0, more: R.more || null, end: R.end || null, name: R.name || "", why: R.why || "", here: !!(sid && R.scr.includes(sid)) || !R.scr.length }));
  }

  // ---------- 声音：这个软件的这个提示音（指纹，ear.js）听到以后，屏幕上出了什么（红点 / 列表最上面变了 / 弹框 / 什么也没变）----------
  //   听过两三次都一样，下次一听就知道是什么意思，不用先看
  const SOUND_OUT = ["badge", "list", "overlay", "title", "none"];
  const SOUND_SAY = { badge: "来了新消息（出了红点）", list: "列表最上面变了（多半来了新消息）", overlay: "弹出了一个框", title: "窗口标题变了", none: "只是响一声，屏幕上没变" };
  const fpSim = (a, b) => require("./ear").fpSim(a, b);
  function soundFind(b, fp) { let S = null, bs = 0; for (const x of Object.values(b.snd || {})) { const v = fpSim(x.fp, fp); if (v > bs) { bs = v; S = x; } } return bs >= 0.6 ? S : null; }
  function soundNote({ app, fp, key, out, kind } = {}) {
    const b = book(app); if (!b || !Array.isArray(fp) || fp.filter(Boolean).length < 3 || !SOUND_OUT.includes(out)) return null;
    let S = soundFind(b, fp);
    if (!S) { const k = "snd" + (++b.seq); S = b.snd[k] = { key: k, fp: fp.slice(0, 40).map((v) => Math.max(0, Math.min(127, v | 0))), sig: String(key || "").slice(0, 60), kind: kind || "chime", n: 0, out: {}, at: now(), created: now() }; stat.sounds = (stat.sounds || 0) + 1; }
    S.n++; S.out[out] = (S.out[out] || 0) + 1; S.at = now(); touch(b);
    return { key: S.key, n: S.n };
  }
  function soundOf({ app, fp } = {}) {
    const b = book(app); if (!b || !fp) return null;
    const S = soundFind(b, fp); if (!S) return null;
    const out = { ...S.out }; if (S.sh) for (const [k, v] of Object.entries(S.sh.out || {})) out[k] = (out[k] || 0) + v * 0.5;
    const n = Object.values(out).reduce((a, v) => a + v, 0) + (S.vok || 0);
    const best = Object.entries(out).sort((x, y) => y[1] - x[1])[0]; if (!best) return null;
    const hit = best[1] + (S.vok || 0), p = (hit + 0.5) / (n + 2.5);
    return { key: S.key, n: Math.round(n * 10) / 10, out: best[0], hit: Math.round(hit * 10) / 10, p: Math.round(p * 100) / 100, say: SOUND_SAY[best[0]], local: S.n || 0 };
  }

  // ---------- 图标：这个软件里这个样子的图标是什么意思（形状码见 sight-shape.js，原型见 ui-lang.js）----------
  //   一条 = 一个样子（形状码 + 画出来的轮廓），底下按「意思」分开记证据：
  //     shape 形状像原型（分量小，最多算两次）、tip 鼠标移上去软件自己说的名字、uia 读控件读到的名字、ok / fail 点了以后的结果和这个意思对得上 / 对不上、
  //     user / no 老师说对 / 不对、shOk / shFail 别的电脑的（打折）。哪个意思可信度最高就当它是什么
  const SH = require("./sight-shape"), LANG = require("./ui-lang");
  const ICO_W = { shape: 0.6, tip: 2.5, uia: 2.5, ok: 1.5, fail: 1.4, user: 3, no: 5, shOk: 0.5, shFail: 0.7 };
  const ICO_EV = ["shape", "tip", "uia", "ok", "fail", "user", "no"];
  function icoBelief(ev = {}, at, t) {
    const d = at ? Math.pow(0.5, Math.max(0, t - at) / HALF) : 1;
    const a = 1 + d * (ICO_W.shape * Math.min(2, ev.shape || 0) + ICO_W.tip * (ev.tip || 0) + ICO_W.uia * (ev.uia || 0) + ICO_W.ok * (ev.ok || 0) + ICO_W.user * (ev.user || 0) + ICO_W.shOk * (ev.shOk || 0));
    const b = 1 + d * (ICO_W.fail * (ev.fail || 0) + ICO_W.no * (ev.no || 0) + ICO_W.shFail * (ev.shFail || 0));
    return { p: a / (a + b), n: a + b - 2 };
  }
  const icoCode = new Map();   // 解开的形状码（省得每次都解）
  const codeOfE = (I) => { if (!icoCode.has(I.key)) icoCode.set(I.key, SH.unpack(I.code)); return icoCode.get(I.key); };
  function iconFind(b, code, key) {
    if (key && b.ico[key]) return b.ico[key];
    if (!code) return null;
    let best = null, bs = 0;
    for (const I of Object.values(b.ico)) { const v = SH.sim(code, codeOfE(I)); if (v > bs) { bs = v; best = I; } }
    return bs >= 0.72 ? best : null;
  }
  function icoBest(I, t) {
    let best = null;
    for (const [m, ev] of Object.entries(I.ev || {})) { const B = icoBelief(ev, I.at, t); if (!best || B.p > best.p || (B.p === best.p && B.n > best.n)) best = { means: m, ...B, ev }; }
    return best;
  }
  // means：ui-lang 的意思编号（settings…），或者软件自己起的名字（悬停提示写的、对不上原型的，前面带「名:」）
  function iconNote({ app, code, key, path, means, how, tip, rel, ok, fail } = {}) {
    const b = book(app); if (!b || !code || !means || typeof means !== "string") return null;
    const k = key || SH.keyOf(code); let I = iconFind(b, code, k);
    if (!I) { I = b.ico[k] = { key: k, code: SH.pack(code), path: typeof path === "string" ? path.slice(0, 1600) : "", ev: {}, n: 0, at: now(), created: now() }; stat.icons = (stat.icons || 0) + 1; }
    else if (path && !I.path) I.path = String(path).slice(0, 1600);
    const ev = I.ev[means] || (I.ev[means] = {});
    if (how && ICO_EV.includes(how)) ev[how] = Math.min(60, (ev[how] || 0) + 1);
    if (ok) ev.ok = Math.min(60, (ev.ok || 0) + 1);
    if (fail) ev.fail = Math.min(60, (ev.fail || 0) + 1);
    if (tip && typeof tip === "string") I.tip = tip.slice(0, 24);
    if (rel) I.rel = { x: r3(rel.x), y: r3(rel.y), w: r3(rel.w), h: r3(rel.h) };
    I.n++; I.at = now(); touch(b);
    return { key: I.key, n: I.n };
  }
  function iconOf({ app, code, key } = {}) {
    const b = book(app); if (!b) return null;
    const I = iconFind(b, code, key); if (!I) return null;
    const best = icoBest(I, now()); if (!best) return null;
    return { key: I.key, means: best.means, p: Math.round(best.p * 100) / 100, n: Math.round(best.n * 10) / 10, ev: best.ev, tip: I.tip || "", local: true };
  }
  // 融会贯通：这个软件里没见过，别的软件里同样子的图标验证过是什么意思（打八五折，只当参考）
  function iconAny({ app, code, key } = {}) {
    if (!code) return null;
    let best = null;
    for (const o2 of all()) {
      if (String(o2.app).toLowerCase() === String(app || "").toLowerCase() || !o2.ico) continue;
      const I = iconFind(o2, code, key); if (!I) continue;
      const B = icoBest(I, now()); if (!B || !B.means || B.means.startsWith("名:")) continue;
      const proved = (B.ev.ok || 0) + (B.ev.tip || 0) + (B.ev.uia || 0) + (B.ev.user || 0);
      if (!proved || B.p < 0.65) continue;
      const p = B.p * 0.85; if (!best || p > best.p) best = { key: I.key, means: B.means, p: Math.round(p * 100) / 100, n: B.n, ev: B.ev, from: o2.app, transfer: true };
    }
    return best;
  }
  // 规矩验证了几次：ok=true 对、ok=false 错（rule 是 ui-lang 的编号：icon:settings、cue:hover、ad:ad-label……）
  function langNote({ app, rule, ok } = {}) {
    const b = book(app); if (!b || typeof rule !== "string" || !/^(icon|cue|ad|layout):[\w-]{1,24}$/.test(rule)) return null;
    const L = b.lang[rule] || (b.lang[rule] = { ok: 0, fail: 0, at: 0 });
    if (ok) L.ok = Math.min(999, L.ok + 1); else L.fail = Math.min(999, L.fail + 1);
    L.at = now(); touch(b); return { rule, ok: L.ok, fail: L.fail };
  }
  function langOf(app) {
    const out = {};
    for (const b of app ? [book(app)].filter(Boolean) : all()) for (const [k, v] of Object.entries(b.lang || {})) { const o2 = out[k] || (out[k] = { ok: 0, fail: 0, sh: 0 }); o2.ok += v.ok || 0; o2.fail += v.fail || 0; if (v.sh) o2.sh += (v.sh.ok || 0) + (v.sh.fail || 0); }
    return out;
  }

  // ---------- 用经验：找东西时帮忙挑、拦住老出错的 ----------
  const near = (a, b) => { if (!a || !b) return 0; const d = Math.hypot(a.x + a.w / 2 - (b.x + b.w / 2), a.y + a.h / 2 - (b.y + b.h / 2)); return Math.exp(-d / 0.05); };
  const sigClose = (s1, s2, dist) => !!(s1 && s2 && dist && dist(s1, s2) < 0.12);
  function wanted(b, what) {
    const q = TXT.norm(what || "").replace(/(按钮|图标|那个|一下)$/, ""), role = roleOf(q, "");
    return Object.values(b.els).filter((E) => (E.name && q && (E.name === q || (q.length >= 2 && TXT.sim(E.name, q) >= 0.8))) || (role && E.role === role));
  }
  //   cands：[{el, score}] 慧眼这次的候选；els：屏幕上所有东西；win：窗口；dist：图标签名的距离函数
  function pick({ app, what, cands = [], els = [], win, dist } = {}) {
    const b = book(app); if (!b || !win) return null;
    const known = wanted(b, what);
    if (!known.length) return transfer({ b, what, cands, els, win });
    const pool = new Map(); for (const c of cands) if (c && c.el) pool.set(c.el, c.score || 0); for (const e of els) if (!pool.has(e)) pool.set(e, 0);
    let best = null, second = 0;
    for (const E of known) {
      const B = belief(E.ev, E.at, now());
      if (B.p < 0.6 || B.n < 1.5) continue;
      for (const [el] of pool) {
        const rel = relOf(el, win); if (!rel) continue;
        const nm = nameOf(el), sameName = E.name && nm && (nm === E.name || TXT.sim(nm, E.name) >= 0.8);
        const look = sameName ? 1 : !nm && sigClose(E.sig, el.sig, dist) ? 0.9 : 0;
        if (!look) continue;
        const s = look * near(rel, E.rel) * B.p;
        if (!best || s > best.s) { second = best ? Math.max(second, best.s) : second; best = { s, el, E, B }; } else if (s > second) second = s;
      }
    }
    if (!best || best.s < 0.45 || best.s - second < 0.12) return null;
    stat.picks++;
    return { el: best.el, key: best.E.key, p: best.B.p, n: best.B.n, why: `在这个软件里做成过 ${best.E.ev.ok + best.E.ev.user} 次` + (best.E.ev.shOk ? `，别的电脑也做成过` : "") };
  }
  // 新软件第一次用：同类软件里有这个角色的经验——按它通常在哪、什么种类挑（只当拿不准的猜测）
  function transfer({ b, what, cands, els, win }) {
    const role = roleOf(TXT.norm(what || ""), ""); if (!role) return null;
    const cat = b.cat && b.cat !== "other" ? b.cat : catOf(b.app);
    const ex = [];
    for (const o2 of all()) { if (o2 === b || (o2.cat || catOf(o2.app)) !== cat) continue; for (const E of Object.values(o2.els)) if (E.role === role && E.rel) { const B = belief(E.ev, E.at, now()); if (B.p >= 0.7 && B.n >= 2) ex.push(E); } }
    if (!ex.length) return null;
    const kinds = new Map(); for (const E of ex) kinds.set(E.kind, (kinds.get(E.kind) || 0) + 1);
    const kind = [...kinds.entries()].sort((p, q) => q[1] - p[1])[0][0];
    const mean = ex.reduce((m, E) => ({ x: m.x + (E.rel.x + E.rel.w / 2) / ex.length, y: m.y + (E.rel.y + E.rel.h / 2) / ex.length }), { x: 0, y: 0 });
    let best = null, second = 0;
    const pool = [...new Set([...cands.map((c) => c.el), ...els])];
    for (const el of pool) {
      if (!el || (el.kind !== kind && !(kind === "input" && el.kind === "text"))) continue;
      const rel = relOf(el, win); if (!rel) continue;
      const d = Math.hypot(rel.x + rel.w / 2 - mean.x, rel.y + rel.h / 2 - mean.y), nm = nameOf(el);
      const s = Math.exp(-d / 0.18) * (nm && roleOf(nm, el.kind) === role ? 1.6 : 1);
      if (!best || s > best.s) { second = best ? Math.max(second, best.s) : second; best = { s, el }; } else if (s > second) second = s;
    }
    if (!best || best.s < 0.35 || best.s - second < 0.1) return null;
    stat.transfers++;
    return { el: best.el, key: null, p: 0.6, n: 0, transfer: true, why: `第一次用这个软件，按同类软件（${ex.length} 处经验）里「${what}」通常在的位置猜的` };
  }
  // 大模型 / 慧眼要点的东西，在这个软件里老出错：拦一下
  function veto({ app, el, win } = {}) {
    const b = book(app); if (!b || !el) return null;
    const E = b.els[keyOf(el, relOf(el, win))]; if (!E) return null;
    const B = belief(E.ev, E.at, now());
    if (B.p <= 0.3 && B.n >= 3) { stat.vetoes++; return `在这个软件里点「${E.name || "这里"}」以前 ${E.ev.fail + E.ev.no} 次都没反应（可信度 ${Math.round(B.p * 100)}%）`; }
    return null;
  }
  // 这个东西要双击吗：它自己双击成功过，或者这个软件里同种东西单击老没反应、双击才行（同类软件的脾气只当参考）
  // ---------- 这个软件拖东西的脾气：平常的拖法管不管用、慢一点（按久一点、走慢一倍）管不管用 ----------
  //   拖完画面变了算管用。慢的成过、平常的失败过、慢的成的不比平常的少：以后在这个软件里直接慢着拖
  function dragNote(app, slow, ok) {
    const b = book(app); if (!b) return null;
    const D = b.quirks.drag || (b.quirks.drag = { fast: { ok: 0, fail: 0 }, slow: { ok: 0, fail: 0 } });
    const c = slow ? D.slow : D.fast; if (ok) c.ok++; else c.fail++;
    touch(b);
    return D;
  }
  // ---------- 这个东西走哪条路管用：用鼠标点（click），还是直接让控件做（uia：拨开关、选中、展开） ----------
  //   点了画面一点没变、直接让控件做成了：记下来；以后点了不管用、控件做管用的，直接让控件做（不先白点一次、白等一会儿）
  function viaNote({ app, win, el, how, ok } = {}) {
    const b = book(app); if (!b || !el || !how) return null;
    const E = upsert(b, el, win), v = E.via || (E.via = {}), c = v[how] || (v[how] = { ok: 0, fail: 0 });
    if (ok) c.ok++; else c.fail++;
    touch(b);
    return E;
  }
  function viaOf({ app, win, el } = {}) {
    const b = book(app); if (!b || !el) return null;
    const E = b.els[canonKey(b, el, relOf(el, win), null, null, win)], v = E && E.via;
    if (!v || !v.uia || !v.click) return null;
    return v.uia.ok >= 1 && v.uia.ok > v.uia.fail && v.click.fail >= 1 && v.click.ok === 0 ? "uia" : null;
  }
  // ---------- 这个软件认哪种点法：正常的模拟点击（send），还是把点击直接投给窗口（post） ----------
  //   有的软件（自己画界面的）不认模拟的按下 / 松开：鼠标移过去有反应，点下去没反应。点了画面一点没变、换成投给窗口又点成了，就记下；
  //   投的成功率明显比正常点高，以后在这个软件里先投（不先白点一次、白等两秒半）。投的也老不管用，就换回正常点
  function pressNote(app, how, ok) {
    const b = book(app); if (!b || (how !== "send" && how !== "post")) return null;
    const P = b.quirks.press || (b.quirks.press = { send: { ok: 0, fail: 0 }, post: { ok: 0, fail: 0 } });
    if (ok) P[how].ok++; else P[how].fail++;
    touch(b);
    return P;
  }
  function pressOf(app) {
    const b = book(app), P = b && b.quirks.press; if (!P) return "send";
    const rate = (c) => (c.ok + c.fail ? c.ok / (c.ok + c.fail) : 0);
    return P.post.ok >= 1 && P.send.fail >= 1 && rate(P.post) > rate(P.send) + 0.2 ? "post" : "send";
  }
  function dragOf(app) {
    const b = book(app), D = b && b.quirks.drag;
    return { slow: !!D && D.slow.ok >= 1 && D.fast.fail >= 1 && D.slow.ok >= D.fast.ok };
  }
  function wantDouble({ app, el, win, loose } = {}) {
    const b = book(app); if (!b || !el) return null;
    const E = b.els[keyOf(el, relOf(el, win))];
    if (E && E.dbl.fail >= 2 && E.dbl.fail >= E.dbl.ok) return null;   // 这个东西双击也没用过：别再自作主张
    if (E && E.dbl.ok >= 1 && E.dbl.ok > E.dbl.fail && (E.single || 0) >= 1) { stat.dbl++; return "这个东西在这个软件里单击没反应、双击才行"; }
    const rel = relOf(el, win), qk = el.kind && rel ? qkey({ kind: el.kind, rel }) : null, q = qk && b.quirks.dbl[qk];
    if (q && q.ok >= 2 && q.single >= 1 && q.ok > q.fail * 2) { stat.dbl++; return `这个软件里这一列「${kcn(el.kind)}」要双击才打开`; }
    // 摸索：这个软件自己还没经验，同类软件里同种东西要双击——单击没反应时试一下双击（成了才记成自己的）
    if (loose && el.kind && !(q && q.ok)) {
      const cat = b.cat && b.cat !== "other" ? b.cat : catOf(b.app);
      for (const o2 of all()) {
        if (o2 === b || (o2.cat || catOf(o2.app)) !== cat) continue;
        const q2 = (o2.quirks.dbl || {})[qk] || Object.entries(o2.quirks.dbl || {}).filter(([k]) => k.split("@")[0] === el.kind).map(([, v]) => v).sort((p, q3) => q3.ok - p.ok)[0];
        if (q2 && q2.ok >= 2 && q2.ok > (q2.fail || 0) * 2) { stat.transfers++; return `同类软件「${o2.app}」里这种东西要双击才打开`; }
      }
    }
    return null;
  }
  // 点完多半会到哪个界面、等多久（核对用）
  function expect({ app, el, win } = {}) {
    const b = book(app); const c = b && cur.get(b.app); if (!c || !c.scr || !el) return null;
    const e = b.edges[c.scr + ">" + canonKey(b, el, relOf(el, win), null, null, win)]; if (!e || !e.n) return null;
    const [to, n] = Object.entries(e.to).sort((p, q) => q[1] - p[1])[0];
    return { to, sure: n / e.n, ms: e.ms, seen: e.n };
  }
  // 给大模型的几句经验（pc_see 后面附上）
  function advise({ app } = {}) {
    const b = book(app); if (!b) return [];
    const out = [];
    for (const [k, q] of Object.entries(b.quirks.dbl || {})) if (q.ok >= 2 && q.single >= 1 && q.ok > q.fail * 2) out.push(`这个软件里「${kcn(k.split("@")[0])}」（第 ${(+k.split("@")[1] || 0) + 1} 列）要双击才打开`);
    if (pressOf(b.app) === "post") out.push("这个软件不认模拟的鼠标点击：点的时候直接投给它的窗口（已经自动这样做）");
    const bad = Object.values(b.els).filter((E) => { const B = belief(E.ev, E.at, now()); return B.p <= 0.3 && B.n >= 3; }).slice(0, 2);
    for (const E of bad) out.push(`点「${E.name || "?"}」以前老没反应，换个办法`);
    const c = cur.get(b.app);
    // 老师示范过：现在就在那条路线开头的界面
    if (c && c.scr) { const r = b.routes.find((x) => x.from === c.scr); if (r) out.unshift(`上次在这个界面，老师是这么做的：${r.names.join(" → ")}${r.n > 1 ? `（${r.n} 次）` : ""}`); }
    // 长得像的一类点了只会弹框、只能关掉
    for (const [ck, C] of Object.entries(b.cls)) if ((C.ov || 0) >= 2 && (C.detour || 0) >= 2 && C.detour >= C.ov * 0.6) { out.push(`这个软件里点${clsCn(ck)}会弹${C.say ? "「" + C.say + "」" : "一个框"}（${C.ov} 次），只能关掉——换不一样的`); break; }
    if (c && c.scr) {
      const nx = Object.values(b.edges).filter((e) => e.from === c.scr && e.n >= 2).sort((p, q) => q.n - p.n).slice(0, 2);
      for (const e of nx) { const E = b.els[e.key]; if (E && E.name) out.push(`在这个界面常点「${E.name}」（做过 ${e.n} 次，画面约 ${e.ms || "?"} 毫秒稳）`); }
    }
    return out.slice(0, 4);
  }

  // ---------- 分享：只交出软件的「结构」 ----------
  //   不交：屏幕上的内容（没有角色、又不像界面上固定的字的名字一律去掉——歌名、联系人、文件名都在这一类）、大模型说过的次数（不是证据）、时间以外的个人痕迹
  const shareable = (E) => !!E.role || (E.name && E.name.length <= 6 && /^[一-龥A-Za-z ]+$/.test(E.name) && UI_KINDS.has(E.kind) && E.ev.ok >= 2);
  function share(app) {
    const b = book(app); if (!b) return null;
    const els = {}, keep = new Set();
    for (const E of Object.values(b.els)) {
      if (!shareable(E)) continue;
      keep.add(E.key);
      els[E.key] = { key: E.key, name: E.role && !/^[一-龥A-Za-z ]{1,6}$/.test(E.name) ? "" : E.name, kind: E.kind, role: E.role, rel: E.rel && { x: +E.rel.x.toFixed(3), y: +E.rel.y.toFixed(3), w: +E.rel.w.toFixed(3), h: +E.rel.h.toFixed(3) },
        ev: { ok: E.ev.ok + E.ev.user, fail: E.ev.fail + E.ev.no }, dbl: { ok: E.dbl.ok, fail: E.dbl.fail }, ...(E.sig ? { sig: E.sig } : {}) };
    }
    const scr = {}; for (const s of Object.values(b.scr)) { const a = s.anchors.filter((k) => keep.has(k)); if (a.length >= 2) scr[s.id] = { id: s.id, anchors: a, n: s.n }; }
    const edges = {}; for (const [k, e] of Object.entries(b.edges)) if (keep.has(e.key) && scr[e.from]) edges[k] = { from: e.from, key: e.key, to: Object.fromEntries(Object.entries(e.to).filter(([t]) => scr[t])), n: e.n, ms: e.ms };
    // 长得像的一类点了会怎样：只有种类、颜色、第几列和结果的次数；弹框里写的字只留像界面上固定的短字（「歌曲暂无音源」），别的不交
    const cls = {};
    for (const [k, C] of Object.entries(b.cls || {})) if (C.n >= 2) cls[k] = { res: Object.fromEntries(Object.entries(C.res).filter(([r]) => RES.includes(r)).map(([r, v]) => [r, Math.round(v)])), ov: C.ov || 0, detour: C.detour || 0, ...(C.say && /^[一-龥A-Za-z ]{2,8}$/.test(C.say) ? { say: C.say } : {}) };
    // 结构：只交哪块（相对窗口的位置）、能滚还是能打字、凭什么知道的次数、一格多少像素；不带任何字
    const st = {};
    for (const R of Object.values(b.st || {})) {
      const own = Object.entries(R.how || {}).filter(([k]) => k !== "shared" && k !== "seen").reduce((a, [, v]) => a + v, 0);
      if (!own) continue;
      st[R.role + "@" + cell(R.rel)] = { role: R.role, rel: R.rel, how: Object.fromEntries(Object.entries(R.how).filter(([k]) => k !== "shared" && STRUCT_HOW.includes(k)).map(([k, v]) => [k, Math.min(30, v)])), ok: Math.min(30, R.ok), fail: Math.min(30, R.fail), ...(R.step ? { step: R.step } : {}), ...(R.more ? { more: R.more } : {}) };
    }
    // 声音：只交指纹（每一帧最响的音是哪个键）和「听到以后屏幕上出了什么」的次数；不带任何声音本身、不带字
    const snd = {};
    for (const S of Object.values(b.snd || {})) if (S.n >= 2) snd[S.key] = { fp: S.fp, kind: S.kind, out: Object.fromEntries(Object.entries(S.out).filter(([k]) => SOUND_OUT.includes(k)).map(([k, v]) => [k, Math.min(30, v)])) };
    // 图标：只交形状码、轮廓和「是什么意思」的次数（意思只交 ui-lang 里的编号；软件自己起的名字、悬停提示的字都不交）
    const ico = {};
    for (const I of Object.values(b.ico || {})) {
      const ev = {};
      for (const [m, e] of Object.entries(I.ev || {})) { if (!LANG.ICON[m]) continue; const proved = (e.ok || 0) + (e.tip || 0) + (e.uia || 0) + (e.user || 0); if (!proved && !(e.fail || e.no)) continue; ev[m] = { ok: Math.min(30, (e.ok || 0) + (e.tip || 0) + (e.uia || 0) + (e.user || 0)), fail: Math.min(30, (e.fail || 0) + (e.no || 0)) }; }
      if (Object.keys(ev).length) ico[I.key] = { code: I.code, path: I.path || "", ev };
    }
    // 规矩：每条验证了几次、对了几次
    const lang = {}; for (const [k, v] of Object.entries(b.lang || {})) if (v.ok + v.fail > 0) lang[k] = { ok: Math.min(999, v.ok), fail: Math.min(999, v.fail) };
    return { app: b.app, cat: b.cat || catOf(b.app), v: 1, els, scr, edges, quirks: { dbl: b.quirks.dbl || {} }, cls, st, snd, ico, lang };
  }
  // 别的电脑分享来的（调度中心合并过的）：记在单独的 shOk / shFail 里，分量打折；自己的经验永远排前面
  function adopt(shared) {
    if (!shared || !shared.app || !shared.els) return 0;
    const b = book(shared.app); let n = 0;
    for (const S of Object.values(shared.els)) {
      if (!S || !S.key || !S.rel) continue;
      const E = b.els[S.key] || (b.els[S.key] = { key: S.key, name: S.name || "", kind: S.kind || "", role: S.role || "", rel: S.rel, ev: { ok: 0, fail: 0, llm: 0, user: 0, no: 0 }, dbl: { ok: 0, fail: 0 }, at: now(), created: now(), shared: true });
      E.ev.shOk = Math.min(30, +((S.ev && S.ev.ok) || 0)); E.ev.shFail = Math.min(30, +((S.ev && S.ev.fail) || 0)); E.devices = S.devices || E.devices || 0;
      if (!E.sig && S.sig) E.sig = S.sig;
      if (!E.role && S.role) E.role = S.role;
      n++;
    }
    for (const [k, q] of Object.entries((shared.quirks && shared.quirks.dbl) || {})) { const mine = b.quirks.dbl[k] || (b.quirks.dbl[k] = { ok: 0, fail: 0, single: 0 }); mine.shOk = q.ok || 0; }
    // 别的电脑学到的「这一类点了会怎样」：另外放在 sh 里（预测时打对折），自己的次数不动
    for (const [k, S] of Object.entries(shared.cls || {})) {
      if (!S || typeof S !== "object" || !/^[a-z?]+\|[a-z-]+\|[0-7?]\|[tmb?]$/.test(k)) continue;
      const C = b.cls[k] || (b.cls[k] = { n: 0, res: {}, ov: 0, detour: 0, at: 0 });
      C.sh = { res: Object.fromEntries(Object.entries(S.res || {}).filter(([r]) => RES.includes(r)).map(([r, v]) => [r, Math.min(30, Math.max(0, +v || 0))])), ov: Math.min(30, +S.ov || 0), detour: Math.min(30, +S.detour || 0), say: typeof S.say === "string" ? S.say.slice(0, 12) : "" };
      n++;
    }
    // 别的电脑学到的声音意思：分量打一半
    for (const S of Object.values(shared.snd || {})) {
      if (!S || !Array.isArray(S.fp) || S.fp.length > 40 || S.fp.filter(Boolean).length < 3 || S.fp.some((v) => typeof v !== "number" || v < 0 || v > 127)) continue;
      let X = soundFind(b, S.fp);
      if (!X) { const k = "snd" + (++b.seq); X = b.snd[k] = { key: k, fp: S.fp.slice(), sig: "", kind: S.kind === "chime" ? "chime" : "other", n: 0, out: {}, at: now(), created: now() }; }
      X.sh = { out: Object.fromEntries(Object.entries(S.out || {}).filter(([k]) => SOUND_OUT.includes(k)).map(([k, v]) => [k, Math.min(30, Math.max(0, +v || 0))])) };
      n++;
    }
    // 别的电脑摸出来的结构：只当「可能」（经验地图上标「别的电脑学的」），自己摸一下才算数
    for (const [k, S] of Object.entries(shared.st || {})) {
      if (!S || typeof S !== "object" || !/^(scroll|type)@\d,\d$/.test(k) || !(S.role === "scroll" || S.role === "type") || !S.rel) continue;
      const rel = { x: clamp01(+S.rel.x || 0), y: clamp01(+S.rel.y || 0), w: clamp01(+S.rel.w || 0), h: clamp01(+S.rel.h || 0) }; if (!(rel.w > 0.02 && rel.h > 0.02)) continue;
      let R = Object.values(b.st).find((x) => x.role === S.role && relIou(x.rel, rel) >= 0.45);
      if (!R) { const key = S.role + "@" + cell(rel) + "#" + (++b.seq); R = b.st[key] = { key, role: S.role, rel, how: {}, n: 0, ok: 0, fail: 0, scr: [], at: now(), created: now() }; }
      R.how.shared = Math.min(30, Math.max(R.how.shared || 0, Object.values(S.how || {}).reduce((a, v) => a + Math.min(30, Math.max(0, +v || 0)), 0)));
      if (S.step > 0 && !R.step) R.step = Math.min(2000, Math.round(+S.step));
      if ((S.more === "down" || S.more === "up" || S.more === "both") && !R.more) R.more = S.more;
      n++;
    }
    // 别的电脑学到的图标意思：放在 shOk / shFail 里（打折），自己的证据不动
    for (const [k, S] of Object.entries(shared.ico || {})) {
      if (!S || typeof S !== "object" || !S.code || typeof S.code.g !== "string" || !/^[0-9a-f]{16}\d+$/.test(k)) continue;
      let code = null; try { code = SH.unpack(S.code); } catch (e) { code = null; } if (!code) continue;
      let I = iconFind(b, code, k);
      if (!I) { I = b.ico[k] = { key: k, code: S.code, path: typeof S.path === "string" ? S.path.slice(0, 1600) : "", ev: {}, n: 0, at: now(), created: now(), shared: true }; icoCode.delete(k); }
      for (const [m, e] of Object.entries(S.ev || {})) { if (!LANG.ICON[m]) continue; const ev = I.ev[m] || (I.ev[m] = {}); ev.shOk = Math.min(30, Math.max(0, +e.ok || 0)); ev.shFail = Math.min(30, Math.max(0, +e.fail || 0)); }
      n++;
    }
    for (const [k, S] of Object.entries(shared.lang || {})) { if (!/^(icon|cue|ad|layout):[\w-]{1,24}$/.test(k) || !S) continue; const L = b.lang[k] || (b.lang[k] = { ok: 0, fail: 0, at: 0 }); L.sh = { ok: Math.min(999, Math.max(0, +S.ok || 0)), fail: Math.min(999, Math.max(0, +S.fail || 0)) }; }
    if (!b.cat || b.cat === "other") b.cat = shared.cat || b.cat;
    touch(b);
    return n;
  }

  // ---------- 经验地图用：整本摊开（带每条的可信度和证据） ----------
  function summary(app) {
    const b = book(app); if (!b) return null;
    const t = now();
    return {
      app: b.app, cat: b.cat || catOf(b.app), created: b.created, at: b.at,
      els: Object.values(b.els).map((E) => ({ key: E.key, name: E.name, kind: E.kind, role: E.role, rel: E.rel, ev: E.ev, dbl: E.dbl, single: E.single || 0, shared: !!E.shared, devices: E.devices || 0, ...belief(E.ev, E.at, t), share: shareable(E),
        ...(E.res ? { res: E.res, cls: E.cls || "", say: E.say || "", detour: E.detour || 0, ovN: E.ovN || 0 } : {}), ...(E.tch ? { tch: E.tch } : {}) })),
      // 界面叫什么：用它最有区分度的地标（外壳不算），不然每一页都叫「酷狗音乐 · 搜索 · 登录」
      scr: Object.values(b.scr).map((s) => ({ id: s.id, anchors: s.anchors, n: s.n, at: s.at, label: labelOf(b, s), ...(s.ov ? { ov: s.ov } : {}) })),
      edges: Object.values(b.edges).map((e) => ({ from: e.from, key: e.key, to: e.to, n: e.n, ms: e.ms, ...(e.tch ? { tch: e.tch } : {}) })),
      // 预测：长得像的一类点了会怎样（自己的 + 别的电脑分享来的）
      cls: Object.entries(b.cls || {}).map(([k, C]) => ({ key: k, cn: clsCn(k), n: Math.round(C.n * 10) / 10, res: C.res, ov: C.ov || 0, detour: C.detour || 0, say: C.say || "", at: C.at, ...(C.sh ? { sh: C.sh } : {}) })),
      routes: (b.routes || []).map((r) => ({ ...r })),
      snd: Object.values(b.snd || {}).map((S) => { const m = soundOf({ app: b.app, fp: S.fp }) || {}; return { key: S.key, sig: S.sig, kind: S.kind, fp: S.fp, n: S.n, out: S.out, vok: S.vok || 0, at: S.at, sh: S.sh || null, means: m.out || null, say: m.say || "", p: m.p || 0 }; }),
      st: Object.values(b.st || {}).map((R) => ({ key: R.key, role: R.role, rel: R.rel, how: R.how, n: R.n, ok: R.ok, fail: R.fail, step: R.step || 0, more: R.more || null, end: R.end || null, name: R.name || "", why: R.why || "", scr: R.scr, vok: R.vok || 0, at: R.at })),
      ico: Object.values(b.ico || {}).map((I) => { const B = icoBest(I, now()) || {}; const ic = B.means && LANG.ICON[B.means]; return { key: I.key, path: I.path || "", means: B.means || null, cn: ic ? ic.cn : B.means && B.means.startsWith("名:") ? B.means.slice(2) : "", p: Math.round((B.p || 0) * 100) / 100, n: Math.round((B.n || 0) * 10) / 10, ev: I.ev, tip: I.tip || "", shared: !!I.shared, at: I.at, risk: ic ? ic.risk : "" }; }),
      lang: b.lang || {},
      quirks: b.quirks,
      seen: Object.entries(b.seen || {}).filter(([k]) => !b.els[k]).map(([k, v]) => ({ key: k, name: v.name, kind: v.kind, rel: v.rel, n: v.n, shell: shellW(b, k) <= 0.4 })),
    };
  }
  function list() { return all().map((b) => ({ app: b.app, cat: b.cat || catOf(b.app), els: Object.keys(b.els).length, scr: Object.keys(b.scr).length, at: b.at })); }

  // ---------- 自查：挑出最该让人看一眼的几条（经验地图最上面那一栏） ----------
  //   不是把几百条全摊给人看，而是按「用得多 × 拿不准」排：最可能学错、错了影响最大的先给人看
  function audit(app) {
    const b = book(app); if (!b) return [];
    const t = now(), out = [];
    const where = (r) => { if (!r) return ""; const cx = r.x + r.w / 2, cy = r.y + r.h / 2, h = cx < 0.33 ? "左" : cx > 0.67 ? "右" : "", v = cy < 0.25 ? "上" : cy > 0.75 ? "下" : ""; return h && v ? h + v + "角" : h ? h + "边" : v ? (v === "上" ? "上方" : "下方") : "中间"; };
    const push = (E, kind, why, w) => out.push({ key: E ? E.key : null, name: E ? E.name || `没写字的${kcn(E.kind)}（${where(E.rel)}）` : "", kind, why, score: w });
    // 同类软件里各角色的平均位置（看位置反常）
    const cat = b.cat || catOf(b.app), avg = new Map();
    for (const o2 of all()) { if (o2 === b || (o2.cat || catOf(o2.app)) !== cat) continue; for (const E of Object.values(o2.els)) if (E.role && E.rel) { const a2 = avg.get(E.role) || { x: 0, y: 0, n: 0 }; a2.x += E.rel.x + E.rel.w / 2; a2.y += E.rel.y + E.rel.h / 2; a2.n++; avg.set(E.role, a2); } }
    for (const E of Object.values(b.els)) {
      const B = belief(E.ev, E.at, t), used = E.ev.ok + E.ev.fail + E.ev.user + E.ev.no, unsure = 1 - Math.abs(B.p - 0.5) * 2;
      if (E.ev.llm >= 2 && E.ev.ok + E.ev.user <= E.ev.llm / 2) push(E, "llm", `多半是大模型说的（说过 ${E.ev.llm} 次），亲眼只验证过 ${E.ev.ok + E.ev.user} 次`, 0.6 + 0.1 * E.ev.llm);
      if (E.ev.ok >= 2 && E.ev.fail >= 2) push(E, "flaky", `时灵时不灵（成 ${E.ev.ok} 次、败 ${E.ev.fail} 次）：位置可能不准，或者这个软件里有两个长得像的`, 0.5 + 0.1 * used * unsure);
      if ((E.ev.shOk || 0) >= 3 && E.ev.fail >= 2 && E.ev.ok === 0) push(E, "disagree", `别的电脑都说能用（${E.devices || "几"} 台），这台电脑上试了 ${E.ev.fail} 次都不行：可能版本不一样`, 0.9);
      const a2 = E.role && avg.get(E.role);
      if (a2 && a2.n >= 2 && E.rel) { const d = Math.hypot(E.rel.x + E.rel.w / 2 - a2.x / a2.n, E.rel.y + E.rel.h / 2 - a2.y / a2.n); if (d > 0.35) push(E, "odd", `「${E.name || E.role}」的位置和同类软件差很多（同类软件里一般在 ${Math.round(a2.x / a2.n * 100)}%、${Math.round(a2.y / a2.n * 100)}% 处）`, 0.4 + d); }
      if (B.p <= 0.3 && B.n >= 3) push(E, "bad", `点了老没反应（可信度 ${Math.round(B.p * 100)}%）：要是它其实能用，点「对」`, 0.45);
    }
    for (const [k, q] of Object.entries(b.quirks.dbl || {})) if (q.ok === 1 && q.single >= 1) out.push({ key: null, quirk: k, name: k, kind: "quirk", why: `只看到过一次「单击不行、双击才行」：再看几次才算数`, score: 0.3 });
    // 举一反三学来的（一类东西点了会怎样）：会拦住没点过的东西，学歪了影响大——老师没确认过的放上来
    for (const [k, C] of Object.entries(b.cls || {})) if (!C.ok && (C.ov || 0) >= 2 && (C.detour || 0) >= C.ov * 0.6) out.push({ key: k, cls: true, name: clsCn(k), kind: "predict", why: `以为点${clsCn(k)}都会弹${C.say ? "「" + C.say + "」" : "一个框"}、只能关掉（${C.ov} 次），没点过的也会提醒：要是不对，点「不对」`, score: 0.55 + 0.05 * Math.min(5, C.ov) });
    // 两两比界面像不像：每个界面的地标先变成集合（以前每一对都重建一遍）
    const sc = Object.values(b.scr), sets = sc.map((x) => new Set(x.anchors || []));
    for (let i = 0; i < sc.length; i++) for (let j = i + 1; j < sc.length; j++) { const J = scrSimSet(b, sets[i], sets[j]); if (J >= 0.3 && J < 0.5) out.push({ key: null, screens: [sc[i].id, sc[j].id], name: [sc[i], sc[j]].map((x) => "「" + labelOf(b, x).slice(0, 2).map((k) => k.split("@")[0]).join("·") + "」").join(" 和 "), kind: "screens", why: `这两个界面很像（地标重合 ${Math.round(J * 100)}%）：可能是同一个界面被认成了两个`, score: 0.35 }); }
    return out.sort((p, q) => q.score - p.score).slice(0, 12);
  }

  return { observe, screen, outcome, llmSaid, verdict, pick, veto, wantDouble, expect, advise, share, adopt, summary, list, audit, flush, stat: () => ({ ...stat }), keyOf, relOf, book,
    predict, hint, demo, closed, dragNote, dragOf, pressNote, pressOf, viaNote, viaOf, routeHere, reveal, revealFail, effOf, escNote, effOfEl, expectShows, reactOf, foundVia, undoNote, undoPlan, meaning, lookNote, lookOf, winNote, winOf, typeNote, typeOf, EFF_CN, plan, logic, canonKey, knownOverlay, clsOf, clsCn, RES, RESCN, structNote, structOf, soundNote, soundOf, SOUND_SAY, iconNote, iconOf, iconAny, langNote, langOf };
}

module.exports = { create, belief, roleOf, catOf, ROLES, W };
