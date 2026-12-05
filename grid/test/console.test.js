"use strict";
// 操控台（app/console.js + renderer/console.html）：几条线同时做时的全屏界面
//   · 接进两个版本：拆好线时自动打开（能关）、别的页面发来的不理、舞台位置换成屏幕像素交给 show.js、收起来时舞台作废
//   · 每条 gui 线的软件拍缩略图（按窗口句柄对上）；只发给操控台自己
//   · 页面（有 playwright + Chrome 才查）：每条线的意图、进度、最近几步；拿着手的那条亮；舞台；先后和黑板；详情、我来操作、还回来；做完写快了几倍
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const ok = (m) => console.log("✓ " + m);
const R = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
// 等到条件成立（最多 ms 毫秒）：Windows 上计时器粗、机器忙时会慢一截，别用固定的「睡一会儿再看」
const until = async (fn, ms = 3000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await new Promise((r) => setTimeout(r, 15)); } return !!fn(); };

(async () => {
  // ---------- 接线 ----------
  {
    for (const f of ["app/main.js", "xz/main.js"]) {
      const t = R(f);
      assert.ok(/require\("(\.\/|\.\.\/app\/)console"\)\.create\(\{/.test(t) && /state: \(\) => \w+\.H\.showConsoleState\(\), act: \(op, a\) => \w+\.H\.showConsoleAct\(op, a\), stage: \(r, big\) => \w+\.H\.showConsoleStage\(r, big\)/.test(t), f + " 建了操控台");
      assert.ok(t.includes("openConsole: () => consoleWin.open(), onMulti: (e) => consoleWin.onMulti(e),"), f + " 事件交给操控台");
    }
    for (const f of ["app/service.js", "xz/service.js"]) {
      const t = R(f);
      for (const m of ["showConsoleOpen", "showConsoleState", "showConsoleAct", "showConsoleStage"]) assert.ok(t.includes(m + ": async"), f + " 有 " + m);
      assert.ok(t.includes("onMulti: (e) => { try { o.onMulti && o.onMulti(e); } catch (x) {} },"), f + " 把几条线的事件交上去");
    }
    const show = R("app/show.js");
    assert.ok(show.includes("stage: () => stageRect, stageBig: () => bigRect,") && /if \(e && e\.type === "multi" && o\.onMulti\)/.test(show), "show.js：舞台位置交给 pc.js、几条线的事件交给操控台");
    assert.ok(/if \(op === "pause"\)[\s\S]{0,400}throw new Error\("不支持：" \+ op\)/.test(show), "show.js 只认那几个动作");
    const xzb = JSON.parse(R("xz/builder.json")).files;
    for (const f of ["app/console.js", "app/console-preload.js", "app/renderer/console.html", "app/expmap.js", "app/exp-preload.js", "shared/exp-map.html"]) assert.ok(xzb.includes(f), "捞小智电脑版打包里有 " + f);
    // xz/main.js 用到的 app/ 下的模块都要打进去（漏了一个，打开就报找不到模块）
    for (const m of R("xz/main.js").matchAll(/require\("\.\.\/app\/([\w-]+)"\)/g)) assert.ok(xzb.includes(`app/${m[1]}.js`) || xzb.includes("app/**"), "捞小智电脑版打包里少了 app/" + m[1] + ".js");
    const pre = R("app/console-preload.js");
    assert.ok(/exposeInMainWorld\("lgConsole"/.test(pre) && !/require\("(fs|child_process|path)"\)/.test(pre) && ["hello", "act", "stage", "on"].every((k) => pre.includes(k + ": ")), "桥只给操控台用的几样");
    const chat = R("app/renderer/show.js");
    assert.ok(chat.includes('if (e.type === "multi") { multiStep(e); return; }') && chat.includes('call("showConsoleOpen")'), "对话里显示几条线、能打开操控台");
    ok("操控台接进两个版本：事件从 show.js 一路交给操控台；只认那几个动作；捞小智电脑版打包里有操控台、经验地图的文件；对话里一行一条线、一个按钮打开操控台");
  }

  // ---------- 窗口模块 ----------
  {
    const handlers = {}, ons = {}, stages = [], acts = [];
    class FakeWin {
      constructor(o) { this.o = o; this.sent = []; this.ev = {}; this.visible = true; this.min = false; this.webContents = { send: (ch, x) => this.sent.push([ch, x]), setWindowOpenHandler() {}, on() {} }; FakeWin.all.push(this); }
      loadFile(f) { this.file = f; } once(e, f) { this.ev[e] = f; } on(e, f) { this.ev[e] = f; }
      isDestroyed() { return !!this.dead; } isMinimized() { return this.min; } isVisible() { return this.visible; } show() {} focus() {} restore() { this.min = false; }
      minimize() { this.min = true; this.ev.minimize && this.ev.minimize(); } close() { this.dead = true; this.ev.closed && this.ev.closed(); }
      getContentBounds() { return { x: 0, y: 0, width: 1920, height: 1080 }; }
    }
    FakeWin.all = [];
    const img = (s) => ({ isEmpty: () => false, toJPEG: () => Buffer.from(s) });
    let srcs = [{ id: "window:4242:0", name: "酷狗音乐", thumbnail: img("kugou") }, { id: "window:77:0", name: "工作簿1 - WPS 表格", thumbnail: img("wps") }];
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "con-")), "console.json");
    const C = require("../app/console").create({ BrowserWindow: FakeWin, ipcMain: { handle: (ch, f) => (handlers[ch] = f), on: (ch, f) => (ons[ch] = f) }, icon: "x.png", thumbMs: 40,
      electron: () => ({ desktopCapturer: { getSources: async (o) => { assert.deepEqual(o.types, ["window"]); return srcs; } }, screen: { dipToScreenRect: (w, r) => ({ x: r.x * 1.5, y: r.y * 1.5, width: r.width * 1.5, height: r.height * 1.5 }) } }),
      file: () => file, state: async () => ({ runs: [{ id: "m1", goal: "做表", lanes: [] }] }), act: async (op, a) => { acts.push([op, a]); return true; }, stage: (r, big) => stages.push([r, big]) });
    C.onMulti({ type: "multi", stage: "lane", run: "m0", lane: { id: "x" } });
    assert.equal(FakeWin.all.length, 0, "没拆线不自己打开");
    C.onMulti({ type: "multi", stage: "plan", run: "m1", goal: "做表", lanes: [] });
    const w = FakeWin.all[0];
    assert.ok(w && /renderer[\\/]console\.html$/.test(w.file) && w.o.fullscreen && w.o.webPreferences.sandbox && w.o.webPreferences.contextIsolation && /console-preload\.js$/.test(w.o.webPreferences.preload), "拆好线：全屏打开操控台（沙箱、隔离、只有那座桥）");
    const me = { sender: w.webContents };
    await assert.rejects(handlers["console-hello"]({ sender: {} }), /拒绝/, "别的页面发来的不理");
    assert.deepEqual(await handlers["console-hello"](me), { runs: [{ id: "m1", goal: "做表", lanes: [] }], auto: true });
    await handlers["console-act"](me, "takeover", { run: "m1", lane: "a" });
    await assert.rejects(handlers["console-act"](me, "rm", {}), /不支持/);
    assert.deepEqual(acts, [["takeover", { run: "m1", lane: "a" }]], "管线的动作交给 show.js");
    // 舞台：页面里的位置 → 屏幕像素（Windows 上按缩放换算；这里在 Linux 上直接用）
    ons["console-stage"](me, { x: 320, y: 100, w: 1280, h: 800 }, { x: 0, y: 64, w: 1920, h: 1016 });
    const [st, big] = stages[stages.length - 1];
    assert.deepEqual(st, process.platform === "win32" ? { x: 480, y: 150, w: 1920, h: 1200 } : { x: 320, y: 100, w: 1280, h: 800 });
    assert.ok(big && big.w > st.w, "大区域也报了");
    ons["console-stage"]({ sender: {} }, { x: 0, y: 0, w: 2000, h: 2000 }, null); assert.equal(stages.length, 1, "别的页面报的舞台不算");
    // 缩略图：按窗口句柄对上是哪条线的软件
    C.onMulti({ type: "multi", stage: "lane", run: "m1", lane: { id: "a", win: { id: 4242, title: "酷狗音乐" } } });
    C.onMulti({ type: "multi", stage: "lane", run: "m1", lane: { id: "b", win: { id: 9, title: "工作簿1 - WPS 表格" } } });
    await until(() => w.sent.some(([ch, e]) => ch === "console-thumbs" && e.a && e.b));
    const th = w.sent.filter(([ch]) => ch === "console-thumbs").pop();
    assert.ok(th && th[1].a === "data:image/jpeg;base64," + Buffer.from("kugou").toString("base64") && th[1].b === "data:image/jpeg;base64," + Buffer.from("wps").toString("base64"), "缩略图按窗口句柄（对不上按标题）找到各条线的软件：" + JSON.stringify(th && Object.keys(th[1])));
    assert.ok(w.sent.some(([ch, e]) => ch === "console-ev" && e.stage === "lane"), "事件转给页面");
    // 收起来：舞台作废，缩略图也不拍了
    w.minimize(); const n = w.sent.length; await new Promise((r) => setTimeout(r, 120));
    assert.deepEqual(stages[stages.length - 1], [null, null], "收起来舞台作废（不往看不见的地方挪窗口）");
    assert.equal(w.sent.filter(([ch]) => ch === "console-thumbs").length, w.sent.slice(0, n).filter(([ch]) => ch === "console-thumbs").length, "收起来不拍缩略图");
    // 关掉自动打开：下次拆好线不自己打开
    await handlers["console-act"](me, "auto", { on: false });
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { auto: false }, "记住了");
    await handlers["console-act"](me, "exit");
    C.onMulti({ type: "multi", stage: "plan", run: "m2", lanes: [] });
    assert.equal(FakeWin.all.length, 1, "关了自动打开：拆好线也不弹");
    assert.ok(C.open() && FakeWin.all.length === 2, "按钮照样能打开");
    ok("操控台窗口：拆好线自动全屏打开（能关、记得住）；别的页面发来的不理；舞台位置换成屏幕像素交给 show.js，收起来就作废；按窗口句柄给每条线的软件拍缩略图");
  }

  // ---------- 页面 ----------
  let chromium = null; try { ({ chromium } = require("playwright")); } catch (e) {}
  const CHROME = ["/usr/bin/google-chrome", "/usr/bin/chromium", process.env.CHROME_PATH].find((f) => f && fs.existsSync(f));
  if (!chromium || !CHROME) { console.log("（没有 playwright / Chrome，跳过页面检查）"); console.log("操控台：全部通过"); return; }
  const br = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  const pg = await (await br.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  const errs = []; pg.on("pageerror", (e) => errs.push(e.message)); pg.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  await pg.addInitScript(() => {
    const L = [];
    window.__acts = []; window.__stage = [];
    window.lgConsole = { hello: async () => ({ runs: [], auto: true }), act: async (op, a) => { window.__acts.push([op, a]); return op === "steps" ? [{ at: Date.now() - 5000, say: "看清屏幕" }, { at: Date.now() - 3000, say: "点「搜索框」" }, { at: Date.now() - 1000, say: "打字「周杰伦」" }] : true; },
      stage: (r, big) => window.__stage.push([r, big]), on: (fn) => { window.__fire = fn; } };
  });
  await pg.goto("file://" + path.join(__dirname, "..", "app", "renderer", "console.html"));
  await pg.waitForTimeout(300);
  const t0 = Date.now() - 42000;
  const lane = (id, title, kind, app, state, extra = {}) => ({ id, title, kind, app, state, needs: [], gives: title, progress: 0.4, steps: 3, step: "", recent: [{ at: Date.now() - 4000, say: "看清屏幕" }, { at: Date.now() - 2000, say: "点「搜索框」" }], ...extra });
  const lanes = [lane("a", "找歌单", "gui", "酷狗", "hand", { step: "打字「周杰伦」", progress: 0.55 }), lane("b", "建表", "gui", "WPS", "run", { step: "点「新建」", progress: 0.35 }), lane("c", "查歌手资料", "web", "", "run", { step: "联网搜「周杰伦 专辑」" }), lane("d", "填表发给张三", "gui", "微信", "wait", { needs: ["a", "b"], progress: 0 })];
  await pg.evaluate(({ lanes, t0 }) => {
    window.__fire("ev", { type: "multi", stage: "plan", run: "m1", goal: "在酷狗里找周杰伦的歌单、在 WPS 里建表，填好发给张三", t0, lanes });
    window.__fire("ev", { type: "multi", stage: "hand", run: "m1", holder: "a" });
    window.__fire("ev", { type: "multi", stage: "board", run: "m1", key: "歌手资料", by: "c" });
  }, { lanes, t0 });
  const cards = await pg.$$eval(".lane", (n) => n.map((x) => x.dataset.id + (x.classList.contains("holder") ? "*" : "")));
  assert.deepEqual(cards, ["a*", "b", "c", "d"], "四条线，拿着手的那条亮着：" + cards.join(","));
  assert.ok((await pg.textContent('.lane[data-id="a"] .pill')).includes("在动手") && (await pg.textContent('.lane[data-id="d"] .intent')).includes("等「找歌单」「建表」做完"), "状态和意图：在动手 / 等前面的哪几条");
  assert.ok((await pg.textContent("#stageTitle")).includes("找歌单 · 酷狗") && (await pg.textContent("#handTxt")).includes("找歌单"), "舞台和手：现在是「找歌单」在动");
  assert.equal(await pg.$$eval("#dag g", (n) => n.length), 4, "下面画了四条线的先后");
  assert.ok((await pg.textContent("#board")).includes("歌手资料"), "黑板上的交接");
  const st = await pg.evaluate(() => window.__stage[window.__stage.length - 1]);
  assert.ok(st && st[0].w > 800 && st[0].h > 500 && st[1].w >= st[0].w, "把舞台和大区域的位置报给主进程：" + JSON.stringify(st));
  await pg.evaluate(() => window.__fire("thumbs", { a: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==" }));
  assert.ok(await pg.$eval('.lane[data-id="a"] .thumb img', (x) => !x.hidden && x.src.startsWith("data:image/png")) && await pg.$eval("#stageImg", (x) => !x.hidden), "缩略图上了卡片和舞台");
  await pg.screenshot({ path: path.join(os.tmpdir(), "console-run.png") });
  // 详情、我来操作、还回来
  await pg.click('.lane[data-id="b"] .intent');
  await pg.waitForSelector("#detail:not([hidden])");
  assert.ok((await pg.textContent("#detail")).includes("打字「周杰伦」") && (await pg.evaluate(() => window.__acts.some(([op, a]) => op === "steps" && a.lane === "b"))), "点一条线：看全部步骤");
  await pg.click('#detail button[data-a="takeover"]');
  await pg.evaluate(() => window.__fire("ev", { type: "multi", stage: "hand", run: "m1", holder: null, teacher: true, takeover: "b" }));
  assert.ok((await pg.textContent("#banner")).includes("还给捞小智") && (await pg.evaluate(() => window.__acts.some(([op, a]) => op === "takeover" && a.lane === "b"))), "我来操作：几条线等着老师，有「还给捞小智」");
  await pg.click("#giveBack");
  assert.ok(await pg.evaluate(() => window.__acts.some(([op]) => op === "giveBack")), "还回来");
  await pg.evaluate(() => window.__fire("ev", { type: "multi", stage: "hand", run: "m1", holder: null, teacher: false }));
  // 做完
  await pg.evaluate(({ lanes }) => {
    const done = lanes.map((l) => ({ ...l, state: "done", progress: 1, secs: 30, result: l.title + "：做好了" }));
    window.__fire("ev", { type: "multi", stage: "done", run: "m1", ok: true, lanes: done, stats: { wallMs: 48000, serialMs: 126000, speedup: 2.63, switches: 14, switchMs: 4200 } });
  }, { lanes });
  assert.ok(/4 条线都做完了[\s\S]*2\.63×/.test(await pg.textContent("#banner")) && (await pg.textContent("#speed")).includes("2.63"), "做完：用时、一条一条做约多久、快几倍、换了几次手");
  await pg.screenshot({ path: path.join(os.tmpdir(), "console-done.png") });
  assert.deepEqual(errs, [], "页面没有报错：" + errs.join("；"));
  await br.close();
  ok("操控台页面：每条线的意图、进度、最近几步、缩略图；拿着手的那条亮、舞台跟着它；先后和黑板；详情里看全部步骤；我来操作 → 还给捞小智；做完写用时和快了几倍；报舞台位置");
  console.log("操控台：全部通过");
})().catch((e) => { console.error(e); process.exit(1); });
