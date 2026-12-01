// 上课 · 上课听写：
//   · 教室里的文字（shared/class-room.js）：只有老师能送、送过的不重复、学生等着的马上拿到、画重点要有这一句、几个人画了老师能看到、清空
//   · 老师电脑（app/danmaku.js）：文字同时送到服务器和局域网两条路；服务器一下没送成，下一句一起补；两条路的人画的重点合在一起
//   · 上课（app/classroom.js）：没上课先开课；字幕送到投影；存成文档（画得多的在前面）；切到 PowerPoint 也接着听
//   · 浏览器里：老师那边一句话说完一停就送去变文字；学生手机打开就是「听写」，点一下画重点、只看我画的
"use strict";
process.removeAllListeners("warning"); process.on("warning", () => {});
const assert = require("assert"), fs = require("fs"), path = require("path"), http = require("http"), os = require("os");
const R = path.join(__dirname, "..");
const ok = (m) => console.log("✓ " + m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const Room = require("../shared/class-room");
const { createDanmaku } = require("../app/danmaku");
const { createClassroom } = require("../app/classroom");
const post = (u, b) => fetch(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b || {}) }).then(async (r) => ({ status: r.status, d: await r.json().catch(() => ({})) }));
const waitFor = async (f, ms = 3000) => { for (let t = 0; t < ms; t += 25) { if (await f()) return true; await sleep(25); } return false; };

