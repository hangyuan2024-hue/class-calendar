// 经验地图的窗口（捞捞算力里的捞小智、捞小智电脑版共用）：页面是 shared/exp-map.html（调度中心的控制台里也是这一页）
//   这里的数据走 exp-preload.js 给的 window.lgExp → 主进程 → 捞小智的 pc.expMap（本机的经验库）
//   「在真窗口上对照」：先把地图窗口收下去，在真软件上画学到的框（意图层，点不到），画完地图窗口回来
//   「它眼里的这一屏」（redraw）：也先收下去（不然截到的是地图窗口自己），看完马上回来
"use strict";
const path = require("path");
function create(o) {
  let w = null;
  const ok = (ev) => w && !w.isDestroyed() && ev.sender === w.webContents;
  function open(app) {
    if (w && !w.isDestroyed()) { if (w.isMinimized()) w.restore(); w.show(); w.focus(); return true; }
    w = new o.BrowserWindow({ width: 1440, height: 900, minWidth: 1100, minHeight: 680, title: "经验地图 · 捞小智学到了什么", backgroundColor: "#050607", autoHideMenuBar: true, icon: o.icon,
      webPreferences: { preload: path.join(__dirname, "exp-preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false } });
    // 页面里的链接一律不在这个窗口里开
    w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    w.webContents.on("will-navigate", (e) => e.preventDefault());
    w.loadFile(path.join(__dirname, "..", "shared", "exp-map.html"), app ? { hash: "app=" + encodeURIComponent(String(app)) } : undefined);
    w.on("closed", () => { w = null; });
    return true;
  }
  o.ipcMain.handle("exp-map", async (ev, op, a) => {
    if (!ok(ev)) throw new Error("拒绝");
    a = a && typeof a === "object" ? a : {};
    if (op === "redraw") {
      w.minimize();
      await new Promise((r) => setTimeout(r, 450));
      let r;
      try { r = await o.call("redraw", a); } catch (e) { r = { ok: false, note: e.message }; }
      if (w && !w.isDestroyed()) { w.restore(); w.focus(); }
      return r;
    }
    if (op !== "ghost") return o.call(String(op), a);
    const ms = Math.max(3000, Math.min(60000, +a.ms || 12000));
    w.minimize();
    await new Promise((r) => setTimeout(r, 450));
    let r;
    try { r = await o.call("ghost", { ...a, ms }); } catch (e) { r = { ok: false, note: e.message }; }
    const back = () => { if (w && !w.isDestroyed()) { w.restore(); w.focus(); } };
    if (r && r.ok) setTimeout(back, ms + 400); else back();
    return r;
  });
  return { open, win: () => w };
}
module.exports = { create };
