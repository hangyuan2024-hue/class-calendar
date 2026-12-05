// 捞小智电脑版 · Electron 主进程：一个窗口，就是捞小智（讲题、做 PPT、办教务的事、打电话、检测报告）
"use strict";
const { app, BrowserWindow, ipcMain, shell, dialog, session, Menu, Tray, Notification, nativeImage } = require("electron");
const path = require("path");
const { createXz } = require("./service");

app.setPath("userData", path.join(app.getPath("appData"), "LaolaoXiaozhi"));
if (!app.requestSingleInstanceLock()) app.quit();
app.setAppUserModelId("cn.laolao.xiaozhi");
let win = null, tray = null, quitting = false, trayTold = false;
const ICON = path.join(__dirname, "..", "app", "renderer", "icon.png");
const showWin = () => { if (!win) createWindow(); else { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } };

// 捞小智的内置浏览器（app/browser.js）：单独的沙箱窗口，用到才建
const sandboxBrowser = require("../app/browser").create({ icon: ICON, quitting: () => quitting, log: (m) => console.log(m) });
// 捞小智操作电脑（app/pcwin.js）：模拟鼠标键盘；动手时捞小智窗口缩下去，屏幕上方一条「停下」
const pcDriver = require("../app/pcwin").create({ win: () => win, onStop: () => { try { xz.H.showStop(); } catch (e) {} }, log: (m) => console.log(m) });
app.on("will-quit", () => { try { pcDriver.close(); } catch (e) {} });
// 经验地图（app/expmap.js）：捞小智在各个软件里学到了什么、对不对；单独一个窗口
const expMap = require("../app/expmap").create({ BrowserWindow, ipcMain, icon: ICON, call: (op, a) => xz.H.showExpMap(op, a) });
// 操控台（app/console.js）：几条线同时做时的全屏界面；拆好线时自动打开
const consoleWin = require("../app/console").create({ BrowserWindow, ipcMain, icon: ICON, electron: () => require("electron"),
  file: () => path.join(app.getPath("userData"), "console.json"), state: () => xz.H.showConsoleState(), act: (op, a) => xz.H.showConsoleAct(op, a), stage: (r, big) => xz.H.showConsoleStage(r, big) });
