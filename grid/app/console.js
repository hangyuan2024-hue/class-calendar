// 操控台：几条线同时做时的全屏界面（捞捞算力里的捞小智、捞小智电脑版共用；页面是 app/renderer/console.html）
//   · 每条线：意图（现在在做什么）、进度、最近几步，gui 线还有它那个软件的实时缩略图
//     （窗口被挡住也看得到：用的是 Windows 自己合成好的窗口画面，按窗口句柄对上是哪条线的软件）
//   · 中间的舞台：正在动的那条线的真软件放在这里（pc.js 的 laneKit.front 用 drv.place 挪过来、再切到前面），老师看得清手在干什么
//   · 点一条线：看全部步骤和交出来的东西；暂停 / 停下 / 我来操作（窗口放大给老师，用完点「还给捞小智」）
//   · 缩略图只在这台电脑的这个窗口里显示：不存、不传
//   · 第一次拆好线的时候自动打开（顶栏能关掉「自动打开」）；关掉操控台，几条线照样做，舞台不再挪窗口
"use strict";
const fs = require("fs");
const path = require("path");

function create(o) {
  let w = null, timer = null;
  const wins = new Map();   // 线 → 它的窗口 { id: 句柄, title }
  const E = () => (o.electron ? o.electron() : {});
  let prefs = { auto: true };
  try { prefs = { ...prefs, ...JSON.parse(fs.readFileSync(o.file(), "utf8")) }; } catch (e) {}
  const save = () => { try { fs.mkdirSync(path.dirname(o.file()), { recursive: true }); fs.writeFileSync(o.file(), JSON.stringify(prefs)); } catch (e) {} };
  const mine = (ev) => w && !w.isDestroyed() && ev.sender === w.webContents;
  const tell = (ch, x) => { if (w && !w.isDestroyed()) w.webContents.send(ch, x); };
  const unstage = () => { try { o.stage(null, null); } catch (e) {} };

  function open() {
    if (w && !w.isDestroyed()) { if (w.isMinimized()) w.restore(); w.show(); w.focus(); return true; }
    w = new o.BrowserWindow({ show: false, frame: false, fullscreen: true, backgroundColor: "#04060a", title: "捞小智 · 操控台", icon: o.icon, autoHideMenuBar: true,
      webPreferences: { preload: path.join(__dirname, "console-preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false } });
    w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    w.webContents.on("will-navigate", (e) => e.preventDefault());
    w.loadFile(path.join(__dirname, "renderer", "console.html"));
    w.once("ready-to-show", () => { if (w && !w.isDestroyed()) w.show(); });
    // 收起来的时候舞台不算数（不往看不见的地方挪窗口）；回来时让页面再报一次舞台在哪
    w.on("minimize", unstage); w.on("hide", unstage);
    w.on("restore", () => tell("console-ev", { type: "multi", stage: "resend" })); w.on("show", () => tell("console-ev", { type: "multi", stage: "resend" }));
    w.on("closed", () => { w = null; stopThumbs(); unstage(); });
    startThumbs();
    return true;
  }

  // 每 1.5 秒给 gui 线的软件拍一张缩略图（只拍各条线自己的窗口）
  async function thumbs() {
    if (!w || w.isDestroyed() || !w.isVisible() || w.isMinimized()) return;
    const want = [...wins.entries()].filter(([, x]) => x && (x.id || x.title));
    const dc = E().desktopCapturer;
    if (!want.length || !dc) return;
    let src = [];
    try { src = await dc.getSources({ types: ["window"], thumbnailSize: { width: 480, height: 300 }, fetchWindowIcons: false }); } catch (e) { return; }
    const out = {};
    for (const [lane, x] of want) {
      const s = src.find((z) => x.id && String(z.id).split(":")[1] === String(x.id)) || src.find((z) => x.title && z.name === x.title);
      if (s && s.thumbnail && !s.thumbnail.isEmpty()) out[lane] = "data:image/jpeg;base64," + s.thumbnail.toJPEG(62).toString("base64");
    }
    if (!Object.keys(out).length || !w || w.isDestroyed() || !w.isVisible() || w.isMinimized()) return;   // 拍的时候老师把操控台收起来了：不发
    tell("console-thumbs", out);
  }
  function startThumbs() { stopThumbs(); timer = setInterval(() => { thumbs().catch(() => {}); }, o.thumbMs || 1500); if (timer.unref) timer.unref(); }
  function stopThumbs() { if (timer) clearInterval(timer); timer = null; }

  // 几条线同时做的事件（show.js → service → 这里）
  function onMulti(e) {
    if (!e || e.type !== "multi") return;
    if (e.stage === "plan") { wins.clear(); if (prefs.auto !== false) open(); }
    if (e.stage === "lane" && e.lane && e.lane.win) wins.set(e.lane.id, e.lane.win);
    tell("console-ev", e);
  }

  o.ipcMain.handle("console-hello", async (ev) => { if (!mine(ev)) throw new Error("拒绝"); const st = await o.state(); return { ...st, auto: prefs.auto !== false }; });
  o.ipcMain.handle("console-act", async (ev, op, a) => {
    if (!mine(ev)) throw new Error("拒绝");
    a = a && typeof a === "object" ? a : {};
    if (op === "exit") { w.close(); return true; }
    if (op === "min") { w.minimize(); return true; }
    if (op === "auto") { prefs.auto = !!a.on; save(); return prefs.auto; }
    if (!["pause", "resume", "stop", "takeover", "giveBack", "steps"].includes(op)) throw new Error("不支持");
    return o.act(op, a);
  });
  // 页面报舞台、大区域的位置（页面里的 CSS 像素）→ 屏幕像素（Windows 上按缩放换算）→ show.js
  o.ipcMain.on("console-stage", (ev, r, big) => {
    if (!mine(ev) || w.isMinimized() || !w.isVisible()) return;
    const cb = w.getContentBounds(), scr = E().screen;
    const conv = (x) => {
      if (!x || !(x.w > 0 && x.h > 0)) return null;
      const dip = { x: Math.round(cb.x + x.x), y: Math.round(cb.y + x.y), width: Math.round(x.w), height: Math.round(x.h) };
      const s = process.platform === "win32" && scr && scr.dipToScreenRect ? scr.dipToScreenRect(w, dip) : dip;
      return { x: s.x, y: s.y, w: s.width, h: s.height };
    };
    try { o.stage(conv(r), conv(big)); } catch (e) {}
  });
  return { open, onMulti, win: () => w, prefs: () => ({ ...prefs }) };
}
module.exports = { create };
