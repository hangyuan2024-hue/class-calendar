// 上课 · 思维导图电脑版：
//   · 存取（pptassist/core/mindmap.js 的 toTree / fromEdit）：改字、加删节点以后，原来节点上的备注、位置、两头都在的逻辑连线都留着；格式还是网站那边的 v3
//   · 后台（app/mapdesk.js）：导图库新建 / 打开 / 改；跟着听写实时画：大模型给的大纲认得出中心主题、去掉代码块；丢了一大半的不用；新长的标出来、老的留编号
//   · 教室（shared/class-room.js）：导图送给学生（只留文字和上下级、太大不收）；学生等着的马上拿到新导图
//   · 上课（app/classroom.js）：导图送到学生那边、整屏投到投影、Ctrl+Alt+M
//   · 浏览器里：编辑器的键盘操作、存进导图库再打开、跟着听写长出来；投影上整屏画；学生手机上「导图」
"use strict";
process.removeAllListeners("warning"); process.on("warning", () => {});
const assert = require("assert"), fs = require("fs"), path = require("path"), http = require("http"), os = require("os");
const R = path.join(__dirname, "..");
const ok = (m) => console.log("✓ " + m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MM = require("../../pptassist/core/mindmap.js");
const Desk = require("../app/mapdesk");
const Room = require("../shared/class-room");
const { createDanmaku } = require("../app/danmaku");
const { createClassroom } = require("../app/classroom");
const View = require("../app/renderer/mmview.js");

(async () => {
  // ---------- 1. 存取 ----------
  const m0 = MM.fromTree(MM.parseOutline("- 方程\n  - 移项\n  - 检验\n- 不等式", "一元一次"), { title: "一元一次" });
  const [root, fang, yi, jian, bu] = m0.nodes;
  fang.note = "老师的备注"; fang.style = { color: "red" }; m0.pos[fang.id] = { x: 999, y: -5 };
  m0.edges.push({ id: "r1", kind: "relation", from: { node: yi.id }, to: { node: bu.id } }, { id: "r2", kind: "relation", from: { node: jian.id }, to: { node: bu.id } });
  const t0 = MM.toTree(m0);
  assert.deepEqual([t0.text, t0.children.map((c) => c.text)], ["一元一次", ["方程", "不等式"]]);
  t0.children[0].text = "解方程"; t0.children[0].children = t0.children[0].children.filter((c) => c.text !== "检验"); t0.children[0].children.push({ text: "去分母" });
  const m1 = MM.fromEdit(m0, t0, "一元一次方程");
  const f1 = m1.nodes.find((n) => n.id === fang.id);
  assert.ok(f1 && f1.text === "解方程" && f1.note === "老师的备注" && f1.style.color === "red", "原来的节点：备注、样式留着");
  assert.deepEqual(m1.pos[fang.id], { x: 999, y: -5 }, "位置留着");
  assert.deepEqual(m1.edges.filter((e) => e.kind === "relation").map((e) => e.id), ["r1"], "两头都在的逻辑连线留着，另一头删了的去掉");
  assert.ok(!m1.nodes.some((n) => n.id === jian.id) && !m1.pos[jian.id], "删掉的节点连位置一起删");
  const qu = m1.nodes.find((n) => n.text === "去分母");
  assert.ok(qu && m1.pos[qu.id].x === 999 + 350 && m1.edges.some((e) => e.kind === "hierarchy" && e.from.node === fang.id && e.to.node === qu.id), "新节点挂在父节点右边");
  assert.ok(m1.v === 3 && m1.flat && m1.title === "一元一次方程" && m1.id === m0.id);
  assert.equal(MM.toOutline(m1), "- 一元一次\n  - 解方程\n    （备注：老师的备注）\n    - 移项\n    - 去分母\n  - 不等式");
  ok("存取：改字、加删节点以后，原来节点上的备注、样式、位置、两头都在的逻辑连线都留着；新节点挂在父节点右边；还是网站那边的 v3 格式");

  // ---------- 2. 后台 ----------
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lg-mm-"));
  const lib = MM.create({ dirs: [tmp], ports: [] });
  let answer = "", asked = [];
  const desk = Desk.create({ MM, lib: () => lib, ask: async (msgs, opt) => { asked.push({ msgs, opt }); return answer; } });
  let r = await desk.save({ title: "上课导图", tree: { text: "课堂笔记", children: [{ text: "方程", children: [{ text: "移项" }] }] } });
  const saved = JSON.parse(fs.readFileSync(path.join(tmp, r.id, "map.json"), "utf8"));
  assert.ok(saved.v === 3 && saved.flat && saved.from === "捞小智" && saved.nodes.length === 3 && saved.edges.length === 2, "存进网站 / 课程表电脑版的导图文件夹，格式一样");
  assert.deepEqual((await desk.list()).maps.map((m) => m.title), ["上课导图"]);
  const o = await desk.open(r.id); assert.equal(o.tree.children[0].children[0].text, "移项");
  o.tree.children[0].children.push({ text: "变号" });
  await desk.save({ id: r.id, title: "上课导图", tree: o.tree });
  assert.equal(MM.toOutline(JSON.parse(fs.readFileSync(path.join(tmp, r.id, "map.json"), "utf8"))), "- 课堂笔记\n  - 方程\n    - 移项\n    - 变号");
  await assert.rejects(desk.save({}), /没有导图内容/);
  // 跟着听写实时画
  answer = "```\n一元一次方程\n- 解法\n  - 移项要变号\n  - 去分母\n- 检验\n```";
  r = await desk.live({ base: null, text: "今天讲一元一次方程。解的时候移项要变号，有分母先去分母。最后检验。" });
  assert.ok(!r.same && r.tree.text === "一元一次方程" && r.tree.children.map((c) => c.text).join() === "解法,检验", "认得出中心主题、去掉代码块");
  assert.match(asked[0].msgs[1].content, /还没有，第一次整理/); assert.match(asked[0].msgs[0].content, /只输出大纲/);
  const base = JSON.parse(JSON.stringify(r.tree)); base.children[0].id = "keep-me";
  answer = "一元一次方程\n- 解法\n  - 移项要变号\n  - 去分母\n  - 合并同类项\n- 检验";
  r = await desk.live({ base, text: "然后合并同类项" });
  assert.match(asked[1].msgs[1].content, /现在的大纲：\n一元一次方程\n- 解法\n  - 移项要变号/);
  assert.equal(r.tree.children[0].id, "keep-me", "老节点的编号留着");
  assert.ok(r.tree.children[0].children.find((c) => c.text === "合并同类项").fresh && !r.tree.children[0].fresh, "新长出来的标出来");
  answer = "一元一次方程\n- 检验";
  r = await desk.live({ base, text: "嗯" }); assert.ok(r.same && /丢了不少/.test(r.warn), "大模型一下丢了一大半：不用它");
  answer = ""; r = await desk.live({ base, text: "嗯嗯" }); assert.ok(r.same);
  r = await desk.live({ base, text: "" }); assert.ok(r.same && asked.length === 4, "没有新的话不问大模型");
  ok("后台：存进导图文件夹（网站、课程表电脑版那边能打开）、打开、改了再存；实时画：认中心主题、去代码块、老节点编号留着、新的标出来，丢了一大半就不用");

  // ---------- 3. 教室 ----------
  const rooms = Room.create({ feedWaitMs: 400 });
  const { room, key } = rooms.newRoom("1.1.1.1");
  rooms.feed(room, key, { on: true, map: { text: "方程", children: [{ text: "移项", children: [] }], extra: "x" } });
  let d = await rooms.read(room, 0, -1);
  assert.deepEqual(d.map, { t: "方程", c: [{ t: "移项", c: [] }] }, "只留文字和上下级"); const v1 = d.mv;
  d = await rooms.read(room, 0, v1); assert.ok(!("map" in d), "没变就不重复送");
  const waiting = rooms.read(room, 0, v1); await sleep(30);
  rooms.feed(room, key, { map: { text: "方程", children: [{ text: "移项" }, { text: "检验" }] } });
  d = await waiting; assert.equal(d.map.c.length, 2, "学生等着的马上拿到新导图");
  const big = { text: "x".repeat(60), children: Array.from({ length: 590 }, () => ({ text: "很长的节点文字".repeat(9) })) };
  rooms.feed(room, key, { map: { text: "a", children: [big, big, big] } });
  const cnt = (m) => 1 + m.c.reduce((x, c) => x + cnt(c), 0);
  d = await rooms.read(room, 0, -1); assert.ok(cnt(d.map) <= 600 && JSON.stringify(d.map).length < 120 * 1024 && d.map.c[0].t.length <= 60, "太大的只留前 600 个节点、每个最多 60 字");
  ok("教室：导图只留文字和上下级、没变不重复送、学生等着的马上拿到、太大的只留一部分");

  // ---------- 4. 上课 ----------
  const wins = [], keys = new Map();
  class BW { constructor(o) { this.sent = []; this.dead = false; this.webContents = { send: (c, m) => this.sent.push(m) }; wins.push(this); } setAlwaysOnTop() {} setIgnoreMouseEvents() {} loadFile() {} once(e, f) { if (e === "ready-to-show") f(); } on() {} showInactive() {} isDestroyed() { return this.dead; } destroy() { this.dead = true; } setBounds() {} getBounds() { return {}; } }
  const disp = { id: 1, bounds: { x: 0, y: 0, width: 1280, height: 720 }, workArea: { x: 0, y: 0, width: 1280, height: 680 }, size: { width: 1280, height: 720 } };
  const C = createClassroom({ BrowserWindow: BW, screen: { getAllDisplays: () => [disp], getPrimaryDisplay: () => disp, getCursorScreenPoint: () => ({ x: 0, y: 0 }) }, globalShortcut: { register: (k, f) => keys.set(k, f), unregister: (k) => keys.delete(k) },
    rendererDir: "/r", preload: "/p.js", relay: null, lanIp: () => "127.0.0.1", lanPort: 0 });
  await C.call("dmStart", [{}]);
  const ov = wins[0], tree = { text: "方程", children: [{ text: "移项", children: [] }] };
  let st = await C.call("mapPush", [tree]); assert.ok(st.map.has && !st.map.show);
  const lan = st.dm.lanUrl;
  d = await (await fetch(lan + "/feed?after=0&mv=-1")).json(); assert.deepEqual(d.map, { t: "方程", c: [{ t: "移项", c: [] }] }, "导图送到学生那边");
  st = await C.call("mapShow", [true]); assert.ok(st.map.show); assert.deepEqual(ov.sent.at(-1), { t: "map", show: true, tree });
  await C.call("mapPush", [{ ...tree, text: "一元一次方程" }]); assert.equal(ov.sent.at(-1).tree.text, "一元一次方程", "投着的时候跟着变");
  keys.get("CommandOrControl+Alt+M")(); assert.ok(!C.state().map.show && ov.sent.at(-1).show === false, "Ctrl+Alt+M 收起");
  await C.call("stop", []); assert.ok(!C.state().map.show);
  ok("上课：导图送到学生那边、整屏投到投影（投着的时候跟着变）、Ctrl+Alt+M 收放、下课收起");

  // 两个版本都接上了
  for (const f of ["app/renderer/index.html", "xz/renderer/index.html"]) { const h = fs.readFileSync(path.join(R, f), "utf8"); assert.match(h, /mmview\.js[\s\S]*mapdesk\.js/); for (const id of ["p-mindmap", "mdStage", "mdLive", "mdShow", "mdList", "mdCardGo"]) assert.ok(h.includes(`id="${id}"`), f + " 少了 #" + id); assert.ok(!/data-k="mindmap"/.test(h) && /data-go="mindmap"/.test(h)); }
  for (const f of ["app/service.js", "xz/service.js"]) { const s = fs.readFileSync(path.join(R, f), "utf8"); for (const k of ["showMapList", "showMapOpen", "showMapSave", "showMapLive"]) assert.ok(s.includes(k + ":"), f + " 少了 " + k); }
  const pack = fs.readFileSync(path.join(R, "xz", "builder.json"), "utf8"); for (const f of ["app/mapdesk.js", "app/renderer/mmview.js", "app/renderer/mapdesk.js"]) assert.ok(pack.includes(`"${f}"`), "打包少了 " + f);
  assert.match(fs.readFileSync(path.join(R, "app", "renderer", "overlay.html"), "utf8"), /mmview\.js/);
  ok("两个版本：「上课」里的思维导图能点进去、插件页也有；后台四个接口都在；打包带上了");

  // ---------- 5. 浏览器里 ----------
  let chromium = null; try { ({ chromium } = require("playwright")); } catch (e) {}
  const CHROME = ["/usr/bin/google-chrome", "/usr/bin/chromium", process.env.CHROME_PATH].find((f) => f && fs.existsSync(f));
  if (!chromium || !CHROME) { console.log("（没有 playwright / Chrome，跳过浏览器里的检查）"); console.log("思维导图：全部通过"); return; }
  const RR = path.join(R, "app", "renderer");
  const html = fs.readFileSync(path.join(RR, "index.html"), "utf8");
  const a = html.indexOf('<section class="page" id="p-mindmap">'), sec = html.slice(a, html.indexOf("</section>", a) + 10).replace('class="page"', 'class="page on"');
  const pageHtml = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><style>main{height:760px;display:flex;flex-direction:column}</style></head><body class="clean"><main>${sec}</main>
<script>window.lg = { on: (e, f) => { window.__on = f; }, call: (...a) => window.__node(JSON.stringify(a)).then((s) => { const r = JSON.parse(s); if (r.err) throw new Error(r.err); return r.ok; }) };</script>
<script src="/mmview.js"></script><script src="/mapdesk.js"></script></body></html>`;
  const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), "lg-mm2-")), lib2 = MM.create({ dirs: [tmp2], ports: [] });
  const calls = []; let liveAns = "";
  const desk2 = Desk.create({ MM, lib: () => lib2, ask: async () => liveAns });
  const pushed = [];
  const node = async (s) => {
    const a = JSON.parse(s); calls.push(a[0] === "cls" ? "cls." + a[1] : a[0]);
    try {
      let ok2 = null;
      if (a[0] === "showMapList") ok2 = await desk2.list();
      else if (a[0] === "showMapOpen") ok2 = await desk2.open(a[1]);
      else if (a[0] === "showMapSave") ok2 = await desk2.save(a[1]);
      else if (a[0] === "showMapLive") ok2 = await desk2.live(a[1]);
      else if (a[0] === "cls" && a[1] === "mapPush") { pushed.push(a[2]); ok2 = { map: { show: false } }; }
      else if (a[0] === "cls" && a[1] === "state") ok2 = { dict: { on: true }, dm: { dict: { lines: [{ n: 1, text: "开场白" }] } } };
      else if (a[0] === "cls" && a[1] === "mapShow") ok2 = { map: { show: !!a[2] } };
      return JSON.stringify({ ok: ok2 });
    } catch (e) { return JSON.stringify({ err: e.message }); }
  };
  const fsrv = http.createServer((q, s) => { if (q.url === "/") { s.setHeader("content-type", "text/html; charset=utf-8"); return s.end(pageHtml); } const f = path.join(RR, q.url.split("?")[0]); if (!f.startsWith(RR) || !fs.existsSync(f)) { s.statusCode = 404; return s.end(); } s.setHeader("content-type", f.endsWith(".css") ? "text/css" : f.endsWith(".html") ? "text/html; charset=utf-8" : "text/javascript"); fs.createReadStream(f).pipe(s); }).listen(0, "127.0.0.1");
  await new Promise((x) => fsrv.once("listening", x));
  const base2 = `http://127.0.0.1:${fsrv.address().port}`;
  const br = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  try {
    const pg = await br.newPage({ viewport: { width: 1280, height: 860 } });
    const errs = []; pg.on("pageerror", (e) => errs.push(e.message));
    await pg.exposeFunction("__node", node);
    await pg.goto(base2 + "/");
    await pg.evaluate(() => window.dispatchEvent(new CustomEvent("lg-page", { detail: "mindmap" })));
    await pg.waitForSelector("#mdCanvas svg");
    // 中心改名 → Tab 加下一级 → Enter 加同级 → Tab 再往下
    await pg.click("#mdStage", { position: { x: 20, y: 20 } });
    await pg.keyboard.press("F2"); await pg.keyboard.press("Control+A"); await pg.keyboard.type("一元一次方程"); await pg.keyboard.press("Enter");
    await pg.keyboard.press("Tab"); await pg.keyboard.type("解法"); await pg.keyboard.press("Enter");
    await pg.keyboard.press("Enter"); await pg.keyboard.type("检验"); await pg.keyboard.press("Enter");
    await pg.keyboard.press("ArrowUp"); await pg.keyboard.press("Tab"); await pg.keyboard.type("移项要变号"); await pg.keyboard.press("Enter");
    await pg.keyboard.press("Enter"); await pg.keyboard.type("临时的"); await pg.keyboard.press("Enter");
    await pg.keyboard.press("Delete");
    let t = await pg.evaluate(() => window.LaoMap.plain(window.__mapdesk.doc().tree));
    assert.deepEqual(t, { text: "一元一次方程", children: [{ text: "解法", children: [{ text: "移项要变号", children: [] }] }, { text: "检验", children: [] }] }, JSON.stringify(t));
    await pg.keyboard.press("Control+z");
    assert.equal(await pg.evaluate(() => window.LaoMap.count(window.__mapdesk.doc().tree)), 5, "撤销把删掉的找回来");
    await pg.keyboard.press("Control+y");
    assert.equal(await pg.evaluate(() => window.LaoMap.count(window.__mapdesk.doc().tree)), 4);
    assert.equal(await pg.$$eval("#mdCanvas .mm-n", (x) => x.length), 4);
    await pg.keyboard.press("Control+s");
    await pg.waitForFunction(() => !window.__mapdesk.doc().dirty && window.__mapdesk.doc().id);
    const id = await pg.evaluate(() => window.__mapdesk.doc().id);
    assert.equal(MM.toOutline(JSON.parse(fs.readFileSync(path.join(tmp2, id, "map.json"), "utf8"))), "- 一元一次方程\n  - 解法\n    - 移项要变号\n  - 检验");
    await pg.waitForSelector(".md-item.on");
    // 新建，再从导图库打开刚才那张
    await pg.click("#mdNew"); await pg.keyboard.type("另一张"); await pg.keyboard.press("Enter");
    await pg.click(`.md-item[data-id="${id}"]`);
    await pg.waitForFunction(() => window.__mapdesk.doc().tree.text === "一元一次方程");
    assert.equal(await pg.$$eval(".md-item", (x) => x.length), 2, "新建的那张在没内容时也存了（有名字）");
    ok("编辑器：F2 改字、Tab 下一级、Enter 同级、方向键、Delete、撤销 / 重做、Ctrl+S 存进导图文件夹、新建、从导图库打开");

    // 跟着听写实时画
    await pg.click("#mdNew"); await pg.keyboard.press("Escape");
    await pg.check("#mdLive");
    await pg.waitForFunction(() => window.__mapdesk.live.on);
    liveAns = "一元一次方程\n- 解法\n  - 移项要变号\n- 检验";
    await pg.evaluate(() => window.__on({ dm: { dict: { lines: [{ n: 1, text: "开场白" }, { n: 2, text: "今天讲一元一次方程" }, { n: 3, text: "移项要变号" }, { n: 4, text: "最后检验" }] } } }));
    await pg.waitForFunction(() => window.__mapdesk.doc().tree.text === "一元一次方程", null, { timeout: 5000 });
    assert.ok(await pg.$("#mdCanvas .mm-fresh"), "新长出来的闪一下");
    assert.match(await pg.inputValue("#mdTitle"), /^上课导图 \d+月\d+日 · 一元一次方程$/);
    await pg.waitForFunction(() => !window.__mapdesk.doc().dirty, null, { timeout: 5000 });
    assert.ok(calls.includes("showMapLive") && calls.includes("cls.mapPush"));
    await sleep(900);
    assert.equal(pushed.at(-1).text, "一元一次方程", "长好的导图送去学生那边");
    const liveReq = calls.filter((c) => c === "showMapLive").length;
    assert.equal(liveReq, 1, "开场白（开实时画之前的）不算，3 句一起整理一次");
    assert.deepEqual(errs, []);
    await pg.screenshot({ path: path.join(os.tmpdir(), "lg-mindmap.png") });
    ok("跟着听写实时画：攒 3 句整理一次（开之前的不算）、新长的闪一下、名字是「上课导图 日期 · 主题」、自动存、送给学生");

    // 投影上整屏
    const ovp = await br.newPage({ viewport: { width: 1280, height: 720 } });
    await ovp.addInitScript(`window.cls = { send() {}, on: (f) => { window.__fn = f; } };`);
    await ovp.goto(base2 + "/overlay.html");
    await ovp.evaluate((t) => window.__fn({ t: "map", show: true, tree: t }), t);
    const vb = await ovp.evaluate(() => { const s = document.querySelector("#map svg"); const r = s.getBoundingClientRect(); return { n: document.querySelectorAll("#map .mm-n").length, fold: document.querySelectorAll("#map .mm-fold").length, w: r.width, vis: getComputedStyle(document.querySelector("#map")).display }; });
    assert.ok(vb.n === 4 && vb.fold === 0 && vb.w > 1000 && vb.vis !== "none", JSON.stringify(vb));
    await ovp.evaluate(() => window.__fn({ t: "map", show: false }));
    assert.equal(await ovp.evaluate(() => getComputedStyle(document.querySelector("#map")).display), "none");
    ok("投影上：导图整屏画出来（不带折叠按钮、撑满屏）、能收起");

    // 学生手机：「导图」
    const rr = Room.create({ page: () => fs.readFileSync(path.join(R, "shared", "class-student.html"), "utf8"), feedWaitMs: 1500 });
    const WS = await new Promise((okk) => { const srv = http.createServer((q, s) => rr.handle(q, s, new URL(q.url, "http://x"), q.socket.remoteAddress)); srv.listen(0, "127.0.0.1", () => okk({ srv, base: `http://127.0.0.1:${srv.address().port}` })); });
    const D = createDanmaku({ relay: WS.base, lanIp: () => null });
    const s4 = await D.start({}); D.dictOn(true); D.dictAdd("今天讲方程");
    D.mapSet({ text: "方程", children: [{ text: "解法", children: [{ text: "移项" }] }] });
    const ph = await br.newPage({ viewport: { width: 390, height: 760 }, isMobile: true });
    await ph.goto(s4.relayUrl);
    await ph.waitForFunction(() => document.body.classList.contains("hasmap"), null, { timeout: 5000 });
    await ph.click("#vMap");
    assert.deepEqual(await ph.$$eval("#mapBox span", (x) => x.map((e) => e.textContent)), ["方程", "解法", "移项"]);
    D.mapSet({ text: "方程", children: [{ text: "解法", children: [{ text: "移项" }, { text: "去分母" }] }] });
    await ph.waitForFunction(() => document.querySelectorAll("#mapBox span").length === 4, null, { timeout: 5000 });
    assert.ok(!(await ph.isVisible("#lines")), "看导图的时候文字收起来");
    await ph.click("#vText"); assert.ok(await ph.isVisible("#lines"));
    await ph.click("#vMap"); await ph.screenshot({ path: path.join(os.tmpdir(), "lg-mindmap-phone.png") });
    await D.stop(); WS.srv.close();
    ok("学生手机：「听写」里多了「导图」，老师那边一长就跟着变；文字 / 导图能切换");
  } finally { await br.close(); fsrv.close(); }
  console.log("思维导图：全部通过");
})().catch((e) => { console.error(e); process.exit(1); });
