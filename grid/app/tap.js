// 屏幕录制流（Windows 录屏那一路，和会议软件共享屏幕同一套：显卡出力，CPU 几乎不费）
//   · 一个看不见的小窗口开一路主屏幕的录制（直驱干活时每秒 15 帧，别的时候 4 帧），要看屏幕时从流里拿最新一帧，缩到要的大小
//   · 不再每次「重新截一张整屏」（那个又慢又吃 CPU，电脑会卡）
//   · 90 秒没人要画面就关掉录制；捞小智自己的窗口（灵动条、讲解板）设了「截屏看不见」，录制里本来就没有
//   frame({ maxW }) → { w, h, data }（BGRA，和以前截屏给的一样）；jpeg({ maxW, q }) → base64
"use strict";
const path = require("path");

let win = null, starting = null, idleT = null, seq = 0, size = null, quick = false;
const waits = new Map();
function E() { try { return require("electron"); } catch (e) { return null; } }

function hookIpc() {
  const e = E(); if (!e || hookIpc.done) return; hookIpc.done = true;
  e.ipcMain.on("tap-frame", (ev, id, r) => { const w = waits.get(id); if (!w || !win || ev.sender !== win.webContents) return; waits.delete(id); clearTimeout(w.t); w.res(r); });
}
async function start() {
  if (win && !win.isDestroyed() && size) return size;
  if (starting) return starting;
  starting = (async () => {
    const e = E(); if (!e) throw new Error("这里录不了屏");
    hookIpc();
    const d = e.screen.getPrimaryDisplay(), W = Math.round(d.size.width * d.scaleFactor), H = Math.round(d.size.height * d.scaleFactor);
    // 只要屏幕的编号，不要缩略图（缩略图那一下才是最费的）
    const srcs = await e.desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } });
    const src = srcs.find((x) => x.display_id === String(d.id)) || srcs[0];
    if (!src) throw new Error("找不到屏幕");
    win = new e.BrowserWindow({ show: false, width: 64, height: 64, skipTaskbar: true, focusable: false, webPreferences: { preload: path.join(__dirname, "tap-preload.js"), contextIsolation: true, sandbox: false, backgroundThrottling: false } });
    win.on("closed", () => { win = null; size = null; });
    await win.loadFile(path.join(__dirname, "renderer", "tap.html"));
    size = await win.webContents.executeJavaScript(`window.tapStart(${JSON.stringify(src.id)}, ${W}, ${H})`);
    if (!size || !size.w) { stop(); throw new Error("录屏没开起来"); }
    rate(); return size;
  })();
  try { return await starting; } catch (x) { stop(); throw x; } finally { starting = null; }
}
function stop() { try { win && !win.isDestroyed() && win.webContents.executeJavaScript("window.tapStop()").catch(() => {}); } catch (e) {} clearTimeout(idleT); idleT = null; size = null; if (win && !win.isDestroyed()) win.destroy(); win = null; for (const [, w] of waits) { clearTimeout(w.t); w.res(null); } waits.clear(); }
// 直驱在干活：帧率提上去（屏幕一变就看得到）；做完降回来，不费电脑
function rate() { try { if (win && !win.isDestroyed() && size) win.webContents.executeJavaScript(`window.tapRate && window.tapRate(${quick ? 15 : 4})`).catch(() => {}); } catch (e) {} }
function fast(on) { on = !!on; if (quick === on) return; quick = on; rate(); }
function touch() { clearTimeout(idleT); idleT = setTimeout(stop, 90000); if (idleT.unref) idleT.unref(); }
async function ask(maxW, q) {
  await start(); touch();
  const id = ++seq;
  const r = await new Promise((res) => { const t = setTimeout(() => { waits.delete(id); res(null); }, 3000); waits.set(id, { res, t }); win.webContents.executeJavaScript(`window.tapFrame(${id}, ${Math.round(maxW || 0)}, ${q ? +q : 0})`).catch(() => {}); });
  if (!r) throw new Error("录屏没给画面");
  return r;
}
async function frame(o = {}) { const r = await ask(o.maxW, 0); return { w: r.w, h: r.h, tap: true, frames: r.frames, age: r.age, data: Buffer.from(r.data.buffer || r.data, r.data.byteOffset || 0, r.data.byteLength || r.data.length) }; }
async function jpeg(o = {}) { const r = await ask(o.maxW || 1280, o.q || 0.7); return Buffer.from(r.jpeg.buffer || r.jpeg, r.jpeg.byteOffset || 0, r.jpeg.byteLength || r.jpeg.length).toString("base64"); }

module.exports = { frame, jpeg, start, stop, fast, get on() { return !!(win && size); } };
