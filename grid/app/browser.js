// 捞小智的内置浏览器（沙箱）：一个单独的 Electron 窗口，平时藏着，捞小智上网查东西就在这里开网页
//   · 单独的存储（partition persist:laolao-browser）：和捞捞自己的界面、老师的 Chrome 都不通；登录过的网站下次还记得
//   · 网页跑在 Chromium 沙箱里，没有 Node，不能读写电脑上的文件；不让下载、不给摄像头 / 麦克风 / 定位 / 通知 / 剪贴板这些权限
//   · 只开 http / https；网页要开新窗口就在同一个窗口里打开；关窗口只是藏起来
//   · 给 core/browse.js 的 adapter：open / exec / back / forward / shot / info / show / hide
"use strict";

function create(o = {}) {
  const { BrowserWindow, session } = o.electron || require("electron");
  let w = null;
  const PART = o.partition || "persist:laolao-browser";
  const UA = () => {
    // 去掉 Electron / 捞捞的字样，网站当成普通 Chrome（有的网站见到 Electron 就不给看）
    try { return session.fromPartition(PART).getUserAgent().replace(/\s*(Electron|laolao[-\w]*|LaolaoGrid)\/[\d.]+/gi, ""); } catch (e) { return undefined; }
  };
  let ses = null;
  function setupSession() {
    if (ses) return ses;
    ses = session.fromPartition(PART);
    ses.setPermissionRequestHandler((wc, perm, cb) => cb(perm === "fullscreen"));
    try { ses.setPermissionCheckHandler((wc, perm) => perm === "fullscreen"); } catch (e) {}
    ses.on("will-download", (e) => { e.preventDefault(); if (o.log) o.log("内置浏览器：不让下载"); });
    try { ses.setDevicePermissionHandler(() => false); } catch (e) {}
    return ses;
  }
  function win() {
    if (w && !w.isDestroyed()) return w;
    setupSession();
    w = new BrowserWindow({ width: 1280, height: 860, show: false, title: "捞小智的浏览器", autoHideMenuBar: true, icon: o.icon,
      webPreferences: { partition: PART, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, backgroundThrottling: false, spellcheck: false, safeDialogs: true } });
    const ua = UA(); if (ua) w.webContents.setUserAgent(ua);
    const wc = w.webContents;
    wc.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) wc.loadURL(url).catch(() => {}); return { action: "deny" }; });
    wc.on("will-navigate", (e, url) => { if (!/^https?:|^about:blank/i.test(url)) e.preventDefault(); });
    wc.on("will-redirect", (e, url) => { if (!/^https?:/i.test(url)) e.preventDefault(); });
    // 网页弹 alert / confirm 会卡住 executeJavaScript：一律不弹
    wc.on("did-finish-load", () => { wc.executeJavaScript("window.alert=()=>{};window.confirm=()=>true;window.prompt=()=>null;window.print=()=>{};", true).catch(() => {}); });
    w.on("close", (e) => { if (!o.quitting || !o.quitting()) { e.preventDefault(); w.hide(); } });
    return w;
  }
  const wait = (p, ms, what) => Promise.race([p, new Promise((_, j) => setTimeout(() => j(new Error(what + "太久没反应")), ms))]);

  async function open(url) {
    if (!/^https?:\/\//i.test(url)) throw new Error("只能打开 http / https 的网址");
    const ww = win();
    try { await wait(ww.webContents.loadURL(url), 25000, "网页打开"); }
    catch (e) {
      // 跳转被网页自己打断（ERR_ABORTED）不算错；真打不开说清楚
      if (!/ERR_ABORTED|-3\b/.test(e.message)) {
        if (/太久没反应/.test(e.message)) return;   // 还在转圈：先读已经出来的部分
        throw new Error("打不开这个网页：" + e.message.replace(/^.*?(ERR_[A-Z_]+).*$/s, "$1"));
      }
    }
  }
  const exec = (js) => wait(win().webContents.executeJavaScript(js, true), 15000, "网页脚本");
  async function nav(dir) {
    const wc = win().webContents, h = wc.navigationHistory || wc;
    const can = dir < 0 ? (h.canGoBack ? h.canGoBack() : wc.canGoBack()) : (h.canGoForward ? h.canGoForward() : wc.canGoForward());
    if (!can) throw new Error(dir < 0 ? "已经是第一页了" : "没有下一页");
    if (dir < 0) (h.goBack ? h.goBack() : wc.goBack()); else (h.goForward ? h.goForward() : wc.goForward());
    await new Promise((r) => { const t = setTimeout(r, 8000); wc.once("did-stop-loading", () => { clearTimeout(t); r(); }); });
  }
  async function shot() {
    const ww = win();
    // 窗口藏着也要能截：stayHidden（Electron 23+）让藏着的网页照样画出来
    let img = await wait(ww.webContents.capturePage(undefined, { stayHidden: true }), 8000, "截图");
    if (img.isEmpty() && ww.isVisible()) img = await wait(ww.webContents.capturePage(), 8000, "截图");
    if (img.isEmpty()) throw new Error("网页还没出来");
    const s = img.getSize(), k = Math.min(1, 1100 / s.width);
    return "data:image/jpeg;base64," + (k < 1 ? img.resize({ width: Math.round(s.width * k) }) : img).toJPEG(70).toString("base64");
  }
  const info = async () => { const wc = win().webContents; return { url: wc.getURL(), title: wc.getTitle() }; };
  async function show() { const ww = win(); if (ww.webContents.getURL() === "") await open("https://cn.bing.com/"); ww.show(); ww.focus(); }
  const hide = async () => { if (w && !w.isDestroyed()) w.hide(); };
  const close = () => { if (w && !w.isDestroyed()) { w.removeAllListeners("close"); w.destroy(); } w = null; };
  // 清掉登录过的网站、缓存（设置里用）
  const clear = async () => { await setupSession().clearStorageData(); await ses.clearCache(); return { ok: true }; };
  return { open, exec, back: () => nav(-1), forward: () => nav(1), shot, info, show, hide, close, clear };
}

module.exports = { create };
