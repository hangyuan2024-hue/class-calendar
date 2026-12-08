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
const AiMod = require("../app/mmai");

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

  // 捞小智接上了
  for (const f of ["app/renderer/index.html"]) {
    const h = fs.readFileSync(path.join(R, f), "utf8");
    assert.match(h, /mmview\.js[\s\S]*mm-core\.js[\s\S]*mm-page\.js/); assert.ok(!/mapdesk\.js|mmframe\.js|<iframe[^>]*mmFrame|lgmm:/.test(h), f + "：不嵌网页了");
    for (const id of ["p-mindmap", "mmCanvas", "mmList", "mmLive", "mmShow", "mmNew", "mmTrash", "mdCardGo"]) assert.ok(h.includes(`id="${id}"`), f + " 少了 #" + id);
    assert.ok(/data-go="mindmap"/.test(h));
  }
  for (const f of ["app/main.js"]) { const s2 = fs.readFileSync(path.join(R, f), "utf8"); assert.ok(!/lgmm|mmhost/.test(s2), f + " 不再开导图网页的协议"); }
  for (const f of ["app/service.js"]) { const s2 = fs.readFileSync(path.join(R, f), "utf8"); for (const k of ["showMm", "showMmAi", "showMapLiveMap", "showMapTree"]) assert.ok(s2.includes(k + ":"), f + " 少了 " + k); }
  const packed = (f) => JSON.parse(fs.readFileSync(path.join(R, "package.json"), "utf8")).build.files.includes(f.split("/")[0] + "/**"); for (const f of ["app/mapdesk.js", "app/mmai.js", "app/mmstore.js", "app/renderer/mmview.js", "app/renderer/mm-core.js", "app/renderer/mm-page.js"]) assert.ok(fs.existsSync(path.join(R, f)) && packed(f), "打包少了 " + f);
  assert.ok(!fs.existsSync(path.join(R, "app", "mmhost.js")) && (() => { const pj = fs.readFileSync(path.join(R, "scripts", "prepare.js"), "utf8"); return !/walk\(""\)|cpSync\([^\n]*"js"\)|path\.join\(R, "app", "mindmap"\)\)/.test(pj) && (pj.match(/cpSync\(/g) || []).every(() => true) && !/cpSync\(src, /.test(pj); })(), "不再把网站的导图拷进来（只拿 KaTeX、PDF.js 这两个第三方库）");
  ok("捞小智：思维导图是捞小智自己写的页面（不嵌网页、不拷网站代码）；后台接口都在；打包带上了");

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

  // ---------- 5b. 问捞小智的后台（app/mmai.js） ----------
  {
    const t = AiMod.parseTree("中心\n- [n2] 甲\n  - 新组\n    - [n3] 乙\n1. 丙\n# 丁");
    assert.equal(t.title, "中心"); assert.deepEqual(t.children.map((c) => [c.ref, c.text]), [["n2", "甲"], [null, "丙"], [null, "丁"]]);
    assert.equal(t.children[0].children[0].children[0].ref, "n3");
    assert.deepEqual(AiMod.jsonList('看这里 [{"id":"n1"}] 完'), [{ id: "n1" }]); assert.deepEqual(AiMod.jsonList("没有"), []);
    const mp = { title: "T", nodes: [{ id: "a", text: "根" }, { id: "b", text: "一" }, { id: "c", text: "二" }, { id: "d", text: "三" }], edges: [["a", "b"], ["a", "c"], ["c", "d"]].map(([f, t2]) => ({ from: { node: f }, to: { node: t2 }, kind: "hierarchy" })), pos: { b: { y: 0 }, c: { y: 10 } } };
    // 重排方案：编号换回真 id；编错的、重复的不要；漏太多就不给方案
    const bad = AiMod.create({ ask: async () => "建议：\n- 还行\n大纲：\n[n1] 根\n- [n4] 三\n  - [n2] 一\n  - [n4] 三又来\n  - [n77] 不存在\n    - 新标题" });
    let r = await bad.run("review", { map: mp });
    assert.equal(r.text, "- 还行"); assert.equal(r.root, "a");
    assert.deepEqual(JSON.parse(JSON.stringify(r.plan)), [{ ref: "d", text: "", children: [{ ref: "b", text: "", children: [] }, { ref: null, text: "新标题", children: [] }] }]);
    assert.match(r.note, /1 个节点会留在原来的位置/);
    r = await AiMod.create({ ask: async () => "建议：\n- 乱\n大纲：\n[n1] 根\n- 别的" }).run("review", { map: mp });
    assert.ok(r.plan === null && /漏了太多/.test(r.note), "方案漏了一大半：不给方案");
    await assert.rejects(AiMod.create({ ask: async () => "" }).run("ask", { map: mp, question: "?" }), /没回答出来/);
    assert.equal(AiMod.bgText({ stage: "高中", subject: "物理" }), "学习者背景（讲法、深浅按这个来）：学段：高中；学科：物理。");
    ok("问捞小智的后台：大纲解析（编号、新标题、# 标题、1. 编号）、重排方案（编号换回、重复和编错的不要、漏太多不给）、学习背景");
  }

  // ---------- 6. 浏览器里：捞小智自己的导图编辑器 ----------
  let chromium = null; try { ({ chromium } = require("playwright")); } catch (e) {}
  const CHROME = ["/usr/bin/google-chrome", "/usr/bin/chromium", process.env.CHROME_PATH].find((f) => f && fs.existsSync(f));
  if (!chromium || !CHROME) { console.log("（没有 playwright / Chrome，跳过浏览器里的检查）"); console.log("思维导图：全部通过"); return; }
  const RR = path.join(R, "app", "renderer");
  const idx = fs.readFileSync(path.join(RR, "index.html"), "utf8"), ia = idx.indexOf('<section class="page" id="p-mindmap">');
  const sec = idx.slice(ia, idx.indexOf("</section>", ia) + 10).replace('class="page"', 'class="page on"');
  const pageHtml = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/vendor/katex/katex.min.css"><link rel="stylesheet" href="/style.css"><style>html,body{margin:0;height:100%}main{height:100vh;display:flex;flex-direction:column}</style></head><body class="clean"><main>${sec}</main>
<script>(() => { const b64 = (u) => { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
window.lg = { on: (e, f) => { window.__on = f; }, call: (...a) => window.__node(JSON.stringify(a, (k, v) => (v instanceof Uint8Array ? { __u8: b64(v) } : v))).then((s) => { const r = JSON.parse(s); if (r.err) throw new Error(r.err); return r.ok && r.ok.type === "Buffer" && Array.isArray(r.ok.data) ? new Uint8Array(r.ok.data) : r.ok; }) }; })();</script>
<script src="/vendor/katex/katex.min.js"></script><script src="/mmview.js"></script><script src="/mm-core.js"></script><script src="/mm-page.js"></script></body></html>`;
  const droot = fs.mkdtempSync(path.join(os.tmpdir(), "lg-mmd-")), dstore = Store.create({ root: droot });
  const dlib = { list: async () => ({ maps: dstore.list() }), get: async (id) => dstore.get(id), save: async (m) => { dstore.save(m); return {}; } };
  const desk6 = Desk.create({ MM, lib: () => dlib, ask: async () => "一元一次方程\n- 解法\n  - 移项要变号\n- 检验" });
  const calls = [], pushed = [];
  // 第 3 期：假的大脑，按系统提示词认是哪个活
  const aiAsked = [];
  const fakeAsk = async (ms) => {
    const sys = ms[0].content, u = ms[ms.length - 1].content; aiAsked.push(ms);
    if (sys.includes("结构检查员")) { const refs = [...u.matchAll(/\[(n\d+)\] ([^\n]*)/g)]; return "建议：\n- [n3] 和 [n2] 不是一个尺度，归到一组\n大纲：\n[n1] " + refs[0][2] + "\n" + "- 全部要点\n" + refs.slice(1).map((r) => "  - [" + r[1] + "] " + r[2]).join("\n") + "\n  - [n99] 编错的号"; }
    if (sys.includes("公式检查员")) { const r = u.match(/\[(n\d+)\] (.*\$x=3\$.*)/); return "好的：\n```json\n" + JSON.stringify(r ? [{ id: r[1], problem: "代回去 2x+1=7 应该是 x=3，写成 x=4 了", fix: "检验 $x=4$" }] : []) + "\n```"; }
    if (sys.includes("讲解导图")) { await new Promise((r) => setTimeout(r, 400)); return /第 1 页/.test(u) ? "- 一元一次方程\n  - 定义：只含一个未知数，次数是 1\n- 检验\n  - 把解代回原方程" : "- （无）"; }
    if (sys.includes("汇总成一张新的")) return "两张合起来\n- 方程\n  - 移项\n- 应用";
    if (sys.includes("长出下一级")) return "- 去括号\n- 去分母\n  - 两边乘最小公倍数";
    if (sys.includes("整理成思维导图大纲")) return "```\n二次函数\n- 图像\n  - 开口方向\n- 顶点式 $y=a(x-h)^2+k$\n```";
    if (sys.includes("总结用户给的")) return "这张导图讲一元一次方程。\n- 移项要变号\n- 最后要检验";
    return "移项就是把一项从等号一边搬到另一边。\n- 搬过去要**变号**\n- 例：$x+3=5$ 得 $x=2$";
  };
  const ai8 = AiMod.create({ ask: fakeAsk, get: async (id) => dstore.get(id) });
  const node = async (s2) => {
    const a2 = JSON.parse(s2, (k, v) => (v && typeof v === "object" && typeof v.__u8 === "string" ? Buffer.from(v.__u8, "base64") : v)); calls.push(a2[0] === "cls" ? "cls." + a2[1] : a2[0] === "showMm" ? "mm." + a2[1] : a2[0]);
    try {
      let r = null;
      if (a2[0] === "showMm" && a2[1] === "media") { const f = dstore.mediaPath(a2[2], a2[3]); r = { name: path.basename(f), b64: fs.readFileSync(f).toString("base64") }; }
      else if (a2[0] === "showMm" && a2[1] === "pdfAsset") r = fs.readFileSync(path.join(PDFJS, { cMapUrl: "cmaps", standardFontDataUrl: "standard_fonts", wasmUrl: "wasm" }[a2[2]], a2[3]));
      else if (a2[0] === "showMm" && a2[1] === "export") r = dstore.exportFile(path.join(droot, "导出"), a2[2], a2[3], a2[4]);
      else if (a2[0] === "showMm") r = await dstore[a2[1]](...a2.slice(2));
      else if (a2[0] === "showMmAi") r = await ai8.run(a2[1], a2[2]);
      else if (a2[0] === "showMapLiveMap") r = await desk6.liveMap(a2[1]);
      else if (a2[0] === "showMapTree") r = await desk6.tree(a2[1]);
      else if (a2[0] === "cls" && a2[1] === "mapPush") { pushed.push(a2[2]); r = { map: { show: false } }; }
      else if (a2[0] === "cls" && a2[1] === "mapShow") r = { map: { show: !!a2[2] } };
      else if (a2[0] === "cls" && a2[1] === "state") r = { dict: { on: true }, dm: { dict: { lines: [{ n: 1, text: "开场白" }] } } };
      return JSON.stringify({ ok: r === undefined ? null : r });
    } catch (e) { return JSON.stringify({ err: e.message }); }
  };
  const PDFJS = path.join(R, "..", "learn", "mindmap", "vendor", "pdfjs");
  const srv6 = http.createServer((q, s2) => { const u0 = decodeURIComponent(q.url.split("?")[0]);
    if (u0 === "/vendor/pdfjs/build/pdf.worker.lg.mjs") { s2.setHeader("content-type", "text/javascript"); return s2.end('import "../pdf-polyfill.js";\nimport "./pdf.worker.mjs";\n'); }
    if (u0 === "/vendor/pdfjs/pdf-polyfill.js") { s2.setHeader("content-type", "text/javascript"); return fs.createReadStream(path.join(R, "..", "learn", "mindmap", "js", "pdf-polyfill.js")).pipe(s2); }
    if (u0.startsWith("/vendor/pdfjs/build/")) { s2.setHeader("content-type", "text/javascript"); return fs.createReadStream(path.join(PDFJS, u0.slice(14))).pipe(s2); }
    if (q.url === "/") { s2.setHeader("content-type", "text/html; charset=utf-8"); return s2.end(pageHtml); } const f = path.join(RR, decodeURIComponent(q.url.split("?")[0])); if (!f.startsWith(RR) || !fs.existsSync(f)) { s2.statusCode = 404; return s2.end(); } s2.setHeader("content-type", f.endsWith(".css") ? "text/css" : f.endsWith(".html") ? "text/html; charset=utf-8" : f.endsWith(".woff2") ? "font/woff2" : "text/javascript"); fs.createReadStream(f).pipe(s2); });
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
    await pg.click("#mmStyleBtn"); await pg.selectOption("#mmLayout", "down"); await pg.keyboard.press("Escape"); d6 = await doc();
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

    // ---------- 7. 第 2 期：图片、PDF、分组、查找、复制粘贴、导出 ----------
    // 做一张两页的 PDF、一张图片
    const mk = await br.newPage();
    await mk.setContent('<html><body style="margin:0;font:40px sans-serif"><div style="height:100vh">第一页 一元一次方程</div><div style="page-break-before:always">第二页 检验</div></body></html>');
    const pdfBytes = await mk.pdf({ width: "600px", height: "800px" });
    await mk.setContent('<div style="width:300px;height:150px;background:linear-gradient(90deg,#228be6,#fab005)"></div>');
    const pngBytes = await mk.screenshot({ clip: { x: 8, y: 8, width: 300, height: 150 } }); await mk.close();
    await pg.evaluate(() => window.__mmpage.setLive(false));
    await pg.evaluate((id) => window.__mmpage.openMap(id), id6);
    await pg.waitForFunction((id) => window.__mmpage.cur().id === id && window.__mmpage.ed.map().nodes.length === 4, id6);
    const file = (b, name, type) => pg.evaluateHandle(([b, name, type]) => { const bin = atob(b), u = new Uint8Array(bin.length); for (let i = 0; i < u.length; i++) u[i] = bin.charCodeAt(i); return new File([u], name, { type }); }, [b.toString("base64"), name, type]);
    // 图片：选中「检验」再插 → 成了它的下一级，原图存进导图文件夹
    await pg.evaluate((id) => window.__mmpage.ed.select([id]), n2);
    const fImg = await file(pngBytes, "渐变.png", "image/png");
    await pg.evaluate((f) => window.__mmpage.addFiles([f]), fImg);
    await pg.waitForSelector('.mm-node img.mm-img[src^="blob:"]');
    let m7 = await pg.evaluate(() => window.__mmpage.ed.map());
    const imgNode = m7.nodes.find((n) => n.image), imgRec = m7.media.find((x) => x.id === imgNode.image);
    assert.ok(imgRec.width === 300 && imgRec.height === 150 && imgRec.mime === "image/png", JSON.stringify(imgRec));
    assert.ok(m7.edges.some((e) => e.from.node === n2 && e.to.node === imgNode.id), "图片挂在选中的节点下面");
    assert.ok(fs.existsSync(dstore.mediaPath(id6, imgRec.name)), "原图存进导图文件夹");
    const ib = await (await pg.$(`.mm-node[data-id="${imgNode.id}"]`)).boundingBox();
    assert.ok(Math.abs(ib.width / ib.height - 300 / 166) < 0.25, "图片节点按图片比例：" + JSON.stringify(ib));
    // 粘贴截图（剪贴板里是图片）
    await pg.evaluate(() => window.__mmpage.ed.select([]));
    await pg.focus("#mmCanvas");
    await pg.evaluate((f) => { const dt = new DataTransfer(); dt.items.add(new File([f], "", { type: "image/png" })); document.getElementById("mmCanvas").dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true })); }, fImg);
    await pg.waitForFunction(() => window.__mmpage.ed.map().nodes.filter((n) => n.image).length === 2);
    // PDF：节点上画第一页，翻到第二页记在 pdfViews
    await pg.evaluate((f) => window.__mmpage.addFiles([f]), await file(pdfBytes, "讲义.pdf", "application/pdf"));
    await pg.waitForFunction(() => /1 \/ 2/.test((document.querySelector(".mm-pdfpg") || {}).textContent || ""), null, { timeout: 15000 });
    const pdfId = await pg.evaluate(() => window.__mmpage.ed.map().nodes.find((n) => n.pdf).id);
    const ink = () => pg.evaluate(() => { const c = document.querySelector(".mm-pdf canvas"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let k = 0; for (let i = 0; i < d.length; i += 16) if (d[i] < 128) k++; return { w: c.width, k }; });
    const ink1 = await ink(); assert.ok(ink1.w > 400 && ink1.k > 50, "PDF 第一页画出来了（有字）：" + JSON.stringify(ink1));
    await pg.click('.mm-pdfbtn[data-pg="1"]');
    await pg.waitForFunction(() => /2 \/ 2/.test(document.querySelector(".mm-pdfpg").textContent), null, { timeout: 10000 });
    assert.equal((await pg.evaluate(() => window.__mmpage.ed.map().pdfViews))[pdfId].page, 2, "翻页记下来（网站格式 pdfViews）");
    await pg.click('.mm-pdfbtn[data-pg="1"]'); assert.equal((await pg.evaluate(() => window.__mmpage.ed.map().pdfViews))[pdfId].page, 2, "最后一页不能再往后");
    // 双击 PDF：大的看
    await pg.dblclick(`.mm-node[data-id="${pdfId}"] canvas`);
    await pg.waitForFunction(() => document.getElementById("mmPdfDlg").open && /2 \/ 2/.test(document.getElementById("mmPdfPg").textContent), null, { timeout: 10000 });
    await pg.click("#mmPdfPrev"); await pg.waitForFunction(() => /1 \/ 2/.test(document.getElementById("mmPdfPg").textContent));
    await pg.click("#mmPdfKeep");
    await pg.evaluate((id) => { const m = window.__mmpage.ed.map(); let k = 0; for (const n of m.nodes) if (n.image || n.pdf) m.pos[n.id] = { x: 1400 + 520 * k++, y: -200 }; window.__mmpage.ed.draw(); window.__mmpage.ed.fit(); }, pdfId);
    const cnt = await pg.evaluate(() => window.__mmpage.ed.map().nodes.length);
    await pg.dblclick(`.mm-node[data-id="${n2}"]`); await pg.waitForSelector(".mm-editbox:not([hidden])");
    assert.equal(await pg.inputValue(".mm-editbox"), "检验 $x=3$", "双击节点是改这个节点的字（不是在空白处加新节点）");
    await pg.keyboard.press("Escape"); assert.equal(await pg.evaluate(() => window.__mmpage.ed.map().nodes.length), cnt); assert.equal((await pg.evaluate(() => window.__mmpage.ed.map().pdfViews))[pdfId].page, 1, "节点停在这页");
    ok("图片、PDF：插进来存到导图文件夹，挂在选中的节点下；粘贴截图；PDF 节点画出那一页、翻页记住；双击看大的");

    // 分组：Ctrl+G 框起来；拖标题，框和里面的节点一起走；撤销
    await pg.evaluate(([a, b]) => window.__mmpage.ed.select([a, b]), [n1, n3]); await pg.focus("#mmCanvas");
    await pg.keyboard.press("Control+g");
    m7 = await pg.evaluate(() => window.__mmpage.ed.map()); assert.equal(m7.groups.length, 1);
    const g0 = { ...m7.groups[0] }, p1 = { ...m7.pos[n1] }, p3 = { ...m7.pos[n3] }, p2 = { ...m7.pos[n2] };
    const gl = await (await pg.$(".mm-glabel")).boundingBox();
    await pg.mouse.move(gl.x + 10, gl.y + 6); await pg.mouse.down(); await pg.mouse.move(gl.x + 90, gl.y + 66, { steps: 5 }); await pg.mouse.up();
    m7 = await pg.evaluate(() => window.__mmpage.ed.map());
    const gdx = m7.groups[0].x - g0.x;
    assert.ok(gdx > 40 && m7.pos[n1].x - p1.x === gdx && m7.pos[n3].x - p3.x === gdx && m7.pos[n2].x === p2.x, "框和框里的一起走，框外的不动");
    await pg.keyboard.press("Control+z"); m7 = await pg.evaluate(() => window.__mmpage.ed.map());
    assert.ok(m7.groups[0].x === g0.x && m7.pos[n1].x === p1.x, "撤销");
    ok("分组：Ctrl+G 框起来，拖标题连里面的节点一起走，能撤销");

    // 查找
    await pg.keyboard.press("Control+f"); await pg.keyboard.type("变号");
    assert.equal(await pg.textContent("#mmFindN"), "1 处");
    await pg.keyboard.press("Enter");
    assert.deepEqual(await pg.evaluate(() => window.__mmpage.ed.selected()), [n3]);
    assert.ok(await pg.$(`.mm-node.hit[data-id="${n3}"]`), "找到的亮出来");
    await pg.keyboard.press("Escape"); assert.ok(!(await pg.$(".mm-node.hit")));
    // 复制、粘贴：「解法」连下面复制，贴到「检验」下面
    await pg.evaluate((id) => window.__mmpage.ed.select([id]), n1); await pg.focus("#mmCanvas");
    await pg.keyboard.press("Control+c");
    await pg.evaluate((id) => window.__mmpage.ed.select([id]), n2);
    await pg.evaluate(() => document.getElementById("mmCanvas").dispatchEvent(new ClipboardEvent("paste", { clipboardData: new DataTransfer(), bubbles: true, cancelable: true })));
    m7 = await pg.evaluate(() => window.__mmpage.ed.map());
    let out7 = MM.toOutline(m7);
    assert.ok(/ {4}- 解法\n {6}- 移项要\*\*变号\*\*/.test(out7), "贴到「检验」下面，连下一级：\n" + out7);
    // 别处复制来的文字：按缩进长成一串
    await pg.evaluate((id) => window.__mmpage.ed.select([id]), r0);
    await pg.evaluate(() => { const dt = new DataTransfer(); dt.setData("text/plain", "应用题\n  - 行程问题\n  - 工程问题\n易错点"); document.getElementById("mmCanvas").dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true })); });
    out7 = MM.toOutline(await pg.evaluate(() => window.__mmpage.ed.map()));
    assert.ok(/\n {2}- 应用题\n {4}- 行程问题\n {4}- 工程问题\n/.test(out7) && /\n {2}- 易错点/.test(out7), out7);
    // 字号
    await pg.click(`.mm-node[data-id="${n2}"]`, { button: "right" }); await pg.click('.mm-menu button[data-a="big"]');
    assert.equal((await pg.evaluate((id) => window.__mmpage.ed.map().nodes.find((n) => n.id === id), n2)).fontSize, 17, "一级节点 15 号 → 17 号");
    ok("查找（亮出来、Enter 跳过去）、复制粘贴（连下一级）、贴文字按缩进长、字大一点");

    // 导出
    const ePng = await pg.evaluate(() => window.__mmpage.exportAs("png")), eMd = await pg.evaluate(() => window.__mmpage.exportAs("md"));
    const png = fs.readFileSync(ePng.file);
    assert.ok(png.slice(1, 4).toString() === "PNG" && png.readUInt32BE(16) > 800, "导出图片");
    const md7 = fs.readFileSync(eMd.file, "utf8");
    assert.ok(md7.startsWith("# 一元一次方程\n\n- 一元一次方程\n  - ") && md7.includes("\n  - 解法\n") && md7.includes("    - 行程问题"), md7);
    assert.ok(/\.md$/.test(eMd.file) && path.basename(eMd.file).startsWith("一元一次方程"));
    // 用到的文件：删掉图片节点以后，能把没人用的图片删掉
    await pg.evaluate(() => { const m = window.__mmpage.ed.map(); window.__mmpage.ed.select(m.nodes.filter((n) => n.image).map((n) => n.id)); window.__mmpage.ed.remove(); });
    await pg.evaluate(() => window.__mmpage.mediaPanel());
    await pg.waitForSelector("#mmMediaList [data-del]");
    const delName = await pg.evaluate(() => { const b = document.querySelector("#mmMediaList [data-del]"); return window.__mmpage.ed.map().media.find((x) => x.id === b.dataset.del).name; });
    await pg.click("#mmMediaList [data-del]");
    await pg.waitForFunction((n) => !window.__mmpage.ed.map().media.some((x) => x.name === n), delName);
    assert.ok(!fs.existsSync(path.join(dstore.root, "maps", id6, delName)), "没人用的图片删掉了");
    await pg.keyboard.press("Escape");
    await pg.evaluate(() => window.__mmpage.save(true));
    const disk7 = dstore.get(id6);
    assert.ok(disk7.groups.length === 1 && disk7.pdfViews[pdfId].page === 1 && disk7.nodes.some((n) => n.pdf) && disk7.media.some((x) => x.mime === "application/pdf"), "存的是网站格式（groups、media、pdfViews）");
    assert.deepEqual(errs, [], errs.join(" | "));
    await pg.screenshot({ path: path.join(os.tmpdir(), "lg-mm-phase2.png") });
    ok("导出图片、Markdown（放「文档/捞小智导图」）；用到的文件里删掉没人用的；存的格式和网站一样");

    // ---------- 8. 第 3 期：问捞小智 ----------
    await pg.evaluate(() => localStorage.setItem("lg-mm-bg", JSON.stringify({ stage: "初中", subject: "数学", goal: "讲得通俗" })));
    await pg.click("#mmAiBtn"); await pg.waitForSelector("#mmAi:not([hidden])");
    assert.match(await pg.textContent("#mmAiBg"), /初中 · 数学/);
    // 连着问：选中「解法」再问；第二问带上前面的对话
    await pg.evaluate((id) => window.__mmpage.ed.select([id]), n1);
    assert.match(await pg.textContent("#mmAiCtx"), /选中的「解法」/);
    await pg.fill("#mmAiIn", "移项是什么意思？"); await pg.press("#mmAiIn", "Enter");
    await pg.waitForSelector(".mai-a .mai-acts");
    let q = aiAsked.at(-1);
    assert.ok(q[0].content.includes("学段：初中") && q[0].content.includes("讲得通俗"), "带上学习背景");
    assert.ok(/现在选中的节点：\n【解法】[\s\S]*下一级：移项要\*\*变号\*\*/.test(q.at(-1).content) && q.at(-1).content.includes("- 一元一次方程"), "带上整张大纲和选中的节点（连上下级）");
    assert.ok(await pg.$(".mai-a b") && await pg.$(".mai-a .katex"), "回答里 Markdown、公式画出来");
    await pg.fill("#mmAiIn", "举个例子"); await pg.press("#mmAiIn", "Enter");
    await pg.waitForFunction(() => document.querySelectorAll(".mai-a .mai-acts").length === 2);
    q = aiAsked.at(-1); assert.deepEqual(q.slice(1, -1).map((m) => m.role), ["user", "assistant"], "连着问：前面一轮也带上");
    // 回答「加到导图」：列表那几条长在选中的节点下面
    let n8 = (await doc()).nodes.length;
    await pg.click('.mai-a:last-of-type [data-act="tree"]');
    m7 = await pg.evaluate(() => window.__mmpage.ed.map());
    assert.equal(m7.nodes.length, n8 + 2); assert.ok(MM.toOutline(m7).includes("- 解法\n") && /- 搬过去要\*\*变号\*\*/.test(MM.toOutline(m7)));
    await pg.click('.mai-a:last-of-type [data-act="note"]');
    assert.match((await pg.evaluate((id) => window.__mmpage.ed.map().nodes.find((n) => n.id === id).note, n1)), /移项就是/, "放进备注");
    // 对话按导图记着（关了再开还在）
    await pg.click("#mmAiX"); await pg.click("#mmAiBtn"); assert.equal((await pg.$$(".mai-u")).length, 2);
    ok("问捞小智：带学习背景、整张大纲、选中的节点和前几轮对话；回答画 Markdown 和公式；加到导图、放进备注；对话记着");

    // 展开选中节点
    await pg.evaluate((id) => window.__mmpage.ed.select([id]), n2);
    await pg.click('[data-ai="expand"]'); await pg.waitForFunction(() => /长出了 2 个/.test(document.getElementById("mmAiLog").textContent));
    assert.ok(/- 检验 \$x=3\$\n(.*\n)*? {4}- 去括号\n {4}- 去分母\n {6}- 两边乘最小公倍数/.test(MM.toOutline(await pg.evaluate(() => window.__mmpage.ed.map()))));
    // 总结
    await pg.evaluate(() => window.__mmpage.ed.select([]));
    await pg.click('[data-ai="summary"]'); await pg.waitForFunction(() => /这张导图讲一元一次方程/.test(document.getElementById("mmAiLog").textContent));
    // 检查结构 → 按方案重排：原来的节点都在（字、备注不变），挂到新的分组下；能撤销
    const before8 = await pg.evaluate(() => window.__mmpage.ed.map());
    await pg.click('[data-ai="review"]'); await pg.waitForSelector('[data-act="plan"]');
    assert.match(await pg.textContent("#mmAiLog"), /不是一个尺度/);
    await pg.click('[data-act="plan"]');
    const after8 = await pg.evaluate(() => window.__mmpage.ed.map()), ix8 = await pg.evaluate(() => { const i = window.__mmpage.ed.index(); return { parent: Object.fromEntries(i.parent), roots: i.roots }; });
    const head = after8.nodes.find((n) => n.text === "全部要点");
    assert.ok(head && ix8.parent[head.id] === r0, "加了分组标题，挂在中心下面");
    for (const n of before8.nodes) { const n2x = after8.nodes.find((x) => x.id === n.id); assert.ok(n2x && n2x.text === n.text && n2x.note === n.note, "原来的节点、字、备注都在：" + n.text); }
    assert.equal(ix8.parent[n1], head.id, "一级节点挪到分组下面");
    assert.ok(!(await pg.$('[data-act="plan"]')), "重排过的方案按钮没了");
    await pg.keyboard.press("Control+z"); await pg.focus("#mmCanvas"); await pg.keyboard.press("Control+z");
    assert.ok(!(await pg.evaluate(() => window.__mmpage.ed.map().nodes.some((n) => n.text === "全部要点"))), "撤销");
    ok("展开选中节点（长在下面）、总结、检查结构（建议 + 重排：只挪节点、加分组标题，字和备注不动，能撤销）");

    // 检查公式：KaTeX 写法错（这边查）+ 数学错（大模型查），改成这样
    await pg.evaluate((id) => window.__mmpage.ed.update([id], (n) => { n.text = "分数 $\\frac{1}{$"; }), n3);
    await pg.click('[data-ai="math"]'); await pg.waitForSelector(".mai-fix");
    const fx = await pg.$$eval(".mai-fix", (x) => x.map((e) => e.textContent));
    assert.ok(fx.some((t) => /分数[\s\S]*公式写法有错/.test(t)) && fx.some((t) => /x=4 了/.test(t)), fx.join(" | "));
    await pg.click('.mai-fix [data-act="fix"]');
    assert.equal(await pg.evaluate((id) => window.__mmpage.ed.map().nodes.find((n) => n.id === id).text, n2), "检验 $x=4$", "改成这样");
    assert.ok(/已改/.test(await pg.textContent("#mmAiLog")));
    // 文字生成导图：新建一张
    await pg.click('[data-ai="generate"]'); await pg.fill("#mmGenIn", "二次函数 y=ax²+bx+c，图像是抛物线，a>0 开口向上……");
    await pg.click('#mmGenDlg button[value="ok"]');
    await pg.waitForFunction(() => /新建了导图「二次函数」/.test(document.getElementById("mmAiLog").textContent), null, { timeout: 8000 });
    const gid = await pg.evaluate(() => window.__mmpage.cur().id);
    assert.ok(gid !== id6);
    await pg.waitForFunction(() => !window.__mmpage.ed.dirty());
    { const o8 = MM.toOutline(dstore.get(gid)); assert.ok(o8.startsWith("- 二次函数\n") && o8.includes("\n  - 图像\n    - 开口方向") && o8.includes("\n  - 顶点式 $y=a(x-h)^2+k$") && o8.split("\n").length === 4, "生成的导图存好了：\n" + o8); }
    assert.ok(await pg.$(".mm-node .katex"));
    // 多张汇总
    await pg.click('[data-ai="multi"]'); await pg.check(`#mmMultiList input[value="${id6}"]`);
    await pg.click('#mmMultiDlg button[value="ok"]');
    await pg.waitForFunction(() => /汇总成了新导图「汇总：两张合起来」/.test(document.getElementById("mmAiLog").textContent), null, { timeout: 8000 });
    q = aiAsked.at(-1)[1].content; assert.ok(q.includes("导图「一元一次方程」") && q.includes("导图「二次函数」") && q.includes("- 顶点式"), "两张导图的大纲都送去了");
    assert.ok(MM.toOutline(await pg.evaluate(() => window.__mmpage.ed.map())).includes("    - 移项"));
    assert.deepEqual(errs, [], errs.join(" | "));
    await pg.screenshot({ path: path.join(os.tmpdir(), "lg-mm-phase3.png") });
    ok("检查公式（写法错、数学错，一键改）；文字生成新导图（存好、公式画出来）；多张汇总成新导图");

    // ---------- 9. 窗口窄、拖线、「加到导图」放的位置 ----------
    await pg.setViewportSize({ width: 900, height: 700 });
    await pg.waitForFunction(() => !document.getElementById("mmMore").hidden);
    const bar9 = await pg.evaluate(() => { const b = document.querySelector("#p-mindmap .mmp-bar"); return { sw: b.scrollWidth, cw: b.clientWidth, ov: [...b.querySelectorAll(".mmp-ov")].map((x) => x.id || x.className) }; });
    assert.ok(bar9.sw <= bar9.cw + 1 && bar9.ov.includes("mmLinkBtn"), "窄窗口：顶栏不溢出，放不下的收进「⋯」：" + JSON.stringify(bar9));
    assert.ok(await pg.isVisible("#mmAiBtn") && await pg.isVisible("#mmUndo"), "问捞小智、撤销一直在");
    await pg.click("#mmMore"); assert.ok(await pg.$('#mmPop button[data-a="mmLinkBtn"]'), "「⋯」里有收起来的");
    await pg.click('#mmPop button[data-a="mmFit"]').catch(() => pg.keyboard.press("Escape"));
    await pg.click("#mmLibHide"); await pg.waitForFunction(() => document.querySelector("#p-mindmap .mmp").classList.contains("lib-hidden"));
    await pg.waitForTimeout(200);
    const freed = await pg.evaluate(() => document.querySelectorAll("#p-mindmap .mmp-bar .mmp-ov").length);
    assert.ok(freed < bar9.ov.length, "收起导图库，顶栏宽了，收起来的变少");
    await pg.click("#mmLibShow");
    await pg.setViewportSize({ width: 1360, height: 860 }); await pg.waitForFunction(() => document.getElementById("mmMore").hidden);
    ok("窗口窄：顶栏放不下的收进「⋯」（不再被切掉），布局 / 连线 / 配色收在「样式」里；导图库能收起来让出地方");

    // 拖线：从节点边上的小圆点拖到另一个节点 → 逻辑连线；拖到空白处 → 长出新节点，直接打字
    await pg.evaluate((id) => window.__mmpage.openMap(id), id6);
    await pg.waitForFunction((id) => window.__mmpage.cur().id === id, id6);
    await pg.evaluate(() => window.__mmpage.ed.fit());
    const rel0 = (await pg.evaluate(() => window.__mmpage.ed.map().edges.filter((e) => e.kind === "relation").length));
    await pg.hover(`.mm-node[data-id="${n2}"]`);
    let h9 = await (await pg.$(`.mm-node[data-id="${n2}"] .mm-lh[data-side="n"]`)).boundingBox(), t9 = await (await pg.$(`.mm-node[data-id="${n3}"]`)).boundingBox();
    await pg.mouse.move(h9.x + 6, h9.y + 6); await pg.mouse.down(); await pg.mouse.move(t9.x + t9.width / 2, t9.y + t9.height / 2, { steps: 8 });
    assert.ok(await pg.$(`.mm-node.drop[data-id="${n3}"]`) && await pg.$(".mm-tmp"), "拖的时候：虚线跟着走，要连的节点亮出来");
    await pg.mouse.up();
    m7 = await pg.evaluate(() => window.__mmpage.ed.map());
    assert.equal(m7.edges.filter((e) => e.kind === "relation").length, rel0 + 1);
    assert.ok(m7.edges.some((e) => e.kind === "relation" && e.from.node === n2 && e.to.node === n3), "连上了，不用先点「逻辑连线」");
    const cnt9 = m7.nodes.length, p29 = m7.pos[n2];
    await pg.hover(`.mm-node[data-id="${n2}"]`);
    h9 = await (await pg.$(`.mm-node[data-id="${n2}"] .mm-lh[data-side="s"]`)).boundingBox();
    await pg.mouse.move(h9.x + 6, h9.y + 6); await pg.mouse.down(); await pg.mouse.move(h9.x + 40, h9.y + 120, { steps: 6 }); await pg.mouse.up();
    await pg.waitForSelector(".mm-editbox:not([hidden])"); await pg.keyboard.type("拖出来的"); await pg.keyboard.press("Enter");
    m7 = await pg.evaluate(() => window.__mmpage.ed.map());
    const nn9 = m7.nodes.find((n) => n.text === "拖出来的");
    assert.ok(nn9 && m7.nodes.length === cnt9 + 1 && m7.edges.some((e) => e.kind === "hierarchy" && e.from.node === n2 && e.to.node === nn9.id) && m7.pos[nn9.id].y > p29.y + 40, "拖到空白处：长出下一级，在松手的地方");
    await pg.keyboard.press("Control+z"); await pg.keyboard.press("Control+z");
    ok("拖线：从节点边上的小圆点拖到别的节点就连上（不用先点按钮），拖到空白处长出新节点马上打字");

    // 「加到导图」：左边的分支往左长，整棵排开，不压着别的
    await pg.evaluate((id) => window.__mmpage.ed.update([id], (n) => { n.text = "解法"; }), n1);
    await pg.evaluate(() => { const E = window.__mmpage.ed; E.set("layout", "mind"); E.organize(); });
    m7 = await pg.evaluate(() => window.__mmpage.ed.map());
    const leftId = [n1, n2, n3, ...m7.nodes.map((n) => n.id)].find((id) => { const c = m7.edges.find((e) => e.to.node === id && e.kind === "hierarchy"); return c && c.from.node === r0 && m7.pos[id].x < m7.pos[r0].x; });
    assert.ok(leftId, "有往左长的一级分支");
    await pg.evaluate((id) => window.__mmpage.ed.select([id]), leftId);
    const nActs = (await pg.$$(".mai-a .mai-acts")).length;
    await pg.fill("#mmAiIn", "这一支再补两条"); await pg.press("#mmAiIn", "Enter");
    await pg.waitForFunction((n) => document.querySelectorAll(".mai-a .mai-acts").length > n, nActs);
    const had9 = new Set((await pg.evaluate(() => window.__mmpage.ed.map())).nodes.map((n) => n.id));
    await pg.click('.mai-a:last-of-type [data-act="tree"]');
    m7 = await pg.evaluate(() => window.__mmpage.ed.map());
    const sz = await pg.evaluate(() => { const o = {}; for (const el of document.querySelectorAll(".mm-node")) o[el.dataset.id] = [el.offsetWidth, el.offsetHeight]; return o; });
    const kids9 = m7.edges.filter((e) => e.kind === "hierarchy" && e.from.node === leftId).map((e) => e.to.node).filter((id) => !had9.has(id));
    assert.equal(kids9.length, 2);
    for (const k of kids9) assert.ok(m7.pos[k].x + sz[k][0] <= m7.pos[leftId].x, "左边分支的新节点长在它左边");
    const vis = m7.nodes.filter((n) => !n.image && !n.pdf && sz[n.id]).map((n) => ({ id: n.id, x: m7.pos[n.id].x, y: m7.pos[n.id].y, w: sz[n.id][0], h: sz[n.id][1] }));
    const tree9 = new Set([r0]); let grow = true; while (grow) { grow = false; for (const e of m7.edges) if (e.kind === "hierarchy" && tree9.has(e.from.node) && !tree9.has(e.to.node)) { tree9.add(e.to.node); grow = true; } }
    const tv = vis.filter((b) => tree9.has(b.id));
    for (const a9 of tv) for (const b9 of tv) if (a9.id < b9.id) assert.ok(a9.x + a9.w <= b9.x || b9.x + b9.w <= a9.x || a9.y + a9.h <= b9.y || b9.y + b9.h <= a9.y, "节点不压着：" + JSON.stringify([a9, b9]));
    ok("「加到导图」：长在选中的节点那一边，整棵重新排开（原来在左的还在左），不压着别的分支");

    // ---------- 10. 第 4 期：引用卡片、分屏、PDF 讲解导图（后台任务） ----------
    const sumId = (await pg.evaluate(() => window.__mmpage.TK)).length >= 0 && (dstore.list().find((m) => m.title.startsWith("汇总")) || {}).id;
    const pIns = pg.evaluate(() => window.__mmpage.insertRef());
    await pg.waitForSelector("#mmRefDlg[open]"); await pg.fill("#mmRefFind", "二次");
    await pg.click("#mmRefList button"); await pIns;
    m7 = await pg.evaluate(() => window.__mmpage.ed.map());
    const card = m7.nodes.find((n) => n.mapLink);
    assert.ok(card && card.mapLink.mapId === gid && card.text === "# 二次函数" && card.mapLink.preview.nodes.length === 4 && m7.size[card.id].w === 300, "引用卡片（网站格式 mapLink）");
    assert.match(await pg.textContent(`.mm-node[data-id="${card.id}"] .mm-ref`), /导图引用[\s\S]*二次函数/);
    assert.ok(await pg.$(`.mm-node[data-id="${card.id}"] .mm-refp svg rect`), "卡片上有缩略图");
    // 分屏打开：右边是二次函数；右边复制节点，左边贴
    await pg.click(`.mm-node[data-id="${card.id}"] .mm-refbtn[data-ref="split"]`);
    await pg.waitForFunction((g) => window.__mmpage.split.id === g && window.__mmpage.ed2().map().nodes.length === 4, gid);
    assert.ok(await pg.isVisible("#mmCanvas2 .mm-node") && await pg.isVisible("#mmCanvas .mm-node"), "两边都看得见");
    const w1 = await pg.evaluate(() => document.getElementById("mmCanvas").getBoundingClientRect().width), w2 = await pg.evaluate(() => document.getElementById("mmCanvas2").getBoundingClientRect().width);
    assert.ok(Math.abs(w1 - w2) < 40, "左右各一半：" + w1 + " / " + w2);
    const tuxiang = await pg.evaluate(() => window.__mmpage.ed2().map().nodes.find((n) => n.text === "图像").id);
    await pg.click(`#mmCanvas2 .mm-node[data-id="${tuxiang}"]`); await pg.keyboard.press("Control+c");
    await pg.click(`#mmCanvas .mm-node[data-id="${r0}"]`);
    await pg.evaluate(() => document.getElementById("mmCanvas").dispatchEvent(new ClipboardEvent("paste", { clipboardData: new DataTransfer(), bubbles: true, cancelable: true })));
    assert.ok(/- 图像\n\s+- 开口方向/.test(MM.toOutline(await pg.evaluate(() => window.__mmpage.ed.map()))), "右边复制、左边粘贴（连下一级）");
    // 右边也能改，自己存
    await pg.click(`#mmCanvas2 .mm-node[data-id="${tuxiang}"]`); await pg.keyboard.press("Tab"); await pg.keyboard.type("对称轴"); await pg.keyboard.press("Enter");
    await pg.waitForFunction(() => !window.__mmpage.ed2().dirty(), null, { timeout: 5000 });
    assert.ok(MM.toOutline(dstore.get(gid)).includes("- 对称轴"), "右边改的存进右边那张");
    await pg.keyboard.press("Control+z");
    assert.ok(!(await pg.evaluate(() => window.__mmpage.ed2().map().nodes.some((n) => n.text === "对称轴"))), "Ctrl+Z 撤的是最后点的那边");
    await pg.click("#mmSplitX"); assert.ok(await pg.isHidden("#mmSplit"));
    // 双击卡片：打开那张
    await pg.dblclick(`.mm-node[data-id="${card.id}"] .mm-reft`);
    await pg.waitForFunction((g) => window.__mmpage.cur().id === g, gid);
    ok("引用卡片（缩略图、打开、分屏打开）；分屏：两张对着看、两边都能改各自存、右边复制左边贴、Ctrl+Z 管最后点的那边");

    // PDF 讲解导图：后台做；做的时候换到别的导图，做好不打断，写进新导图
    const mk2 = await br.newPage();
    await mk2.setContent('<html><body style="margin:40px;font:22px sans-serif"><div style="height:90vh">第一章 一元一次方程。只含有一个未知数，并且未知数的次数是 1 的方程叫一元一次方程。解法：去分母、去括号、移项、合并同类项、系数化为 1。</div><div style="page-break-before:always">练习题答案：1. x=2  2. x=5  3. x=-1。检验：把解代回原方程，左右两边相等。</div></body></html>');
    const lectPdf = await mk2.pdf({ width: "600px", height: "800px" }); await mk2.close();
    const before10 = dstore.list().length;
    const pL = pg.evaluate((b) => { const bin = atob(b), u = new Uint8Array(bin.length); for (let i = 0; i < u.length; i++) u[i] = bin.charCodeAt(i); return window.__mmpage.lecture("一元一次方程讲义.pdf", u); }, lectPdf.toString("base64"));
    await pg.waitForFunction(() => !document.getElementById("mmTaskBtn").hidden && document.getElementById("mmTaskBtn").classList.contains("run"));
    await pg.evaluate((id) => window.__mmpage.openMap(id), id6);   // 做的时候去改别的导图
    await pL;
    const tk = (await pg.evaluate(() => window.__mmpage.TK))[0];
    assert.equal(tk.state, "done", JSON.stringify(tk)); assert.match(tk.text, /2 页/);
    assert.equal(await pg.evaluate(() => window.__mmpage.cur().id), id6, "换了导图：做好不把人拽走");
    assert.equal(dstore.list().length, before10 + 1);
    const lm = dstore.get(tk.mapId), lo = MM.toOutline(lm).replace(/\n *（备注：[^\n]*/g, "");
    assert.equal(lm.title, "讲解：一元一次方程讲义");
    assert.ok(lo.includes("- 讲解：一元一次方程讲义\n") && /\n {2}- 一元一次方程\n {4}- 定义：只含一个未知数/.test(lo) && lo.includes("    - 把解代回原方程"), lo);
    assert.ok(lm.nodes.some((n) => n.pdf) && lm.media.some((x) => x.name === "一元一次方程讲义.pdf"), "PDF 节点、原文件跟着放进去");
    assert.ok(lm.nodes.some((n) => n.text === "一元一次方程" && /来源：PDF 第 1–2 页/.test(n.note)), "记着是哪几页");
    q = aiAsked.at(-1)[1].content; assert.ok(/=== 第 1 页 ===[\s\S]*只含有一个未知数[\s\S]*=== 第 2 页 ===[\s\S]*代回原方程/.test(q), "PDF 里的字一页一页送去");
    await pg.click("#mmTaskBtn"); assert.match(await pg.textContent("#mmTaskList"), /讲解：一元一次方程讲义[\s\S]*做好了/);
    await pg.click("#mmTaskList [data-topen]"); await pg.waitForFunction((id) => window.__mmpage.cur().id === id, tk.mapId);
    await pg.waitForSelector(".mm-pdf canvas"); await pg.waitForTimeout(300);
    assert.deepEqual(errs, [], errs.join(" | "));
    await pg.screenshot({ path: path.join(os.tmpdir(), "lg-mm-phase4.png") });
    // 扫描件：认不出字就说清楚
    const blank = await br.newPage(); await blank.setContent("<div style='width:200px;height:200px;background:#333'></div>"); const blankPdf = await blank.pdf({ width: "300px", height: "300px" }); await blank.close();
    await pg.evaluate((b) => { const bin = atob(b), u = new Uint8Array(bin.length); for (let i = 0; i < u.length; i++) u[i] = bin.charCodeAt(i); return window.__mmpage.lecture("扫描.pdf", u); }, blankPdf.toString("base64"));
    assert.match((await pg.evaluate(() => window.__mmpage.TK))[0].text, /认不出字/);
    void sumId;
    ok("PDF 讲解导图：后台一段一段整理（⏳ 看进度、能停）、换别的导图不打断、带上 PDF 和页码；扫描件说清楚认不出字");
  } finally { await br.close(); srv6.close(); }
  console.log("思维导图：全部通过");
})().catch((e) => { console.error(e); process.exit(1); });