const xz = createXz({
  pcDriver, documents: () => app.getPath("documents"),
  openExpMap: (a) => expMap.open(a),
  openConsole: () => consoleWin.open(), onMulti: (e) => consoleWin.onMulti(e),
  browserAdapter: sandboxBrowser,
  user: app.getPath("userData"),
  version: app.getVersion(),
  sharedStore: true,   // 和别的捞捞软件共用模型仓库（core/modelstore.js）
  llamaExe: app.isPackaged ? path.join(process.resourcesPath, "llama", "llama-server.exe") : process.env.LG_LLAMA || null,
  send: (ch, d) => { if (win && !win.isDestroyed()) win.webContents.send(ch, d); },
  reveal: (f) => shell.showItemInFolder(f),
  openPath: (f) => shell.openPath(f),
  // 「看屏幕」：发这句话的时候截一张主屏幕（缩到 1600 宽），跟着这句话给模型看；只在打开了开关时截
  captureScreen: async () => {
    const { desktopCapturer, screen } = require("electron");
    const d = screen.getPrimaryDisplay(), k = Math.min(1, 1600 / (d.size.width * d.scaleFactor));
    const srcs = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: Math.round(d.size.width * d.scaleFactor * k), height: Math.round(d.size.height * d.scaleFactor * k) } });
    const src = srcs.find((x) => x.display_id === String(d.id)) || srcs[0];
    if (!src || src.thumbnail.isEmpty()) throw new Error("截不到屏幕（系统没给权限？）");
    return "data:image/jpeg;base64," + src.thumbnail.toJPEG(72).toString("base64");
  },
  // 新闻、视频：「打开原文」用系统浏览器；「播放」开一个小窗口直接放（只放国内网站的页面）
  openExternal: (u) => shell.openExternal(u),
  openVideo: (u, title) => {
    const w = new BrowserWindow({ width: 1280, height: 780, title: title || "播放", backgroundColor: "#000000", autoHideMenuBar: true, icon: require("path").join(__dirname, "..", "app", "renderer", "icon.png"),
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
  openExternal: (u) => { if (/^https:\/\/www\.laolaokechengbiao\.cn\//.test(u)) shell.openExternal(u); },
  fullscreen: (v) => { if (win && !win.isDestroyed()) win.setFullScreen(!!v); },
  isFullscreen: () => !!(win && !win.isDestroyed() && win.isFullScreen()),
  pickFile: async (exts, title, kind) => { const r = await dialog.showOpenDialog(win, { title, properties: ["openFile"], filters: [{ name: kind || "文件", extensions: exts }] }); return r.canceled ? null : r.filePaths[0]; },
  pickDir: async (title) => { const r = await dialog.showOpenDialog(win, { title, properties: ["openDirectory", "createDirectory"] }); return r.canceled ? null : r.filePaths[0]; },
  // 定时任务做完 / 到点提醒：系统通知，点一下打开捞小智
  notify: (title, body) => { if (!Notification.isSupported()) return; const n = new Notification({ title, body, icon: ICON }); n.on("click", showWin); n.show(); },
  // 捞小智要问老师「能不能操作电脑」：窗口拿到前面（缩在托盘里就弹通知）
  attention: (title) => { if (!win) return; if (!win.isVisible()) { try { new Notification({ title: "捞小智想操作你的电脑", body: String(title || "") + "（点这里确认）", icon: ICON }).on("click", showWin).show(); } catch (e) {} } else { try { if (win.isMinimized()) win.restore(); win.flashFrame(true); win.focus(); } catch (e) {} } },
  setAutostart: (on) => { try { app.setLoginItemSettings({ openAtLogin: !!on, args: ["--hidden"] }); } catch (e) {} },
  relaunch: () => { quitting = true; app.relaunch(); app.quit(); },
});

// ---------- 讲课视频（原来的捞捞PPT助手，现在是捞小智的插件）：界面是捞小智自己的（renderer/lecture.js），后台用它的 service ----------
//   老师以前在 PPT助手里做的形象、声音、PPT 都在 LaolaoPPT 文件夹里，接着用
// ---------- 上课（捞捞PPT助手）：投影上盖一层画笔，工具栏在老师屏（classroom.js）。要等 app 准备好才能用 screen，所以用到再建 ----------
let classroom = null;
function cls() {
  if (classroom) return classroom;
  const E = require("electron");
  classroom = require("../app/classroom").createClassroom({ BrowserWindow: E.BrowserWindow, screen: E.screen, globalShortcut: E.globalShortcut, ipcMain: E.ipcMain, getMain: () => win, docsDir: app.getPath("documents"), reveal: (f) => shell.showItemInFolder(f),
    relay: "https://dl.laolaokechengbiao.cn" });   // 扫码弹幕经服务器转发走 HTTPS 域名；通用版没有，就只用局域网直连
  classroom.onChange((st) => { if (win && !win.isDestroyed()) win.webContents.send("class", st); });
  return classroom;
}
const pptHost = require("../app/ppthost").createPptHost({
  pptDir: path.join(__dirname, "..", "app", "ppt"), userDir: path.join(app.getPath("appData"), "LaolaoPPT"), documents: app.getPath("documents"), version: app.getVersion(),
  win: () => win,
  pickFile: async (exts, title, kind) => { const r = await dialog.showOpenDialog(win, { title, properties: ["openFile"], filters: [{ name: kind || "文件", extensions: exts }, { name: "所有文件", extensions: ["*"] }] }); return r.canceled ? null : r.filePaths[0]; },
  pickDir: async (title) => { const r = await dialog.showOpenDialog(win, { title, properties: ["openDirectory"] }); return r.canceled ? null : r.filePaths[0]; },
  openPath: (f) => shell.openPath(f), reveal: (f) => shell.showItemInFolder(f),
  llama: app.isPackaged ? path.join(process.resourcesPath, "llama", "llama-server.exe") : process.env.LG_LLAMA || null,
});
let pptUsed = false;
ipcMain.handle("call", async (_e, method, args) => {
  if (win && _e.sender !== win.webContents) throw new Error("拒绝");
  if (method === "cls") { const a = Array.isArray(args) ? args : []; return cls().call(a[0], a.slice(1)); }   // 上课：画笔和投屏
  if (method === "ppt") { const a = Array.isArray(args) ? args : []; pptUsed = true; return pptHost.call(a[0], a.slice(1)); }   // 讲课视频插件
  const fn = xz.H[method];
  if (typeof fn !== "function") throw new Error("没有这个功能：" + method);
  return fn(...(Array.isArray(args) ? args : []));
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
function createWindow(opt = {}) {
  win = new BrowserWindow({ width: 1440, height: 900, minWidth: 1100, minHeight: 700, title: "捞小智", backgroundColor: "#ffffff", autoHideMenuBar: true, frame: false, show: !opt.hidden,
    icon: path.join(__dirname, "..", "app", "renderer", "icon.png"),
    webPreferences: { preload: path.join(__dirname, "..", "app", "preload.js"), contextIsolation: true, sandbox: true } });
  win.__frameless = true; winEvents(win);
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, "renderer", "index.html"));
  win.on("closed", () => { win = null; });
  // 关窗口：设置里开着「关掉窗口时留在后台」就缩到托盘（定时任务照常做），真退出用托盘菜单
  win.on("close", (e) => {
    if (quitting || !xz.settings().tray) return;
    e.preventDefault(); win.hide(); makeTray();
    if (!trayTold) { trayTold = true; try { new Notification({ title: "捞小智还在后台", body: "定时任务照常做。要彻底退出：右下角托盘里的捞小智 → 退出", icon: ICON }).show(); } catch (x) {} }
  });
}

function makeTray() {
  if (tray) return;
  try {
    tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
    tray.setToolTip("捞小智");
    tray.setContextMenu(Menu.buildFromTemplate([{ label: "打开捞小智", click: showWin }, { type: "separator" }, { label: "退出", click: () => { quitting = true; app.quit(); } }]));
    tray.on("click", showWin);
  } catch (e) { tray = null; }
}
app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  if (xz.settings().tray) makeTray();
  // 打电话要用麦克风：只给自己的页面
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(perm === "media" && wc.getURL().startsWith("file://")));
  createWindow({ hidden: process.argv.includes("--hidden") && xz.settings().tray });   // 开机自动启动：直接缩在托盘里
});
app.on("second-instance", showWin);
app.on("window-all-closed", () => { if (quitting || !xz.settings().tray) app.quit(); });
app.on("before-quit", () => { quitting = true; try { sandboxBrowser.close(); } catch (e) {} try { xz.shutdown(); } catch (e) {} try { if (pptUsed) pptHost.service().shutdown(); } catch (e) {}
  try { if (classroom) classroom.stop(); } catch (e) {} });
