// 实时模式的「小精灵」：跟着鼠标的一个会呼吸的小球 + 旁边一条胶囊（在听 / 听到的话 / 在做什么 / 计时 / 点名）
//   · 透明、始终在最上面、不抢焦点（按键要落到老师正在用的软件上）
//   · 跟着鼠标：每 33 毫秒看一眼光标，平滑地追过去（停在光标右下方，不挡住要点的地方）；靠近屏幕边缘就翻到另一边
//   · 平时鼠标穿透（点不到它），只有指到胶囊上的「停」按钮时才能点
//   orb(state) 显示 / 更新；orb(null) 收起；level(0～1) 麦克风音量（小球跟着声音动）
"use strict";
const path = require("path");
const W = 440, H = 220, OX = 16, OY = 14;   // 窗口大小；小球中心相对光标的偏移
let win = null, last = null, onStop = null, follow = null, pos = null, flip = { x: false, y: false }, hold = false;
function E() { try { return require("electron"); } catch (e) { return null; } }
function put(k, v) { if (win && !win.isDestroyed()) win.webContents.executeJavaScript(`window.${k} && window.${k}(${JSON.stringify(v)})`).catch(() => {}); }
function place(first) {
  const e = E(); if (!e || !win || win.isDestroyed()) return;
  const c = e.screen.getCursorScreenPoint(), d = e.screen.getDisplayNearestPoint(c).workArea;
  // 靠右 / 靠下边缘：胶囊放到小球左边 / 上边
  const fx = c.x + OX + W - 40 > d.x + d.width, fy = c.y + OY + H - 20 > d.y + d.height;
  if (fx !== flip.x || fy !== flip.y) { flip = { x: fx, y: fy }; put("setFlip", flip); }
  const tx = fx ? c.x - W + 60 - OX : c.x + OX - 30, ty = fy ? c.y - H + 50 - OY : c.y + OY - 30;
  if (!pos || first) pos = { x: tx, y: ty };
  else { pos.x += (tx - pos.x) * 0.35; pos.y += (ty - pos.y) * 0.35; }
  const nx = Math.round(pos.x), ny = Math.round(pos.y), b = win.getBounds();
  if (Math.abs(b.x - nx) + Math.abs(b.y - ny) >= 1) win.setBounds({ x: nx, y: ny, width: W, height: H });
}
function orb(st) {
  const e = E(); if (!e) return;
  if (st == null) { last = null; clearInterval(follow); follow = null; if (win && !win.isDestroyed()) win.destroy(); win = null; pos = null; return; }
  last = st;
  if (win && !win.isDestroyed()) return put("setState", st);
  win = new e.BrowserWindow({ width: W, height: H, frame: false, transparent: true, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    alwaysOnTop: true, skipTaskbar: true, focusable: false, show: false, hasShadow: false, backgroundColor: "#00000000",
    webPreferences: { preload: path.join(__dirname, "rtorb-preload.js"), contextIsolation: true, sandbox: true, backgroundThrottling: false } });
  win.setAlwaysOnTop(true, "screen-saver");
  win.setIgnoreMouseEvents(true, { forward: true });
  try { win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch (x) {}
  place(true);
  win.loadFile(path.join(__dirname, "renderer", "rt-orb.html")).then(() => { put("setState", last); put("setFlip", flip); if (win && !win.isDestroyed()) win.showInactive(); }).catch(() => {});
  follow = setInterval(() => { if (!hold) place(false); }, 33);
}
// 学生模式的答题卡：屏幕下方正中一张大字卡片（问的什么、捞小智的提示），后排也看得清；不跟着鼠标、点不到（不挡学生用电脑）
//   card({ q, a, thinking }) 显示 / 更新；card(null) 收起
const CW = 760, CH = 300;
let cwin = null, clast = null;
function cput(v) { if (cwin && !cwin.isDestroyed()) cwin.webContents.executeJavaScript(`window.setCard && window.setCard(${JSON.stringify(v)})`).catch(() => {}); }
function card(st) {
  const e = E(); if (!e) return;
  if (st == null) { clast = null; if (cwin && !cwin.isDestroyed()) cwin.destroy(); cwin = null; return; }
  clast = st;
  if (cwin && !cwin.isDestroyed()) return cput(st);
  const d = e.screen.getDisplayNearestPoint(e.screen.getCursorScreenPoint()).workArea;
  const w = Math.min(CW, d.width - 40);
  cwin = new e.BrowserWindow({ x: Math.round(d.x + (d.width - w) / 2), y: Math.round(d.y + d.height - CH - 24), width: w, height: CH, frame: false, transparent: true, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    alwaysOnTop: true, skipTaskbar: true, focusable: false, show: false, hasShadow: false, backgroundColor: "#00000000",
    webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false } });
  cwin.setAlwaysOnTop(true, "screen-saver");
  cwin.setIgnoreMouseEvents(true);
  try { cwin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch (x) {}
  cwin.loadFile(path.join(__dirname, "renderer", "rt-card.html")).then(() => { cput(clast); if (cwin && !cwin.isDestroyed()) cwin.showInactive(); }).catch(() => {});
}
function level(l) { put("setLevel", Math.max(0, Math.min(1, +l || 0))); }
try {
  const { ipcMain } = require("electron");
  ipcMain.on("rt-stop", (ev) => { if (win && !win.isDestroyed() && ev.sender === win.webContents && onStop) { try { onStop(); } catch (e) {} } });
  // 指到「停」按钮上：能点；移开：又穿透。指着的时候小球别跑（不然按钮从手底下溜走）
  ipcMain.on("rt-hover", (ev, on) => { if (win && !win.isDestroyed() && ev.sender === win.webContents) { hold = !!on; win.setIgnoreMouseEvents(!on, { forward: true }); } });
} catch (e) {}
module.exports = { orb, level, card, setOnStop: (f) => { onStop = f; } };
