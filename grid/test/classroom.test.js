// 上课 · 画笔和投屏：
//   · 主进程（classroom.js）：投影屏上盖透明层、工具栏在老师屏；不画的时候点不着（鼠标给 PowerPoint）、从不抢键盘；
//     轨迹笔由主进程送鼠标位置；只有一块屏工具栏会缩；捞小智窗口挪回老师屏；下课 / 拔投影全收干净；只认自己的两个窗口
//   · 投影那层（overlay.html）真的在浏览器里画：画笔、荧光笔、橡皮、撤销、全擦、轨迹会自己淡掉
//   · 工具栏（pentools.html）点了发对的消息
"use strict";
process.removeAllListeners("warning"); process.on("warning", () => {});
const assert = require("assert"), fs = require("fs"), path = require("path"), http = require("http");
const R = path.join(__dirname, "..");
const ok = (m) => console.log("✓ " + m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { createClassroom, pickScreens } = require("../app/classroom");

function fakeElectron(displays, primaryId) {
  const wins = [];
  class BW {
    constructor(o) { this.o = o; this.b = { x: o.x, y: o.y, width: o.width, height: o.height }; this.ign = null; this.top = null; this.sent = []; this.dead = false; this.ev = {}; this.file = null; this.shown = false;
      this.webContents = { send: (ch, m) => this.sent.push({ ch, m }), id: wins.length }; wins.push(this); }
    setAlwaysOnTop(v, lvl) { this.top = lvl; } setVisibleOnAllWorkspaces() {} setIgnoreMouseEvents(v, o) { this.ign = v; this.fwd = o && o.forward; }
    loadFile(f) { this.file = f; } once(e, f) { if (e === "ready-to-show") { this.shown = true; f(); } } on(e, f) { this.ev[e] = f; }
    showInactive() {} isDestroyed() { return this.dead; } destroy() { this.dead = true; (this.ev.closed || (() => {}))(); }
    setBounds(b) { this.b = b; } getBounds() { return this.b; }
  }
  const keys = new Map(); let cursor = { x: 0, y: 0 }; let ipc = null; const scrEv = {};
  const screen = { getAllDisplays: () => displays, getPrimaryDisplay: () => displays.find((d) => d.id === primaryId), getCursorScreenPoint: () => cursor, on: (e, f) => (scrEv[e] = f) };
  const globalShortcut = { register: (k, f) => keys.set(k, f), unregister: (k) => keys.delete(k) };
  const ipcMain = { on: (ch, f) => { if (ch === "cls") ipc = f; } };
  return { BrowserWindow: BW, screen, globalShortcut, ipcMain, wins, keys, setCursor: (p) => (cursor = p), ipc: (sender, m) => ipc({ sender }, m), scrEv };
}
const D = (id, x, w, h) => ({ id, label: "", bounds: { x, y: 0, width: w, height: h }, workArea: { x, y: 0, width: w, height: h - 40 }, size: { width: w, height: h } });

(async () => {
  // ---------- 1. 主进程 ----------
  const laptop = D(1, 0, 1536, 864), proj = D(2, 1536, 1920, 1080), small = D(3, 3456, 1024, 768);
  const E = fakeElectron([laptop, proj, small], 1);
  const main = { b: { x: 1700, y: 100, width: 1200, height: 760 }, isDestroyed: () => false, getBounds() { return this.b; }, setBounds(b) { this.b = b; } };
  const C = createClassroom({ ...E, getMain: () => main, rendererDir: "/r", preload: "/p.js" });
  const changes = []; C.onChange((s) => changes.push(s));
  assert.equal(pickScreens(E.screen).proj.id, 2, "不是主屏的里面挑最大的当投影");
  assert.equal(pickScreens(E.screen, 3).proj.id, 3, "老师选了哪块就是哪块");
  assert.equal(pickScreens(E.screen, 1).proj.id, 2, "主屏不能当投影");
  let st = await C.call("start", [{}]);
  const [ov, bar] = E.wins;
  assert.ok(st.on && st.proj === 2 && !st.single);
  assert.deepEqual(ov.b, proj.bounds, "透明层盖满投影屏");
  assert.ok(ov.o.transparent && ov.o.focusable === false && ov.o.frame === false && ov.o.skipTaskbar && ov.top === "screen-saver", "透明、不抢键盘、在 PowerPoint 放映上面");
  assert.ok(ov.o.webPreferences.sandbox && ov.o.webPreferences.contextIsolation && !ov.o.webPreferences.nodeIntegration && ov.o.webPreferences.preload === "/p.js");
  assert.equal(ov.file, path.join("/r", "overlay.html")); assert.equal(bar.file, path.join("/r", "pentools.html"));
  assert.ok(ov.ign === true && ov.fwd, "一开始是鼠标：点得着 PowerPoint");
  assert.ok(bar.b.x >= laptop.bounds.x && bar.b.x + bar.b.width <= laptop.bounds.width && bar.o.focusable === false, "工具栏在老师屏上，也不抢键盘");
  assert.ok(main.b.x < 1536, "捞小智的窗口从投影上挪回老师屏");
  assert.equal(E.keys.size, 9, "上课时有快捷键");
  ok("开始上课：透明层盖在投影屏（点不着、不抢键盘、在放映上面），工具栏和捞小智都在老师屏，快捷键装好");

  await C.call("tool", ["pen"]); assert.equal(ov.ign, false, "画笔：这一层接住鼠标");
  assert.deepEqual(ov.sent.at(-1).m, { t: "tool", tool: "pen", color: "#ff3b30", width: 4 });
  await C.call("tool", ["highlight", "#ffd60a"]); assert.equal(ov.ign, false);
  await C.call("tool", ["trail"]); assert.equal(ov.ign, true, "轨迹笔：鼠标照样点 PowerPoint");
  E.setCursor({ x: 1536 + 300, y: 200 }); await sleep(60);
  assert.deepEqual(ov.sent.filter((x) => x.m.t === "pt").at(-1).m, { t: "pt", x: 300, y: 200 }, "鼠标位置换成投影屏里的坐标");
  E.keys.get("CommandOrControl+Alt+1")(); assert.equal(C.state().tool, "mouse");
  const n = ov.sent.length; E.setCursor({ x: 1536 + 10, y: 10 }); await sleep(60);
  assert.equal(ov.sent.filter((x, i) => i >= n && x.m.t === "pt").length, 0, "不是轨迹笔就不送鼠标位置");
  for (const bad of [["laser"], [null, "#123456"], [null, null, 99]]) await assert.rejects(C.call("tool", bad));
  await assert.rejects(C.call("constructor", []), /不支持的操作/);
  ok("换工具：画笔 / 荧光笔接住鼠标，鼠标 / 轨迹笔穿过去；轨迹笔送投影屏坐标；乱传的工具、颜色、操作都不收");

  // 只认自己的两个窗口发来的
  E.ipc({ id: 999 }, { t: "tool", tool: "pen" }); assert.equal(C.state().tool, "mouse", "别的窗口发来的不算");
  E.ipc(bar.webContents, { t: "tool", tool: "eraser" }); assert.equal(C.state().tool, "eraser"); assert.equal(ov.ign, false);
  E.ipc(bar.webContents, { t: "undo" }); assert.equal(ov.sent.at(-1).m.t, "undo");
  E.ipc(bar.webContents, { t: "idle" }); assert.equal(bar.b.width, 64, "两块屏：工具栏不缩（投影上看不见它）");
  E.ipc(ov.webContents, { t: "tool", tool: "pen" }); assert.equal(C.state().tool, "eraser", "透明层不能改工具");
  E.ipc(bar.webContents, { t: "stop" });
  assert.ok(ov.dead && bar.dead && !C.state().on && E.keys.size === 0, "下课：窗口关掉、快捷键拿掉");
  assert.ok(changes.length > 3 && changes.at(-1).on === false, "上课页跟着变");
  ok("只认工具栏和透明层自己的消息；工具栏点「下课」全收干净");

  // 一块屏（复制模式）
  const E1 = fakeElectron([laptop], 1);
  const C1 = createClassroom({ ...E1, getMain: () => main, rendererDir: "/r", preload: "/p.js" });
  st = C1.start({}); const [ov1, bar1] = E1.wins;
  assert.ok(st.single && ov1.b.width === 1536);
  E1.ipc(bar1.webContents, { t: "idle" }); assert.equal(bar1.b.width, 14, "只有一块屏：不用就缩成一小条");
  assert.equal(bar1.b.x + bar1.b.width, laptop.workArea.width, "贴在右边");
  assert.deepEqual(bar1.sent.at(-1).m, { t: "collapsed", v: true });
  E1.ipc(bar1.webContents, { t: "expand" }); assert.equal(bar1.b.width, 64);
  ov1.destroy(); assert.ok(!C1.state().on && bar1.dead, "透明层被关了也算下课");
  // 投影拔了
  const E2 = fakeElectron([laptop, proj], 1); const C2 = createClassroom({ ...E2, rendererDir: "/r", preload: "/p.js" });
  C2.start({}); E2.screen.getAllDisplays = () => [laptop]; E2.scrEv["display-removed"]();
  assert.ok(!C2.state().on && E2.wins.every((w) => w.dead), "投影拔了自动下课");
  ok("一块屏：工具栏贴右边、不用缩成一小条；透明层被关 / 投影拔掉都自动下课");

  // 扫码弹幕接在这上面：没上课先开课；学生的弹幕、二维码都送到投影那层；下课弹幕也收
  const E3 = fakeElectron([laptop, proj], 1);
  const C3 = createClassroom({ ...E3, rendererDir: "/r", preload: "/p.js", relay: null, lanIp: () => "127.0.0.1", lanPort: 0 });
  st = await C3.call("dmStart", [{}]);
  const ov3 = E3.wins[0];
  assert.ok(st.on && st.dm.on && st.dm.mode === "lan" && /^http:\/\/127\.0\.0\.1:\d+\/dl\/class\/[a-z0-9]{6}$/.test(st.dm.url), "没上课先开课，没服务器就局域网：" + st.dm.url);
  const r3 = await fetch(st.dm.url + "/send", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "老师好", sid: "stu-000001" }) });
  assert.equal(r3.status, 200);
  assert.deepEqual(ov3.sent.filter((x) => x.m.t === "dm").at(-1).m, { t: "dm", text: "老师好", nick: "", kind: "text" }, "学生的弹幕飘到投影上");
  await C3.call("dmSet", [{ qr: true }]);
  assert.deepEqual(ov3.sent.filter((x) => x.m.t === "qr").at(-1).m, { t: "qr", show: true, url: st.dm.url }, "二维码投到投影上");
  E3.keys.get("CommandOrControl+Alt+Q")(); assert.equal(C3.state().dm.qr, false, "Ctrl+Alt+Q 收起二维码");
  await C3.call("dmSet", [{ clear: true }]); assert.equal(ov3.sent.at(-1).m.t, "dmclear");
  await C3.call("stop", []); await sleep(50);
  assert.ok(!C3.state().dm.on, "下课弹幕也收");
  await assert.rejects(fetch(st.dm.url + "/info"), "局域网的小服务关了");
  ok("扫码弹幕接在上课上：没上课先开课；弹幕、二维码送到投影那层；Ctrl+Alt+Q 收放二维码；下课一起收");

  // 捞小智接上了
  for (const f of ["app/main.js"]) { const s = fs.readFileSync(path.join(R, f), "utf8"); assert.match(s, /method === "cls"[^\n]*cls\(\)\.call/); assert.match(s, /classroom\.stop\(\)/); }
  assert.match(fs.readFileSync(path.join(R, "app", "preload.js"), "utf8"), /"class"\]/);
  const packed = (f) => JSON.parse(fs.readFileSync(path.join(R, "package.json"), "utf8")).build.files.includes(f.split("/")[0] + "/**");
  for (const f of ["app/classroom.js", "app/clspre.js", "app/renderer/overlay.html", "app/renderer/overlay.js", "app/renderer/pentools.html", "app/renderer/pentools.js"]) assert.ok(fs.existsSync(path.join(R, f)) && packed(f), "捞小智的安装包少了 " + f);
  for (const f of ["app/renderer/index.html"]) { const h = fs.readFileSync(path.join(R, f), "utf8"); for (const id of ["clLive", "clGo", "clScreens", "clTidy", "clTools", "clScr"]) assert.ok(h.includes(`id="${id}"`), f + " 少了 #" + id); }
  ok("捞小智：上课页有「画笔和投屏」，主进程接好，下课 / 退出都收；打包带上了");

  // ---------- 2. 浏览器里 ----------
  let chromium = null; try { ({ chromium } = require("playwright")); } catch (e) {}
  const CHROME = ["/usr/bin/google-chrome", "/usr/bin/chromium", process.env.CHROME_PATH].find((f) => f && fs.existsSync(f));
  if (!chromium || !CHROME) { console.log("（没有 playwright / Chrome，跳过浏览器里的检查）"); console.log("画笔和投屏：全部通过"); return; }
  const RR = path.join(R, "app", "renderer");
  const srv = http.createServer((q, r) => {
    const f = path.join(RR, decodeURIComponent(q.url.split("?")[0]));
    if (!f.startsWith(RR) || !fs.existsSync(f)) { r.statusCode = 404; return r.end(); }
    r.setHeader("content-type", { ".js": "text/javascript", ".html": "text/html; charset=utf-8" }[path.extname(f)] || "application/octet-stream"); fs.createReadStream(f).pipe(r);
  }).listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const SHIM = `window.__sent = []; window.__fn = null; window.cls = { send: (m) => window.__sent.push(m), on: (f) => { window.__fn = f; } }; window.__to = (m) => window.__fn(m);`;
  const br = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  try {
    const pg = await br.newPage({ viewport: { width: 1000, height: 600 } });
    const errs = []; pg.on("pageerror", (e) => errs.push(e.message));
    await pg.addInitScript(SHIM);
    await pg.goto(base + "/overlay.html");
    assert.deepEqual(await pg.evaluate(() => window.__sent), [{ t: "hello" }]);
    const px = (id, x, y) => pg.evaluate(([id, x, y]) => { const c = document.getElementById(id), d = devicePixelRatio; return [...c.getContext("2d").getImageData(Math.round(x * d), Math.round(y * d), 1, 1).data]; }, [id, x, y]);
    const line = async (x0, y0, x1, y1) => { await pg.mouse.move(x0, y0); await pg.mouse.down(); for (let i = 1; i <= 10; i++) await pg.mouse.move(x0 + (x1 - x0) * i / 10, y0 + (y1 - y0) * i / 10); await pg.mouse.up(); };
    await pg.evaluate(() => window.__to({ t: "tool", tool: "pen", color: "#ff3b30", width: 4 }));
    assert.equal(await pg.evaluate(() => document.body.className), "ink");
    await line(100, 100, 400, 100);
    let p = await px("ink", 250, 100); assert.ok(p[0] > 200 && p[1] < 80 && p[3] > 200, "画笔画出红线 " + p);
    await pg.evaluate(() => window.__to({ t: "tool", tool: "highlight", color: "#ffd60a", width: 4 }));
    await line(100, 300, 400, 300); await line(250, 250, 250, 350);   // 交叉的地方
    p = await px("hl", 250, 300); assert.ok(p[0] > 200 && p[1] > 180 && p[3] > 200, "荧光笔画在半透明那层 " + p);
    assert.equal(await pg.evaluate(() => getComputedStyle(document.getElementById("hl")).opacity), "0.42", "荧光笔整层半透明，交叉也不会更深");
    assert.deepEqual((await pg.evaluate(() => window.__overlay.strokes())).map((s) => s.tool), ["pen", "highlight", "highlight"]);
    await pg.evaluate(() => window.__to({ t: "tool", tool: "eraser" }));
    await pg.mouse.move(250, 100); await pg.mouse.down(); await pg.mouse.up();
    assert.deepEqual((await pg.evaluate(() => window.__overlay.strokes())).map((s) => s.tool), ["highlight", "highlight"], "橡皮擦掉碰到的那一笔");
    p = await px("ink", 250, 100); assert.equal(p[3], 0);
    await pg.evaluate(() => window.__to({ t: "undo" })); assert.equal((await pg.evaluate(() => window.__overlay.strokes())).length, 1, "撤销一笔");
    await pg.evaluate(() => window.__to({ t: "clear" })); assert.equal((await pg.evaluate(() => window.__overlay.strokes())).length, 0, "全擦掉");
    // 轨迹笔：主进程送来的鼠标位置画成会淡掉的尾巴；鼠标工具下按下去不画
    await pg.evaluate(() => window.__to({ t: "tool", tool: "trail", color: "#ff3b30" }));
    for (let i = 0; i <= 20; i++) { await pg.evaluate((i) => window.__to({ t: "pt", x: 200 + i * 15, y: 450 }), i); await sleep(8); }
    await sleep(40);
    p = await px("trail", 500, 450); assert.ok(p[3] > 100, "轨迹出来了 " + p);
    await sleep(900);
    p = await px("trail", 500, 450); assert.equal(p[3], 0, "一会儿就自己淡掉");
    await pg.evaluate(() => window.__to({ t: "tool", tool: "mouse" }));
    await line(100, 500, 300, 500); assert.equal((await pg.evaluate(() => window.__overlay.strokes())).length, 0, "鼠标工具不画");
    assert.deepEqual(errs, []);
    ok("投影那层：画笔、荧光笔（整层半透明）、橡皮擦一笔、撤销、全擦；轨迹笔的尾巴一会儿自己淡掉");

    const tb = await br.newPage({ viewport: { width: 64, height: 468 } });
    await tb.addInitScript(SHIM);
    await tb.goto(base + "/pentools.html");
    await tb.evaluate(() => window.__to({ t: "state", tool: "mouse", color: "#ff3b30", single: true }));
    await tb.click('[data-tool="highlight"]');
    await tb.click('[data-color="#0a84ff"]');
    await tb.click('[data-act="clear"]');
    await tb.click('[data-act="stop"]');
    const sent = await tb.evaluate(() => window.__sent);
    assert.deepEqual(sent, [{ t: "hello" }, { t: "tool", tool: "highlight" }, { t: "tool", color: "#0a84ff", tool: "pen" }, { t: "clear" }, { t: "stop" }]);
    await tb.evaluate(() => window.__to({ t: "state", tool: "pen", color: "#0a84ff" }));
    assert.ok(await tb.$('[data-tool="pen"].on') && await tb.$('[data-color="#0a84ff"].on'));
    await tb.evaluate(() => window.__to({ t: "collapsed", v: true }));
    assert.ok(await tb.evaluate(() => document.body.classList.contains("collapsed") && getComputedStyle(document.getElementById("bar")).display === "none"));
    ok("工具栏：点工具、颜色、全擦、下课发对的消息；点亮现在的工具和颜色；能缩成一小条");
  } finally { await br.close(); srv.close(); }
  console.log("画笔和投屏：全部通过");
})().catch((e) => { console.error(e); process.exit(1); });