(async () => {
  // ---------- 1. 教室里的文字 ----------
  const rooms = Room.create({ feedWaitMs: 400, markWakeMs: 0 });
  const { room, key } = rooms.newRoom("1.1.1.1");
  assert.throws(() => rooms.feed(room, "bad", { lines: [{ n: 1, text: "x" }] }), /不是这节课的老师/);
  rooms.feed(room, key, { on: true, lines: [{ n: 1, text: "今天讲一元一次方程" }, { n: 2, text: "  先看移项  " }, { n: 0, text: "x" }, { n: 3, text: "" }] });
  let d = await rooms.read(room, 0);
  assert.deepEqual(d.lines, [{ n: 1, text: "今天讲一元一次方程" }, { n: 2, text: "先看移项" }]); assert.ok(d.on);
  rooms.feed(room, key, { lines: [{ n: 2, text: "重复送的" }, { n: 3, text: "移项要变号" }] });
  d = await rooms.read(room, 2); assert.deepEqual(d.lines.map((x) => x.n), [3], "送过的编号不再收");
  const waiting = rooms.read(room, 3); await sleep(30);
  rooms.feed(room, key, { lines: [{ n: 4, text: "等着的学生马上拿到" }] });
  d = await waiting; assert.deepEqual(d.lines.map((x) => x.text), ["等着的学生马上拿到"]);
  assert.equal((await rooms.read(room, 4)).lines.length, 0, "没有新的，等一会儿空着回去");
  assert.throws(() => rooms.mark(room, { n: 99, on: true, sid: "stu00001" }), /没有这一句/);
  rooms.mark(room, { n: 3, on: true, sid: "stu00001" }); rooms.mark(room, { n: 3, on: true, sid: "stu00002" }); rooms.mark(room, { n: 1, on: true, sid: "stu00003" });
  await sleep(200); rooms.mark(room, { n: 3, on: true, sid: "stu00001" });   // 同一个人画两次还是 1
  assert.deepEqual((await rooms.read(room, 4)).heat, { 1: 1, 3: 2 });
  await sleep(200); rooms.mark(room, { n: 1, on: false, sid: "stu00003" });
  let p = await rooms.poll(room, key, 0); assert.deepEqual(p.marks, { 3: 2 }, "老师取弹幕时带着每句几个人画了");
  rooms.feed(room, key, { clear: true, on: true });
  d = await rooms.read(room, 0); assert.deepEqual([d.lines.length, d.n, d.heat], [0, 0, {}]);
  const S1 = await new Promise((okk) => { const srv = http.createServer((q, r) => rooms.handle(q, r, new URL(q.url, "http://x"), "9.9.9.9")); srv.listen(0, "127.0.0.1", () => okk({ srv, base: `http://127.0.0.1:${srv.address().port}` })); });
  assert.equal((await (await fetch(`${S1.base}/dl/class/${room}/info`)).json()).dict, true, "学生网页知道开了听写");
  assert.equal((await post(`${S1.base}/dl/class/${room}/feed?k=bad`, { lines: [] })).status, 403);
  S1.srv.close();
  ok("教室里的文字：只有老师能送、送过的编号不重复、学生等着的马上拿到；画重点要有这一句、一人算一次、老师能看到几个人画了；清空");

  // ---------- 2. 老师电脑：两条路一起送 ----------
  const relayRooms = Room.create({ feedWaitMs: 400, markWakeMs: 0 });
  const RS = await new Promise((okk) => { const srv = http.createServer((q, r) => relayRooms.handle(q, r, new URL(q.url, "http://x"), q.socket.remoteAddress)); srv.listen(0, "127.0.0.1", () => okk({ srv, base: `http://127.0.0.1:${srv.address().port}` })); });
  let failFeed = 1;
  const flaky = (u, o) => { if (/\/feed\?k=/.test(u) && failFeed > 0) { failFeed--; return Promise.reject(new Error("网断了一下")); } return fetch(u, o); };
  const D = createDanmaku({ relay: RS.base, fetch: flaky, lanIp: () => "127.0.0.1", lanPort: 0 });
  D.dictOn(true); D.dictAdd("开教室之前说的话");   // 先开了听写
  let st = await D.start({});
  assert.ok(st.can.relay && st.can.lan);
  await waitFor(async () => (await (await fetch(st.lanUrl + "/feed?after=0")).json()).lines.length === 1);
  assert.deepEqual((await (await fetch(st.lanUrl + "/feed?after=0")).json()).lines.map((x) => x.text), ["开教室之前说的话"], "后开的教室也拿到之前的文字（局域网）");
  D.dictAdd("第二句"); D.dictAdd("第三句");
  await sleep(150);
  D.dictAdd("第四句");
  assert.ok(await waitFor(async () => (await (await fetch(st.relayUrl + "/feed?after=0")).json()).lines.length === 4), "服务器那条没送成的，后面一起补上");
  assert.deepEqual((await (await fetch(st.relayUrl + "/feed?after=0")).json()).lines.map((x) => x.n), [1, 2, 3, 4]);
  await post(st.relayUrl + "/mark", { n: 2, on: true, sid: "phone001" });
  await post(st.relayUrl + "/mark", { n: 2, on: true, sid: "phone002" });
  const lm = await post(st.lanUrl + "/mark", { n: 2, on: true, sid: "phone003" }); assert.equal(lm.status, 200, JSON.stringify(lm.d));
  await post(st.lanUrl + "/mark", { n: 4, on: true, sid: "phone004" });
  assert.ok(await waitFor(() => { const h = D.state().dict.hot; return h.length === 2 && h[0].n === 2 && h[0].count === 3; }, 5000), "两条路画的重点合在一起：" + JSON.stringify(D.state().dict.hot));
  assert.match(D.dictText(), /【3 人画了重点】第二句/);
  D.dictClear();
  assert.ok(await waitFor(async () => (await (await fetch(st.relayUrl + "/feed?after=0")).json()).n === 0), "清空两边都清");
  await D.stop(); RS.srv.close();
  ok("老师电脑：先开听写后开教室也补上；服务器一下没送成，下一句一起补；两条路（服务器 + 局域网）画的重点合起来算；清空两边都清");

  // ---------- 3. 上课 ----------
  const wins = [];
  class BW { constructor(o) { this.o = o; this.sent = []; this.dead = false; this.webContents = { send: (c, m) => this.sent.push(m) }; wins.push(this); } setAlwaysOnTop() {} setIgnoreMouseEvents() {} loadFile() {} once(e, f) { if (e === "ready-to-show") f(); } on() {} showInactive() {} isDestroyed() { return this.dead; } destroy() { this.dead = true; } setBounds() {} getBounds() { return {}; } }
  const disp = { id: 1, bounds: { x: 0, y: 0, width: 1280, height: 720 }, workArea: { x: 0, y: 0, width: 1280, height: 680 }, size: { width: 1280, height: 720 } };
  const throttle = [];
  const mainWin = { isDestroyed: () => false, getBounds: () => ({ x: 0, y: 0, width: 800, height: 600 }), webContents: { setBackgroundThrottling: (v) => throttle.push(v) } };
  const docs = fs.mkdtempSync(path.join(os.tmpdir(), "lg-dict-")), revealed = [];
  const C = createClassroom({ BrowserWindow: BW, screen: { getAllDisplays: () => [disp], getPrimaryDisplay: () => disp, getCursorScreenPoint: () => ({ x: 0, y: 0 }) }, globalShortcut: { register() {}, unregister() {} },
    rendererDir: "/r", preload: "/p.js", relay: null, lanIp: () => "127.0.0.1", lanPort: 0, getMain: () => mainWin, docsDir: docs, reveal: (f) => revealed.push(f) });
  st = await C.call("dictAdd", ["没开听写的时候送来的"]); assert.equal(st.dm.dict.count, 0, "没开听写不收");
  st = await C.call("dictStart", [{ captions: true }]);
  assert.ok(st.on && st.dict.on && st.dict.captions && st.dm.on && st.dm.dict.on, "没上课先开课，教室也开了");
  assert.deepEqual(throttle, [false], "切到 PowerPoint 也接着听");
  const ov = wins[0];
  await C.call("dictAdd", ["同学们好"]); await C.call("dictAdd", ["今天讲方程"]);
  assert.deepEqual(ov.sent.filter((m) => m.t === "cap").map((m) => m.text), ["同学们好", "今天讲方程"], "字幕送到投影");
  await C.call("dictSet", [{ captions: false }]); assert.equal(ov.sent.at(-1).t, "cap"); assert.equal(ov.sent.at(-1).text, "");
  await C.call("dictAdd", ["关了字幕"]); assert.ok(!ov.sent.some((m) => m.t === "cap" && m.text === "关了字幕"));
  const lan = C.state().dm.lanUrl;
  await post(lan + "/mark", { n: 2, on: true, sid: "phone009" });
  await waitFor(() => C.state().dm.dict.hot.length === 1);
  const sv = await C.call("dictSave", []);
  assert.ok(sv.file.startsWith(path.join(docs, "捞小智上课")) && /听写-\d{8}-\d{4}\.md$/.test(sv.file) && revealed[0] === sv.file);
  const md = fs.readFileSync(sv.file, "utf8");
  assert.match(md, /## 学生画得最多的\n\n- 今天讲方程（1 人）/); assert.match(md, /\*\*今天讲方程\*\*/); assert.match(md, /同学们好/);
  st = await C.call("dictStop", []); assert.ok(!st.dict.on); assert.deepEqual(throttle, [false, true]);
  await C.call("dictStart", [{}]); await C.call("stop", []); assert.ok(!C.state().dict.on, "下课听写也停"); assert.equal(throttle.at(-1), true);
  await C.call("dictClear", []); await assert.rejects(C.call("dictSave", []), /还没有听写到文字/);
  ok("上课：没开听写不收；开听写先开课和教室；字幕送到投影、能关；存成文档（画得多的在前面、加粗）；停 / 下课都把后台节流还回去");

  // ---------- 4. 浏览器里 ----------
  let chromium = null; try { ({ chromium } = require("playwright")); } catch (e) {}
  const CHROME = ["/usr/bin/google-chrome", "/usr/bin/chromium", process.env.CHROME_PATH].find((f) => f && fs.existsSync(f));
  if (!chromium || !CHROME) { console.log("（没有 playwright / Chrome，跳过浏览器里的检查）"); console.log("上课听写：全部通过"); return; }
  const studentPage = () => fs.readFileSync(path.join(R, "shared", "class-student.html"), "utf8");
  const rr = Room.create({ page: studentPage, feedWaitMs: 2000, markWakeMs: 0 });
  const WS = await new Promise((okk) => { const srv = http.createServer((q, r) => rr.handle(q, r, new URL(q.url, "http://x"), q.socket.remoteAddress)); srv.listen(0, "127.0.0.1", () => okk({ srv, base: `http://127.0.0.1:${srv.address().port}` })); });
  const D4 = createDanmaku({ relay: WS.base, lanIp: () => null });
  st = await D4.start({}); D4.dictOn(true); D4.dictAdd("第一句：方程两边同时加减"); D4.dictAdd("第二句：移项要变号");
  const br = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  try {
    const ph = await br.newPage({ viewport: { width: 390, height: 760 }, isMobile: true, hasTouch: true });
    const errs = []; ph.on("pageerror", (e) => errs.push(e.message));
    await ph.goto(st.relayUrl);
    await ph.waitForFunction(() => document.body.classList.contains("tab-dict") && document.querySelectorAll("#lines p[data-n]").length === 2);
    D4.dictAdd("第三句：别忘了检验");
    await ph.waitForFunction(() => document.querySelectorAll("#lines p[data-n]").length === 3, null, { timeout: 5000 });
    await ph.click('#lines p[data-n="2"]');
    assert.ok(await ph.$('#lines p[data-n="2"].mk'));
    assert.ok(await waitFor(() => (D4.state().dict.hot[0] || {}).n === 2, 6000), "老师那边看到学生画了第二句");
    await ph.check("#onlyMine");
    assert.equal(await ph.evaluate(() => [...document.querySelectorAll("#lines p[data-n]")].filter((p) => getComputedStyle(p).display !== "none").length), 1, "只看我画的");
    await ph.reload();
    await ph.waitForFunction(() => document.querySelectorAll("#lines p.mk").length === 1, null, { timeout: 5000 });
    await ph.click("#tabDm"); assert.ok(await ph.isVisible("#t"), "还能切回去发弹幕");
    assert.deepEqual(errs, []);
    await ph.click("#tabDict"); await ph.screenshot({ path: path.join(os.tmpdir(), "lg-dict-phone.png") });
    ok("学生手机：开了听写一打开就是「听写」，新的一句马上出来；点一下画重点（老师那边看得到）、只看我画的、刷新还在；能切回弹幕");

    // 老师那边：说完一句停一下 → showHear → dictAdd
    const RR = path.join(R, "app", "renderer");
    const html = fs.readFileSync(path.join(RR, "index.html"), "utf8");
    const a = html.indexOf('<section class="page" id="p-class">'), sec = html.slice(a, html.indexOf("</section>", a) + 10);
    const pageHtml = `<!doctype html><html><head><meta charset="utf-8"></head><body>${sec}<script>
      window.__calls = []; let cb = null;
      let st = { on: true, dm: { on: false, dict: { on: false, count: 0, lines: [], hot: [] } }, dict: { on: false } };
      window.lg = { on: (e, f) => { cb = f; }, call: async (m, s, ...a) => {
        window.__calls.push(m === "cls" ? s : m);
        if (m === "showHear") { window.__wavLen = atob(s).length; return { text: "这是老师说的一句话" }; }
        if (s === "dictStart") st = { ...st, dict: { on: true }, dm: { ...st.dm, dict: { ...st.dm.dict, on: true } } };
        if (s === "dictAdd") { const d = st.dm.dict; st = { ...st, dm: { ...st.dm, dict: { ...d, count: d.count + 1, lines: d.lines.concat([{ n: d.count + 1, text: a[0] }]) } } }; }
        return st; } };
    </script><script src="/qr.js"></script><script src="/classroom.js"></script></body></html>`;
    const fsrv = http.createServer((q, s) => { if (q.url === "/") { s.setHeader("content-type", "text/html; charset=utf-8"); return s.end(pageHtml); } const f = path.join(RR, q.url); if (!f.startsWith(RR) || !fs.existsSync(f)) { s.statusCode = 404; return s.end(); } s.setHeader("content-type", "text/javascript"); fs.createReadStream(f).pipe(s); }).listen(0, "127.0.0.1");
    await new Promise((x) => fsrv.once("listening", x));
    const tp = await br.newPage();
    const terr = []; tp.on("pageerror", (e) => terr.push(e.message));
    await tp.goto(`http://127.0.0.1:${fsrv.address().port}/`);
    // 不用真麦克风：直接喂声音——0.5 秒安静、1 秒说话、1 秒安静
    await tp.evaluate(async () => {
      const m = window.__dict.mic; Object.assign(m, { on: true, rate: 16000, buf: null, pre: [], voiced: 0, quiet: 0, floor: 0.004, q: [] });
      const frame = (amp) => { const x = new Float32Array(2048); for (let i = 0; i < x.length; i++) x[i] = amp * Math.sin(i / 3); return { inputBuffer: { getChannelData: () => x } }; };
      for (let i = 0; i < 4; i++) window.__dict.onAudio(frame(0.001));
      for (let i = 0; i < 8; i++) window.__dict.onAudio(frame(0.3));
      for (let i = 0; i < 8; i++) window.__dict.onAudio(frame(0.001));
    });
    await tp.waitForFunction(() => window.__calls.includes("dictAdd"), null, { timeout: 5000 });
    const calls = await tp.evaluate(() => window.__calls);
    assert.ok(calls.indexOf("showHear") >= 0 && calls.indexOf("showHear") < calls.indexOf("dictAdd"), calls.join(","));
    const wl = await tp.evaluate(() => window.__wavLen); assert.ok(wl > 44 + 16000 * 2 * 0.9 && wl < 44 + 16000 * 2 * 2.5, "送去的是这一句（带开头 0.3 秒和结尾停顿）：" + wl);
    await tp.evaluate(async () => { const m = window.__dict.mic; for (let i = 0; i < 2; i++) window.__dict.onAudio({ inputBuffer: { getChannelData: () => new Float32Array(2048).fill(0.3) } }); for (let i = 0; i < 8; i++) window.__dict.onAudio({ inputBuffer: { getChannelData: () => new Float32Array(2048) } }); });
    await sleep(300);
    assert.equal((await tp.evaluate(() => window.__calls)).filter((c) => c === "showHear").length, 1, "碰一下桌子（太短）不送");
    assert.deepEqual(terr, []);
    fsrv.close();
    ok("老师那边：说完一句停一下才送去变文字（开头不吃字），太短的（咳嗽、碰桌子）不送，变好的文字交给 dictAdd");
  } finally { await br.close(); await D4.stop(); WS.srv.close(); }
  console.log("上课听写：全部通过");
})().catch((e) => { console.error(e); process.exit(1); });
