// 捞小智 · Electron 主进程：开窗口、托盘（关掉窗口后台照样算）、开机自启、空闲时间、控制中心窗口
//   只有这一个版本：捞小智（讲题、做 PPT、办事……）+ 捞捞算力（拿到邀请链接的电脑一起训练捞捞的模型）。
//   以前的捞小智体验版（xz/）、捞捞算力通用版（edition.json）都删了。
//   为了老的「捞捞算力」装好的电脑能原地升级：appId、数据文件夹（LaolaoGrid）、AppUserModelId 都不改
"use strict";
const { app, BrowserWindow, ipcMain, shell, Menu, Tray, powerMonitor, powerSaveBlocker, nativeImage, session, dialog, Notification, desktopCapturer, screen } = require("electron");
const path = require("path");
const { createService } = require("./service");

app.setPath("userData", path.join(app.getPath("appData"), "LaolaoGrid"));
if (!app.requestSingleInstanceLock()) app.quit();
app.setAppUserModelId("cn.laolao.grid");   // Windows 通知要这个
let win = null, tray = null, quitting = false, bar = null;
const hidden = process.argv.includes("--hidden");
// 上次下好还没装的新版：一开机就装（大约 20 秒，装完自己打开），免得一直用旧版
const Updater = require("./updater");
if (app.isPackaged) {
  const pend = Updater.create({ dir: () => require("./service").dataBaseOf(app.getPath("userData")), version: app.getVersion() }).pending();
  if (pend) {
    const { spawn } = require("child_process");
    spawn(pend.file, ["/S", "--force-run", ...(hidden ? ["--hidden"] : [])], { detached: true, stdio: "ignore", windowsHide: true }).unref();
    app.exit(0);
  }
}
// 捞小智的内置浏览器（browser.js）：单独的沙箱窗口，用到才建
const sandboxBrowser = require("./browser").create({ icon: path.join(__dirname, "renderer", "icon.png"), quitting: () => quitting, log: (m) => console.log(m) });
// 捞小智操作电脑（app/pcwin.js）：模拟鼠标键盘；动手时捞小智窗口缩下去，屏幕上方一条「停下」
// 替老师操作电脑时的提示（以前是屏幕上方一条蓝框 + 蓝色小气泡）都放进屏幕上方的灵动条里；灵动条上点「停」= 停下这件事
const rtorb = require("./rtorb");
const pcDriver = require("./pcwin").create({ win: () => win, onStop: () => { try { svc.H.showStop("你连按了两下 Esc"); } catch (e) {} }, log: (m) => console.log(m),
  bar: (text) => rtorb.status(text), toast: (text, tone) => rtorb.say(text, tone),
  // 看屏幕走 Windows 录屏流（显卡出力、不卡），不再每次截一张整屏
  tap: require("./tap") });
rtorb.setOnTaskStop(() => { try { svc.H.showStop("你在灵动条上点了停下"); } catch (e) {} try { pcDriver.idle(); } catch (e) {} });
// 控制大屏（app/dash.js）：捞小智操作电脑时盖在整个屏幕上（它自己看不见、鼠标点穿过去），你看它在做什么、看视频；动一下鼠标 = 借走鼠标，点「还给它」接着做
const dashWin = require("./dash").create({ BrowserWindow, ipcMain, dialog, icon: path.join(__dirname, "renderer", "icon.png"), log: (m) => console.log(m),
  screen: { getPrimaryDisplay: () => require("electron").screen.getPrimaryDisplay() }, appMetrics: () => app.getAppMetrics(), gpus: () => require("../worker/probe").gpus(),
  busy: () => { try { return svc.H.showActivity(); } catch (e) { return false; } }, giveBack: () => svc.H.showDashAct("giveBack"), lend: () => svc.H.showDashAct("lend"), stop: () => svc.H.showStop() });
pcDriver.setDash(dashWin);
app.on("will-quit", () => { try { pcDriver.close(); } catch (e) {} });
// 经验地图（app/expmap.js）：捞小智在各个软件里学到了什么、对不对；单独一个窗口
const expMap = require("./expmap").create({ BrowserWindow, ipcMain, icon: path.join(__dirname, "renderer", "icon.png"), call: (op, a) => svc.H.showExpMap(op, a) });
// 操控台（app/console.js）：几条线同时做时的全屏界面；拆好线时自动打开
const consoleWin = require("./console").create({ BrowserWindow, ipcMain, icon: path.join(__dirname, "renderer", "icon.png"), electron: () => require("electron"),
  file: () => path.join(app.getPath("userData"), "console.json"), state: () => svc.H.showConsoleState(), act: (op, a) => svc.H.showConsoleAct(op, a), stage: (r, big) => svc.H.showConsoleStage(r, big) });
