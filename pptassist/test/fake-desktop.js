// 测试用的假 Windows 桌面：一个读不出按钮的「酷狗音乐」（自己画界面）开在 1920×1080 的屏幕上。
//   · 像素是真画出来的：方块指纹、本地 CV 都真的在上面跑；点击、打字真的改变画面（还带一点延迟，像真软件那样慢半拍）
//   · 假 OCR：照着「屏幕上每段字在哪」读，读法学 Windows OCR——同一行挨得近的连成一行、中文一个字一个词、偶尔认错形近字
//   · 假端口：酷狗只报标题栏上的三个按钮（和真的自绘软件一样，几乎读不出东西）
//   · 和 grid/app/pcwin.js 一样的接口：caps / frame / hashes / ocr / uiFast / winRect / mask / input / grab / windows / focus / open
//   · 手（core/hand.js）要的：intent（意图层，记下来带时间）/ handCaps / watch / onUser（老师的手）/ clipFiles / cursor
//   · opt.app="wechat"：换成一个「微信」（会话列表、聊天记录、输入框、发送），d.incoming(谁, 说什么) 模拟别人发来消息
//   · d.user(e)：模拟老师亲手动鼠标键盘（钩子报上来的是真人的输入；捞小智自己发的模拟输入不报）
//   · opt.gray：这几首歌「暂无音源」——歌名是灰的，点了弹出「歌曲暂无音源」的框，右边内容区整片压暗（半透明黑罩），
//     罩子底下点了没用；框上有「查看歌曲评论」和右上角的 ×（Esc 也能关）。正在放的歌歌名是蓝的。opt.extraSongs：曲库里多几首
"use strict";
const R = require("../core/raster");
const FRAME = require("../core/sight-frame");

const W = 1920, H = 1080;
const WIN0 = { x: 300, y: 150, w: 1200, h: 750 };
const SONGS = [["晴天", "周杰伦", "叶惠美", "04:29"], ["七里香", "周杰伦", "七里香", "04:59"], ["稻香", "周杰伦", "魔杰座", "03:43"], ["夜曲", "周杰伦", "十一月的萧邦", "03:46"],
  ["青花瓷", "周杰伦", "我很忙", "03:59"], ["告白气球", "周杰伦", "床边故事", "03:35"], ["搁浅", "周杰伦", "七里香", "04:00"], ["以父之名", "周杰伦", "叶惠美", "05:42"]];
const CJK = /[㐀-鿿]/;
const textW = (s, size) => [...s].reduce((a, c) => a + (CJK.test(c) ? size : Math.round(size * 0.58)), 0);

