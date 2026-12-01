// 「上课」的画笔和投屏（主进程这边）：
//   · 投影那块屏上盖一层透明的窗口（overlay.html），盖在 PowerPoint / WPS 放映上面：荧光笔、画笔、显示鼠标轨迹的笔都画在这层上
//     ——不点画笔的时候这层「点不着」（鼠标穿过去给 PowerPoint），也不抢键盘（翻页键照样给 PowerPoint）
//   · 工具栏（pentools.html）放在老师那块屏上；投影上只有画的东西（以后还有弹幕）
//   · 只有一块屏（复制模式，投影跟电脑一样）：工具栏贴在屏幕边上，不用的时候缩成一条小边，鼠标碰到才展开
//   · 上课开始时捞小智的窗口要是在投影屏上，挪回老师屏
//   快捷键（上课的时候才有）：Ctrl+Alt+1 鼠标 / 2 轨迹笔 / 3 荧光笔 / 4 画笔 / E 橡皮 / Z 撤销 / C 清空 / Q 弹幕二维码投上去、收起 / M 导图整屏投上去、收起
"use strict";
const path = require("path");

const TOOLS = new Set(["mouse", "trail", "highlight", "pen", "eraser"]);
const COLORS = new Set(["#ff3b30", "#ffd60a", "#34c759", "#0a84ff", "#ffffff", "#111111", "#ff2d92"]);
const BAR = { w: 64, h: 468, tab: 14 };

function pickScreens(screen, wantId) {
  const all = screen.getAllDisplays(), primary = screen.getPrimaryDisplay();
  if (all.length <= 1) return { teacher: primary, proj: primary, single: true, all };
  let proj = all.find((d) => d.id === wantId && d.id !== primary.id);
  if (!proj) proj = all.filter((d) => d.id !== primary.id).sort((a, b) => b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height)[0];   // 不是主屏的里面最大的那块
  return { teacher: primary, proj, single: false, all };
}
const inside = (b, d) => { const cx = b.x + b.width / 2, cy = b.y + b.height / 2; return cx >= d.bounds.x && cx < d.bounds.x + d.bounds.width && cy >= d.bounds.y && cy < d.bounds.y + d.bounds.height; };

