// 捞小智的内置浏览器窗口（app/browser.js）：用假的 Electron 试沙箱设置（不给权限、不让下载、只开 http(s)、新窗口在原窗口开、关窗口只是藏起来）
const assert = require("assert");
const { EventEmitter } = require("events");
const ok = (m) => console.log("✓ " + m);
const made = [];
let permH, devH, dl = new EventEmitter();
const ses = { getUserAgent: () => "Mozilla/5.0 Chrome/130.0 Electron/33.2.1 LaolaoGrid/2.1.0 Safari/537.36", setPermissionRequestHandler: (f) => (permH = f), setPermissionCheckHandler: () => {}, setDevicePermissionHandler: (f) => (devH = f),
  on: (ev, f) => dl.on(ev, f), clearStorageData: async () => {}, clearCache: async () => {} };
class WC extends EventEmitter {
  constructor() { super(); this.url = ""; this.ua = ""; this.hist = []; }
  setUserAgent(u) { this.ua = u; } setWindowOpenHandler(f) { this.openH = f; }
  async loadURL(u) { if (/fail/.test(u)) throw new Error("ERR_NAME_NOT_RESOLVED (-105) loading '" + u + "'"); this.hist.push(u); this.url = u; this.emit("did-finish-load"); }
  getURL() { return this.url; } getTitle() { return "T"; } async executeJavaScript(js) { return js.length; }
  async capturePage(r, opt) { this.capOpt = opt; return { isEmpty: () => false, getSize: () => ({ width: 2200, height: 1400 }), resize: ({ width }) => ({ toJPEG: () => Buffer.from("w" + width) }), toJPEG: () => Buffer.from("x") }; }
  canGoBack() { return this.hist.length > 1; } goBack() { this.hist.pop(); this.url = this.hist[this.hist.length - 1]; setTimeout(() => this.emit("did-stop-loading"), 5); }
}
class BW extends EventEmitter { constructor(opt) { super(); this.opt = opt; this.webContents = new WC(); this.vis = false; this.dead = false; made.push(this); } isDestroyed() { return this.dead; } show() { this.vis = true; } focus() {} hide() { this.vis = false; } isVisible() { return this.vis; } destroy() { this.dead = true; } }
let quitting = false;
const B = require("../app/browser").create({ electron: { BrowserWindow: BW, session: { fromPartition: (p) => { assert.equal(p, "persist:laolao-browser"); return ses; } } }, quitting: () => quitting });
(async () => {
  await B.open("https://example.com/");
  const w = made[0], wp = w.opt.webPreferences;
  assert.ok(wp.sandbox && wp.contextIsolation && !wp.nodeIntegration && wp.partition === "persist:laolao-browser" && w.opt.show === false);
  assert.ok(!/Electron|Laolao/.test(w.webContents.ua) && /Chrome\/130/.test(w.webContents.ua));
  ok("单独的存储、沙箱、没有 Node；平时藏着；网站看到的是普通 Chrome");
  let got; permH(null, "media", (v) => (got = v)); assert.equal(got, false); permH(null, "geolocation", (v) => (got = v)); assert.equal(got, false); assert.equal(devH(), false);
  let prevented = false; dl.emit("will-download", { preventDefault: () => (prevented = true) }); assert.ok(prevented);
  ok("不给摄像头、麦克风、定位这些权限；不让下载");
  await assert.rejects(B.open("file:///C:/Windows/win.ini"), /http/); await assert.rejects(B.open("fail.example"), /http/);
  await assert.rejects(B.open("https://fail.example/"), /打不开这个网页：ERR_NAME_NOT_RESOLVED/);
  let blocked = false; w.webContents.emit("will-navigate", { preventDefault: () => (blocked = true) }, "ms-settings:privacy"); assert.ok(blocked);
  assert.deepEqual(w.webContents.openH({ url: "https://b.example/x" }), { action: "deny" }); await new Promise((r) => setTimeout(r, 5)); assert.equal(w.webContents.getURL(), "https://b.example/x");
  ok("只开 http / https（不开本机文件、不调别的程序）；网页开新窗口就在这个窗口里开");
  const s = await B.shot(); assert.ok(s.startsWith("data:image/jpeg;base64,") && w.webContents.capOpt.stayHidden);
  assert.equal(Buffer.from(s.split(",")[1], "base64").toString(), "w1100", "截图缩到 1100 宽");
  ok("窗口藏着也能截图（stayHidden），缩小了再给界面和模型");
  await B.back(); assert.equal(w.webContents.getURL(), "https://example.com/");
  let pc = false; w.emit("close", { preventDefault: () => (pc = true) }); assert.ok(pc && !w.vis, "关窗口只是藏起来");
  await B.show(); assert.ok(w.vis);
  quitting = true; B.close(); assert.ok(w.dead);
  ok("回上一页；关窗口只是藏起来，退出时真关");
  console.log("内置浏览器窗口：全部通过");
})().catch((e) => { console.error(e); process.exit(1); });