const svc = createService({
  pcDriver, dash: dashWin, documents: () => app.getPath("documents"),
  openExpMap: (a) => expMap.open(a),
  openConsole: () => consoleWin.open(), onMulti: (e) => consoleWin.onMulti(e),
  browserAdapter: sandboxBrowser,
  user: app.getPath("userData"),
  autoDrive: true,
  version: app.getVersion(),
  // 本地大模型的程序（安装包里带的 llama.cpp Vulkan 版）
  sharedStore: true,   // 和别的捞捞软件共用模型仓库（core/modelstore.js）
  llamaExe: app.isPackaged ? path.join(process.resourcesPath, "llama", "llama-server.exe") : process.env.LG_LLAMA || null,
  send: (ch, d) => {
    if (win && !win.isDestroyed()) win.webContents.send(ch, d);
    if (ch === "agent" && d && d.k === "state" && tray) { const N = { busy: "在算", idle: "在等任务", waiting: "等着", paused: "停了", offline: "连不上调度中心", starting: "启动中" }; try { tray.setToolTip(`捞小智 · ${N[d.v.state] || d.v.state}${d.v.why ? "：" + String(d.v.why).slice(0, 60) : ""}`); } catch (e) {} }
  },
  idleSecs: async () => powerMonitor.getSystemIdleTime(),
  setAutostart: (v) => app.setLoginItemSettings({ openAtLogin: v, args: ["--hidden"] }),
  hidden,
  powerSaveBlocker,
  onBattery: async () => { try { return powerMonitor.isOnBatteryPower(); } catch (e) { return false; } },
  notify: (title, body) => { try { if (Notification.isSupported()) { const n = new Notification({ title, body, icon: path.join(__dirname, "renderer", "icon.png"), silent: false }); n.on("click", show); n.show(); } } catch (e) {} },
  // 重启：先把正在跑的配方停掉（最多等 15 秒）再重开，不然它在后台成了孤儿，一直占着显卡
  restart: () => { quitting = true; const args = process.argv.slice(1).filter((a) => a !== "--hidden").concat(win && win.isVisible() ? [] : ["--hidden"]); shutdownOnce().finally(() => { app.relaunch({ args }); app.exit(0); }); },
  reveal: (f) => shell.showItemInFolder(f),
  openPath: (f) => shell.openPath(f),
  // 捞小智要问老师「能不能操作电脑」：窗口拿到前面（缩在托盘里就弹通知，点一下打开）
  attention: (title) => { if (!win) return; if (!win.isVisible()) { try { const n = new Notification({ title: "捞小智想操作你的电脑", body: String(title || "") + "（点这里确认）", icon: path.join(__dirname, "renderer", "icon.png") }); n.on("click", show); n.show(); } catch (e) {} } else { try { if (win.isMinimized()) win.restore(); win.flashFrame(true); } catch (e) {} } },
  // 新闻、视频：「打开原文」用系统浏览器；「播放」开一个小窗口直接放（只放国内网站的页面）
  openExternal: (u) => shell.openExternal(u),
  openVideo: (u, title) => {
    const w = new BrowserWindow({ width: 1280, height: 780, title: title || "播放", backgroundColor: "#000000", autoHideMenuBar: true, icon: require("path").join(__dirname, "renderer", "icon.png"),
      webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, autoplayPolicy: "no-user-gesture-required" } });
    w.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: "deny" }; });
    w.loadURL(u);
  },
  pickFolder: async () => { const r = await dialog.showOpenDialog(win, { title: "选一个文件夹给捞小智（文件留在原地，用到再读）", properties: ["openDirectory"] }); return r.canceled ? null : r.filePaths[0]; },
  // 抓网页用的「看不见的浏览器」：有的网站打开以后才用 JS 把内容画出来（B 站、知乎、各种学校新官网），直接下载网页只拿到一个空壳；
  //   搜索网站偶尔给验证页。这时就真的开一个隐藏窗口加载，等它画完、往下滚一滚（懒加载的也出来），把整页拿回来。
  //   不加载图片、视频、字体（快、省流量）；静音；不准弹新窗口；同时最多开 2 个；20 秒没好就算了。只开公开的 http / https 网址
  renderPage: (() => {
    let running = 0; const waiters = [];
    const slot = () => (running < 2 ? (running++, Promise.resolve()) : new Promise((r) => waiters.push(r)));
    const free = () => { const w = waiters.shift(); if (w) w(); else running--; };
    return async (url, opt = {}) => {
      const u = new URL(String(url));
      if (!/^https?:$/.test(u.protocol) || /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(u.hostname) || /^172\.(1[6-9]|2\d|3[01])\./.test(u.hostname)) throw new Error("只打开公开的网页");
      await slot();
      const ses = session.fromPartition("persist:laolao-crawl");
      if (!ses.__lgSet) { ses.__lgSet = true; ses.setUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"); ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: ["image", "media", "font"].includes(d.resourceType) })); ses.setPermissionRequestHandler((wc, p, cb) => cb(false)); }
      const w = new BrowserWindow({ show: false, width: 1280, height: 900, webPreferences: { partition: "persist:laolao-crawl", sandbox: true, contextIsolation: true, nodeIntegration: false, images: false, backgroundThrottling: false } });
      w.webContents.setAudioMuted(true);
      w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      try {
        await Promise.race([w.loadURL(u.href).catch(() => {}), new Promise((r) => setTimeout(r, opt.timeoutMs || 20000))]);
        await new Promise((r) => setTimeout(r, opt.waitMs || 1500));
        try { await w.webContents.executeJavaScript("new Promise((r) => { let n = 0; const t = setInterval(() => { window.scrollBy(0, 1200); if (++n >= 4) { clearInterval(t); r(); } }, 300); })", true); } catch (e) {}
        await new Promise((r) => setTimeout(r, 600));
        const html = await w.webContents.executeJavaScript("document.documentElement.outerHTML", true);
        return { html: String(html || ""), url: w.webContents.getURL() || u.href };
      } finally { try { w.destroy(); } catch (e) {} free(); }
    };
  })(),
  // 捞小智做的文件「另存为」：选个地方拷一份过去
  saveCopy: async (f) => { const r = await dialog.showSaveDialog(win, { title: "另存为", defaultPath: require("path").basename(f) }); if (r.canceled || !r.filePath) return null; require("fs").copyFileSync(f, r.filePath); return r.filePath; },
  // 成品展示的全屏模式
  fullscreen: (v) => { if (win && !win.isDestroyed()) win.setFullScreen(!!v); },
  isFullscreen: () => !!(win && !win.isDestroyed() && win.isFullScreen()),
  windowHidden: () => !win || win.isDestroyed() || !win.isVisible() || win.isMinimized(),
  // 静默安装新版（/S），装完自己打开（--force-run）；只有装好的软件才自动更新
  install: app.isPackaged ? async (file) => {
    const { spawn } = require("child_process");
    spawn(file, ["/S", "--force-run"], { detached: true, stdio: "ignore", windowsHide: true }).unref();
    quitting = true;
    setTimeout(() => app.quit(), 300);
  } : null,
  pickDir: async (title) => { const r = await dialog.showOpenDialog(win, { title, properties: ["openDirectory", "createDirectory"] }); return r.canceled ? null : r.filePaths[0]; },
  pickFile: async (exts, title, kind) => { const r = await dialog.showOpenDialog(win, { title, properties: ["openFile"], filters: [{ name: kind || "文件", extensions: exts }] }); return r.canceled ? null : r.filePaths[0]; },
  openAdmin: (u) => {
    const w = new BrowserWindow({ width: 1400, height: 900, title: "捞捞算力 · 控制中心", backgroundColor: "#060a16", autoHideMenuBar: true, webPreferences: { contextIsolation: true, sandbox: true } });
    // 控制中心里点「远程协助」会开一个新窗口看画面：只放行这一种
    const origin = new URL(u).origin;
    w.webContents.setWindowOpenHandler(({ url }) => (url === "about:blank" || url.startsWith(origin + "/admin/assist.html") ? { action: "allow", overrideBrowserWindowOptions: { width: 1280, height: 820, backgroundColor: "#060a16", autoHideMenuBar: true, webPreferences: { contextIsolation: true, sandbox: true } } } : { action: "deny" }));
    w.loadURL(u);
  },
  // ---- 远程协助（被协助的这一边）：弹窗问、截主屏幕、屏幕上方的红条 ----
  assistAsk: async ({ by, mode, where, timeoutMs }) => {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), timeoutMs || 85000);
    try { if (!win || win.isDestroyed()) createWindow(); win.show(); win.focus(); win.flashFrame(true); } catch (e) {}
    const buttons = mode === "view" ? ["允许他看我的屏幕", "拒绝"] : ["允许查看和操控", "只允许查看", "拒绝"];
    try {
      const r = await dialog.showMessageBox(win, { type: "question", title: "远程协助请求", message: `${by} 想远程协助你的电脑`,
        detail: `${where ? where + "\n\n" : ""}${mode === "view" ? "对方只能看你的屏幕，不能动你的电脑。" : "「允许查看和操控」：对方能看你的屏幕、动你的鼠标和键盘。\n「只允许查看」：对方只能看。"}\n\n同意后屏幕上方会一直显示红条，你随时可以点「结束协助」。85 秒不回应自动拒绝。`,
        buttons, defaultId: buttons.length - 1, cancelId: buttons.length - 1, noLink: true, signal: ac.signal });
      const i = r.response;
      return mode === "view" ? (i === 0 ? "view" : null) : i === 0 ? "control" : i === 1 ? "view" : null;
    } finally { clearTimeout(t); try { win.flashFrame(false); } catch (e) {} }
  },
  capture: async (maxW) => {
    const d = screen.getPrimaryDisplay();
    const W = Math.min(maxW || 1600, Math.round(d.size.width * d.scaleFactor)), H = Math.round((W * d.size.height) / d.size.width);
    const srcs = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: W, height: H } });
    const src = srcs.find((x) => x.display_id === String(d.id)) || srcs[0];
    if (!src) throw new Error("找不到屏幕");
    const sz = src.thumbnail.getSize();
    return { jpeg: src.thumbnail.toJPEG(60), w: sz.width, h: sz.height };
  },
  assistLive: ({ by, mode }) => {
    try { if (bar && !bar.isDestroyed()) bar.destroy(); } catch (e) {}
    const wa = screen.getPrimaryDisplay().workArea;
    bar = new BrowserWindow({ width: 600, height: 46, x: Math.round(wa.x + wa.width / 2 - 300), y: wa.y + 4, frame: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false, alwaysOnTop: true, skipTaskbar: true, backgroundColor: "#7f1d1d",
      webPreferences: { preload: path.join(__dirname, "bar-preload.js"), contextIsolation: true, sandbox: true } });
    bar.setAlwaysOnTop(true, "screen-saver");
    bar.on("close", (e) => { if (!quitting && svc.assistDev.current()) e.preventDefault(); });   // 红条关不掉：要结束点「结束协助」
    bar.loadFile(path.join(__dirname, "renderer", "assist-bar.html"), { query: { by: String(by || ""), mode: String(mode || "") } });
  },
  assistEnd: () => { try { if (bar && !bar.isDestroyed()) bar.destroy(); } catch (e) {} bar = null; },
  // 同局域网发起协助：本机开一个窗口看对方画面（页面由本机的捞捞算力提供，只给本机）
  openViewer: (url, title) => {
    const w = new BrowserWindow({ width: 1280, height: 820, title: title || "远程协助", backgroundColor: "#060a16", autoHideMenuBar: true, webPreferences: { contextIsolation: true, sandbox: true } });
    w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    w.loadURL(url);
  },
});
ipcMain.on("assist-end", (ev) => { if (bar && !bar.isDestroyed() && ev.sender === bar.webContents) svc.H.assistEnd(); });
// ---------- 讲课视频（原来的捞捞PPT助手，现在是捞小智的插件）：界面是捞小智自己的（renderer/lecture.js），后台用它的 service ----------
//   老师以前在 PPT助手里做的形象、声音、PPT 都在 LaolaoPPT 文件夹里，接着用
// ---------- 上课（捞捞PPT助手）：投影上盖一层画笔，工具栏在老师屏（classroom.js）。要等 app 准备好才能用 screen，所以用到再建 ----------
let classroom = null;
function cls() {
  if (classroom) return classroom;
  const E = require("electron");
  classroom = require("./classroom").createClassroom({ BrowserWindow: E.BrowserWindow, screen: E.screen, globalShortcut: E.globalShortcut, ipcMain: E.ipcMain, getMain: () => win, docsDir: app.getPath("documents"), reveal: (f) => shell.showItemInFolder(f),
    relay: "https://dl.laolaokechengbiao.cn" });   // 扫码弹幕经服务器转发走 HTTPS 域名；连不上就只用局域网直连
  classroom.onChange((st) => { if (win && !win.isDestroyed()) win.webContents.send("class", st); });
  return classroom;
}
const pptHost = require("./ppthost").createPptHost({
  pptDir: path.join(__dirname, "ppt"), userDir: path.join(app.getPath("appData"), "LaolaoPPT"), documents: app.getPath("documents"), version: app.getVersion(),
  win: () => win,
  pickFile: async (exts, title, kind) => { const r = await dialog.showOpenDialog(win, { title, properties: ["openFile"], filters: [{ name: kind || "文件", extensions: exts }, { name: "所有文件", extensions: ["*"] }] }); return r.canceled ? null : r.filePaths[0]; },
  pickDir: async (title) => { const r = await dialog.showOpenDialog(win, { title, properties: ["openDirectory"] }); return r.canceled ? null : r.filePaths[0]; },
  openPath: (f) => shell.openPath(f), reveal: (f) => shell.showItemInFolder(f),
  llama: app.isPackaged ? path.join(process.resourcesPath, "llama", "llama-server.exe") : process.env.LG_LLAMA || null,
});
let pptUsed = false;
ipcMain.handle("call", async (ev, method, args) => {
  if (!win || ev.sender !== win.webContents) throw new Error("拒绝");
  if (method === "cls") { const a = Array.isArray(args) ? args : []; return cls().call(a[0], a.slice(1)); }   // 上课：画笔和投屏
  if (method === "ppt") { const a = Array.isArray(args) ? args : []; pptUsed = true; return pptHost.call(a[0], a.slice(1)); }   // 讲课视频插件
  if (!Object.prototype.hasOwnProperty.call(svc.H, method)) throw new Error("不支持的操作：" + method);
  return svc.H[method](...(Array.isArray(args) ? args : []));
});
// 自己画的标题栏（最小化 / 最大化 / 关闭）：窗口没有系统边框，界面上的三个按钮走这里
function winCtl(ev, a) {
  const w = BrowserWindow.fromWebContents(ev.sender); if (!w || w.isDestroyed()) return null;
  if (a === "min") w.minimize();
  else if (a === "max") { if (w.isMaximized()) w.unmaximize(); else w.maximize(); }
  else if (a === "close") w.close();
  return { frameless: !!w.__frameless, max: w.isMaximized(), full: w.isFullScreen() };
}
ipcMain.handle("win", (ev, a) => winCtl(ev, a));
const winEvents = (w) => { const s = () => { if (!w.isDestroyed()) w.webContents.send("win", { max: w.isMaximized(), full: w.isFullScreen() }); }; for (const e of ["maximize", "unmaximize", "enter-full-screen", "leave-full-screen"]) w.on(e, s); };
// 托盘里改了开关，界面也跟着变
const syncUi = (m) => { if (win && !win.isDestroyed()) win.webContents.send("agent", { k: "manual", v: m }); };
function show() { if (!win) createWindow(); else { win.show(); win.focus(); } }
function createWindow() {
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({ width: 1380, height: 880, minWidth: 1100, minHeight: 700, title: "捞小智", backgroundColor: "#ffffff", show: false,
    // 不用系统的标题栏，界面顶上自己画（黑白、和界面一体）
    frame: false, icon: path.join(__dirname, "renderer", "icon.png"),
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false } });
  win.__frameless = true; winEvents(win);
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  if (!hidden) win.once("ready-to-show", () => win.show());
  // 关窗口 = 藏到托盘，后台接着算；托盘里点「退出」才真的退出
  win.on("close", (e) => { if (!quitting) { e.preventDefault(); win.hide(); } });
  win.loadFile(path.join(__dirname, "renderer", "index.html"));
  // 界面崩了 / 卡死：自己重新载入（后台的算力不受影响）
  win.webContents.on("render-process-gone", (e, d) => { svc.logs.add("界面崩了（" + d.reason + "）：重新载入", "error", "看门狗"); setTimeout(() => { if (win && !win.isDestroyed()) win.reload(); }, 1000); });
  // 界面卡住：30 秒后还卡着才重新载入（以前是到点就重载，哪怕早就缓过来了——读大模型卡几秒，30 秒后被拉回对话页）
  let stuck = 0;
  win.on("unresponsive", () => { const me = ++stuck; svc.logs.add("界面没响应：30 秒后还不好就重新载入", "warn", "看门狗"); setTimeout(() => { if (stuck === me && win && !win.isDestroyed()) { svc.logs.add("界面卡了 30 秒：重新载入", "error", "看门狗"); try { win.webContents.forcefullyCrashRenderer(); } catch (e) {} win.reload(); } }, 30000); });
  win.on("responsive", () => { if (stuck) { stuck = 0; svc.logs.add("界面缓过来了", "info", "看门狗"); } });
}
app.on("second-instance", show);
app.whenReady().then(() => {
  // 录表情要摄像头和麦克风：只给本软件自己的页面
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(["media", "screen-wake-lock"].includes(perm) && wc.getURL().startsWith("file://")));
  createWindow();
  // 实时模式开关：Ctrl+Alt+空格（在别的软件里也能按；麦克风在主窗口的页面里开）
  try { require("electron").globalShortcut.register("CommandOrControl+Alt+Space", () => { if (win && !win.isDestroyed()) win.webContents.send("show", { type: "rt-toggle" }); }); } catch (e) {}
  try {
    tray = new Tray(nativeImage.createFromPath(path.join(__dirname, "renderer", "icon.png")).resize({ width: 16, height: 16 }));
    tray.setToolTip("捞小智");
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: "打开捞小智", click: show },
      { label: "▶ 开始（一直算）", click: () => svc.H.setManual("on").then(syncUi) },
      { label: "⟳ 自动（按挂机设置）", click: () => svc.H.setManual("auto").then(syncUi) },
      { label: "■ 停止", click: () => svc.H.setManual("off").then(syncUi) },
      { type: "separator" },
      { label: "退出（不再帮忙算）", click: () => { quitting = true; app.quit(); } },
    ]));
    tray.on("click", show);
  } catch (e) {}
});
app.on("window-all-closed", () => {});
// 退出：Electron 不会等 async 的 before-quit 做完——以前软件已经退出了，正在跑的配方还没停，Windows 上它就成了没人管的孤儿，
//   一直在后台训练、占着显卡（重新打开软件显示「现在没有要算的」，显卡却在忙）。现在先拦下退出，停完（最多 15 秒）再真的退
let quitReady = false, shutP = null;
function shutdownOnce() { if (!shutP) { try { sandboxBrowser.close(); } catch (e) {} try { if (pptUsed) pptHost.service().shutdown(); } catch (e) {}
  try { if (classroom) classroom.stop(); } catch (e) {} shutP = Promise.race([Promise.resolve().then(() => svc.shutdown()).catch(() => {}), new Promise((r) => setTimeout(r, 15000))]); } return shutP; }
app.on("before-quit", (e) => {
  quitting = true;
  if (quitReady) return;
  e.preventDefault();
  shutdownOnce().finally(() => {
    // 退出时发现新版已经下好：顺手装上（不重新打开）——配方都停了再装
    try { const u = svc.updater.status(); if (app.isPackaged && u.state === "ready" && u.file && u.state !== "installing") { const { spawn } = require("child_process"); spawn(u.file, ["/S"], { detached: true, stdio: "ignore", windowsHide: true }).unref(); } } catch (e2) {}
    quitReady = true; app.quit();
  });
});
// 睡醒了 / 插拔电源：马上看一眼（不用等下一轮）
powerMonitor.on("resume", () => svc.logs.add("电脑睡醒了", "info", "电源"));
powerMonitor.on("on-battery", () => svc.logs.add("拔了电源", "info", "电源"));
powerMonitor.on("on-ac", () => svc.logs.add("插上了电源", "info", "电源"));
process.on("uncaughtException", (e) => { try { svc.logs.add("没接住的错误：" + (e && e.stack || e), "error", "软件"); } catch (e2) {} });
process.on("unhandledRejection", (e) => { try { svc.logs.add("没接住的错误：" + (e && e.stack || e), "error", "软件"); } catch (e2) {} });