function create(opt = {}) {
  const WIN = { ...WIN0, ...(opt.win || {}) };
  const CAT = [...SONGS, ...(opt.extraSongs || [])];
  const GRAY = new Set(opt.gray || []);   // opt.win：窗口挪个地方（测经验能不能换个位置照样用）
  const lag = opt.lag == null ? 90 : opt.lag;
  const st = { page: "home", search: "", focused: false, playing: null, paused: false, results: [], fg: 7, loadingUntil: 0, clicks: [], ocrCalls: 0, ocrPx: 0, frames: 0, hashes: 0, uia: 0, inputs: 0, pending: [],
    intents: [], inputLog: [], hung: false, hungInputs: 0, aliveCalls: 0, watching: false, clip: null, cur: { x: 0.5, y: 0.5 }, ctrl: false, modal: null, modals: 0, blockedClicks: 0,
    chat: "张三", chats: { 张三: [{ me: false, text: "在吗" }], 张珊: [{ me: false, text: "明天几点开会" }], 李四: [], 文件传输助手: [] }, unread: {}, inputText: "", inputFiles: [], userClicks: [] };
  const WECHAT = opt.app === "wechat", TITLE = WECHAT ? "微信" : "酷狗音乐";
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
    if (WECHAT) { wechat(add); return L; }
    add({ kind: "panel", x: WIN.x, y: WIN.y, w: WIN.w, h: WIN.h, color: [247, 247, 247] });
    add({ kind: "panel", x: WIN.x, y: WIN.y, w: WIN.w, h: 60, color: [30, 120, 220] });
    add({ kind: "text", text: "酷狗音乐", x: WIN.x + 20, y: WIN.y + 20, size: 18, color: [255, 255, 255] });
    const box = add({ kind: "input", name: "搜索框", x: WIN.x + 420, y: WIN.y + 13, w: 300, h: 34, color: [255, 255, 255], border: st.focused ? [255, 140, 0] : [200, 200, 200],
      click: () => { st.focused = true; } });
    if (st.search) add({ kind: "text", text: st.search, x: box.x + 12, y: box.y + 10, size: 14, color: [30, 30, 30] });
    else add({ kind: "text", text: "搜索音乐、歌手、歌词", x: box.x + 12, y: box.y + 10, size: 14, color: [160, 160, 160] });
    add({ kind: "icon", name: "搜索", shape: "ring", x: box.x + box.w + 10, y: WIN.y + 20, w: 20, h: 20, color: [255, 255, 255], click: () => { if (st.search) doSearch(); } });
    add({ kind: "icon", name: "设置", shape: "gear", x: WIN.x + 1080, y: WIN.y + 19, w: 22, h: 22, color: [225, 235, 250], click: () => later(() => { st.page = "settings"; }) });
    add({ kind: "text", text: "—", x: WIN.x + 1120, y: WIN.y + 22, size: 14, color: [255, 255, 255] });
    add({ kind: "text", text: "×", x: WIN.x + 1170, y: WIN.y + 20, size: 16, color: [255, 255, 255] });
    // 左边导航
    add({ kind: "panel", x: WIN.x, y: WIN.y + 60, w: 180, h: WIN.h - 130, color: [238, 238, 238] });
    ["发现音乐", "我的音乐", "本地与下载", "最近播放", "我喜欢"].forEach((t, i) => add({ kind: "text", text: t, x: WIN.x + 30, y: WIN.y + 90 + i * 44, size: 15, color: [60, 60, 60], click: () => later(() => { st.page = { 我的音乐: "mine", 发现音乐: "home" }[t] || "other"; st.pageName = t; }) }));
    // 主区域
    const mx = WIN.x + 210, my = WIN.y + 80;
    if (now() < st.loadingUntil) add({ kind: "text", text: "正在搜索…", x: mx + 300, y: my + 200, size: 16, color: [120, 120, 120] });
    else if (st.page === "home") {
      add({ kind: "text", text: "推荐歌单", x: mx, y: my, size: 20, color: [30, 30, 30] });
      ["华语经典", "热门流行", "轻音乐", "学习专注"].forEach((t, i) => { add({ kind: "panel", x: mx + i * 190, y: my + 50, w: 160, h: 160, color: [[230, 120, 80], [90, 160, 220], [120, 200, 140], [200, 160, 220]][i] }); add({ kind: "text", text: t, x: mx + i * 190 + 4, y: my + 222, size: 14, color: [50, 50, 50] }); });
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
        add({ kind: "panel", x: mx - 10, y, w: 1000, h: 40, color: i % 2 ? [242, 242, 242] : [250, 250, 250], dbl: play });
        add({ kind: "text", text: String(i + 1), x: mx + 6, y: y + 12, size: 14, color: [150, 150, 150] });
        add({ kind: "text", text: s[0], x: mx + 50, y: y + 12, size: 15, color: gray ? [168, 168, 168] : on ? [40, 120, 230] : [30, 30, 30], dbl: play });
        add({ kind: "text", text: s[1], x: mx + 290, y: y + 12, size: 14, color: [90, 90, 90] });
        add({ kind: "text", text: s[2], x: mx + 450, y: y + 12, size: 14, color: [90, 90, 90] });
        add({ kind: "text", text: s[3], x: mx + 670, y: y + 12, size: 14, color: [130, 130, 130] });
        add({ kind: "icon", name: "播放", shape: "tri", x: mx + 790, y: y + 10, w: 20, h: 20, color: [20, 180, 80], click: play });
        add({ kind: "icon", name: "收藏", shape: "ring", x: mx + 830, y: y + 11, w: 18, h: 18, color: [200, 80, 80], click: () => {} });
      });
    } else add({ kind: "text", text: st.page === "settings" ? "设置" : st.pageName || "我的音乐", x: mx, y: my, size: 20, color: [30, 30, 30] });
    // 底部播放条
    const by = WIN.y + WIN.h - 70;
    add({ kind: "panel", x: WIN.x, y: by, w: WIN.w, h: 70, color: [45, 45, 45] });
    add({ kind: "icon", name: "上一首", shape: "ltri", x: WIN.x + 460, y: by + 23, w: 24, h: 24, color: [210, 210, 210], click: () => {} });
    add({ kind: "icon", name: st.playing && !st.paused ? "暂停" : "播放", shape: st.playing && !st.paused ? "bars" : "disc", x: WIN.x + 500, y: by + 17, w: 36, h: 36, color: [240, 240, 240], click: () => later(() => { if (st.playing) st.paused = !st.paused; }) });
    add({ kind: "icon", name: "下一首", shape: "tri", x: WIN.x + 552, y: by + 23, w: 24, h: 24, color: [210, 210, 210], click: () => {} });
    // 正在放的歌的封面（每首歌颜色不同：换歌时画面真的会变）
    if (st.playing) { const k = Math.max(0, SONGS.findIndex((x) => x[0] === st.playing[0])); add({ kind: "panel", x: WIN.x + 606, y: by + 15, w: 40, h: 40, color: [(k * 67 + 40) % 256, (k * 113 + 90) % 256, (k * 29 + 160) % 256] }); }
    add({ kind: "text", text: st.playing ? "正在播放：" + st.playing[0] + " - " + st.playing[1] : "未在播放", x: WIN.x + 660, y: by + 28, size: 14, color: [235, 235, 235] });
    // 「歌曲暂无音源」：右边内容区整片压暗（侧边栏、标题栏、播放条不压），中间一个白框；罩子底下点了没用
    if (st.modal && st.page !== "results") st.modal = null;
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
    return L;
  }
  // ---------- 假微信 ----------
  const sendInput = () => {
    const msgs = st.chats[st.chat];
    for (const f of st.inputFiles) msgs.push({ me: true, file: require("path").basename(f) });
    if (st.inputText) msgs.push({ me: true, text: st.inputText });
    st.inputText = ""; st.inputFiles = [];
  };
  function wechat(add) {
    add({ kind: "panel", x: WIN.x, y: WIN.y, w: WIN.w, h: WIN.h, color: [245, 245, 245] });
    add({ kind: "panel", x: WIN.x, y: WIN.y, w: 56, h: WIN.h, color: [46, 46, 46] });
    add({ kind: "panel", x: WIN.x + 10, y: WIN.y + 20, w: 36, h: 36, color: [90, 160, 220] });
    add({ kind: "panel", x: WIN.x + 56, y: WIN.y, w: 294, h: WIN.h, color: [232, 232, 232] });
    add({ kind: "input", x: WIN.x + 66, y: WIN.y + 14, w: 240, h: 28, color: [255, 255, 255], border: [215, 215, 215] });
    add({ kind: "text", text: "搜索", x: WIN.x + 76, y: WIN.y + 20, size: 13, color: [170, 170, 170] });
    Object.keys(st.chats).forEach((name, i) => {
      const y = WIN.y + 56 + i * 64, msgs = st.chats[name], lastM = msgs[msgs.length - 1];
      add({ kind: "panel", x: WIN.x + 56, y, w: 294, h: 64, color: name === st.chat ? [200, 200, 200] : [232, 232, 232], click: () => later(() => { st.chat = name; st.unread[name] = 0; st.focused = false; }) });
      add({ kind: "panel", x: WIN.x + 68, y: y + 12, w: 40, h: 40, color: [[220, 120, 90], [120, 170, 90], [90, 130, 210], [80, 180, 140]][i % 4] });
      if (st.unread[name]) add({ kind: "panel", x: WIN.x + 100, y: y + 6, w: 14, h: 14, color: [235, 60, 60] });
      add({ kind: "text", text: name, x: WIN.x + 118, y: y + 14, size: 15, color: [30, 30, 30], click: () => later(() => { st.chat = name; st.unread[name] = 0; st.focused = false; }) });
      if (lastM) add({ kind: "text", text: (lastM.file ? "[文件]" : lastM.text).slice(0, 12), x: WIN.x + 118, y: y + 40, size: 12, color: [150, 150, 150] });
    });
    const px = WIN.x + 360;
    add({ kind: "text", text: st.chat, x: px + 30, y: WIN.y + 20, size: 18, color: [20, 20, 20] });
    add({ kind: "panel", x: px, y: WIN.y + 58, w: WIN.x + WIN.w - px, h: 1, color: [220, 220, 220] });
    st.chats[st.chat].slice(-8).forEach((m, i) => {
      const y = WIN.y + 90 + i * 56;
      const t = m.file ? m.file : m.text, tw = textW(t, 15) + 24 + (m.file ? 34 : 0);
      if (!m.me) {
        add({ kind: "panel", x: px + 20, y, w: 36, h: 36, color: [220, 120, 90] });
        add({ kind: "panel", x: px + 66, y, w: tw, h: 38, color: [255, 255, 255] });
        add({ kind: "text", text: t, x: px + 78, y: y + 11, size: 15, color: [30, 30, 30] });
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
    add({ kind: "icon", name: "表情", shape: "ring", x: px + 20, y: WIN.y + 562, w: 20, h: 20, color: [110, 110, 110], click: () => {} });
    add({ kind: "icon", name: "文件", shape: "gear", x: px + 56, y: WIN.y + 562, w: 20, h: 20, color: [110, 110, 110], click: () => {} });
    add({ kind: "panel", x: px, y: WIN.y + 590, w: WIN.x + WIN.w - px, h: 110, color: [245, 245, 245], click: () => { st.focused = true; } });
    if (st.inputFiles.length) st.inputFiles.forEach((f, i) => { add({ kind: "panel", x: px + 20, y: WIN.y + 600 + i * 50, w: 300, h: 44, color: [255, 255, 255] }); add({ kind: "panel", x: px + 30, y: WIN.y + 610 + i * 50, w: 22, h: 24, color: [70, 120, 220] }); add({ kind: "text", text: require("path").basename(f), x: px + 62, y: WIN.y + 614 + i * 50, size: 14, color: [30, 30, 30] }); });
    if (st.inputText) add({ kind: "text", text: st.inputText, x: px + 20, y: WIN.y + 604 + st.inputFiles.length * 50, size: 15, color: [30, 30, 30] });
    add({ kind: "button", x: WIN.x + WIN.w - 110, y: WIN.y + 708, w: 90, h: 30, color: [230, 230, 230], click: () => later(() => sendInput(), 30) });
    add({ kind: "text", text: "发送(S)", x: WIN.x + WIN.w - 95, y: WIN.y + 715, size: 14, color: [40, 160, 70] });
  }
  function key(vk) {
    if (WECHAT) {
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
    if (w.shape === "ltri") for (let j = 0; j < s; j++) { const len = Math.round((s * (s / 2 - Math.abs(j - s / 2))) / (s / 2)); R.fill(img, x + s - len, y + j, Math.max(1, len - 2), 1, c); }
    else if (w.shape === "tri") for (let j = 0; j < s; j++) { const len = Math.round((s * (s / 2 - Math.abs(j - s / 2))) / (s / 2)); R.fill(img, x + 2, y + j, Math.max(1, len - 2), 1, c); }
    else if (w.shape === "ring") { R.rect(img, x, y, w.w, w.h, c, 3); R.fill(img, x + w.w - 4, y + w.h - 4, 5, 5, c); }
    else if (w.shape === "gear") { R.rect(img, x + 3, y + 3, w.w - 6, w.h - 6, c, 4); for (const [dx, dy] of [[w.w / 2 - 2, 0], [w.w / 2 - 2, w.h - 4], [0, w.h / 2 - 2], [w.w - 4, w.h / 2 - 2]]) R.fill(img, x + dx, y + dy, 4, 4, c); }
    else if (w.shape === "bars") { R.fill(img, x + 8, y + 6, 7, s - 12, c); R.fill(img, x + s - 15, y + 6, 7, s - 12, c); }
    else if (w.shape === "disc") { R.fill(img, x + 3, y + 3, s - 6, s - 6, c); for (let j = 0; j < 14; j++) R.fill(img, x + 14, y + 11 + j, Math.max(1, 7 - Math.abs(j - 7)), 1, [45, 45, 45]); }
    else R.fill(img, x, y, w.w, w.h, c);
  }
  function render() {
    const L = layout(), img = R.make(W, H, [0, 0, 0]);
    for (const w of L) {
      if (w.kind === "panel" || w.kind === "button") R.fill(img, w.x, w.y, w.w, w.h, w.color);
      else if (w.kind === "scrim") R.fill(img, w.x, w.y, w.w, w.h, w.color, w.a);
      else if (w.kind === "input") { R.fill(img, w.x, w.y, w.w, w.h, w.color); R.rect(img, w.x, w.y, w.w, w.h, w.border, 2); }
      else if (w.kind === "icon") drawIcon(img, w);
      else if (w.kind === "text") drawText(img, w);
    }
    // opt.anim：界面上一直在动的一块（滚动的歌词、频谱、轮播图），每 40 毫秒变一次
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
  const wire = (img, data) => { const F = FRAME.tileHashes(img, 32, 2), b = Buffer.alloc(F.hash.length * 4); F.hash.forEach((v, i) => b.writeUInt32LE(v, i * 4)); return { w: img.w, h: img.h, tile: 32, cols: F.cols, rows: F.rows, hb: b.toString("base64"), ...(data ? { data: img.data } : {}) }; };
  const hit = (px, py, dbl) => { const L = layout(); for (let i = L.length - 1; i >= 0; i--) { const w = L[i], ww = w.kind === "text" ? textW(w.text, w.size) : w.w, hh = w.kind === "text" ? w.size : w.h; if (px >= w.x && px <= w.x + ww && py >= w.y && py <= w.y + hh && (dbl ? w.dbl : w.click)) return w; } return null; };

  const drv = {
    available: () => true,
    caps: async () => (opt.noCaps ? {} : { eye: true, ocr: !opt.noOcr, lang: "zh-Hans-CN", max: 10000 }),
    frame: async () => { st.frames++; return wire(render(), true); },
    hashes: async () => { st.hashes++; return wire(render(), false); },
    ocr: async (rect, k) => ocr(rect, k),
    uiFast: async () => { st.uia++; return { window: TITLE, app: opt.appName || (WECHAT ? "Weixin" : "KuGou"), items: opt.uiaItems || [] }; },
    winRect: async () => ({ x: WIN.x, y: WIN.y, w: WIN.w, h: WIN.h, fx: WIN.x / W, fy: WIN.y / H, fw: WIN.w / W, fh: WIN.h / H, id: 7, title: TITLE, self: false }),
    mask: async () => [],
    grab: async () => render(),
    aspect: () => W / H,
    windows: async () => [{ id: 7, title: TITLE, app: opt.appName || (WECHAT ? "Weixin" : "KuGou"), active: true }],
    // 软件还活着吗：st.hung 时说没响应（1 好好的 / 0 没响应）
    alive: async () => { st.aliveCalls++; return st.hung ? 0 : 1; },
    // 手
    handCaps: async () => ({ overlay: opt.overlay !== false, captureSafe: opt.captureSafe !== false, hooks: opt.hooks !== false }),
    setOverlay: (on) => { opt.overlay = !!on; return !!on; }, setHooks: (on) => { opt.hooks = !!on; if (!on) st.watching = false; return !!on; },
    health: () => ({ fake: true, overlay: opt.overlay !== false ? "开着" : "关掉了" }),
    intent: (ev) => { st.intents.push({ ...ev, t: Date.now() }); return true; },
    watch: async (on) => { st.watching = !!on; return true; },
    onUser: (cb) => { listeners.add(cb); },
    clipFiles: async (paths) => { st.clip = paths.slice(); return true; },
    cursor: async () => ({ cursor: { ...st.cur } }),
    focus: async (id) => { st.focused = (st.focused || []).concat(Number(id) || 0); return true; },
    place: async (id, r) => { st.placed = (st.placed || []).concat({ id: Number(id) || 0, r }); return true; },
    open: async (t) => ({ ok: true, kind: "app", opened: t }),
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
        if (e.t === "down") downs.push({ px: e.x * (W - 1), py: e.y * (H - 1) });
        else if (e.t === "text") { if (st.focused) { const s = e.s; later(() => { if (WECHAT) st.inputText += s; else st.search = (st.search + s).slice(0, 30); }, 30); } }
        else if (e.t === "key" && e.vk === 17) st.ctrl = !!e.down;
        else if (e.t === "key" && e.down) key(e.vk);
      }
      if (downs.length) {
        const d = downs[0]; st.clicks.push({ ...d, double: downs.length > 1 });
        const w = hit(d.px, d.py, downs.length > 1) || (downs.length > 1 ? hit(d.px, d.py, false) : null);
        if (st.focused && !(w && w.kind === "input")) st.focused = false;
        if (w) (downs.length > 1 && w.dbl ? w.dbl : w.click)();
      }
      return { sent: ev.length, failed: 0, err: 0, moveMiss: 0, cursor: { x: 0.5, y: 0.5 }, fgElev: 0, selfElev: 0 };
    },
    busy: () => {}, idle: () => {},
  };
  // 屏幕上某个部件的中心（测试拿来当「正确答案」）
  const where = (pred) => { const w = layout().find(pred); if (!w) return null; const ww = w.kind === "text" ? textW(w.text, w.size) : w.w, hh = w.kind === "text" ? w.size : w.h; return { x: w.x + ww / 2, y: w.y + hh / 2, w: ww, h: hh, box: { x: w.x, y: w.y, w: ww, h: hh } }; };
  const waitIdle = async () => { flush(); while (st.pending.length) { await new Promise((r) => setTimeout(r, 20)); flush(); } await new Promise((r) => setTimeout(r, 10)); };
  // 老师亲手动了鼠标键盘：钩子开着才报给手；同时真的作用在软件上
  function user(e) {
    const ev = { ...e };
    if (st.watching) for (const cb of listeners) cb(ev);
    if (e.k === "d") {
      const px = e.x * (W - 1), py = e.y * (H - 1);
      st.userClicks.push({ px, py });
      const w = hit(px, py, !!e.double) || (e.double ? hit(px, py, false) : null);
      if (st.focused && !(w && (w.kind === "input" || (WECHAT && py > WIN.y + 590)))) st.focused = false;
      if (w) (e.double && w.dbl ? w.dbl : w.click)();
    } else if (e.k === "kd" && e.vk) key(e.vk);
  }
  function typeUser(text) { for (const ch of [...text]) { if (st.watching) for (const cb of listeners) cb({ k: "kd", vk: 0, p: 1 }); if (st.focused) st.inputText += ch; } }
  function incoming(from, text) { st.chats[from] = st.chats[from] || []; st.chats[from].push({ me: false, text }); if (from !== st.chat) st.unread[from] = (st.unread[from] || 0) + 1; }
  return { st, drv, render, layout, where, waitIdle, user, typeUser, incoming, W, H, WIN, SONGS, textW };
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