function createClassroom(o) {
  const { BrowserWindow, screen, globalShortcut, ipcMain } = o;
  const R = o.rendererDir || path.join(__dirname, "renderer");
  const PRE = o.preload || path.join(__dirname, "clspre.js");
  let on = null;   // { overlay, bar, scr, tool, color, collapsed, poll }
  let tool = "mouse", color = "#ff3b30", width = 4, wantProj = null, tidy = true;
  let dictOn = false, captions = false, dictWarn = "";
  let mapTree = null, mapShow = false;   // 上课实时导图：最新的树；投影上要不要整屏显示
  const listeners = new Set();
  // 扫码弹幕（danmaku.js）：弹幕和二维码都画在投影那一层上
  const dm = require("./danmaku").createDanmaku({
    relay: o.relay || null, fetch: o.fetch, lanIp: o.lanIp, lanPort: o.lanPort,
    deliver: (m) => { if (on) send(on.overlay, { t: "dm", text: m.text, nick: m.nick, kind: m.kind }); },
    onChange: (d) => { if (on) send(on.overlay, { t: "qr", show: !!(d.on && d.qr), url: d.url || "" }); emit(); },
  });
  const emit = () => { const s = state(); for (const f of listeners) try { f(s); } catch (e) {} };

  function state() {
    const d = screen.getAllDisplays(), primary = screen.getPrimaryDisplay();
    return {
      on: !!on, tool, color, width, dm: dm.state(), dict: { on: dictOn, captions, warn: dictWarn }, map: { show: mapShow, has: !!mapTree }, single: on ? on.scr.single : d.length <= 1, tidy,
      proj: on ? on.scr.proj.id : wantProj,
      displays: d.map((x, i) => ({ id: x.id, name: x.label || `屏幕 ${i + 1}`, w: x.size.width, h: x.size.height, primary: x.id === primary.id })),
    };
  }
  const webPreferences = () => ({ preload: PRE, contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false });
  const send = (w, msg) => { if (w && !w.isDestroyed()) w.webContents.send("cls", msg); };
  function barBounds(collapsed) {
    const wa = on.scr.teacher.workArea, h = Math.min(BAR.h, wa.height - 40);
    const w = collapsed ? BAR.tab : BAR.w;
    return { x: wa.x + wa.width - w - (collapsed ? 0 : 10), y: Math.round(wa.y + (wa.height - h) / 2), width: w, height: h };
  }
  function applyTool() {
    if (!on) return;
    const ink = tool === "pen" || tool === "highlight" || tool === "eraser";
    // 画的时候这一层接住鼠标；鼠标 / 轨迹笔的时候点不着，鼠标穿过去给 PowerPoint
    on.overlay.setIgnoreMouseEvents(!ink, { forward: true });
    send(on.overlay, { t: "tool", tool, color, width });
    send(on.bar, { t: "state", ...state() });
    // 轨迹笔：主进程每 16ms 看一下鼠标在哪，送给投影那层画尾巴（鼠标穿过去了，那层自己收不到移动）
    if (tool === "trail" && !on.poll) {
      const pb = on.scr.proj.bounds;
      let last = null;
      on.poll = setInterval(() => {
        const p = screen.getCursorScreenPoint();
        if (last && last.x === p.x && last.y === p.y) return;
        last = p;
        send(on.overlay, { t: "pt", x: p.x - pb.x, y: p.y - pb.y });
      }, 16);
    } else if (tool !== "trail" && on.poll) { clearInterval(on.poll); on.poll = null; }
    emit();
  }
  function setTool(t, c, w) {
    if (t != null) { if (!TOOLS.has(t)) throw new Error("没有这个工具"); tool = t; }
    if (c != null) { if (!COLORS.has(c)) throw new Error("没有这个颜色"); color = c; }
    if (w != null) { const n = Number(w); if (!(n >= 1 && n <= 40)) throw new Error("粗细不对"); width = n; }
    applyTool();
    return state();
  }
  const KEYS = [["1", () => setTool("mouse")], ["2", () => setTool("trail")], ["3", () => setTool("highlight")], ["4", () => setTool("pen")], ["E", () => setTool("eraser")],
    ["Z", () => on && send(on.overlay, { t: "undo" })], ["C", () => on && send(on.overlay, { t: "clear" })],
    ["Q", () => { const d = dm.state(); if (d.on) dm.set({ qr: !d.qr }); }],
    ["M", () => { if (mapTree) showMap(!mapShow); }]];   // 导图整屏投上去 / 收起   // 二维码投到投影上 / 收起

  function start(opt = {}) {
    if (opt.proj != null) wantProj = opt.proj;
    if (opt.tidy != null) tidy = !!opt.tidy;
    if (on) stop();
    const scr = pickScreens(screen, wantProj);
    const pb = scr.proj.bounds;
    const overlay = new BrowserWindow({
      x: pb.x, y: pb.y, width: pb.width, height: pb.height, show: false, frame: false, transparent: true, backgroundColor: "#00000000",
      resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, hasShadow: false,
      focusable: false,   // 不抢键盘：翻页键、Esc 都还给 PowerPoint
      alwaysOnTop: true, title: "捞小智 · 上课", webPreferences: webPreferences(),
    });
    overlay.setAlwaysOnTop(true, "screen-saver");
    overlay.setVisibleOnAllWorkspaces && overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    overlay.setIgnoreMouseEvents(true, { forward: true });
    overlay.loadFile(path.join(R, "overlay.html"));
    overlay.once("ready-to-show", () => overlay.showInactive());
    on = { overlay, bar: null, scr, poll: null, collapsed: false };
    const bar = new BrowserWindow({
      ...barBounds(false), show: false, frame: false, transparent: true, backgroundColor: "#00000000", resizable: false, maximizable: false, minimizable: false,
      fullscreenable: false, skipTaskbar: true, hasShadow: false, alwaysOnTop: true, focusable: false, title: "捞小智 · 上课工具", webPreferences: webPreferences(),
    });
    bar.setAlwaysOnTop(true, "screen-saver");
    bar.loadFile(path.join(R, "pentools.html"));
    bar.once("ready-to-show", () => { bar.showInactive(); send(bar, { t: "state", ...state() }); });
    on.bar = bar;
    for (const w of [overlay, bar]) w.on("closed", () => { if (on && (on.overlay === w || on.bar === w)) stop(); });
    // 捞小智的窗口要是在投影屏上，挪回老师屏（投影上只留画的东西）
    const m = o.getMain && o.getMain();
    if (tidy && m && !m.isDestroyed() && !scr.single && inside(m.getBounds(), scr.proj)) {
      const wa = scr.teacher.workArea, b = m.getBounds();
      m.setBounds({ x: wa.x + Math.max(0, Math.round((wa.width - Math.min(b.width, wa.width)) / 2)), y: wa.y + 20, width: Math.min(b.width, wa.width), height: Math.min(b.height, wa.height - 40) });
    }
    for (const [k, f] of KEYS) try { globalShortcut.register("CommandOrControl+Alt+" + k, f); } catch (e) {}
    tool = "mouse";
    applyTool();
    if (scr.single) setTimeout(() => collapse(true), 2500);   // 只有一块屏：投影上也看得见工具栏，先缩起来
    return state();
  }
  function showMap(v) { mapShow = !!v && !!mapTree; if (on) send(on.overlay, { t: "map", show: mapShow, tree: mapShow ? mapTree : null }); emit(); }
  function stop() {
    if (!on) return state();
    const cur = on; on = null;
    if (cur.poll) clearInterval(cur.poll);
    dm.stop().catch(() => {});   // 下课，弹幕也收
    mapShow = false;
    if (dictOn) { dm.dictOn(false); dictOn = false; const m = o.getMain && o.getMain(); if (m && !m.isDestroyed()) try { m.webContents.setBackgroundThrottling(true); } catch (e) {} }
    for (const [k] of KEYS) try { globalShortcut.unregister("CommandOrControl+Alt+" + k); } catch (e) {}
    for (const w of [cur.overlay, cur.bar]) try { if (w && !w.isDestroyed()) w.destroy(); } catch (e) {}
    emit();
    return state();
  }
  function collapse(c) {
    if (!on || !on.bar || on.bar.isDestroyed()) return;
    if (!on.scr.single && c) return;   // 两块屏：工具栏在老师屏上，投影看不见，不用缩
    on.collapsed = !!c;
    on.bar.setBounds(barBounds(on.collapsed));
    send(on.bar, { t: "collapsed", v: on.collapsed });
  }

  // 投影那层和工具栏发来的
  function fromWindow(sender, msg) {
    if (!on || !msg || typeof msg !== "object") return;
    if (on.bar && !on.bar.isDestroyed() && sender === on.bar.webContents) {
      if (msg.t === "tool") return setTool(msg.tool, msg.color, msg.width);
      if (msg.t === "undo" || msg.t === "clear") return send(on.overlay, { t: msg.t });
      if (msg.t === "expand") return collapse(false);
      if (msg.t === "idle") return collapse(true);
      if (msg.t === "stop") return stop();
      if (msg.t === "hello") return send(on.bar, { t: "state", ...state() });
      return;
    }
    if (on.overlay && !on.overlay.isDestroyed() && sender === on.overlay.webContents) {
      if (msg.t === "hello") { send(on.overlay, { t: "tool", tool, color, width }); if (mapShow) send(on.overlay, { t: "map", show: true, tree: mapTree }); const d = dm.state(); send(on.overlay, { t: "qr", show: !!(d.on && d.qr), url: d.url || "" }); }
    }
  }
  if (ipcMain) ipcMain.on("cls", (e, msg) => { try { fromWindow(e.sender, msg); } catch (err) {} });
  if (screen.on) screen.on("display-removed", () => { if (on && !screen.getAllDisplays().some((d) => d.id === on.scr.proj.id)) stop(); });   // 投影拔了就收

  // 捞小智界面（上课页）调的
  const API = {
    state: () => state(),
    start: (opt) => start(opt || {}),
    stop: () => stop(),
    tool: (t, c, w) => setTool(t, c, w),
    undo: () => { if (on) send(on.overlay, { t: "undo" }); return state(); },
    clear: () => { if (on) send(on.overlay, { t: "clear" }); return state(); },
    // 扫码弹幕：开弹幕时还没上课就先「开始上课」（弹幕要飘在投影那一层上）
    dmStart: async (opt) => { if (!on) start({}); await dm.start(opt || {}); return state(); },
    dmStop: async () => { await dm.stop(); return state(); },
    dmSet: async (b) => { await dm.set(b && typeof b === "object" ? b : {}); if (b && b.clear && on) send(on.overlay, { t: "dmclear" }); return state(); },
    dmAct: async (id, what) => { dm.act(id, what); return state(); },
    // 上课听写：麦克风和识别在捞小智界面那边（renderer/classroom.js 录一句 → showHear 变文字 → dictAdd）；
    //   这里管整节课的文字、送给学生（和弹幕同一个教室、同一个二维码）、投影上的字幕、存成文档
    dictStart: async (opt = {}) => {
      if (!on) start({});
      dictWarn = "";
      if (!dm.state().on) { try { await dm.start({}); } catch (e) { dictWarn = e.message; } }   // 开不了教室（没网也没 Wi‑Fi）也照样听写，只是学生看不到
      if ("captions" in opt) captions = !!opt.captions;
      dm.dictOn(true); dictOn = true;
      const m = o.getMain && o.getMain(); if (m && !m.isDestroyed()) try { m.webContents.setBackgroundThrottling(false); } catch (e) {}   // 老师切到 PowerPoint，捞小智在后面也要接着听
      return state();
    },
    dictStop: async () => {
      dm.dictOn(false); dictOn = false;
      if (on) send(on.overlay, { t: "cap", text: "" });
      const m = o.getMain && o.getMain(); if (m && !m.isDestroyed()) try { m.webContents.setBackgroundThrottling(true); } catch (e) {}
      return state();
    },
    dictAdd: async (text) => { if (!dictOn) return state(); const l = dm.dictAdd(text); if (l && captions && on) send(on.overlay, { t: "cap", text: l.text }); return state(); },
    // 上课实时导图（思维导图页生成 / 老师改过的）：送给学生手机、投影上整屏显示
    mapPush: async (t) => { mapTree = t && typeof t === "object" ? t : null; dm.mapSet(mapTree); if (mapShow && on) send(on.overlay, { t: "map", show: !!mapTree, tree: mapTree }); if (!mapTree) mapShow = false; emit(); return state(); },
    mapShow: async (v) => { if (v && !on) start({}); showMap(v); return state(); },
    dictSet: async (b = {}) => { if ("captions" in b) { captions = !!b.captions; if (!captions && on) send(on.overlay, { t: "cap", text: "" }); } return state(); },
    dictClear: async () => { dm.dictClear(); return state(); },
    // 存成文档（文档 / 捞小智上课 / 听写-日期.md）：画了重点的句子标出几个人画了
    dictSave: async () => {
      const lines = dm.dictLines(); if (!lines.length) throw new Error("还没有听写到文字");
      const dir = o.docsDir || require("os").tmpdir();
      const fs = require("fs"), d = new Date(), p2 = (x) => String(x).padStart(2, "0");
      const f = path.join(dir, "捞小智上课", `听写-${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}.md`);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      const h = dm.heat(), hot = lines.filter((l) => h[l.n]).sort((a, b) => h[b.n] - h[a.n]).slice(0, 15);
      const md = `# 上课听写 ${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}\n\n` +
        (hot.length ? `## 学生画得最多的\n\n${hot.map((l) => `- ${l.text}（${h[l.n]} 人）`).join("\n")}\n\n` : "") +
        `## 全文\n\n${lines.map((l) => (h[l.n] ? `**${l.text}**` : l.text)).join("\n\n")}\n`;
      fs.writeFileSync(f, md, "utf8");
      if (o.reveal) try { o.reveal(f); } catch (e) {}
      return { file: f };
    },
  };
  async function call(m, args) {
    if (!Object.prototype.hasOwnProperty.call(API, m)) throw new Error("不支持的操作：" + m);
    return API[m](...(Array.isArray(args) ? args : []));
  }
  return { call, start, stop, setTool, state, fromWindow, dm, onChange: (f) => listeners.add(f), overlay: () => on && on.overlay, _on: () => on };
}
module.exports = { createClassroom, pickScreens, TOOLS, COLORS };
