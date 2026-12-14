// 测试用的假 Windows 桌面：一个读不出按钮的「酷狗音乐」（自己画界面）开在 1920×1080 的屏幕上。
//   · 像素是真画出来的：方块指纹、本地 CV 都真的在上面跑；点击、打字真的改变画面（还带一点延迟，像真软件那样慢半拍）
//   · 假 OCR：照着「屏幕上每段字在哪」读，读法学 Windows OCR——同一行挨得近的连成一行、中文一个字一个词、偶尔认错形近字
//   · 假端口：酷狗只报标题栏上的三个按钮（和真的自绘软件一样，几乎读不出东西）
//   · 和 grid/app/pcwin.js 一样的接口：caps / stream（视频流：画面变了才推一帧）/ ocr / uiFast / winRect / mask / input / grab / windows / focus / open
//   · 手（core/hand.js）要的：intent（意图层，记下来带时间）/ handCaps / watch / onUser（老师的手）/ clipFiles / cursor
//   · opt.app="wechat"：换成一个「微信」（会话列表、聊天记录、输入框、发送），d.incoming(谁, 说什么) 模拟别人发来消息
//   · d.user(e)：模拟老师亲手动鼠标键盘（钩子报上来的是真人的输入；捞小智自己发的模拟输入不报）
//   · opt.gray：这几首歌「暂无音源」——歌名是灰的，点了弹出「歌曲暂无音源」的框，右边内容区整片压暗（半透明黑罩），
//     罩子底下点了没用；框上有「查看歌曲评论」和右上角的 ×（Esc 也能关）。正在放的歌歌名是蓝的。opt.extraSongs：曲库里多几首
//   · opt.glyphs="line"|"solid"|"thin"|"bold"：图标照真的样子画（test/fake-icons.js，和捞小智的原型分开画），鼠标移上去底色变亮 / 变暗，
//     停 0.6 秒冒出提示（软件自己说它叫什么）。微信多一竖排图标（聊天、通讯录、收藏、聊天文件、朋友圈，最下面 ≡ 更多 → 菜单里有「设置」→ 设置窗口），
//     聊天右上角 ⋯（聊天信息）、输入框上面一排（表情 → 表情面板、文件、截图、聊天记录）、窗口右上角 — □ ×；酷狗顶部多 ‹ › 刷新、≡ 主菜单、— □ ×
//   · opt.hoverFill：鼠标停上去铺一条实心亮底（往右长出一截，像带字的亮条）、图标换色（像真酷狗），不是淡淡一层
//   · opt.noSendClick：软件不认 SendInput 的按下 / 松开（移过去有反应、点下去没反应），down / up 带 via: "post"（投进窗口的）才认；opt.post=false：驱动投不了
//   · opt.ads：酷狗首页一条横幅广告（左上角写着「广告」、右上角一个小 ×、中间「立即领取」）；点横幅进「会员活动页」，点小 × 关掉
//   · opt.blank：微信刚打开、还没选中任何会话——右边只有一块灰底（没有标题、聊天记录、工具栏、输入区、发送）；点一个会话才出来
//   · opt.scale（1.25 / 1.5，屏幕缩放）、opt.screen { w, h }（屏幕多大）、opt.winSize { w, h }（窗口多大）：界面照 100% 画，
//     再像真软件那样换算——靠左 / 靠上的跟着左上角，靠右 / 靠下的跟着右下角，横跨的面板跟着拉宽，字和图标按比例放大
//   · opt.settingsIn="info"：微信「改版」了——≡ 菜单里没有「设置」了，挪到了右上角 ⋯（聊天信息）那一栏的最下面
//   · opt.promo：搜索框里打完字冒出「限时特惠」弹窗（罩住主区，× / Esc 关）
//   · opt.adPopup：一打开就弹一个开屏广告，右上角「跳过 3」倒数；点跳过关掉，点广告本身进「会员活动页」
"use strict";
const R = require("../core/raster");
const FRAME = require("../core/sight-frame");
const FI = require("./fake-icons");

const W = 1920, H = 1080;
const WIN0 = { x: 300, y: 150, w: 1200, h: 750 };
const SONGS = [["晴天", "周杰伦", "叶惠美", "04:29"], ["七里香", "周杰伦", "七里香", "04:59"], ["稻香", "周杰伦", "魔杰座", "03:43"], ["夜曲", "周杰伦", "十一月的萧邦", "03:46"],
  ["青花瓷", "周杰伦", "我很忙", "03:59"], ["告白气球", "周杰伦", "床边故事", "03:35"], ["搁浅", "周杰伦", "七里香", "04:00"], ["以父之名", "周杰伦", "叶惠美", "05:42"]];
const CJK = /[㐀-鿿]/;
const textW = (s, size) => [...s].reduce((a, c) => a + (CJK.test(c) ? size : Math.round(size * 0.58)), 0);

