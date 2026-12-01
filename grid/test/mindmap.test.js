// 上课 · 思维导图电脑版：
//   · 存取（pptassist/core/mindmap.js 的 toTree / fromEdit）：改字、加删节点以后，原来节点上的备注、位置、两头都在的逻辑连线都留着；格式还是网站那边的 v3
//   · 后台（app/mapdesk.js）：导图库新建 / 打开 / 改；跟着听写实时画：大模型给的大纲认得出中心主题、去掉代码块；丢了一大半的不用；新长的标出来、老的留编号
//   · 教室（shared/class-room.js）：导图送给学生（只留文字和上下级、太大不收）；学生等着的马上拿到新导图
//   · 上课（app/classroom.js）：导图送到学生那边、整屏投到投影、Ctrl+Alt+M
//   · 捞小智自己写的导图（不嵌网页）：导图库 app/mmstore.js（和网站 / 课程表电脑版同一个格式）、编辑器 renderer/mm-core.js、页面 renderer/mm-page.js
//   · 浏览器里：新建、键盘编辑、Markdown 和公式、自动存、布局、撤销、收起、逻辑连线、拖动、回收站；跟着听写长在编辑器里；投影上整屏画；学生手机上「导图」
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
  assert.ok(qu && m1.pos[qu.id].x >= 999 + 350 && m1.edges.some((e) => e.kind === "hierarchy" && e.from.node === fang.id && e.to.node === qu.id), "新节点挂在父节点右边");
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
  for (const f of ["app/renderer/index.html", "xz/renderer/index.html"]) {
    const h = fs.readFileSync(path.join(R, f), "utf8");
    assert.match(h, /mmview\.js[\s\S]*mm-core\.js[\s\S]*mm-page\.js/); assert.ok(!/mapdesk\.js|mmframe\.js|<iframe[^>]*mmFrame|lgmm:/.test(h), f + "：不嵌网页了");
    for (const id of ["p-mindmap", "mmCanvas", "mmList", "mmLive", "mmShow", "mmNew", "mmTrash", "mdCardGo"]) assert.ok(h.includes(`id="${id}"`), f + " 少了 #" + id);
    assert.ok(/data-go="mindmap"/.test(h));
  }
  for (const f of ["app/main.js", "xz/main.js"]) { const s2 = fs.readFileSync(path.join(R, f), "utf8"); assert.ok(!/lgmm|mmhost/.test(s2), f + " 不再开导图网页的协议"); }
  for (const f of ["app/service.js", "xz/service.js"]) { const s2 = fs.readFileSync(path.join(R, f), "utf8"); for (const k of ["showMm", "showMapLiveMap", "showMapTree"]) assert.ok(s2.includes(k + ":"), f + " 少了 " + k); }
  const pack = fs.readFileSync(path.join(R, "xz", "builder.json"), "utf8"); for (const f of ["app/mapdesk.js", "app/mmstore.js", "app/renderer/mmview.js", "app/renderer/mm-core.js", "app/renderer/mm-page.js"]) assert.ok(pack.includes(`"${f}"`), "打包少了 " + f);
  assert.ok(!fs.existsSync(path.join(R, "app", "mmhost.js")) && !/learn", "mindmap"\)[\s\S]*cpSync|walk\(""\)/.test(fs.readFileSync(path.join(R, "scripts", "prepare.js"), "utf8")), "不再把网站的导图拷进来");
  ok("两个版本：思维导图是捞小智自己写的页面（不嵌网页、不拷网站代码）；后台接口都在；打包带上了");

  // ---------- 5. 导图库（app/mmstore.js）：和网站 / 课程表电脑版同一个格式 ----------
  const Store = require("../app/mmstore");
  const sroot = fs.mkdtempSync(path.join(os.tmpdir(), "lg-mms-"));
  const st5 = Store.create({ root: sroot });
  const mapW = MM.fromTree(MM.parseOutline("- 解法\n  - 移项", "方程"), { title: "网站那边做的" });
  fs.mkdirSync(path.join(sroot, mapW.id)); fs.writeFileSync(path.join(sroot, mapW.id, "map.json"), JSON.stringify(mapW));   // 像网站存的一样
  assert.deepEqual(st5.list().map((m) => [m.title, m.nodeCount]), [["网站那边做的", 3]], "网站存的导图看得到");
  const gotW = st5.get(mapW.id); gotW.nodes[1].text = "解一元一次方程"; st5.save(gotW);
  assert.equal(MM.toOutline(JSON.parse(fs.readFileSync(path.join(sroot, mapW.id, "map.json"), "utf8"))), "- 方程\n  - 解一元一次方程\n    - 移项", "这边改了，网站那边照样读");
  const fA = st5.addFolder("初二数学"), fB = st5.addFolder("第一单元", fA.id);
  assert.throws(() => st5.addFolder("初二数学"), /同名/); assert.throws(() => st5.addFolder("a/b"), /不能有/);
  assert.throws(() => st5.moveFolder(fA.id, fB.id), /自己里面/);
  st5.place(mapW.id, fB.id);
  const libJ5 = JSON.parse(fs.readFileSync(path.join(sroot, ".library.json"), "utf8"));
  assert.ok(libJ5.version === 1 && libJ5.placements[mapW.id] === fB.id && libJ5.folders.length === 2, "文件夹存成网站那边的 .library.json");
  st5.removeFolder(fB.id); assert.ok(!st5.folders().placements[mapW.id], "删文件夹不删导图");
  const md5 = st5.addMedia(mapW.id, "图.png", Buffer.from([137, 80, 78, 71, 1, 2, 3]));
  assert.ok(fs.existsSync(st5.mediaPath(mapW.id, md5.name))); assert.throws(() => st5.mediaPath(mapW.id, "../x.png"), /没有这个文件/); assert.throws(() => st5.addMedia(mapW.id, "a.exe", Buffer.from([1])), /只能放/);
  const dup = st5.duplicate(mapW.id); assert.ok(fs.existsSync(path.join(sroot, dup.id, md5.name)) && st5.get(dup.id).title.endsWith("（副本）"), "复制一份连图片一起");
  st5.place(mapW.id, fA.id);
  const tr = st5.remove(mapW.id); assert.ok(!st5.list().some((m) => m.id === mapW.id) && st5.trashList().length === 1);
  st5.restore(tr.key); assert.ok(st5.list().some((m) => m.id === mapW.id) && st5.folders().placements[mapW.id] === fA.id, "从回收站找回来，回到原来的文件夹");
  const tr2 = st5.remove(dup.id); st5.purge(tr2.key); assert.equal(st5.trashList().length, 0);
  assert.throws(() => st5.get("../etc"), /编号不对/);
  ok("导图库：读得到网站存的导图、这边改了那边照样读；文件夹（.library.json，不能套自己、删了不删导图）；图片放在导图文件夹里；复制、回收站找回来回到原文件夹");

  // ---------- 6. 浏览器里：捞小智自己的导图编辑器 ----------
  let chromium = null; try { ({ chromium } = require("playwright")); } catch (e) {}
  const CHROME = ["/usr/bin/google-chrome", "/usr/bin/chromium", process.env.CHROME_PATH].find((f) => f && fs.existsSync(f));
  if (!chromium || !CHROME) { console.log("（没有 playwright / Chrome，跳过浏览器里的检查）"); console.log("思维导图：全部通过"); return; }
  const RR = path.join(R, "app", "renderer");
  const idx = fs.readFileSync(path.join(RR, "index.html"), "utf8"), ia = idx.indexOf('<section class="page" id="p-mindmap">');
  const sec = idx.slice(ia, idx.indexOf("</section>", ia) + 10).replace('class="page"', 'class="page on"');
  const pageHtml = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/vendor/katex/katex.min.css"><link rel="stylesheet" href="/style.css"><style>html,body{margin:0;height:100%}main{height:100vh;display:flex;flex-direction:column}</style></head><body class="clean"><main>${sec}</main>
<script>window.lg = { on: (e, f) => { window.__on = f; }, call: (...a) => window.__node(JSON.stringify(a)).then((s) => { const r = JSON.parse(s); if (r.err) throw new Error(r.err); return r.ok; }) };</script>
<script src="/vendor/katex/katex.min.js"></script><script src="/mmview.js"></script><script src="/mm-core.js"></script><script src="/mm-page.js"></script></body></html>`;
  const droot = fs.mkdtempSync(path.join(os.tmpdir(), "lg-mmd-")), dstore = Store.create({ root: droot });
  const dlib = { list: async () => ({ maps: dstore.list() }), get: async (id) => dstore.get(id), save: async (m) => { dstore.save(m); return {}; } };
  const desk6 = Desk.create({ MM, lib: () => dlib, ask: async () => "一元一次方程\n- 解法\n  - 移项要变号\n- 检验" });
  const calls = [], pushed = [];
  const node = async (s2) => {
    const a2 = JSON.parse(s2); calls.push(a2[0] === "cls" ? "cls." + a2[1] : a2[0] === "showMm" ? "mm." + a2[1] : a2[0]);
    try {
      let r = null;
      if (a2[0] === "showMm") r = await dstore[a2[1]](...a2.slice(2));
      else if (a2[0] === "showMapLiveMap") r = await desk6.liveMap(a2[1]);
      else if (a2[0] === "showMapTree") r = await desk6.tree(a2[1]);
      else if (a2[0] === "cls" && a2[1] === "mapPush") { pushed.push(a2[2]); r = { map: { show: false } }; }
      else if (a2[0] === "cls" && a2[1] === "mapShow") r = { map: { show: !!a2[2] } };
      else if (a2[0] === "cls" && a2[1] === "state") r = { dict: { on: true }, dm: { dict: { lines: [{ n: 1, text: "开场白" }] } } };
      return JSON.stringify({ ok: r === undefined ? null : r });
    } catch (e) { return JSON.stringify({ err: e.message }); }
  };
  const srv6 = http.createServer((q, s2) => { if (q.url === "/") { s2.setHeader("content-type", "text/html; charset=utf-8"); return s2.end(pageHtml); } const f = path.join(RR, decodeURIComponent(q.url.split("?")[0])); if (!f.startsWith(RR) || !fs.existsSync(f)) { s2.statusCode = 404; return s2.end(); } s2.setHeader("content-type", f.endsWith(".css") ? "text/css" : f.endsWith(".html") ? "text/html; charset=utf-8" : f.endsWith(".woff2") ? "font/woff2" : "text/javascript"); fs.createReadStream(f).pipe(s2); });
  await new Promise((x) => srv6.listen(0, "127.0.0.1", x));
  const B = `http://127.0.0.1:${srv6.address().port}`;
  const br = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  try {
    const pg = await br.newPage({ viewport: { width: 1360, height: 860 } });
    const errs = []; pg.on("pageerror", (e) => errs.push(e.message));
    await pg.exposeFunction("__node", node);
    await pg.goto(B + "/");
    await pg.evaluate(() => window.dispatchEvent(new CustomEvent("lg-page", { detail: "mindmap" })));
    await pg.waitForSelector("#mmEmpty:not([hidden])");
    const doc = () => pg.evaluate(() => { const m = window.__mmpage.ed.map(); return { nodes: m.nodes.map((n) => n.text), edges: m.edges.map((e) => [e.kind, e.from.node, e.to.node]), ids: m.nodes.map((n) => n.id), pos: m.pos, fold: m.fold, layout: m.layout }; });
    // 新建：直接给中心起名 → Tab 下一级 → Enter 同级
    await pg.click("#mmNew2");
    await pg.waitForSelector(".mm-editbox:not([hidden])");
    await pg.keyboard.type("一元一次方程"); await pg.keyboard.press("Enter");
    await pg.keyboard.press("Tab"); await pg.keyboard.type("解法"); await pg.keyboard.press("Enter");
    await pg.keyboard.press("Enter"); await pg.keyboard.type("检验 $x=3$"); await pg.keyboard.press("Enter");
    await pg.keyboard.press("ArrowUp"); await pg.keyboard.press("Tab"); await pg.keyboard.type("移项要**变号**"); await pg.keyboard.press("Enter");
    let d6 = await doc();
    assert.deepEqual(d6.nodes, ["一元一次方程", "解法", "检验 $x=3$", "移项要**变号**"], JSON.stringify(d6.nodes));
    const [r0, n1, n2, n3] = d6.ids;
    assert.deepEqual(d6.edges.map((e) => e.join()), [["hierarchy", r0, n1], ["hierarchy", r0, n2], ["hierarchy", n1, n3]].map((e) => e.join()), "上下级连对了");
    assert.ok(await pg.$(".mm-node .katex") && await pg.$(".mm-node b"), "公式用 KaTeX 画、Markdown 加粗");
    // 自动存进本机导图文件夹
    const id6 = await pg.evaluate(() => window.__mmpage.cur().id);
    await pg.waitForFunction(() => /已存/.test(document.getElementById("mmSt").textContent), null, { timeout: 5000 });
    assert.equal(MM.toOutline(dstore.get(id6)), "- 一元一次方程\n  - 解法\n    - 移项要**变号**\n  - 检验 $x=3$", "自动存了，格式和网站一样（网站、课程表电脑版能打开）");
    // 自动整理（左右分布）：一级分支在中心两边
    await pg.click("#mmOrganize"); d6 = await doc();
    assert.ok(d6.pos[n1].x > d6.pos[r0].x && d6.pos[n2].x < d6.pos[r0].x, "左右分布：两个一级分支一边一个");
    await pg.selectOption("#mmLayout", "down"); d6 = await doc();
    assert.ok(d6.layout === "down" && d6.pos[n1].y > d6.pos[r0].y && d6.pos[n2].y > d6.pos[r0].y && d6.pos[n3].y > d6.pos[n1].y, "向下：一层一层往下");
    await pg.keyboard.press("Control+z"); assert.equal((await doc()).layout, "mind", "撤销");
    await pg.keyboard.press("Control+y"); assert.equal((await doc()).layout, "down", "重做");
    // 收起
    await pg.evaluate((id) => window.__mmpage.ed.select([id]), n1); await pg.focus("#mmCanvas .mm-stage, #mmCanvas");
    await pg.keyboard.press(" ");
    assert.ok((await doc()).fold[n1] && !(await pg.$(`.mm-node[data-id="${n3}"]`)), "空格收起，下面的藏起来");
    await pg.keyboard.press(" ");
    // 逻辑连线
    await pg.evaluate((id) => window.__mmpage.ed.select([id]), n3);
    await pg.click("#mmLinkBtn"); await pg.click(`.mm-node[data-id="${n2}"]`);
    assert.ok((await doc()).edges.some((e) => e[0] === "relation" && e[1] === n3 && e[2] === n2), "逻辑连线");
    // 拖节点：下面的一起走
    const before = await doc(); const box = await (await pg.$(`.mm-node[data-id="${n1}"]`)).boundingBox();
    await pg.mouse.move(box.x + 20, box.y + 10); await pg.mouse.down(); await pg.mouse.move(box.x + 120, box.y + 70, { steps: 5 }); await pg.mouse.up();
    const after = await doc();
    assert.ok(after.pos[n1].x - before.pos[n1].x > 50 && Math.abs((after.pos[n3].x - before.pos[n3].x) - (after.pos[n1].x - before.pos[n1].x)) < 1, "拖节点，下面的一起走");
    // 删掉 → 撤销
    await pg.evaluate((id) => window.__mmpage.ed.select([id]), n1); await pg.keyboard.press("Delete");
    assert.deepEqual((await doc()).nodes, ["一元一次方程", "检验 $x=3$"], "删一个连下面的一起删");
    await pg.keyboard.press("Control+z"); assert.equal((await doc()).nodes.length, 4);
    // 右键菜单：颜色、标记
    await pg.click(`.mm-node[data-id="${n2}"]`, { button: "right" }); await pg.click('.mm-menu button[data-a="mark"]');
    await pg.click('.mmk-m[data-m="star"]');
    assert.ok(await pg.$(`.mm-node[data-id="${n2}"] .mm-mark`), "标记");
    await pg.keyboard.press("Escape");
    ok("编辑器：新建就给中心起名、Tab 下一级、Enter 同级、方向键；Markdown 和公式；自动存（网站格式）；左右分布 / 向下；撤销重做；空格收起；逻辑连线；拖节点连下面一起走；删除连下面；右键标记");

    // 导图库：文件夹、回收站
    const fo = dstore.addFolder("初二数学"); dstore.place(id6, fo.id);
    await pg.evaluate(() => window.__mmpage.refreshLib());
    await pg.waitForSelector(`.mml-folder[data-fid="${fo.id}"]`);
    await pg.click(`[data-toggle="${fo.id}"]`); await pg.waitForSelector(`.mml-folder .mml-map[data-id="${id6}"]`);
    await pg.hover(`.mml-map[data-id="${id6}"]`); await pg.click(`[data-more="${id6}"]`); await pg.click('#mmPop button[data-a="del"]');
    await pg.waitForFunction((id) => !document.querySelector(`.mml-map[data-id="${id}"]`), id6);
    assert.ok(await pg.isVisible("#mmEmpty"), "删了开着的那张：回到导图库首页");
    await pg.click("#mmTrash"); await pg.waitForSelector(".mmt-row"); await pg.click('.mmt-row [data-r="restore"]');
    await pg.waitForFunction(() => !document.querySelector(".mmt-row")); await pg.keyboard.press("Escape");
    assert.ok(dstore.list().some((m) => m.id === id6) && dstore.folders().placements[id6] === fo.id);
    await pg.waitForSelector(`.mml-map[data-id="${id6}"]`); await pg.click(`.mml-map[data-id="${id6}"]`);
    await pg.waitForFunction(() => window.__mmpage.cur() && window.__mmpage.ed.map().nodes.length === 4);
    ok("导图库：文件夹里的导图、⋯ 菜单删进回收站、从回收站找回来（回到原文件夹）、再打开");

    // 投到投影上
    await pg.click("#mmShow"); await pg.waitForFunction(() => /收起/.test(document.getElementById("mmShow").textContent));
    assert.equal(pushed.at(-1).text, "一元一次方程", "投上去的是开着的这张");
    await pg.click("#mmShow");
    // 跟着听写实时画
    await pg.check("#mmLive");
    await pg.waitForFunction(() => window.__mmpage.live.id, null, { timeout: 8000 });
    const liveId = await pg.evaluate(() => window.__mmpage.live.id);
    await pg.evaluate(() => window.__on({ dm: { dict: { lines: [{ n: 1, text: "开场白" }, { n: 2, text: "今天讲一元一次方程" }, { n: 3, text: "移项要变号" }, { n: 4, text: "最后检验" }] } } }));
    await pg.waitForFunction(() => window.__mmpage.ed.map().nodes.length === 4, null, { timeout: 8000 });
    assert.deepEqual((await doc()).nodes.sort(), ["一元一次方程", "移项要变号", "检验", "解法"].sort());
    assert.equal(calls.filter((c) => c === "showMapLiveMap").length, 1, "开场白不算，3 句一起整理一次");
    await pg.waitForFunction(() => !window.__mmpage.ed.dirty(), null, { timeout: 5000 });
    const onDisk = dstore.get(liveId); assert.equal(onDisk.nodes.length, 4); assert.match(onDisk.title, /^上课导图 \d+月\d+日 · 一元一次方程$/);
    assert.equal(pushed.at(-1).text, "一元一次方程", "长好的送去学生那边");
    assert.ok((await pg.$$(".mm-node.fresh")).length === 3, "新长的闪一下");
    assert.deepEqual(errs, [], errs.join(" | "));
    await pg.screenshot({ path: path.join(os.tmpdir(), "lg-mm-native.png") });
    ok("跟着听写实时画：开一张「上课导图」，攒 3 句整理一次，长在编辑器里（新长的闪一下、排好版）、存到本机、送给学生；投影");

    // 投影上整屏
    const ovp = await br.newPage({ viewport: { width: 1280, height: 720 } });
    await ovp.addInitScript(`window.cls = { send() {}, on: (f) => { window.__fn = f; } };`);
    const ovs = http.createServer((q, s2) => { const f = path.join(R, "app", "renderer", q.url.split("?")[0]); if (!fs.existsSync(f)) { s2.statusCode = 404; return s2.end(); } s2.setHeader("content-type", f.endsWith(".html") ? "text/html; charset=utf-8" : "text/javascript"); fs.createReadStream(f).pipe(s2); });
    await new Promise((x) => ovs.listen(0, "127.0.0.1", x));
    await ovp.goto(`http://127.0.0.1:${ovs.address().port}/overlay.html`);
    await ovp.evaluate((t) => window.__fn({ t: "map", show: true, tree: t }), pushed.at(-1));
    const vb = await ovp.evaluate(() => ({ n: document.querySelectorAll("#map .mm-n").length, w: document.querySelector("#map svg").getBoundingClientRect().width }));
    assert.ok(vb.n === 4 && vb.w > 900, JSON.stringify(vb));
    ovs.close();
    ok("投影上：导图整屏画出来");

    // 学生手机：「导图」
    const rr = Room.create({ page: () => fs.readFileSync(path.join(R, "shared", "class-student.html"), "utf8"), feedWaitMs: 1500 });
    const WS = await new Promise((okk) => { const srv = http.createServer((q, s2) => rr.handle(q, s2, new URL(q.url, "http://x"), q.socket.remoteAddress)); srv.listen(0, "127.0.0.1", () => okk({ srv, base: `http://127.0.0.1:${srv.address().port}` })); });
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
    await D.stop(); WS.srv.close();
    ok("学生手机：「听写」里有「导图」，老师那边一长就跟着变");
  } finally { await br.close(); srv6.close(); }
  console.log("思维导图：全部通过");
})().catch((e) => { console.error(e); process.exit(1); });
