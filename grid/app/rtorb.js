// 实时模式的「灵动条」：固定在屏幕上方正中的一颗黑色胶囊（在听 / 听到的话 / 在做什么 / 计时 / 点名），有事就长开
//   · 透明、始终在最上面、不抢焦点（按键要落到老师正在用的软件上）
//   · 不跟着鼠标：老师可以拖到别处（记住位置），双击回到正中
//   · 平时鼠标穿透（点不到它），指到胶囊上才能拖、能点「停」
//   orb(state) 显示 / 更新；orb(null) 收起；level(0～1) 麦克风音量（小球跟着声音动）
"use strict";
const path = require("path");
const fs = require("fs");
const W = 620, H = 150;   // 窗口大小：灵动条在里面顶部正中，长开也够放
let win = null, last = null, onStop = null, hold = false, dragAt = null;
function E() { try { return require("electron"); } catch (e) { return null; } }
function put(k, v) { if (win && !win.isDestroyed()) win.webContents.executeJavaScript(`window.${k} && window.${k}(${JSON.stringify(v)})`).catch(() => {}); }
// 位置：拖过就记住（这台电脑上），没拖过就在主屏幕上方正中
const posFile = () => { try { return path.join(E().app.getPath("userData"), "rtorb.json"); } catch (e) { return null; } };
function home() { const e = E(), d = e.screen.getPrimaryDisplay().workArea; return { x: Math.round(d.x + (d.width - W) / 2), y: d.y + 2 }; }
function savedPos() {
  const e = E();
  try { const p = JSON.parse(fs.readFileSync(posFile(), "utf8")); const d = e.screen.getDisplayNearestPoint({ x: p.x + W / 2, y: p.y + 20 }).workArea;
    // 换了显示器、分辨率变了：拉回屏幕里
    return { x: Math.max(d.x - W / 2 + 80, Math.min(d.x + d.width - W / 2 - 80, p.x)), y: Math.max(d.y, Math.min(d.y + d.height - 80, p.y)) }; } catch (e2) { return home(); }
}
function savePos(p) { try { if (p) fs.writeFileSync(posFile(), JSON.stringify(p)); else fs.rmSync(posFile(), { force: true }); } catch (e) {} }
// 灵动条上显示什么：实时模式的状态（rt）+ 捞小智在别处替老师操作电脑时的那一步（task，以前是屏幕上方那条蓝框「捞小智正在操作电脑」）+ 一句话提醒（flash，以前是蓝色小气泡）
//   三样都没有了就收起来
let rt = null, task = null, flash = null, flashT = null, onTaskStop = null, capRect = null;
// 捞小智自己的窗口在屏幕上占的地方（主屏幕上按 0～1 算）：直驱截图时抹掉，点到那里也不点
function rects() {
  const e = E(); if (!e) return [];
  const d = e.screen.getPrimaryDisplay().bounds, out = [];
  const add = (x, y, w, h) => { if (w > 0 && h > 0) out.push({ x: (x - d.x) / d.width, y: (y - d.y) / d.height, w: w / d.width, h: h / d.height }); };
  if (win && !win.isDestroyed() && win.isVisible()) { const b = win.getBounds(), c = capRect || { x: (b.width - 160) / 2, y: 10, w: 160, h: 46 }; add(b.x + c.x - 6, b.y + c.y - 6, c.w + 12, c.h + 12); }
  if (cwin && !cwin.isDestroyed() && cwin.isVisible()) { const b = cwin.getBounds(); add(b.x, b.y, b.width, b.height); }
  return out;
}
function render() {
  let st = null;
  if (rt) st = { ...rt, ...(task ? { thinking: true, step: rt.thinking && rt.step ? rt.step : task } : {}) };
  else if (task || flash) st = { on: true, noMic: true, thinking: !!task, ...(task ? { step: task, task: true } : {}), done: [] };
  if (st && flash) st.done = [...(st.done || []), { t: flash.t, kind: flash.kind, at: flash.at }];
  show(st);
}
function orb(st) { rt = st || null; render(); }
// 替老师操作电脑（core/pc.js 的手）：status("点「下载」") 显示在灵动条上；status(null) 做完了
function status(text) { task = text == null ? null : String(text).slice(0, 40); render(); }
// 一句话提醒（「你接手了，我先停下」）：亮 3 秒
function say(text, tone) {
  if (!text) return;
  flash = { t: String(text).slice(0, 40), kind: tone === "warn" ? "err" : tone === "ok" ? "ok" : "note", at: Date.now() };
  clearTimeout(flashT); flashT = setTimeout(() => { flash = null; render(); }, 3000); if (flashT.unref) flashT.unref();
  render();
}
function show(st) {
  const e = E(); if (!e) return;
  if (st == null) { last = null; hold = false; dragAt = null; if (win && !win.isDestroyed()) win.destroy(); win = null; return; }
  last = st;
  if (win && !win.isDestroyed()) return put("setState", st);
  const p = savedPos();
  win = new e.BrowserWindow({ x: Math.round(p.x + W / 2 - (W * bd.zoom) / 2), y: p.y, width: Math.round(W * bd.zoom), height: Math.round(H * bd.zoom), frame: false, transparent: true, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    alwaysOnTop: true, skipTaskbar: true, focusable: false, show: false, hasShadow: false, backgroundColor: "#00000000",
    webPreferences: { preload: path.join(__dirname, "rtorb-preload.js"), contextIsolation: true, sandbox: true, backgroundThrottling: false } });
  win.setAlwaysOnTop(true, "screen-saver");
  win.setIgnoreMouseEvents(true, { forward: true });
  // 截屏看不见它（Windows 10 2004 以后）：捞小智看屏幕、直驱截图时，灵动条不会挡住后面的东西
  try { const b = process.platform === "win32" ? +String(require("os").release()).split(".")[2] || 0 : 0; if (b >= 19041) win.setContentProtection(true); } catch (x) {}
  try { win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch (x) {}
  win.loadFile(path.join(__dirname, "renderer", "rt-orb.html")).then(() => { put("setZoom", bd.zoom); put("setState", last); if (win && !win.isDestroyed()) win.showInactive(); }).catch(() => {});
}
// 讲解板（以前的「答题卡」）：屏幕上一块大字的板，写着问的什么、捞小智的回答。点不到（不挡老师和学生用电脑）
//   card({ q, a, thinking }) 写上 / 更新；card(null) 收起（老师自己叫出来的板不收，换成别的内容才变）
//   board({ op }) 老师用嘴调：show 叫出来 / hide 收起 / bigger smaller 整块放大缩小 / pos left right top bottom center 挪地方 / font +1 -1 字大字小 / text 把一段话写上去 / zoom 灵动条放大缩小
const CW = 760, CH = 300;
let cwin = null, clast = null, cpinned = false;
const BD0 = { scale: 1, pos: "bottom", font: 1, zoom: 1 };
const bdFile = () => { try { return path.join(E().app.getPath("userData"), "rtboard.json"); } catch (e) { return null; } };
let bd = (() => { try { return { ...BD0, ...JSON.parse(fs.readFileSync(bdFile(), "utf8")) }; } catch (e) { return { ...BD0 }; } })();
const bdSave = () => { try { fs.writeFileSync(bdFile(), JSON.stringify(bd)); } catch (e) {} };
function cput(v) { if (cwin && !cwin.isDestroyed()) cwin.webContents.executeJavaScript(`window.setCard && window.setCard(${JSON.stringify({ ...v, f: bd.font * bd.scale })})`).catch(() => {}); }
function cbounds() {
  const e = E(), d = e.screen.getDisplayNearestPoint(e.screen.getCursorScreenPoint()).workArea;
  const w = Math.round(Math.min(CW * bd.scale, d.width - 40)), h = Math.round(Math.min(CH * bd.scale, d.height - 40));
  const cx = d.x + (d.width - w) / 2, cy = d.y + (d.height - h) / 2;
  const at = { bottom: [cx, d.y + d.height - h - 24], top: [cx, d.y + 70], left: [d.x + 24, cy], right: [d.x + d.width - w - 24, cy], center: [cx, cy] }[bd.pos] || [cx, d.y + d.height - h - 24];
  return { x: Math.round(at[0]), y: Math.round(at[1]), width: w, height: h };
}
function card(st) {
  const e = E(); if (!e) return;
  if (st == null) { if (cpinned) return; clast = null; if (cwin && !cwin.isDestroyed()) cwin.destroy(); cwin = null; return; }
  clast = st;
  if (cwin && !cwin.isDestroyed()) return cput(st);
  cwin = new e.BrowserWindow({ ...cbounds(), frame: false, transparent: true, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    alwaysOnTop: true, skipTaskbar: true, focusable: false, show: false, hasShadow: false, backgroundColor: "#00000000",
    webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false } });
  cwin.setAlwaysOnTop(true, "screen-saver");
  cwin.setIgnoreMouseEvents(true);
  try { cwin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch (x) {}
  cwin.loadFile(path.join(__dirname, "renderer", "rt-card.html")).then(() => { cput(clast); if (cwin && !cwin.isDestroyed()) cwin.showInactive(); }).catch(() => {});
}
function relayout() { if (cwin && !cwin.isDestroyed()) { cwin.setBounds(cbounds()); if (clast) cput(clast); } }
function board(c = {}) {
  const op = c.op, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  if (op === "show") { cpinned = true; card(clast || { a: "讲解板：问我屏幕上的题、让我讲点什么，都写在这里" }); }
  else if (op === "hide") { cpinned = false; card(null); }
  else if (op === "text") { cpinned = true; card({ q: c.q || "", a: String(c.a || "").slice(0, 600) }); }
  else if (op === "bigger" || op === "smaller") { bd.scale = clamp(+(bd.scale * (op === "bigger" ? 1.25 : 0.8)).toFixed(2), 0.6, 2.4); bdSave(); if (!cwin) board({ op: "show" }); else relayout(); }
  else if (op === "pos" && ["left", "right", "top", "bottom", "center"].includes(c.pos)) { bd.pos = c.pos; bdSave(); if (!cwin) board({ op: "show" }); else relayout(); }
  else if (op === "font") {
    // 讲解板开着：板上的字；没开：灵动条整个放大缩小
    if (cwin && !cwin.isDestroyed()) { bd.font = clamp(+(bd.font * (c.d > 0 ? 1.2 : 1 / 1.2)).toFixed(2), 0.6, 2.5); bdSave(); if (clast) cput(clast); }
    else board({ op: "zoom", d: c.d });
  }
  else if (op === "zoom") { bd.zoom = clamp(+(bd.zoom * (c.d > 0 ? 1.25 : 0.8)).toFixed(2), 0.8, 2.2); bdSave(); applyZoom(); }
  return { shown: !!(cwin && !cwin.isDestroyed()), ...bd };
}
// 灵动条整体放大缩小（窗口跟着变大，顶边中点不动）
function applyZoom() {
  if (!win || win.isDestroyed()) return;
  const b = win.getBounds(), w = Math.round(W * bd.zoom), h = Math.round(H * bd.zoom);
  win.setBounds({ x: Math.round(b.x + b.width / 2 - w / 2), y: b.y, width: w, height: h });
  put("setZoom", bd.zoom);
}
function level(l) { put("setLevel", Math.max(0, Math.min(1, +l || 0))); }
try {
  const { ipcMain } = require("electron");
  ipcMain.on("rt-stop", (ev) => {
    if (!win || win.isDestroyed() || ev.sender !== win.webContents) return;
    // 「停」：实时模式开着就关实时模式（它会把手上的事一起停）；只是在替老师操作电脑，就停那件事
    if (task && onTaskStop) { try { onTaskStop(); } catch (e) {} }
    if (rt && onStop) { try { onStop(); } catch (e) {} }
  });
  // 指到「停」按钮上：能点；移开：又穿透。指着的时候小球别跑（不然按钮从手底下溜走）
  ipcMain.on("rt-rect", (ev, x, y, w, h) => { if (win && !win.isDestroyed() && ev.sender === win.webContents) capRect = { x: +x, y: +y, w: +w, h: +h }; });
  ipcMain.on("rt-hover", (ev, on) => { if (win && !win.isDestroyed() && ev.sender === win.webContents) { hold = !!on; win.setIgnoreMouseEvents(!on, { forward: true }); } });
  // 拖动灵动条：按住拖到哪就在哪，松手记住；双击回到屏幕上方正中
  ipcMain.on("rt-drag", (ev, kind, x, y) => {
    if (!win || win.isDestroyed() || ev.sender !== win.webContents) return;
    const b = win.getBounds();
    if (kind === "start") dragAt = { x: +x, y: +y, bx: b.x, by: b.y };
    else if (kind === "move" && dragAt) win.setBounds({ x: Math.round(dragAt.bx + (+x - dragAt.x)), y: Math.round(dragAt.by + (+y - dragAt.y)), width: b.width, height: b.height });
    else if (kind === "end" && dragAt) { dragAt = null; const n = win.getBounds(); savePos({ x: Math.round(n.x + n.width / 2 - W / 2), y: n.y }); }   // 按没放大时的位置记
    else if (kind === "home") { const h = home(); win.setBounds({ x: Math.round(h.x + W / 2 - b.width / 2), y: h.y, width: b.width, height: b.height }); savePos(null); }
  });
} catch (e) {}
module.exports = { orb, level, card, board, status, say, rects, setOnStop: (f) => { onStop = f; }, setOnTaskStop: (f) => { onTaskStop = f; } };
