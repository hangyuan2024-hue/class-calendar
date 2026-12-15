// 实时模式的字幕条：屏幕下方正中一条，始终在最上面、点不走焦点（不然按键会打到它身上）
//   显示：正在听到的话、最近做了的几件事、等确认的危险操作；右边一个「停」
//   bar(state) 显示 / 更新；bar(null) 关掉
"use strict";
const path = require("path");
let win = null, last = null, onStop = null;
function put() { if (win && !win.isDestroyed() && last) win.webContents.executeJavaScript(`window.setState && window.setState(${JSON.stringify(last)})`).catch(() => {}); }
function bar(st) {
  let E; try { E = require("electron"); } catch (e) { return; }
  if (st == null) { last = null; if (win && !win.isDestroyed()) win.destroy(); win = null; return; }
  last = st;
  if (win && !win.isDestroyed()) return put();
  const wa = E.screen.getPrimaryDisplay().workArea, W = 640, H = 92;
  win = new E.BrowserWindow({ width: W, height: H, x: Math.round(wa.x + wa.width / 2 - W / 2), y: wa.y + wa.height - H - 18, frame: false, transparent: true, resizable: false, movable: true,
    minimizable: false, maximizable: false, fullscreenable: false, alwaysOnTop: true, skipTaskbar: true, focusable: false, show: false, hasShadow: false,
    webPreferences: { preload: path.join(__dirname, "rtbar-preload.js"), contextIsolation: true, sandbox: true } });
  win.setAlwaysOnTop(true, "screen-saver");
  win.setIgnoreMouseEvents(false);
  win.loadFile(path.join(__dirname, "renderer", "rt-bar.html")).then(() => { put(); if (win && !win.isDestroyed()) win.showInactive(); }).catch(() => {});
}
try { require("electron").ipcMain.on("rt-stop", (ev) => { if (win && !win.isDestroyed() && ev.sender === win.webContents && onStop) { try { onStop(); } catch (e) {} } }); } catch (e) {}
module.exports = { bar, setOnStop: (f) => { onStop = f; } };