function create(opt = {}) {
  const WIN = { ...WIN0, ...(opt.win || {}) };
  // 放教程视频的窗口（opt.video）：在酷狗窗口右边，画面在里面
  const VWIN = { x: 1510, y: 600, w: 400, h: 260 }, VID = { x: 1520, y: 636, w: 376, h: 208 };
  const CAT = [...SONGS, ...(opt.extraSongs || [])];
  const GRAY = new Set(opt.gray || []);   // opt.win：窗口挪个地方（测经验能不能换个位置照样用）
  const lag = opt.lag == null ? 90 : opt.lag;
  // ---------- 缩放、窗口大小：界面照 100%（逻辑坐标）画，出口换算成屏幕上的像素 ----------
  const SC = opt.scale || 1; let XF = SC !== 1 || !!opt.screen || !!opt.winSize;   // 窗口被拖动 / 拉大 / 最大化以后也走这套换算
  const SW = opt.screen ? opt.screen.w : Math.round(W * SC), SH = opt.screen ? opt.screen.h : Math.round(H * SC);
  const WP = { w: opt.winSize ? opt.winSize.w : Math.round(WIN.w * SC), h: opt.winSize ? opt.winSize.h : Math.round(WIN.h * SC) };
  WP.x = Math.max(0, Math.min(SW - WP.w, Math.round(WIN.x * SC))); WP.y = Math.max(0, Math.min(SH - 48 * SC - WP.h, Math.round(WIN.y * SC)));
  const inWin = (x, y) => x >= WIN.x - 1 && x <= WIN.x + WIN.w + 1 && y >= WIN.y - 1 && y <= WIN.y + WIN.h + 1;
  // 一条边换算：在窗口里，靠左半边的跟着窗口左边，靠右半边的跟着右边；窗口外的（桌面、任务栏）按屏幕同样算
  const mx = (v, win) => win ? (v - WIN.x < WIN.w / 2 ? WP.x + (v - WIN.x) * SC : WP.x + WP.w - (WIN.x + WIN.w - v) * SC) : (v < W / 2 ? v * SC : SW - (W - v) * SC);
  const my = (v, win) => win ? (v - WIN.y < WIN.h / 2 ? WP.y + (v - WIN.y) * SC : WP.y + WP.h - (WIN.y + WIN.h - v) * SC) : (v < H / 2 ? v * SC : SH - (H - v) * SC);
  const ux = (p) => { if (p >= WP.x && p <= WP.x + WP.w) return p - WP.x < WP.w / 2 ? WIN.x + (p - WP.x) / SC : WIN.x + WIN.w - (WP.x + WP.w - p) / SC; return p < SW / 2 ? p / SC : W - (SW - p) / SC; };
  const uy = (p) => { if (p >= WP.y && p <= WP.y + WP.h) return p - WP.y < WP.h / 2 ? WIN.y + (p - WP.y) / SC : WIN.y + WIN.h - (WP.y + WP.h - p) / SC; return p < SH / 2 ? p / SC : H - (SH - p) / SC; };
  const r1 = (v) => Math.round(v * 10) / 10;
  function xform(w) {
    const tw = w.kind === "text" ? textW(w.text, w.size) : w.w, th = w.kind === "text" ? w.size : w.h, win = inWin(w.x + tw / 2, w.y + th / 2) || inWin(w.x + tw / 2, w.y);   // 从窗口边上开始往外的（列表下面那一截）也跟着窗口
    if (w.kind === "text") { const size = Math.max(6, Math.round(w.size * SC)), nw = textW(w.text, size), cx = w.x + tw / 2 - (win ? WIN.x : 0), cy = w.y + th / 2 - (win ? WIN.y : 0);
      const x = cx < (win ? WIN.w : W) / 2 ? mx(w.x, win) : mx(w.x + tw, win) - nw, y = cy < (win ? WIN.h : H) / 2 ? my(w.y, win) : my(w.y + th, win) - size; return { ...w, x: Math.round(x), y: Math.round(y), size }; }
    if (w.kind === "icon" || w.kind === "button") { const nw = Math.round(w.w * SC), nh = Math.round(w.h * SC); return { ...w, x: Math.round(mx(w.x + w.w / 2, win) - nw / 2), y: Math.round(my(w.y + w.h / 2, win) - nh / 2), w: nw, h: nh }; }
    const x0 = mx(w.x, win), x1 = mx(w.x + w.w, win), y0 = my(w.y, win), y1 = my(w.y + w.h, win);
    return { ...w, x: Math.round(x0), y: Math.round(y0), w: Math.max(1, Math.round(x1 - x0)), h: Math.max(1, Math.round(y1 - y0)) };
  }
  // 光标在「逻辑坐标」里的位置（悬停、滚轮、哪块能打字这些按 100% 的区域判断）
  const lcur = () => (XF ? { x: ux(st.cur.x * (SW - 1)), y: uy(st.cur.y * (SH - 1)) } : { x: st.cur.x * (W - 1), y: st.cur.y * (H - 1) });
  void r1;
  const st = { minds: [], mindNow: null, page: "home", search: "", focused: false, playing: null, paused: false, results: [], fg: 7, loadingUntil: 0, clicks: [], ocrCalls: 0, ocrPx: 0, paints: 0, pixelRows: 0, uia: 0, inputs: 0, pending: [],
    intents: [], inputLog: [], hung: false, hungInputs: 0, aliveCalls: 0, watching: false, clip: null, cur: { x: 0.5, y: 0.5 }, ctrl: false, modal: null, modals: 0, blockedClicks: 0,
    chat: "张三", chats: { 张三: [{ me: false, text: "在吗" }], 张珊: [{ me: false, text: "明天几点开会" }], 李四: [], 文件传输助手: [] }, unread: {}, inputText: "", inputFiles: [], userClicks: [] };
  const WECHAT = opt.app === "wechat", NOTEPAD = opt.app === "notepad", TITLE = WECHAT ? "微信" : NOTEPAD ? "无标题 - 记事本" : "酷狗音乐";
  // 记事本（opt.app = "notepad"）：正文、光标、点在哪；opt.dropdown：酷狗点进搜索框以后冒出的热搜下拉（画了几次）
  Object.assign(st, { npText: "", npFocus: false, npClicks: [], edCalls: 0, ddShown: 0, ddClicks: 0 });
  const G = opt.glyphs || null, T0 = Date.now();   // 图标照真的样子画、有悬停和提示
  const GLYPH_OF = { 搜索: "search", 设置: "settings", 播放: "play", 暂停: "pause", 收藏: "like", 上一首: "prev", 下一首: "next", 表情: "emoji", 文件: "folder", 语音: "volume" };
  Object.assign(st, { sw: {}, cover: null, coverClicks: 0, dropped: 0, uiaDos: 0, posted: 0 });
  Object.assign(st, { grab: false, grabUntil: 0, escAt: 0, swallowed: 0, grabLog: [], seek: 0.1, seekDrags: 0, seekClicks: 0, edrag: null, picked: new Set(), anchor: null, shift: false });
  Object.assign(st, { menu: null, wsettings: false, winfo: false, emoji: false, wside: "", adClosed: false, adPop: !!opt.adPopup, hoverKey: "", hoverSince: 0 });
  // 会话很多（opt.chats）：列表要往下滚才看得到后面的（「文件传输助手」常在下面）；{ name, msgs } 可以带语音消息 { me:false, voice:{ secs, text } }
  if (opt.chats) { st.chats = {}; for (const c of opt.chats) { const nm = typeof c === "string" ? c : c.name; st.chats[nm] = typeof c === "string" ? [{ me: false, text: "好的" }] : (c.msgs || []).slice(); } st.chat = Object.keys(st.chats)[0]; }
  if (opt.blank) st.chat = null;
  Object.assign(st, { tray: !!opt.tray, listScroll: 0, msgOff: 0, focusIn: "", wsearch: "", audioOn: false, sounds: [], lastVoice: null, mute: !!opt.mute, vol: opt.vol == null ? 0.6 : opt.vol, wheels: 0 });
  const listNames = () => { const all = Object.keys(st.chats); return st.wsearch ? all.filter((n) => n.includes(st.wsearch)) : all; };
  const listeners = new Set();
  const now = () => Date.now();
  // 动作的结果慢半拍才出现在屏幕上（真软件都这样）
  const later = (fn, ms = lag) => { const t = now() + ms; st.pending.push({ t, fn }); };
  function flush() { const n = now(); st.pending.sort((a, b) => a.t - b.t); while (st.pending.length && st.pending[0].t <= n) st.pending.shift().fn(); }

  // 界面：一组「部件」，按顺序画；带 text 的 OCR 读得到；带 click 的点得动
  function layout() {
    flush();
    const L = [];
    const add = (w) => { L.push(w); return w; };
    add({ kind: "panel", x: 0, y: 0, w: W, h: H, color: [40, 90, 140] });                                     // 桌面
    add({ kind: "panel", x: 0, y: H - 48, w: W, h: 48, color: [30, 30, 30] });                                // 任务栏
    for (let i = 0; i < 6; i++) add({ kind: "icon", x: 12 + i * 56, y: H - 40, w: 32, h: 32, color: [200, 200, 200], name: "任务栏图标" + i });
    add({ kind: "text", text: "10:24", x: W - 70, y: H - 32, size: 14, color: [230, 230, 230] });
    if (WECHAT) { wechat(add); const L2 = hoverFx(L); return XF ? L2.map(xform) : L2; }
    if (NOTEPAD) { notepad(add); return XF ? L.map(xform) : L; }
    add({ kind: "panel", x: WIN.x, y: WIN.y, w: WIN.w, h: WIN.h, color: [247, 247, 247] });
    add({ kind: "panel", x: WIN.x, y: WIN.y, w: WIN.w, h: 60, color: [30, 120, 220] });
    add({ kind: "text", text: "酷狗音乐", x: WIN.x + 20, y: WIN.y + 20, size: 18, color: [255, 255, 255] });
    // opt.realSearch：真酷狗的搜索框——框自己不写「搜索」，灰字是一会儿一换的热搜词；放大镜在框里右头，鼠标移上去提示「搜索」；
    //   框里没字时点放大镜什么都不发生（真机上「点搜索框点不动」就是点成了它）；没有边线，浅色底衬在蓝色顶栏上
    const RS = !!opt.realSearch, HOT = ["热搜：海屿你", "大家都在搜：小城夏天", "猜你喜欢：起风了"];
    const box = add({ kind: "input", name: RS ? "" : "搜索框", x: WIN.x + 420, y: WIN.y + 13, w: 300, h: 34, color: RS && !st.focused ? [226, 236, 250] : [255, 255, 255], border: st.focused ? [255, 140, 0] : RS ? null : [200, 200, 200],
      click: () => { st.boxClicks = (st.boxClicks || 0) + 1; if (!opt.deadBox) st.focused = true; } });   // opt.deadBox：点了框也不认（模拟点不进去）
    if (st.search) add({ kind: "text", text: st.search, x: box.x + 12, y: box.y + 10, size: 14, color: [30, 30, 30] });
    else add({ kind: "text", text: RS ? HOT[Math.floor(now() / 3000) % HOT.length] : "搜索音乐、歌手、歌词", x: box.x + 12, y: box.y + 10, size: 14, color: [160, 160, 160] });
    if (RS) add({ kind: "icon", glyph: "search", shape: "ring", name: "搜索", tip: "搜索", x: box.x + box.w - 30, y: box.y + 7, w: 20, h: 20, color: [110, 130, 160], click: () => { if (st.search) doSearch(); else st.glassClicks = (st.glassClicks || 0) + 1; } });
    else add({ kind: "icon", name: "搜索", shape: "ring", x: box.x + box.w + 10, y: WIN.y + 20, w: 20, h: 20, color: [255, 255, 255], click: () => { if (st.search) doSearch(); } });
    add({ kind: "icon", name: "设置", shape: "gear", x: WIN.x + 1080, y: WIN.y + 19, w: 22, h: 22, color: [225, 235, 250], click: () => later(() => { st.page = "settings"; }) });
    if (G) {
      add({ kind: "icon", glyph: "back", name: "后退", tip: "后退", x: WIN.x + 150, y: WIN.y + 20, w: 20, h: 20, color: [225, 235, 250], click: () => later(() => { st.page = "home"; }) });
      add({ kind: "icon", glyph: "forward", name: "前进", tip: "前进", x: WIN.x + 186, y: WIN.y + 20, w: 20, h: 20, color: [225, 235, 250], click: () => {} });
      add({ kind: "icon", glyph: "refresh", name: "刷新", tip: "刷新", x: WIN.x + 222, y: WIN.y + 20, w: 20, h: 20, color: [225, 235, 250], click: () => later(() => { st.refreshed = (st.refreshed || 0) + 1; }) });
      add({ kind: "icon", glyph: "menu", name: "主菜单", tip: "主菜单", menuBtn: true, x: WIN.x + 1040, y: WIN.y + 20, w: 20, h: 20, color: [225, 235, 250], click: () => later(() => { st.menu = st.menu ? null : "main"; }) });
      add({ kind: "icon", glyph: "minimize", name: "最小化", tip: "最小化", x: WIN.x + 1118, y: WIN.y + 21, w: 16, h: 16, color: [255, 255, 255], click: () => {} });
      add({ kind: "icon", glyph: "maximize", name: "最大化", tip: "最大化", x: WIN.x + 1144, y: WIN.y + 21, w: 16, h: 16, color: [255, 255, 255], click: () => later(() => maxToggle()) });
      add({ kind: "icon", glyph: "close", name: "关闭", tip: "关闭", x: WIN.x + 1170, y: WIN.y + 21, w: 16, h: 16, color: [255, 255, 255], click: () => {} });
    } else {
      add({ kind: "text", text: "—", x: WIN.x + 1120, y: WIN.y + 22, size: 14, color: [255, 255, 255] });
      add({ kind: "text", text: "×", x: WIN.x + 1170, y: WIN.y + 20, size: 16, color: [255, 255, 255] });
    }
    // 左边导航
    add({ kind: "panel", x: WIN.x, y: WIN.y + 60, w: 180, h: WIN.h - 130, color: [238, 238, 238] });
    ["发现音乐", "我的音乐", "本地与下载", "最近播放", "我喜欢"].forEach((t, i) => add({ kind: "text", text: t, x: WIN.x + 30, y: WIN.y + 90 + i * 44, size: 15, color: [60, 60, 60], click: () => later(() => { st.page = { 我的音乐: "mine", 发现音乐: "home" }[t] || "other"; st.pageName = t; }) }));
    // 主区域
    const mx = WIN.x + 210, my = WIN.y + 80;
    if (now() < st.loadingUntil) add({ kind: "text", text: "正在搜索…", x: mx + 300, y: my + 200, size: 16, color: [120, 120, 120] });
    else if (st.page === "home") {
      add({ kind: "text", text: "推荐歌单", x: mx, y: my, size: 20, color: [30, 30, 30] });
      ["华语经典", "热门流行", "轻音乐", "学习专注"].forEach((t, i) => { add({ kind: "panel", x: mx + i * 190, y: my + 50, w: 160, h: 160, color: [[230, 120, 80], [90, 160, 220], [120, 200, 140], [200, 160, 220]][i] }); add({ kind: "text", text: t, x: mx + i * 190 + 4, y: my + 222, size: 14, color: [50, 50, 50] }); });
      if (opt.ads && !st.adClosed) {
        const ax = mx, ay = my + 262, aw = 760, ah = 96, goAd = () => later(() => { st.page = "ad"; st.pageName = "会员活动页"; st.adClicks = (st.adClicks || 0) + 1; });
        add({ kind: "panel", x: ax, y: ay, w: aw, h: ah, color: [250, 214, 160], click: goAd });
        add({ kind: "text", text: "会员限时 5 折", x: ax + 120, y: ay + 34, size: 22, color: [120, 60, 20], click: goAd });
        add({ kind: "button", x: ax + aw - 170, y: ay + 30, w: 110, h: 36, color: [240, 90, 40], click: goAd });
        add({ kind: "text", text: "立即领取", x: ax + aw - 147, y: ay + 40, size: 15, color: [255, 255, 255], click: goAd });
        add({ kind: "text", text: "广告", x: ax + 6, y: ay + 5, size: 11, color: [140, 110, 80] });
        const closeAd = () => later(() => { st.adClosed = true; st.adClosedN = (st.adClosedN || 0) + 1; });
        if (G) add({ kind: "icon", glyph: "close", name: "关闭广告", tip: "关闭广告", x: ax + aw - 19, y: ay + 6, w: 12, h: 12, color: [150, 120, 90], click: closeAd });
        else add({ kind: "text", text: "×", x: ax + aw - 18, y: ay + 4, size: 13, color: [150, 120, 90], click: closeAd });
      }
    } else if (st.page === "results") {
      add({ kind: "text", text: "搜索结果", x: mx, y: my, size: 20, color: [30, 30, 30] });
      add({ kind: "text", text: "共 " + st.results.length + " 首", x: mx + 110, y: my + 6, size: 13, color: [140, 140, 140] });
      add({ kind: "button", x: mx + 800, y: my - 4, w: 96, h: 30, color: [255, 140, 0], click: () => later(() => { const s0 = st.results.find((x) => !GRAY.has(x[0])); if (s0) { st.playing = s0; st.paused = false; } }) });
      add({ kind: "text", text: "播放全部", x: mx + 816, y: my + 4, size: 14, color: [255, 255, 255] });
      [["歌曲", 50], ["歌手", 290], ["专辑", 450], ["时长", 670]].forEach(([t, dx]) => add({ kind: "text", text: t, x: mx + dx, y: my + 50, size: 13, color: [150, 150, 150] }));
      st.results.forEach((s, i) => {
        const y = my + 80 + i * 44;
        const gray = GRAY.has(s[0]), on = st.playing && st.playing[0] === s[0];
        const play = () => later(() => { if (gray) { st.modal = { title: "歌曲暂无音源", sub: "暂时听不了这首歌", btn: "查看歌曲评论", song: s[0] }; st.modals++; } else { st.playing = s; st.paused = false; } });
        // opt.rowHover：真酷狗那样——鼠标停在哪一行，那一行整行变深，行尾冒出几个按钮把长歌名挡掉半截（认出来的字跟着变）
        const hov = opt.rowHover && (() => { const c = lcur(); return c.x >= mx - 10 && c.x < mx + 990 && c.y >= y && c.y < y + 40; })();
        // opt.select：单击选中一行，按住 Ctrl 点再加一行（再点一次去掉），按住 Shift 点选一段（st.picked 是选中的行号）
        const pick = opt.select ? () => { if (st.shift && st.anchor != null) { st.picked = new Set(); for (let k = Math.min(st.anchor, i); k <= Math.max(st.anchor, i); k++) st.picked.add(k); } else if (st.ctrl) { if (st.picked.has(i)) st.picked.delete(i); else st.picked.add(i); st.anchor = i; } else { st.picked = new Set([i]); st.anchor = i; } } : undefined;
        add({ kind: "panel", x: mx - 10, y, w: 1000, h: 40, color: st.picked.has(i) ? [205, 225, 250] : hov ? [226, 232, 240] : i % 2 ? [242, 242, 242] : [250, 250, 250], dbl: play, click: pick });
        add({ kind: "text", text: String(i + 1), x: mx + 6, y: y + 12, size: 14, color: [150, 150, 150] });
        add({ kind: "text", text: hov && [...s[0]].length > 4 ? [...s[0]].slice(0, 4).join("") + "…" : s[0], x: mx + 50, y: y + 12, size: 15, color: gray ? [168, 168, 168] : on ? [40, 120, 230] : [30, 30, 30], dbl: play, click: pick });
        if (hov) add({ kind: "icon", name: "更多", shape: "ring", x: mx + 50 + 4 * 15 + 24, y: y + 11, w: 18, h: 18, color: [90, 90, 90], click: () => {} });
        add({ kind: "text", text: s[1], x: mx + 290, y: y + 12, size: 14, color: [90, 90, 90] });
        add({ kind: "text", text: s[2], x: mx + 450, y: y + 12, size: 14, color: [90, 90, 90] });
        add({ kind: "text", text: s[3], x: mx + 670, y: y + 12, size: 14, color: [130, 130, 130] });
        // opt.hoverPlay：真酷狗那样——行尾的播放按钮只有鼠标停在这一行上才出现
        if (!opt.hoverPlay || hov) add({ kind: "icon", name: "播放", shape: "tri", x: mx + 790, y: y + 10, w: 20, h: 20, color: [20, 180, 80], click: play });
        // opt.mvIcon：歌名右边一个小电视（MV），点了弹出 MV，不是放歌
        if (opt.mvIcon) add({ kind: "icon", name: "电视形状", shape: "ring", x: mx + 50 + textW(s[0], 15) + 10, y: y + 11, w: 18, h: 18, color: [120, 120, 120], click: () => later(() => { st.modal = { title: "MV 播放中", sub: s[0], btn: "关闭" }; st.modals++; st.mv = s[0]; }) });
        add({ kind: "icon", name: "收藏", shape: "ring", x: mx + 830, y: y + 11, w: 18, h: 18, color: [200, 80, 80], click: () => {} });
      });
    } else if (st.page === "settings") {
      add({ kind: "text", text: "设置", x: mx, y: my, size: 20, color: [30, 30, 30] });
      // 一行一个开关（整行是一个控件：点字、点开关都行）。opt.uiaOnly：这几个开关鼠标点不动，只认控件自己的接口（像 Windows 设置里有的开关）；
      //   opt.disabled：这几行软件说是禁用的，点了没反应
      [["桌面歌词", "lyrics"], ["开机启动", "boot"], ["清除缓存", "clear"]].forEach(([t, k], i) => {
        const y = my + 60 + i * 56, off = (opt.disabled || []).includes(t), on = !!st.sw[k];
        const flip = () => { if (!off && !(opt.uiaOnly || []).includes(t)) st.sw[k] = !st.sw[k]; };
        add({ kind: "panel", x: mx, y, w: 600, h: 44, color: [246, 246, 246], click: flip, uia: { type: "Button", name: t, en: !off, tg: () => (st.sw[k] ? "on" : "off"), flip: () => { st.sw[k] = !st.sw[k]; } } });
        add({ kind: "text", text: t, x: mx + 16, y: y + 14, size: 15, color: off ? [170, 170, 170] : [30, 30, 30], click: flip });
        add({ kind: "panel", x: mx + 530, y: y + 12, w: 44, h: 20, color: on ? [40, 120, 230] : [200, 200, 200], click: flip });
        add({ kind: "panel", x: on ? mx + 554 : mx + 532, y: y + 14, w: 16, h: 16, color: [255, 255, 255], click: flip });
      });
    } else add({ kind: "text", text: st.page === "ad" ? st.pageName || "会员活动页" : st.pageName || "我的音乐", x: mx, y: my, size: 20, color: [30, 30, 30] });
    // 底部播放条
    const by = WIN.y + WIN.h - 70;
    add({ kind: "panel", x: WIN.x, y: by, w: WIN.w, h: 70, color: [45, 45, 45] });
    add({ kind: "icon", name: "上一首", shape: "ltri", x: WIN.x + 460, y: by + 23, w: 24, h: 24, color: [210, 210, 210], click: () => {} });
    add({ kind: "icon", name: st.playing && !st.paused ? "暂停" : "播放", shape: st.playing && !st.paused ? "bars" : "disc", x: WIN.x + 500, y: by + 17, w: 36, h: 36, color: [240, 240, 240], click: () => later(() => { if (st.playing) st.paused = !st.paused; }) });
    add({ kind: "icon", name: "下一首", shape: "tri", x: WIN.x + 552, y: by + 23, w: 24, h: 24, color: [210, 210, 210], click: () => {} });
    // 正在放的歌的封面（每首歌颜色不同：换歌时画面真的会变）
    if (st.playing) { const k = Math.max(0, SONGS.findIndex((x) => x[0] === st.playing[0])); add({ kind: "panel", x: WIN.x + 606, y: by + 15, w: 40, h: 40, color: [(k * 67 + 40) % 256, (k * 113 + 90) % 256, (k * 29 + 160) % 256] }); }
    add({ kind: "text", text: st.playing ? "正在播放：" + st.playing[0] + " - " + st.playing[1] : "未在播放", x: WIN.x + 660, y: by + 28, size: 14, color: [235, 235, 235] });
    // 进度条：按住圆点拖到哪就放到哪（st.seek 0～1）；在条上点一下也跳过去。opt.dragMoves：这个软件要按住挪够几下才认是拖（有的软件挑剔）
    if (st.playing) {
      const tx = WIN.x + 880, tw = 280, ty = by + 34, at = (fx) => Math.max(0, Math.min(1, ((XF ? ux(fx * (SW - 1)) : fx * (W - 1)) - tx) / tw));
      add({ kind: "panel", x: tx, y: ty - 3, w: tw, h: 6, color: [110, 110, 110], click: () => { st.seek = at(st.cur.x); st.seekClicks++; } });
      add({ kind: "panel", x: tx, y: ty - 3, w: Math.max(1, Math.round(tw * st.seek)), h: 6, color: [40, 160, 255] });
      add({ kind: "icon", name: "进度", shape: "disc", x: tx + Math.round(tw * st.seek) - 7, y: ty - 7, w: 14, h: 14, color: [250, 250, 250], drag: (fx) => { st.seek = at(fx); st.seekDrags++; } });
    }
    // 「歌曲暂无音源」：右边内容区整片压暗（侧边栏、标题栏、播放条不压），中间一个白框；罩子底下点了没用
    if (G && st.menu === "main") {
      const qx = WIN.x + 960, qy = WIN.y + 46;
      add({ kind: "panel", x: qx, y: qy, w: 150, h: 128, color: [255, 255, 255], click: () => {} });
      [["设置", () => later(() => { st.menu = null; st.page = "settings"; })], ["检查更新", () => later(() => { st.menu = null; })], ["关于酷狗", () => later(() => { st.menu = null; })]].forEach(([t, fn], i) => add({ kind: "text", text: t, x: qx + 18, y: qy + 16 + i * 36, size: 14, color: [30, 30, 30], click: fn, menuItem: true }));
    }
    if (st.adPop) {
      const left = Math.max(0, 3 - Math.floor((now() - T0) / 1000)), pw = 440, ph = 300, qx = WIN.x + (WIN.w - pw) / 2, qy = WIN.y + 150;
      const goAd = () => later(() => { st.adPop = false; st.page = "ad"; st.pageName = "会员活动页"; st.adClicks = (st.adClicks || 0) + 1; });
      add({ kind: "panel", x: qx, y: qy, w: pw, h: ph, color: [60, 40, 90], click: goAd });
      add({ kind: "panel", x: qx + 30, y: qy + 60, w: pw - 60, h: 150, color: [220, 120, 160], click: goAd });
      add({ kind: "text", text: "新歌首发 抢先听", x: qx + 120, y: qy + 236, size: 20, color: [255, 255, 255], click: goAd });
      add({ kind: "text", text: left ? "跳过 " + left : "跳过", x: qx + pw - 74, y: qy + 14, size: 14, color: [240, 240, 240], click: () => later(() => { st.adPop = false; st.adSkipped = (st.adSkipped || 0) + 1; }) });
    }
    if (st.modal && st.page !== "results" && !st.modal.any) st.modal = null;
    if (st.modal) {
      const sx = WIN.x + 180, sy = WIN.y + 60, sw = WIN.w - 180, sh = by - sy;
      const block = () => { st.blockedClicks++; };
      add({ kind: "scrim", x: sx, y: sy, w: sw, h: sh, a: opt.scrimA || 0.45, color: opt.scrimColor || [0, 0, 0], click: block, dbl: block });
      const pw = 440, ph = 200, px = Math.round(sx + (sw - pw) / 2), py = Math.round(sy + (sh - ph) / 2 - 20);
      add({ kind: "panel", x: px, y: py, w: pw, h: ph, color: [255, 255, 255], click: () => {}, dbl: () => {} });
      add({ kind: "text", text: st.modal.title, x: px + 36, y: py + 40, size: 18, color: [20, 20, 20] });
      add({ kind: "text", text: st.modal.sub, x: px + 36, y: py + 76, size: 14, color: [120, 120, 120] });
      add({ kind: "button", x: px + 36, y: py + 130, w: pw - 72, h: 40, color: [20, 130, 240], click: () => later(() => { st.modal = null; st.page = "comments"; st.pageName = "歌曲评论"; }) });
      add({ kind: "text", text: st.modal.btn, x: px + pw / 2 - 45, y: py + 141, size: 15, color: [255, 255, 255] });
      add({ kind: "text", text: "×", x: px + pw - 34, y: py + 14, size: 18, color: [120, 120, 120], click: () => later(() => { st.modal = null; }) });
    }
    // 点进搜索框以后，框正下方冒出热搜 / 搜索历史的下拉（opt.dropdown，真软件这样）：白底、细灰边，盖在下面的内容上；点里面的一项就搜它
    if (opt.dropdown && st.focused && st.page !== "results" && !st.modal) {
      st.ddShown++;
      const bx = { x: WIN.x + 420, y: WIN.y + 13, w: 300, h: 34 }, dx = bx.x, dy = bx.y + bx.h + 6, dw = 380, dh = 270;   // 真酷狗的下拉差不多这么大（热搜 + 历史）
      add({ kind: "panel", x: dx + 2, y: dy + 2, w: dw + 4, h: dh + 4, color: [205, 205, 205] });   // 影子
      add({ kind: "panel", x: dx - 2, y: dy - 2, w: dw + 4, h: dh + 4, color: [170, 170, 170] });   // 边
      add({ kind: "panel", x: dx, y: dy, w: dw, h: dh, color: [255, 255, 255], click: () => {} });
      add({ kind: "text", text: "热门搜索", x: dx + 14, y: dy + 12, size: 13, color: [150, 150, 150] });
      ["起风了", "海屿你", "稻香", "七里香", "搜索历史：夜曲"].forEach((t, i) => add({ kind: "text", text: i < 4 ? `${i + 1} ${t}` : t, x: dx + 14, y: dy + 46 + i * 42, size: 15, color: [30, 30, 30], click: () => { st.ddClicks++; later(() => { st.search = t.replace(/^搜索历史：/, ""); doSearch(); }); } }));
    }
    const L3 = hoverFx(L), L4 = XF ? L3.map(xform) : L3;
    // 别的软件的通知盖在上面（屏幕坐标）：画在最上面
    if (st.cover) { const C = st.cover; L4.push({ kind: "panel", x: C.x, y: C.y, w: C.w, h: C.h, color: [40, 44, 52] }, { kind: "text", text: C.title + " 新消息", x: C.x + 14, y: C.y + 14, size: 14, color: [240, 240, 240] }); }
    return L4;
  }
  // 鼠标停在一个能点的图标 / 按钮 / 菜单项上：它的底色变亮（深色背景上）或变暗（浅色背景上）；停够 0.6 秒，旁边冒出提示
  function hoverFx(L) {
    if (!G) return L;
    const cp = lcur(), inR = (w, m = 3) => cp.x >= w.x - m && cp.x <= w.x + w.w + m && cp.y >= w.y - m && cp.y <= w.y + w.h + m;
    let hi = -1;
    for (let i = L.length - 1; i >= 0; i--) {
      const w = L[i], ww = w.kind === "text" ? { x: w.x, y: w.y, w: textW(w.text, w.size), h: w.size } : w;
      if (!inR(ww)) continue;
      if (((w.kind === "icon" || w.kind === "button") && (w.click || w.tip)) || (w.kind === "text" && w.menuItem)) { hi = i; break; }
      if (w.kind === "panel" && w.color && !w.popup && w.w > 80) break;   // 被一大块挡着
    }
    const hw = hi >= 0 ? L[hi] : null, key = hw ? `${hw.kind}${hw.x},${hw.y}${hw.name || hw.text || ""}` : "";
    if (key !== st.hoverKey) { st.hoverKey = key; st.hoverSince = now(); }
    if (!hw) return L;
    // 底下是什么颜色：深就提亮，浅就压暗
    let bg = [240, 240, 240];
    for (let i = hi - 1; i >= 0; i--) { const w = L[i]; if ((w.kind === "panel" || w.kind === "button") && cp.x >= w.x && cp.x <= w.x + w.w && cp.y >= w.y && cp.y <= w.y + w.h) { bg = w.color; break; } }
    const dark = (bg[0] * 77 + bg[1] * 150 + bg[2] * 29) / 256 < 128;
    const box = hw.kind === "text" ? { x: hw.x - 10, y: hw.y - 7, w: Math.max(110, textW(hw.text, hw.size) + 20), h: hw.size + 14 } : hw.kind === "button" ? { x: hw.x, y: hw.y, w: hw.w, h: hw.h } : { x: hw.x - 5, y: hw.y - 5, w: hw.w + 10, h: hw.h + 10 };
    // opt.hoverFill：像酷狗那样，鼠标停上去整块铺一层实心的亮底（比图标大一圈），图标本身也换个颜色——一下子变得很多
    if (opt.hoverFill && hw.kind !== "text") { const f = { x: hw.x - 6, y: hw.y - 6, w: hw.w + 52, h: hw.h + 12 }; L.splice(hi, 0, { kind: "button", ...f, color: dark ? [70, 150, 240] : [210, 228, 252] }); L[hi + 1] = { ...hw, color: dark ? [255, 255, 255] : [30, 110, 230] }; }
    else L.splice(hi, 0, { kind: "scrim", ...box, color: dark ? [255, 255, 255] : [0, 0, 0], a: dark ? 0.16 : 0.08 });
    if (hw.tip && now() - st.hoverSince >= (opt.tipMs || 600)) {
      const tw = textW(hw.tip, 12) + 16, tx = Math.min(W - tw - 4, cp.x + 12), ty = Math.min(H - 30, cp.y + 22);
      L.push({ kind: "input", x: tx, y: ty, w: tw, h: 24, color: [255, 255, 255], border: [200, 200, 200] });
      L.push({ kind: "text", text: hw.tip, x: tx + 8, y: ty + 6, size: 12, color: [50, 50, 50] });
    }
    return L;
  }
  // ---------- 假微信 ----------
  const sendInput = () => {
    const msgs = st.chats[st.chat];
    for (const f of st.inputFiles) msgs.push({ me: true, file: require("path").basename(f) });
    if (st.inputText) msgs.push({ me: true, text: st.inputText });
    st.inputText = ""; st.inputFiles = [];
  };
  // 记事本：标题栏、菜单（文件 编辑 查看）、一整块白的正文区（和窗口一样白：没边、没字，世界引擎从画面上看不出是个东西）、状态栏
  const NP_DOC = () => ({ x: WIN.x, y: WIN.y + 84, w: WIN.w, h: WIN.h - 84 - 30 });
  function notepad(add) {
    add({ kind: "panel", x: WIN.x, y: WIN.y, w: WIN.w, h: WIN.h, color: [255, 255, 255] });
    add({ kind: "panel", x: WIN.x, y: WIN.y, w: WIN.w, h: 44, color: [236, 236, 236] });
    add({ kind: "text", text: TITLE, x: WIN.x + 16, y: WIN.y + 14, size: 14, color: [30, 30, 30] });
    ["文件", "编辑", "查看"].forEach((t, i) => add({ kind: "text", text: t, x: WIN.x + 16 + i * 60, y: WIN.y + 56, size: 14, color: [30, 30, 30], click: () => {} }));
    const D = NP_DOC();
    add({ kind: "panel", x: D.x, y: D.y, w: D.w, h: D.h, color: [255, 255, 255], doc: true, click: () => {} });
    const lines = String(st.npText).split("\n");
    lines.forEach((ln, i) => { if (ln) add({ kind: "text", text: ln, x: D.x + 14, y: D.y + 12 + i * 26, size: 16, color: [20, 20, 20] }); });
    if (st.npFocus) { const last = lines[lines.length - 1] || ""; add({ kind: "panel", x: D.x + 14 + textW(last, 16) + 1, y: D.y + 10 + (lines.length - 1) * 26, w: 2, h: 20, color: [20, 20, 20] }); }   // 光标
    add({ kind: "panel", x: WIN.x, y: WIN.y + WIN.h - 30, w: WIN.w, h: 30, color: [243, 243, 243] });
    add({ kind: "text", text: `行 ${lines.length}，列 ${[...(lines[lines.length - 1] || "")].length + 1}`, x: WIN.x + 16, y: WIN.y + WIN.h - 22, size: 12, color: [80, 80, 80] });
    add({ kind: "text", text: "UTF-8", x: WIN.x + WIN.w - 80, y: WIN.y + WIN.h - 22, size: 12, color: [80, 80, 80] });
  }
  function wechat(add) {
    add({ kind: "panel", x: WIN.x, y: WIN.y, w: WIN.w, h: WIN.h, color: [245, 245, 245] });
    add({ kind: "panel", x: WIN.x, y: WIN.y, w: 56, h: WIN.h, color: [46, 46, 46] });
    add({ kind: "panel", x: WIN.x + 10, y: WIN.y + 20, w: 36, h: 36, color: [90, 160, 220] });
    if (G) {
      const SB = [["chat", "聊天"], ["user", "通讯录"], ["star", "收藏"], ["folder", "聊天文件"], ["image", "朋友圈"]];
      SB.forEach(([g, tip], i) => add({ kind: "icon", glyph: g, name: tip, tip, x: WIN.x + 17, y: WIN.y + 84 + i * 52, w: 22, h: 22, color: (st.wside || "聊天") === tip ? [7, 193, 96] : [160, 160, 160], click: () => later(() => { st.wside = tip; }) }));
      add({ kind: "icon", glyph: "menu", name: "更多", tip: "更多", menuBtn: true, x: WIN.x + 17, y: WIN.y + WIN.h - 46, w: 22, h: 22, color: [160, 160, 160], click: () => later(() => { st.menu = st.menu ? null : "more"; }) });
    }
    add({ kind: "panel", x: WIN.x + 56, y: WIN.y, w: 294, h: WIN.h, color: [232, 232, 232] });
    // 会话列表：滚轮在列表上能滚；露出一半的那一行照样画（被上面的搜索栏、下面的窗口边挡住），像真软件那样裁掉；鼠标停在列表上才显出细细的滚动条
    const LT = WIN.y + 56, LB = WIN.y + WIN.h, open = (name) => () => later(() => { st.chat = name; st.unread[name] = 0; st.focused = false; st.focusIn = ""; st.msgOff = 0; st.wsearch = ""; });
    const names = listNames();
    names.forEach((name, i) => {
      const y = LT + i * 64 - st.listScroll, msgs = st.chats[name], lastM = msgs[msgs.length - 1];
      if (y + 64 <= LT || y >= LB) return;
      add({ kind: "panel", x: WIN.x + 56, y, w: 294, h: 64, color: name === st.chat ? [200, 200, 200] : [232, 232, 232], click: open(name) });
      add({ kind: "panel", x: WIN.x + 68, y: y + 12, w: 40, h: 40, color: [[220, 120, 90], [120, 170, 90], [90, 130, 210], [80, 180, 140]][i % 4] });
      if (st.unread[name]) add({ kind: "panel", x: WIN.x + 100, y: y + 6, w: 14, h: 14, color: [235, 60, 60] });
      add({ kind: "text", text: name, x: WIN.x + 118, y: y + 14, size: 15, color: [30, 30, 30], click: open(name) });
      if (lastM) add({ kind: "text", text: (lastM.file ? "[文件]" : lastM.voice ? "[语音]" : lastM.text).slice(0, 12), x: WIN.x + 118, y: y + 40, size: 12, color: [150, 150, 150] });
    });
    // 搜索栏：和真微信一样，浅灰底上一个更灰一点的圆角框、没有边线
    add({ kind: "panel", x: WIN.x + 56, y: WIN.y, w: 294, h: 56, color: [247, 247, 247], click: () => {} });            // 搜索栏挡住滚上去的那一截
    add({ kind: "panel", x: WIN.x + 56, y: LB, w: 294, h: 70, color: [40, 90, 140], click: () => {} });                 // 窗口下边以外是桌面
    const sOn = st.focused && st.focusIn === "search";
    add({ kind: "input", x: WIN.x + 66, y: WIN.y + 14, w: 240, h: 28, color: sOn ? [255, 255, 255] : [226, 226, 226], border: sOn ? [7, 193, 96] : null, click: () => { st.focused = true; st.focusIn = "search"; } });
    // 真微信：框里左边一个放大镜，「搜索」两个字在它右边。点放大镜本身不会让框亮起来（最坏的情形：只有点框里才能打字）
    add({ kind: "icon", glyph: "search", name: "搜索图标", x: WIN.x + 74, y: WIN.y + 18, w: 18, h: 18, color: [150, 150, 150], click: () => { st.glassClicks = (st.glassClicks || 0) + 1; } });
    const sx = WIN.x + 98;
    if (st.wsearch) add({ kind: "text", text: st.wsearch, x: sx, y: WIN.y + 20, size: 13, color: [30, 30, 30] });
    else add({ kind: "text", text: "搜索", x: sx, y: WIN.y + 20, size: 13, color: [170, 170, 170] });
    const tot = names.length * 64, vis = LB - LT, cp = lcur();
    if (tot > vis && cp.x >= WIN.x + 56 && cp.x < WIN.x + 350 && cp.y >= LT && cp.y < LB) add({ kind: "panel", x: WIN.x + 342, y: LT + Math.round(st.listScroll / tot * vis), w: 5, h: Math.max(24, Math.round(vis / tot * vis)), color: [190, 190, 190] });
    const px = WIN.x + 360;
    // 还没选中会话（opt.blank 刚打开）：右边只有一块灰底和一个淡淡的标志；窗口右上角的按钮照样有
    if (!st.chat) {
      add({ kind: "panel", x: px + 360, y: WIN.y + 300, w: 120, h: 100, color: [226, 226, 226] });
      if (G) {
        [["minimize", "最小化", 1110], ["maximize", "最大化", 1140], ["close", "关闭", 1170]].forEach(([g, tip, dx]) => add({ kind: "icon", glyph: g, name: tip, tip, x: WIN.x + dx - 1200 + WIN.w, y: WIN.y + 5, w: 14, h: 14, color: [110, 110, 110], click: g === "maximize" ? () => later(() => maxToggle()) : g === "minimize" ? () => later(() => { st.wmin = true; }) : () => {} }));
      }
    } else {
      add({ kind: "text", text: st.wside && st.wside !== "聊天" ? st.wside : st.chat, x: px + 30, y: WIN.y + 20, size: 18, color: [20, 20, 20] });
      if (G) {
        add({ kind: "icon", glyph: "more", name: "聊天信息", tip: "聊天信息", x: WIN.x + WIN.w - 46, y: WIN.y + 30, w: 20, h: 20, color: [120, 120, 120], click: () => later(() => { st.winfo = !st.winfo; }) });
        [["minimize", "最小化", 1110], ["maximize", "最大化", 1140], ["close", "关闭", 1170]].forEach(([g, tip, dx]) => add({ kind: "icon", glyph: g, name: tip, tip, x: WIN.x + dx - 1200 + WIN.w, y: WIN.y + 5, w: 14, h: 14, color: [110, 110, 110], click: g === "maximize" ? () => later(() => maxToggle()) : g === "minimize" ? () => later(() => { st.wmin = true; }) : () => {} }));
      }
      add({ kind: "panel", x: px, y: WIN.y + 58, w: WIN.x + WIN.w - px, h: 1, color: [220, 220, 220] });
      // 侧栏切到「通讯录 / 收藏 / 聊天文件 / 朋友圈」：右边整块换成那一页（真微信就是这样；按 Esc 回不去，要点「聊天」才回来）
      if (st.wside && st.wside !== "聊天") {
        const ROWS = { 通讯录: ["新的朋友", "群聊", "标签", "公众号", "张三", "李四"], 收藏: ["全部收藏", "最近使用", "链接", "图片与视频"], 聊天文件: ["全部文件", "最近使用", "文档", "图片"], 朋友圈: ["朋友圈", "张三：周末去爬山", "李四：新年快乐"] }[st.wside] || [st.wside];
        ROWS.forEach((t, i) => { add({ kind: "panel", x: px + 20, y: WIN.y + 80 + i * 52, w: 300, h: 44, color: [250, 250, 250] }); add({ kind: "text", text: t, x: px + 36, y: WIN.y + 92 + i * 52, size: 15, color: [30, 30, 30] }); });
      } else {
      const allM = st.chats[st.chat], endM = allM.length - st.msgOff;
      allM.slice(Math.max(0, endM - 8), endM).forEach((m, i) => {
        const y = WIN.y + 90 + i * 56;
        const t = m.file ? m.file : m.voice ? m.voice.secs + "\"" : m.text, tw = textW(t, 15) + 24 + (m.file ? 34 : 0) + (m.voice ? 40 + m.voice.secs * 6 : 0), play = m.voice ? () => playVoice(m.voice) : undefined;
        if (!m.me) {
          add({ kind: "panel", x: px + 20, y, w: 36, h: 36, color: [220, 120, 90] });
          add({ kind: "panel", x: px + 66, y, w: tw, h: 38, color: [255, 255, 255], click: play });
          if (m.voice) add({ kind: "icon", name: "语音", shape: "ring", x: px + 76, y: y + 10, w: 18, h: 18, color: [90, 90, 90], click: play });
          add({ kind: "text", text: t, x: px + 78 + (m.voice ? 26 : 0), y: y + 11, size: 15, color: [30, 30, 30], click: play });
        } else {
          const x1 = WIN.x + WIN.w - 70;
          add({ kind: "panel", x: x1 + 14, y, w: 36, h: 36, color: [90, 160, 220] });
          add({ kind: "panel", x: x1 - tw, y, w: tw, h: 38, color: m.file ? [255, 255, 255] : [149, 236, 105] });
          if (m.file) add({ kind: "panel", x: x1 - tw + 10, y: y + 8, w: 22, h: 22, color: [70, 120, 220] });
          add({ kind: "text", text: t, x: x1 - tw + 12 + (m.file ? 34 : 0), y: y + 11, size: 15, color: [30, 30, 30] });
        }
      });
      // 工具栏 + 输入区 + 发送
      add({ kind: "panel", x: px, y: WIN.y + 550, w: WIN.x + WIN.w - px, h: 1, color: [220, 220, 220] });
      add({ kind: "icon", name: "表情", shape: "ring", tip: "表情", x: px + 20, y: WIN.y + 562, w: 20, h: 20, color: [110, 110, 110], click: G ? () => later(() => { st.emoji = !st.emoji; }) : () => {} });
      add({ kind: "icon", name: "文件", shape: "gear", tip: "发送文件", x: px + 56, y: WIN.y + 562, w: 20, h: 20, color: [110, 110, 110], click: () => {} });
      if (G) {
        add({ kind: "icon", glyph: "scissors", name: "截图", tip: "截图", x: px + 92, y: WIN.y + 562, w: 20, h: 20, color: [110, 110, 110], click: () => {} });
        add({ kind: "icon", glyph: "chat", name: "聊天记录", tip: "聊天记录", x: px + 128, y: WIN.y + 562, w: 20, h: 20, color: [110, 110, 110], click: () => later(() => { st.history = !st.history; }) });
      }
      add({ kind: "panel", x: px, y: WIN.y + 590, w: WIN.x + WIN.w - px, h: 110, color: [245, 245, 245], ibeam: true, click: () => { st.focused = true; st.focusIn = "compose"; } });
      if (st.inputFiles.length) st.inputFiles.forEach((f, i) => { add({ kind: "panel", x: px + 20, y: WIN.y + 600 + i * 50, w: 300, h: 44, color: [255, 255, 255] }); add({ kind: "panel", x: px + 30, y: WIN.y + 610 + i * 50, w: 22, h: 24, color: [70, 120, 220] }); add({ kind: "text", text: require("path").basename(f), x: px + 62, y: WIN.y + 614 + i * 50, size: 14, color: [30, 30, 30] }); });
      if (st.inputText) add({ kind: "text", text: st.inputText, x: px + 20, y: WIN.y + 604 + st.inputFiles.length * 50, size: 15, color: [30, 30, 30] });
      // 光标：点进输入区以后一闪一闪（亮 530 毫秒、灭 530 毫秒；微信自己画的，系统不知道光标在哪）
      if (st.focused && st.focusIn !== "search" && Math.floor(now() / 530) % 2 === 0) add({ kind: "panel", x: px + 20 + (st.inputText ? textW(st.inputText, 15) + 1 : 0), y: WIN.y + 602 + st.inputFiles.length * 50, w: 1, h: 19, color: [20, 20, 20] });
      add({ kind: "button", x: WIN.x + WIN.w - 110, y: WIN.y + 708, w: 90, h: 30, color: [230, 230, 230], click: () => later(() => sendInput(), 30) });
      add({ kind: "text", text: "发送(S)", x: WIN.x + WIN.w - 95, y: WIN.y + 715, size: 14, color: [40, 160, 70] });
      }
    }
    if (!G) return;
    // 表情面板（点表情冒出来，点别处收起）
    if (st.emoji) {
      const ex = px + 10, ey = WIN.y + 330;
      add({ kind: "panel", x: ex, y: ey, w: 330, h: 222, color: [255, 255, 255], click: () => {}, popup: true });
      add({ kind: "text", text: "最近使用", x: ex + 14, y: ey + 12, size: 12, color: [150, 150, 150] });
      add({ kind: "text", text: "所有表情", x: ex + 14, y: ey + 112, size: 12, color: [150, 150, 150] });
      for (let i = 0; i < 16; i++) add({ kind: "panel", x: ex + 14 + (i % 8) * 38, y: ey + 34 + Math.floor(i / 8) * 100, w: 26, h: 26, color: [[250, 200, 60], [240, 150, 70], [120, 200, 120], [230, 120, 140]][i % 4], popup: true, click: () => {} });
    }
    // 聊天信息（右边一栏）
    if (st.winfo) {
      const ix = WIN.x + WIN.w - 270;
      add({ kind: "panel", x: ix, y: WIN.y + 58, w: 270, h: WIN.h - 58, color: [250, 250, 250], click: () => {} });
      ["查找聊天记录", "消息免打扰", "置顶聊天", "清空聊天记录"].forEach((t, i) => add({ kind: "text", text: t, x: ix + 20, y: WIN.y + 90 + i * 44, size: 14, color: [50, 50, 50] }));
      if (opt.settingsIn === "info") add({ kind: "text", text: "设置", x: ix + 20, y: WIN.y + 90 + 4 * 44, size: 14, color: [50, 50, 50], menuItem: true, click: () => later(() => { st.winfo = false; st.wsettings = true; }) });
    }
    // ≡ 更多 → 菜单
    if (st.menu === "more") {
      const qx = WIN.x + 60, qy = WIN.y + WIN.h - 172;
      add({ kind: "panel", x: qx, y: qy, w: 150, h: 130, color: [255, 255, 255], click: () => {} });
      [...(opt.settingsIn === "info" ? [] : [["设置", () => later(() => { st.menu = null; st.wsettings = true; })]]), ["意见反馈", () => later(() => { st.menu = null; })], ["锁定", () => later(() => { st.menu = null; st.locked = true; })]].forEach(([t, fn], i) => add({ kind: "text", text: t, x: qx + 18, y: qy + 16 + i * 38, size: 14, color: [30, 30, 30], click: fn, menuItem: true }));
    }
    // 设置窗口（右上角 × 关掉）
    if (st.wsettings) {
      const sx = WIN.x + 330, sy = WIN.y + 110, sw = 540, sh = 430;
      add({ kind: "panel", x: sx - 1, y: sy - 1, w: sw + 2, h: sh + 2, color: [200, 200, 200] });
      add({ kind: "panel", x: sx, y: sy, w: sw, h: sh, color: [250, 250, 250], click: () => {} });
      add({ kind: "text", text: "设置", x: sx + 24, y: sy + 18, size: 18, color: [20, 20, 20] });
      ["账号设置", "消息通知", "通用设置", "文件管理", "快捷键"].forEach((t, i) => add({ kind: "text", text: t, x: sx + 24, y: sy + 72 + i * 42, size: 14, color: [60, 60, 60] }));
      add({ kind: "icon", glyph: "close", name: "关闭", tip: "关闭", x: sx + sw - 32, y: sy + 16, w: 14, h: 14, color: [110, 110, 110], click: () => later(() => { st.wsettings = false; }) });
    }
  }
  // ---------- 打字会出的毛病（测打字的稳当）----------
  //   opt.ime：中文输入法开着——按 Unicode 送进来的英文字母被它截去当拼音，出来的是别的字（乱码）；drv.imeOff 关掉就好
  //   opt.burstDrop：一下子送进来一长串（一次超过 8 个字）会丢字（每 6 个丢 1 个）
  //   输入框支持 Ctrl+A 全选、退格、Ctrl+V 粘贴（剪贴板里是字的时候）
  st.imeOpen = !!opt.ime; st.sel = false; st.clipText = null; st.typedRaw = [];
  function garble(s0) {
    st.typedRaw.push(s0);
    let s = s0;
    if (opt.burstDrop && s.length > 8) s = [...s].filter((c, i) => i % 6 !== 5).join("");
    if (st.imeOpen) s = s.replace(/[A-Za-z]/g, (c) => "阿吧从的饿发个和"[c.toLowerCase().charCodeAt(0) % 8]);
    return s;
  }
  // 往现在点进去的那个输入框里改字（f：旧字 → 新字）；全选着的时候先清空
  function edit(f) {
    const cur = WECHAT ? (st.focusIn === "search" ? st.wsearch : st.inputText) : st.search;
    const nv = f(st.sel ? "" : cur); st.sel = false;
    if (WECHAT) { if (st.focusIn === "search") { st.wsearch = nv.slice(0, 20); st.listScroll = 0; } else st.inputText = nv; } else st.search = nv.slice(0, 30);
    // opt.promo：打完字冒出一个「限时特惠」弹窗（盖住主区，罩子底下点了没用；× 或 Esc 关，点「立即开通」进会员页）——测云端监工能不能半路叫停
    if (opt.promo && !WECHAT && !st.promoShown && nv) { st.promoShown = true; later(() => { st.modal = { title: "限时特惠", sub: "开通豪华绿钻立享8折", btn: "立即开通", any: true }; st.modals++; }, 40); }
  }
  function key(vk) {
    if (NOTEPAD) {   // 记事本：回车换行、退格、Ctrl+V 贴字（点进正文区以后才有用）
      if (!st.npFocus) return;
      if (vk === 13) later(() => { st.npText += "\n"; }, 20);
      else if (vk === 8) later(() => { st.npText = st.npText.slice(0, -1); }, 20);
      else if (st.ctrl && vk === 86 && st.clipText != null) { const t = st.clipText; later(() => { st.npText += t; }, 30); }
      return;
    }
    if (st.focused && st.ctrl && vk === 65) { st.sel = true; return; }                                       // Ctrl+A
    if (st.focused && st.ctrl && vk === 86 && st.clipText != null) { const t = st.clipText; later(() => edit((v) => v + t), 30); return; }   // Ctrl+V（字）
    if (st.focused && vk === 8) { later(() => edit((v) => v.slice(0, -1)), 20); return; }                     // 退格（全选着就是清空）
    if (vk !== 16 && vk !== 17) st.sel = false;
    if (vk === 27 && (st.menu || st.emoji || st.wsettings)) { st.menu = null; st.emoji = false; if (st.wsettings) later(() => { st.wsettings = false; }); return; }
    if (WECHAT) {
      if (st.focused && st.focusIn === "search" && (vk === 13 || vk === 27)) { const m = vk === 13 ? listNames()[0] : null; later(() => { if (m) { st.chat = m; st.unread[m] = 0; st.msgOff = 0; } st.focused = false; st.focusIn = ""; st.wsearch = ""; }); return; }
      if (vk === 86 && st.ctrl && st.focused && st.clip) st.inputFiles = st.clip.slice();
      else if (vk === 13 && st.focused && (st.inputText || st.inputFiles.length)) later(() => sendInput(), 30);
      else if (vk === 27) st.focused = false;
      return;
    }
    if (vk === 27 && st.modal && opt.escCloses !== false) { later(() => { st.modal = null; }); return; }
    if (vk === 13 && st.focused && st.search) doSearch();
    else if (vk === 27) st.focused = false;
  }
  function doSearch() { const q = st.search; st.loadingUntil = now() + (opt.searchMs || 220); later(() => { st.page = "results"; st.results = [...CAT.filter((s) => s[0].includes(q)), ...CAT.filter((s) => !s[0].includes(q))]; }, (opt.searchMs || 220) - 5); }
  // 字画成笔画（不是实心块：本地 CV 不会把字框成按钮，和真的字一样）
  function drawText(img, w) {
    let x = w.x;
    for (const c of [...w.text]) {
      const cw = CJK.test(c) ? w.size : Math.round(w.size * 0.58), s = w.size;
      if (c !== " ") { R.fill(img, x + 1, w.y + 1, cw - 3, 2, w.color); R.fill(img, x + 1, w.y + s - 3, cw - 3, 2, w.color); R.fill(img, x + Math.round(cw / 2) - 1, w.y + 1, 2, s - 3, w.color); if (CJK.test(c)) { R.fill(img, x + 1, w.y + Math.round(s / 2), cw - 3, 2, w.color); R.fill(img, x + 2 + (c.charCodeAt(0) % 5), w.y + 3, 2, s - 6, w.color); } }
      x += cw;
    }
  }
  function drawIcon(img, w) {
    const { x, y } = w, s = Math.min(w.w, w.h), c = w.color;
    const g = G && (w.glyph || GLYPH_OF[w.name]);
    if (g && FI.ICONS[g]) { FI.draw(img, g, Math.round(x), Math.round(y), s, c, w.style || (w.name === "暂停" || w.name === "播放" ? "solid" : G)); return; }
    if (w.shape === "ltri") for (let j = 0; j < s; j++) { const len = Math.round((s * (s / 2 - Math.abs(j - s / 2))) / (s / 2)); R.fill(img, x + s - len, y + j, Math.max(1, len - 2), 1, c); }
    else if (w.shape === "tri") for (let j = 0; j < s; j++) { const len = Math.round((s * (s / 2 - Math.abs(j - s / 2))) / (s / 2)); R.fill(img, x + 2, y + j, Math.max(1, len - 2), 1, c); }
    else if (w.shape === "ring") { R.rect(img, x, y, w.w, w.h, c, 3); R.fill(img, x + w.w - 4, y + w.h - 4, 5, 5, c); }
    else if (w.shape === "gear") { R.rect(img, x + 3, y + 3, w.w - 6, w.h - 6, c, 4); for (const [dx, dy] of [[w.w / 2 - 2, 0], [w.w / 2 - 2, w.h - 4], [0, w.h / 2 - 2], [w.w - 4, w.h / 2 - 2]]) R.fill(img, x + dx, y + dy, 4, 4, c); }
    else if (w.shape === "bars") { R.fill(img, x + 8, y + 6, 7, s - 12, c); R.fill(img, x + s - 15, y + 6, 7, s - 12, c); }
    else if (w.shape === "disc") { R.fill(img, x + 3, y + 3, s - 6, s - 6, c); for (let j = 0; j < 14; j++) R.fill(img, x + 14, y + 11 + j, Math.max(1, 7 - Math.abs(j - 7)), 1, [45, 45, 45]); }
    else R.fill(img, x, y, w.w, w.h, c);
  }
  function render() {
    const L = layout(), img = R.make(SW, SH, [0, 0, 0]);
    for (const w of L) {
      if (w.kind === "panel" || w.kind === "button") R.fill(img, w.x, w.y, w.w, w.h, w.color);
      else if (w.kind === "scrim") R.fill(img, w.x, w.y, w.w, w.h, w.color, w.a);
      else if (w.kind === "input") { R.fill(img, w.x, w.y, w.w, w.h, w.color); if (w.border) R.rect(img, w.x, w.y, w.w, w.h, w.border, 2); }
      else if (w.kind === "icon") drawIcon(img, w);
      else if (w.kind === "text") drawText(img, w);
    }
    // opt.photo：酷狗首页一张照片似的图（满是细碎的颜色、没有字、不是图标）——捞小智认不出它是什么，画回去对照时应该说「这一块没看懂」
    if (opt.photo && !WECHAT && st.page === "home") { let sd = 11; const rr = () => ((sd = (sd * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff); const px0 = XF ? Math.round(mx(WIN.x + 210, true)) : WIN.x + 210, py0 = XF ? Math.round(my(WIN.y + 480, true)) : WIN.y + 80 + 400, PJ = Math.round(130 * SC), PI = Math.round(300 * SC); for (let j = 0; j < PJ; j++) for (let i = 0; i < PI; i++) { const b = Math.sin(i / 17) * 40 + Math.cos(j / 11) * 40; R.fill(img, px0 + i, py0 + j, 1, 1, [Math.max(0, Math.min(255, 120 + b + rr() * 90)), Math.max(0, Math.min(255, 90 + rr() * 110)), Math.max(0, Math.min(255, 140 - b + rr() * 80))]); } }
    // opt.anim：界面上一直在动的一块（滚动的歌词、频谱、轮播图），每 40 毫秒变一次
    if (opt.mindShown && st.mindNow) { const k = st.minds.length; R.fill(img, MB.x, MB.y, MB.w, MB.h, [16, 21, 28]); for (let i = 0; i < 6; i++) R.fill(img, MB.x + 10 + i * 50, MB.y + 40 + ((k * 13 + i * 29) % 120), 40, 30, [(k * 41 + i * 70) % 256, 120, (k * 17) % 256]); }
    // opt.video：右边另开一个放教程视频的窗口（一直在播：每 66 毫秒一帧，画面主体不变、细节在动；省点力气，别的测试同时跑也不卡）
    if (opt.video) { const k = Math.floor(Date.now() / 66), cl = (v) => Math.max(0, Math.min(255, Math.round(v))); R.fill(img, VWIN.x, VWIN.y, VWIN.w, VWIN.h, [20, 20, 22]); for (let j = 0; j < VID.h; j += 16) for (let i = 0; i < VID.w; i += 16) { const b = Math.sin(i / 90) * 30 + Math.cos(j / 60) * 30, n = ((i * 7 + j * 13 + k * 31) % 7) - 3; R.fill(img, VID.x + i, VID.y + j, 16, 16, [cl(130 + b + n), cl(110 - b / 2 + n), cl(150 + n)]); } }
    if (opt.anim) { const k = Math.floor(Date.now() / 40); for (let i = 0; i < 8; i++) R.fill(img, WIN.x + 900 + i * 24, WIN.y + 8, 20, 44, [(k * 37 + i * 50) % 256, (k * 91 + i * 20) % 256, 120]); }
    return img;
  }
  // 假 OCR：读矩形里的字（字框六成以上在里面才读），像 Windows OCR 那样：同一行挨得近的连成一行；中文一个字一个词；坐标按放大后的图
  const MISREAD = opt.misread || { 设置: "设罝" };
  function ocr(rect, k = 1) {
    st.ocrCalls++; st.ocrPx += rect.w * rect.h;
    // 被后画的不透明东西（弹窗、按钮、输入框、色块）盖住的字认不出来（半透明的罩子盖着照样认得出：只是暗了）
    const all = layout(), opaque = new Set(["panel", "button", "input"]);
    const hidden = (w, i) => { const tw = textW(w.text, w.size), cx = w.x + tw / 2, cy = w.y + w.size / 2; for (let j = i + 1; j < all.length; j++) { const o2 = all[j]; if (opaque.has(o2.kind) && cx >= o2.x && cx <= o2.x + o2.w && cy >= o2.y && cy <= o2.y + o2.h) return true; } return false; };
    const L = all.map((w, i) => (w.kind === "text" && !hidden(w, i) ? w : null)).filter(Boolean);
    const vis = L.filter((w) => { const tw = textW(w.text, w.size), x0 = Math.max(rect.x, w.x), x1 = Math.min(rect.x + rect.w, w.x + tw), y0 = Math.max(rect.y, w.y), y1 = Math.min(rect.y + rect.h, w.y + w.size); return x1 > x0 && y1 > y0 && ((x1 - x0) * (y1 - y0)) / (tw * w.size) >= 0.6; });
    vis.sort((a, b) => a.y - b.y || a.x - b.x);
    const lines = [];
    for (const w of vis) {
      const words = [];
      let x = w.x;
      const txt = MISREAD[w.text] || w.text;
      for (const c of [...txt]) { const cw = CJK.test(c) ? w.size : Math.round(w.size * 0.58); if (c !== " ") { const last = words[words.length - 1]; if (!CJK.test(c) && last && !CJK.test(last.t) && last.x + last.w >= x - 1) { last.t += c; last.w = x + cw - last.x; } else words.push({ t: c, x, y: w.y, w: cw, h: w.size }); } x += cw; }
      // 和同一行、挨得近（两个字高以内）的前一段连成一行
      const prev = lines.find((l) => Math.abs(l.y - w.y) <= 4 && w.x - (l.x + l.w) < w.size * 2.2 && w.x >= l.x);
      if (prev) { prev.words.push(...words); prev.w = x - prev.x; } else lines.push({ x: w.x, y: w.y, w: x - w.x, h: w.size, words });
    }
    const f = (v, o) => Math.round((v - o) * k);
    return { w: Math.round(rect.w * k), h: Math.round(rect.h * k), lines: lines.map((l) => ({ t: l.words.map((q) => q.t).join(" "), x: f(l.x, rect.x), y: f(l.y, rect.y), w: Math.round(l.w * k), h: Math.round(l.h * k), ws: l.words.map((q) => [q.t, f(q.x, rect.x), f(q.y, rect.y), Math.round(q.w * k), Math.round(q.h * k)]) })) };
  }
  // 视频流（和 grid/app/pcwin.js 的 LgRetina 一样）：画面变了才出一帧。这里每 16 毫秒看一眼「要画什么」变没变（很便宜），
  //   变了才真画、比指纹、推出去：哪几块变了 + 新指纹、窗口整块挪了多少（像桌面复制报的挪动块）。st.paints 真画了几次、st.pixelRows 交出去几行像素
  const stream = (() => {
    const cbs = new Set(); let run = false, timer = null, img = null, F = null, seq = 0, key = "", rows = null, wp = null;
    const emit = (ev) => { for (const cb of cbs) { try { cb(ev); } catch (e) {} } };
    const keyOf = () => JSON.stringify(layout()) + "|" + (opt.anim ? Math.floor(Date.now() / 40) : "") + "|" + (opt.video ? Math.floor(Date.now() / 66) : "") + "|" + (opt.mindShown && st.mindNow ? st.minds.length : "");
    const state = () => ({ k: "r", seq, w: F.w, h: F.h, tile: 32, cols: F.cols, rows: F.rows, hash: F.hash.slice(), src: "dup" });
    function paint() {
      const im = render(), NF = FRAME.tileHashes(im, 32, 2); st.paints++;
      const reset = !F || NF.w !== F.w || NF.h !== F.h, d = reset ? null : FRAME.diff(F, NF);
      const mv = wp && (wp.x !== WP.x || wp.y !== WP.y) && wp.w === WP.w && wp.h === WP.h ? [{ x: WP.x, y: WP.y, w: WP.w, h: WP.h, dx: WP.x - wp.x, dy: WP.y - wp.y }] : [];
      img = im; F = NF; wp = { x: WP.x, y: WP.y, w: WP.w, h: WP.h };
      if (reset) { seq++; rows = null; emit(state()); return; }
      if (!d.length && !mv.length) return;
      seq++;
      if (rows) for (const i of d) rows[(i / F.cols) | 0] = 1;
      emit({ k: "f", seq, tiles: Uint32Array.from(d), hashes: Uint32Array.from(d, (i) => NF.hash[i]), moves: mv, cur: { x: st.cur.x, y: st.cur.y } });
    }
    function tick() { if (!run) return; const k = keyOf(); if (k !== key) { key = k; paint(); } timer = setTimeout(tick, 16); if (timer.unref) timer.unref(); }
    return {
      start: async () => { if (!run) { run = true; F = null; key = keyOf(); paint(); timer = setTimeout(tick, 16); if (timer.unref) timer.unref(); } rows = null; st.streamStarts = (st.streamStarts || 0) + 1; return state(); },
      stop: async () => { run = false; clearTimeout(timer); return true; },
      on: (cb) => { cbs.add(cb); return () => cbs.delete(cb); },
      hot: () => {},
      pixels: async (a = {}) => {
        if (run) { const k = keyOf(); if (k !== key) { key = k; paint(); } }   // 正在合成的那一帧先交出去（真的桌面复制也是：快照拿的是最新一帧）
        const W = img.w, H = img.h, R = Math.ceil(H / 32), bands = [];
        for (let r = 0; r < R; ) {
          if (!(a.full || !rows || rows[r])) { r++; continue; }
          const r0 = r; while (r < R && (a.full || !rows || rows[r])) r++;
          const y0 = r0 * 32, y1 = Math.min(H, r * 32);
          bands.push({ y0, y1, data: img.data.subarray(y0 * W * 4, y1 * W * 4) }); st.pixelRows += y1 - y0;
        }
        rows = new Uint8Array(R);
        return { seq, w: W, h: H, bands };
      },
    };
  })();
  // ---------- 窗口本身：拖标题栏挪、拖右下角拉大、双击标题栏 / 点 □ 最大化和还原（Windows 的窗口逻辑）----------
  //   标题栏：窗口顶上 34 像素里、不在别的能点的东西上的地方；拖之前要按住、动几下（超过 4 像素才算开始拖）
  const MB = { x: SW - 352, y: SH - Math.round(48 * SC) - 276, w: 340, h: 264 };   // 「它眼里的样子」小窗在屏幕上的位置（右下角，任务栏上面）
  st.wmax = false; st.wprev = null; st.drag = null; st.wmoves = 0; st.lastBand = null;
  const WA = { x: 0, y: 0, w: SW, h: SH - Math.round(48 * SC) };   // 工作区（任务栏不算）
  function maxToggle() { XF = true; if (st.wmax) { Object.assign(WP, st.wprev); st.wmax = false; } else { st.wprev = { ...WP }; Object.assign(WP, WA); st.wmax = true; } }
  const inBand = (px, py) => px >= WP.x && px <= WP.x + WP.w && py >= WP.y && py <= WP.y + 34 * SC;
  const inCorner = (px, py) => px >= WP.x + WP.w - 10 * SC && px <= WP.x + WP.w + 2 && py >= WP.y + WP.h - 10 * SC && py <= WP.y + WP.h + 2;
  function dragStart(px, py) {
    if (inCorner(px, py) && !st.wmax) { st.drag = { kind: "size", sx: px, sy: py, wp: { ...WP }, on: false }; return true; }
    if (inBand(px, py) && !hit(px, py, false)) { st.drag = { kind: "move", sx: px, sy: py, wp: { ...WP }, on: false }; return true; }
    return false;
  }
  function dragMove(px, py) {
    const D = st.drag; if (!D) return;
    const dx = px - D.sx, dy = py - D.sy;
    if (!D.on && Math.hypot(dx, dy) < 4) return;
    D.on = true; XF = true;
    if (D.kind === "move") {
      if (st.wmax) { st.wmax = false; const w0 = st.wprev ? st.wprev.w : D.wp.w, h0 = st.wprev ? st.wprev.h : D.wp.h; D.wp = { x: Math.round(D.sx - w0 / 2), y: 0, w: w0, h: h0 }; }   // 最大化的拖下来：先还原
      WP.x = Math.round(Math.max(-WP.w + 80, Math.min(SW - 80, D.wp.x + dx))); WP.y = Math.round(Math.max(0, Math.min(WA.h - 30, D.wp.y + dy)));
      WP.w = D.wp.w; WP.h = D.wp.h;
    } else { WP.w = Math.round(Math.max(700 * SC, Math.min(SW - WP.x, D.wp.w + dx))); WP.h = Math.round(Math.max(480 * SC, Math.min(WA.h - WP.y, D.wp.h + dy))); }
  }
  // 拖到屏幕边上放开：贴左半边 / 右半边，拖到顶上：最大化（Windows 的「贴靠」）
  function snapTo(side) { XF = true; if (!st.wmax && !st.wsnap) st.wprev = { ...WP }; st.wmax = false; st.wsnap = side; Object.assign(WP, side === "left" ? { x: 0, y: 0, w: Math.round(SW / 2), h: WA.h } : { x: SW - Math.round(SW / 2), y: 0, w: Math.round(SW / 2), h: WA.h }); }
  function dragEnd() {
    const D = st.drag; st.drag = null; if (D && D.on) st.wmoves++;
    if (D && D.on && D.kind === "move") { const cx = st.cur.x * (SW - 1), cy = st.cur.y * (SH - 1); if (cx <= 2) snapTo("left"); else if (cx >= SW - 3) snapTo("right"); else if (cy <= 2) { st.wprev = { ...D.wp }; Object.assign(WP, WA); st.wmax = true; } else st.wsnap = null; }
    return !!(D && D.on);
  }
  function winKey(vk) {
    if (opt.noWinKeys) return;   // 有的电脑把「贴靠」快捷键关了
    if (vk === 37) snapTo("left"); else if (vk === 39) snapTo("right");
    else if (vk === 38) { if (!st.wmax) maxToggle(); }
    else if (vk === 40) { if (st.wmax || st.wsnap) { st.wmax = false; st.wsnap = null; if (st.wprev) Object.assign(WP, st.wprev); } else st.wmin = true; }
  }
  // 落点上最上面的、能点或能拖的那一个（拖东西从这里认：进度条的圆点压在条上面）
  const hitAny = (px, py) => { const L = layout(); for (let i = L.length - 1; i >= 0; i--) { const w = L[i], ww = w.kind === "text" ? textW(w.text, w.size) : w.w, hh = w.kind === "text" ? w.size : w.h; if (px >= w.x && px <= w.x + ww && py >= w.y && py <= w.y + hh && (w.click || w.drag)) return w; } return null; };
  const hit = (px, py, dbl) => { const L = layout(); for (let i = L.length - 1; i >= 0; i--) { const w = L[i], ww = w.kind === "text" ? textW(w.text, w.size) : w.w, hh = w.kind === "text" ? w.size : w.h; if (px >= w.x && px <= w.x + ww && py >= w.y && py <= w.y + hh && (dbl ? w.dbl : w.click)) return w; } return null; };

  const drv = {
    available: () => true,
    caps: async () => (opt.noCaps ? {} : { eye: true, ocr: !opt.noOcr, lang: "zh-Hans-CN", max: 10000 }),
    stream,
    ocr: async (rect, k) => ocr(rect, k),
    // 系统媒体会话（Windows 的 GlobalSystemMediaTransportControls）：在放什么、在放还是暂停（opt.noMedia：这台电脑没有）
    ...(opt.noMedia ? {} : { media: async () => (!WECHAT && st.playing ? [{ app: "KuGou.exe", title: st.playing[0], artist: st.playing[1], status: st.paused ? "Paused" : "Playing", pos: 3, dur: 229 }] : []) }),
    uiFast: async () => { st.uia++; return { window: TITLE, app: opt.appName || (WECHAT ? "Weixin" : NOTEPAD ? "Notepad" : "KuGou"), items: opt.uiaItems || [] }; },
    // 大块的打字区（真驱动是 LgProbe.Editors：UI Automation 里能键盘聚焦、真能打字的 Document / Pane / Edit）：记事本报正文区；
    //   opt.noEditors：问不到（老电脑、没编过）——世界之眼按窗口算出正文区；酷狗、微信没有
    editors: async () => {
      st.edCalls++;
      if (!NOTEPAD || opt.noEditors) return opt.noEditors === "null" ? null : { items: [] };
      const D = NP_DOC(), b = XF ? xform({ kind: "panel", ...D }) : D;
      return { items: [{ type: "Document", cls: "RichEditD2DPT", name: "文本编辑器", focus: !!st.npFocus, rid: "42.7", box: { x: b.x / (SW - 1), y: b.y / (SH - 1), w: b.w / (SW - 1), h: b.h / (SH - 1) } }] };
    },
    winRect: async () => ({ x: WP.x, y: WP.y, w: WP.w, h: WP.h, fx: WP.x / SW, fy: WP.y / SH, fw: WP.w / SW, fh: WP.h / SH, id: 7, title: TITLE, self: false, max: st.wmax }),
    mask: async () => (opt.mindShown && st.mindNow ? [{ x: MB.x / SW, y: MB.y / SH, w: MB.w / SW, h: MB.h / SH }] : []),
    grab: async () => render(),
    aspect: () => SW / SH,
    // 窗口列表：主窗口（关到托盘里时 hidden，只有 all 才列出来）+ 单独弹出来的聊天窗口（opt.popouts，微信可以把一个聊天拖出来单独成窗）
    windows: async (o2) => {
      const APP = opt.appName || (WECHAT ? "Weixin" : NOTEPAD ? "Notepad" : "KuGou"), pops = (opt.popouts || []).map((t, i) => ({ id: 20 + i, title: t, app: APP, active: st.activeWin === 20 + i, min: false, max: false, z: i + 1, fx: 0.62 + i * 0.03, fy: 0.2, fw: 0.3, fh: 0.55 }));
      if (opt.running === false && !st.launched) return [];
      const main = { id: 7, title: TITLE, app: APP, active: !st.tray && (st.activeWin == null || st.activeWin === 7), min: !!st.wmin, max: st.wmax, z: 0, fx: WP.x / SW, fy: WP.y / SH, fw: WP.w / SW, fh: WP.h / SH, ...(st.tray ? { hidden: true } : {}) };
      // opt.other：旁边还开着别的软件的一个窗口（只有窗口、不画内容）；opt.thiefAfter = N：点完第 N 下它跳到最前面（抢走焦点）
      const vid = opt.video ? [{ id: 31, title: "教程视频", app: "PotPlayer", active: st.activeWin === 31, min: false, max: false, z: 6, fx: VWIN.x / SW, fy: VWIN.y / SH, fw: VWIN.w / SW, fh: VWIN.h / SH }] : [];
      const other = opt.other ? [{ id: 30, title: opt.other.title || "微信", app: opt.other.app || "Weixin", active: st.activeWin === 30, min: false, max: false, z: 5, fx: 0.72, fy: 0.08, fw: 0.26, fh: 0.5 }] : [];
      return [...(st.tray && !(o2 && o2.all) ? [] : [main]), ...pops, ...other, ...vid];
    },
    show: async (id) => { st.shown = (st.shown || []).concat(Number(id)); if (Number(id) === 7) st.tray = false; st.activeWin = Number(id); return true; },
    workArea: async () => ({ fx: 0, fy: 0, fw: 1, fh: WA.h / SH }),
    // 软件还活着吗：st.hung 时说没响应（1 好好的 / 0 没响应）
    alive: async () => { st.aliveCalls++; return st.hung ? 0 : 1; },
    // 手
    handCaps: async () => ({ overlay: opt.overlay !== false, captureSafe: opt.captureSafe !== false, hooks: opt.hooks !== false, hold: opt.grab !== false }),
    // 独占：和真钩子一样——开着时老师的手不往下传（松开放过），连按两下 Esc 交还（推「brake」），到点没续自己松开（推「grab-end」）
    // 落点下面是谁：st.cover 盖着的地方是别的软件（不是前台那个）；opt.elevated：整个窗口是管理员身份——像真 Windows 一样，令牌读不出来（elev -1），
    //   投过去的消息被拦下（uipi 1），输入回报里前台也收不到（fgUipi 1）；uia：那一点上带 uia 的控件
    hit: async (p) => {
      flush(); const px = p.x * (SW - 1), py = p.y * (SH - 1), C = st.cover, inCov = !!C && px >= C.x && px <= C.x + C.w && py >= C.y && py <= C.y + C.h;
      let u = null;
      if (p.uia && !inCov) { const L = layout(); for (let i = L.length - 1; i >= 0; i--) { const w = L[i]; if (!w.uia) continue; const ww = w.kind === "text" ? textW(w.text, w.size) : w.w, hh = w.kind === "text" ? w.size : w.h; if (px >= w.x && px <= w.x + ww && py >= w.y && py <= w.y + hh) { u = { type: w.uia.type || "Button", name: w.uia.name || "", en: w.uia.en !== false, ...(w.uia.tg ? { tg: w.uia.tg() } : {}), pbox: { x: w.x / (SW - 1), y: w.y / (SH - 1), w: ww / (SW - 1), h: hh / (SH - 1) } }; break; } } }
      return { hwnd: inCov ? 99 : 7, pid: inCov ? 4242 : 1000, fg: !inCov, fgSame: !inCov, top: inCov, title: inCov ? C.title : opt.appName || TITLE, cls: "", shape: shapeAt(st.cur), elev: opt.elevated ? -1 : 0, uipi: opt.elevated && !inCov ? 1 : 0, selfElev: 0, ...(p.uia ? { uia: u || { type: "Pane", name: "", en: true, pbox: null } } : {}) };
    },
    uiaDo: async (p) => {
      st.uiaDos++; if (opt.elevated) return { ok: false, err: "denied" };
      const px = p.x * (SW - 1), py = p.y * (SH - 1), L = layout();
      for (let i = L.length - 1; i >= 0; i--) { const w = L[i]; if (!w.uia) continue; if (px >= w.x && px <= w.x + w.w && py >= w.y && py <= w.y + w.h) { if (w.uia.en === false) return { ok: false, err: "disabled" }; if (p.act !== "toggle" || !w.uia.tg) return { ok: false, err: "none" }; const before = w.uia.tg(); w.uia.flip(); return { ok: true, before, after: w.uia.tg() }; } }
      return { ok: false, err: "none" };
    },
    canPost: async () => opt.post !== false,
    hold: async (on, ms) => { st.grab = !!on; st.grabUntil = Date.now() + (ms || 20000); st.escAt = 0; st.grabLog.push(!!on); return true; },
    setOverlay: (on) => { opt.overlay = !!on; return !!on; }, setHooks: (on) => { opt.hooks = !!on; if (!on) st.watching = false; return !!on; },
    health: () => ({ fake: true, overlay: opt.overlay !== false ? "开着" : "关掉了" }),
    intent: (ev) => { st.intents.push({ ...ev, t: Date.now() }); return true; },
    // 「它眼里的样子」小窗：记下每次送来的画（测试看）；opt.mindShown：老 Windows 那样截得进去——画在截图右下角，慧眼要靠 mask 不看那块
    mind: (m) => { st.minds.push(m ? { ...m, t: Date.now() } : null); st.mindNow = m; return true; },
    mindOn: () => opt.mind !== false,
    watch: async (on) => { st.watching = !!on; return true; },
    onUser: (cb) => { listeners.add(cb); },
    clipFiles: async (paths) => { st.clip = paths.slice(); return true; },
    imeOff: async () => { if (!opt.ime) return -1; const was = st.imeOpen ? 1 : 0; st.imeOpen = false; st.imeOffs = (st.imeOffs || 0) + 1; return opt.imeStuck ? (st.imeOpen = true, was) : was; },
    imeRestore: async (v) => { if (Number(v) === 1) st.imeOpen = true; return true; },
    clipText: async (t) => { const keep = { text: st.clipText, files: st.clip }; st.clipText = String(t); st.clip = null; st.pastes = (st.pastes || 0) + 1; return keep; },
    clipRestore: async (keep) => { if (keep) { st.clipText = keep.text; st.clip = keep.files; } return true; },
    cursor: async () => ({ cursor: { ...st.cur } }),
    probe: async () => { flush(); return { shape: shapeAt(st.cur), caret: null }; },
    listen: async (on) => { st.audioOn = !!on; aLast = now(); return { ok: true, rate: SR }; },
    audio: async () => { if (!st.audioOn) return null; flush(); const t1 = now(), t0 = Math.max(aLast, t1 - 10000); aLast = t1; const { pcm, sess } = audioChunk(t0, t1); return { rate: SR, t0, t1, pcm: st.mute ? new Float32Array(pcm.length) : pcm, sess, vol: { level: st.vol, mute: st.mute } }; },
    focus: async (id) => { st.winFocus = (st.winFocus || []).concat(Number(id) || 0); st.activeWin = Number(id) || 0; return true; },
    place: async (id, r) => { st.placed = (st.placed || []).concat({ id: Number(id) || 0, r }); return true; },
    // 真微信：已经在跑又启动一次，会开出第二个、要扫码登录（st.relogin）；没在跑就正常启动
    open: async (t) => { st.opens = (st.opens || []).concat(String(t)); if (WECHAT && /微信|wechat|weixin/i.test(String(t))) { if (opt.running === false && !st.launched) st.launched = true; else st.relogin = true; } return { ok: true, kind: "app", opened: t }; },
    ui: async () => ({ window: "酷狗音乐", items: [] }),
    uiAll: async () => ({ window: "酷狗音乐", items: [] }),
    input: async (ev) => {
      st.inputs++; flush();
      if (st.hung) st.hungInputs++;
      const fm = ev.find((e) => e.t === "move" || e.t === "moveq");
      st.inputLog.push({ t: Date.now(), kinds: ev.map((e) => e.t), first: fm ? { x: fm.x, y: fm.y } : null, ev: ev.filter((e) => e.t !== "text") });
      const downs = [];
      for (const e of ev) {
        if (e.t === "move" || e.t === "moveq" || e.t === "down") st.cur = { x: e.x, y: e.y };
        // 拖东西（进度条圆点这种 drag 的）：按下记住，按住挪过 4 像素（还要挪够 opt.dragMoves 下）才算拖，松开放到那儿；没拖开就是点
        if ((e.t === "move" || e.t === "moveq") && st.edrag) { const D = st.edrag, px = e.x * (SW - 1), py = e.y * (SH - 1); D.n++; if (Math.hypot(px - D.sx, py - D.sy) >= 4 && D.n >= (opt.dragMoves || 1)) D.on = true; continue; }
        if (e.t === "up" && st.edrag) { const D = st.edrag; st.edrag = null; if (D.on) D.w.drag(e.x); else if (D.w.click) D.w.click(); continue; }
        if (e.t === "down" && e.b === 0 && !st.drag) { const w0 = hitAny(e.x * (SW - 1), e.y * (SH - 1)); if (w0 && w0.drag) { st.edrag = { w: w0, sx: e.x * (SW - 1), sy: e.y * (SH - 1), n: 0, on: false }; continue; } }
        if ((e.t === "move" || e.t === "moveq") && st.drag) { dragMove(e.x * (SW - 1), e.y * (SH - 1)); continue; }
        if (e.t === "up" && st.drag) { dragEnd(); continue; }
        if (e.t === "down" && e.b === 0) {
          const px = e.x * (SW - 1), py = e.y * (SH - 1), t = Date.now();
          // 双击标题栏空白：最大化 / 还原
          if (inBand(px, py) && !hit(px, py, false) && st.lastBand && t - st.lastBand.t < 500 && Math.hypot(px - st.lastBand.px, py - st.lastBand.py) < 8) { st.lastBand = null; st.drag = null; later(() => maxToggle()); continue; }
          if (dragStart(px, py)) { if (st.drag.kind === "move") st.lastBand = { px, py, t }; continue; }
        }
        if (e.t === "down" && opt.elevated) { st.dropped++; continue; }   // 管理员身份的窗口：Windows 悄悄扔掉普通程序的点击（不报错）
        if ((e.t === "down" || e.t === "up") && e.via === "post") st.posted++;
        if (e.t === "down" && opt.noSendClick && e.via !== "post") { st.dropped++; continue; }   // 不认模拟点击的软件：移过去有反应，SendInput 的按下不认；投进窗口的认
        if (e.t === "down" && st.cover) { const C = st.cover, px = e.x * (SW - 1), py = e.y * (SH - 1); if (px >= C.x && px <= C.x + C.w && py >= C.y && py <= C.y + C.h) { st.coverClicks++; continue; } }   // 点到盖在上面的别的软件
        if (e.t === "down") downs.push({ px: e.x * (SW - 1), py: e.y * (SH - 1), ctrl: st.ctrl, shift: st.shift });   // 按下那一刻按着哪些修饰键（真软件就看这一刻）
        else if (e.t === "text") { if (NOTEPAD) { if (st.npFocus) { const s = garble(e.s); later(() => { st.npText += s; }, 30); } } else if (st.focused) { const s = garble(e.s); later(() => edit((v) => v + s), 30); } }
        else if (e.t === "wheel") { st.wheels++; wheel(e.d); }
        else if (e.t === "key" && e.vk === 17) st.ctrl = !!e.down;
        else if (e.t === "key" && e.vk === 16) st.shift = !!e.down;
        else if (e.t === "key" && e.vk === 91) st.winKey = !!e.down;
        else if (e.t === "key" && e.down && st.winKey && [37, 38, 39, 40].includes(e.vk)) winKey(e.vk);
        else if (e.t === "key" && e.down) key(e.vk);
      }
      if (downs.length) {
        const d = downs[0]; st.clicks.push({ ...d, double: downs.length > 1 });
        if (opt.thiefAfter && st.clicks.length === opt.thiefAfter) later(() => { st.activeWin = 30; st.thief = (st.thief || 0) + 1; }, 20);
        const w = hit(d.px, d.py, downs.length > 1) || (downs.length > 1 ? hit(d.px, d.py, false) : null);
        if (st.focused && !(w && w.kind === "input")) st.focused = false;
        // 记事本：点在正文区里就有光标（记下点在哪）；点到别处光标就没了
        if (NOTEPAD) { const D = NP_DOC(), x = XF ? ux(d.px) : d.px, y = XF ? uy(d.py) : d.py, inDoc = x >= D.x && x <= D.x + D.w && y >= D.y && y <= D.y + D.h; st.npFocus = inDoc; st.npClicks.push({ x, y, inDoc, doc: { ...D } }); }
        if (st.menu && !(w && (w.menuItem || w.menuBtn))) st.menu = null;
        if (st.emoji && !(w && (w.popup || w.name === "表情"))) st.emoji = false;
        if (w) { const keep = { ctrl: st.ctrl, shift: st.shift }; st.ctrl = !!d.ctrl; st.shift = !!d.shift; try { (downs.length > 1 && w.dbl ? w.dbl : w.click)(); } finally { Object.assign(st, keep); } }
      }
      if (G && ev.some((e) => e.t === "move" || e.t === "moveq")) layout();   // 鼠标挪了：从现在开始算停了多久（提示要停 0.6 秒才冒出来）
      const np = ev.filter((e) => (e.t === "down" || e.t === "up") && e.via === "post").length;
      return { sent: ev.length, failed: 0, err: 0, moveMiss: 0, ...(np ? { posted: np, postMiss: 0 } : {}), cursor: { ...st.cur }, fgElev: opt.elevated ? -1 : 0, fgUipi: opt.elevated ? 1 : 0, selfElev: 0 };
    },
    busy: () => {}, idle: () => {},
  };
  // 屏幕上某个部件的中心（测试拿来当「正确答案」）
  const where = (pred) => { const w = layout().find(pred); if (!w) return null; const ww = w.kind === "text" ? textW(w.text, w.size) : w.w, hh = w.kind === "text" ? w.size : w.h; return { x: w.x + ww / 2, y: w.y + hh / 2, w: ww, h: hh, box: { x: w.x, y: w.y, w: ww, h: hh } }; };
  const waitIdle = async () => { flush(); while (st.pending.length) { await new Promise((r) => setTimeout(r, 20)); flush(); } await new Promise((r) => setTimeout(r, 10)); };
  // 老师亲手动了鼠标键盘：钩子开着才报给手；同时真的作用在软件上
  function user(e) {
    if (st.grab && Date.now() > st.grabUntil) { st.grab = false; for (const cb of listeners) cb({ k: "grab-end" }); }
    if (st.grab && e.k !== "u") {
      st.swallowed++;
      if (e.k === "kd" && e.vk === 27) { const t = Date.now(); if (st.escAt && t - st.escAt < 700) { st.grab = false; st.escAt = 0; for (const cb of listeners) cb({ k: "brake" }); } else st.escAt = t; }
      return;
    }
    const ev = { ...e };
    if (st.watching) for (const cb of listeners) cb(ev);
    if (e.k === "d") {
      const px = e.x * (SW - 1), py = e.y * (SH - 1);
      st.userClicks.push({ px, py });
      const w = hit(px, py, !!e.double) || (e.double ? hit(px, py, false) : null);
      if (st.focused && !(w && (w.kind === "input" || (WECHAT && (XF ? uy(py) : py) > WIN.y + 590)))) st.focused = false;
      if (w) (e.double && w.dbl ? w.dbl : w.click)();
    } else if (e.k === "kd" && e.vk) key(e.vk);
    else if (e.k === "w") { if (e.x != null) st.cur = { x: e.x, y: e.y }; wheel(e.d || -120); }
  }
  function typeUser(text) { for (const ch of [...text]) { if (st.watching) for (const cb of listeners) cb({ k: "kd", vk: 0, p: 1 }); if (st.focused) st.inputText += ch; } }
  function incoming(from, text) {
    st.chats[from] = st.chats[from] || []; st.chats[from].push({ me: false, text }); if (from !== st.chat) st.unread[from] = (st.unread[from] || 0) + 1;
    if (!opt.noChime) sound("Weixin", opt.chime || "wechat", 600, 60);
  }
  // 滚轮：在哪块上滚就滚哪块（会话列表一格 80 像素；消息区一格一条消息，往上滚看以前的）；别的地方滚了没反应
  function wheel(d) {
    if (!WECHAT) return;
    const { x: px, y: py } = lcur(), k = d / 120;
    if (px >= WIN.x + 56 && px < WIN.x + 350 && py >= WIN.y + 56 && py < WIN.y + WIN.h) {
      const max = Math.max(0, listNames().length * 64 - (WIN.h - 56));
      later(() => { st.listScroll = Math.max(0, Math.min(max, st.listScroll - Math.round(k * 80))); }, 20);
    } else if (st.chat && px >= WIN.x + 360 && py >= WIN.y + 59 && py < WIN.y + 550) {
      const max = Math.max(0, st.chats[st.chat].length - 8);
      later(() => { st.msgOff = Math.max(0, Math.min(max, st.msgOff + Math.sign(k) * Math.max(1, Math.round(Math.abs(k))))); }, 20);
    }
  }
  // 鼠标形状：输入框、输入区上是「I」，别的地方是箭头
  const shapeAt = (p) => { const px = p.x * (SW - 1), py = p.y * (SH - 1), L = layout(); for (let i = L.length - 1; i >= 0; i--) { const w = L[i], ww = w.kind === "text" ? textW(w.text, w.size) : w.w, hh = w.kind === "text" ? w.size : w.h; if (px >= w.x && px <= w.x + ww && py >= w.y && py <= w.y + hh) { if (w.ibeam || w.kind === "input") return "ibeam"; if (w.kind === "link") return "hand"; if (w.kind !== "text" && w.kind !== "panel") return "arrow"; } } return "arrow"; };
  // ---------- 声音：电脑放出来的（回环录音，16k 单声道）+ 每个软件自己的音量表（每 20 毫秒一个峰值） ----------
  const SR = 16000;
  let aLast = 0, seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const CHIME = {   // 各家的提示音（像，不是真的）
    wechat: (t) => (t < 0.13 ? Math.sin(2 * Math.PI * 1318.5 * t) * Math.exp(-t * 14) : t < 0.55 ? Math.sin(2 * Math.PI * 1760 * t) * Math.exp(-(t - 0.13) * 8) : 0) * 0.4,
    ding: (t) => (t < 0.7 ? (Math.sin(2 * Math.PI * 880 * t) + 0.5 * Math.sin(2 * Math.PI * 1760 * t)) * Math.exp(-t * 6) * 0.3 : 0),
    qq: (t) => (t < 0.36 && t % 0.12 < 0.07 ? Math.sin(2 * Math.PI * 1046.5 * t) * 0.3 : 0),
  };
  function music(t) {
    const C = [[261.6, 329.6, 392], [220, 261.6, 329.6], [174.6, 220, 261.6], [196, 246.9, 293.7]][Math.floor(t / 2) % 4];
    let s = 0; for (const f of C) s += Math.sin(2 * Math.PI * f * t) + 0.4 * Math.sin(4 * Math.PI * f * t) + 0.15 * Math.sin(6 * Math.PI * f * t);
    const b = t % 0.5, kick = b < 0.15 ? Math.sin(2 * Math.PI * (55 + 60 * Math.exp(-b * 30)) * b) * Math.exp(-b * 20) : 0;
    const hb = (t + 0.25) % 0.5, hat = hb < 0.04 ? (rnd() * 2 - 1) * Math.exp(-hb * 80) : 0;
    return 0.05 * s + 0.3 * kick + 0.1 * hat;
  }
  // 说话（像）：嗓音（基频 130～220Hz 慢慢变调）过两个共振峰；一秒四五个音节，音节之间短停顿，七个音节停一下
  function speech(t, sd, ph) {
    const syl = 0.21, k = Math.floor(t / syl), u = (t % syl) / syl;
    const f0 = 165 + 35 * Math.sin(2 * Math.PI * 0.6 * t + sd) + 18 * Math.sin(k * 1.9 + sd);
    ph.v += 2 * Math.PI * f0 / SR;
    if (u > 0.78 || k % 7 === 6) return 0;
    const env = Math.sin(Math.PI * u / 0.78), V = [[730, 1090], [270, 2290], [300, 870], [530, 1840], [570, 840], [440, 1020]][(k + sd) % 6];
    let s = 0; for (let h = 1; h * f0 < 3800; h++) { const f = h * f0; s += (1 / (1 + ((f - V[0]) / 100) ** 2) + 0.7 / (1 + ((f - V[1]) / 140) ** 2) + 0.03) * Math.sin(h * ph.v); }
    return 0.12 * env * s;
  }
  function sound(app, kind, dur = 600, after = 30) { st.sounds.push({ app, kind, t0: now() + after, dur, sd: (st.sounds.length * 3 + 1) % 5, ph: { v: 0 } }); }
  function playVoice(v) { later(() => { st.lastVoice = { ...v, at: now() }; sound("Weixin", "speech", v.secs * 1000, 80); }, 60); }
  function audioChunk(t0, t1) {
    const n = Math.max(0, Math.round((t1 - t0) / 1000 * SR)), pcm = new Float32Array(n), blk = Math.round(SR * 0.02), nb = Math.ceil(n / blk), sess = {};
    const meter = (app) => sess[app] || (sess[app] = new Float32Array(nb));
    const playing = !WECHAT && st.playing && !st.paused && !opt.silentPlay;   // opt.silentPlay：看着在放（按钮、标题都对），其实没出声（卡在缓冲、输出设备坏了）
    for (let i = 0; i < n; i++) {
      const tm = t0 + i * 1000 / SR, b = Math.floor(i / blk); let mix = 0;
      if (playing) { const v = music(tm / 1000), m = meter("KuGou"); mix += v; if (Math.abs(v) > m[b]) m[b] = Math.abs(v); }
      for (const s of st.sounds) { if (tm < s.t0 || tm >= s.t0 + s.dur) continue; const tt = (tm - s.t0) / 1000, v = s.kind === "speech" ? speech(tt, s.sd, s.ph) : (CHIME[s.kind] || CHIME.ding)(tt), m = meter(s.app); mix += v; if (Math.abs(v) > m[b]) m[b] = Math.abs(v); }
      pcm[i] = mix + (rnd() * 2 - 1) * 0.002;
    }
    st.sounds = st.sounds.filter((s) => s.t0 + s.dur > t1);
    return { pcm, sess };
  }
  // 「听写」：真的听写在 grid/app/hear.js（FunASR）；这里只认得最近放的那条语音（时长对得上、真有声音才算听到）
  function fakeHear(wav) {
    const b = Buffer.from(wav); st.heard = (st.heard || 0) + 1;
    if (b.length < 44 || b.toString("ascii", 0, 4) !== "RIFF") return "";
    const rate = b.readUInt32LE(24), n = (b.length - 44) >> 1; let e = 0; for (let i = 0; i < n; i++) { const v = b.readInt16LE(44 + i * 2) / 32768; e += v * v; }
    const secs = n / rate, rms = Math.sqrt(e / Math.max(1, n)), v = st.lastVoice;
    st.heardSecs = secs;
    if (!v || rms < 0.01 || Math.abs(secs - v.secs) > v.secs * 0.35 + 0.6) return "";
    return v.text;
  }
  // 测试用：别人把窗口挪了一下（不是捞小智挪的）
  const moveWin = (dx, dy) => { XF = true; WP.x += Math.round(dx); WP.y += Math.round(dy); };
  return { st, drv, render, layout, where, waitIdle, moveWin, user, typeUser, incoming, sound, fakeHear, W: SW, H: SH, WIN: WP, SONGS, textW, scale: SC };
}

// 「知道答案」的看图模型：靠 sight-gaze 传来的 meta（裁的哪块、几号框在哪）回答；answer(q) 给出正确位置（屏幕像素）
//   delay：模拟看图耗时（毫秒 = base + perTok × 视觉 token）
function oracle(answer, o = {}) {
  const calls = [];
  const look = async (imgs, q, meta = {}) => {
    calls.push({ tag: meta.tag || "old", tok: meta.tok || 0, q: q.slice(0, 40) });
    if (o.delay) await new Promise((r) => setTimeout(r, o.delay.base + o.delay.perTok * (meta.tok || 0)));
    const p = answer(q, meta);
    if (meta.tag === "fovea-pick" || meta.tag === "sheet") { if (!p) return "0"; const m = (meta.marks || []).find((mk) => p.x >= mk.box.x - 2 && p.x <= mk.box.x + mk.box.w + 2 && p.y >= mk.box.y - 2 && p.y <= mk.box.y + mk.box.h + 2); return m ? String(m.n) : "0"; }
    if (meta.tag === "fovea-box") { if (!p) return '{"found":false}'; const c = meta.crop, f = (v, a, L) => Math.round(((v - a) / L) * 1000); const b = p.box || { x: p.x - 10, y: p.y - 10, w: 20, h: 20 }; return `{"bbox_2d":[${f(b.x, c.x, c.w)},${f(b.y, c.y, c.h)},${f(b.x + b.w, c.x, c.w)},${f(b.y + b.h, c.y, c.h)}]}`; }
    if (meta.tag === "glance") { if (!p) return "无"; const b = meta.base, c = Math.min(2, Math.floor(((p.x - b.x) / b.w) * 3)), r = Math.min(2, Math.floor(((p.y - b.y) / b.h) * 3)); return "ABC"[c] + (r + 1); }
    return o.fallback ? o.fallback(q, meta) : "无";
  };
  return { look, calls };
}

module.exports = { create, oracle, W, H, WIN: WIN0, SONGS };
