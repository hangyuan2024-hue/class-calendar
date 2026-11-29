// 捞小智 ↔ Blender：用一个假的 Blender 连接服务测捞小智这边（找连接、发命令、出错回报、安全检查、快照 / 渲染的文件、智能体一步一步做、MCP 格式）
//   Blender 插件本身用假 bpy 测（blender_addon_check.py），真的建模要在真 Blender 里试
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { execFileSync } = require("child_process");

const ok = (m) => console.log("✓ " + m);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lx-blender-"));
process.env.LAOLAO_BLENDER_LINK = path.join(tmp, "link.json");
const B = require("../core/blender");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

// 假的 Blender：和插件一样的协议（POST /cmd，X-Laolao-Token，回 {ok, data}）
const seen = [];
// Blender 里跑的插件版本：一开始是旧的（没有 edit 命令），捞小智当场换新版
const newAddon = require("crypto").createHash("sha1").update(fs.readFileSync(path.join(__dirname, "..", "core", "blender_addon.py"))).digest("hex").slice(0, 12);
let fakeAddon = "old000000000"; const hot = [];
let objects = ["Cube", "Camera", "Light"];
const fake = http.createServer((q, r) => {
  let s = ""; q.on("data", (c) => (s += c)); q.on("end", () => {
    if (q.headers["x-laolao-token"] !== "tok") { r.writeHead(401); return r.end(JSON.stringify({ ok: false, error: "口令不对" })); }
    const { cmd, args } = JSON.parse(s); seen.push({ cmd, args });
    const out = (data) => r.end(JSON.stringify({ ok: true, data }));
    if (cmd === "ping") return out({ blender: "4.2.0", file: "", objects: objects.length, addon: fakeAddon });
    if (cmd === "run" && args.trusted) { if (/laolao_blender_hot/.test(args.code)) { hot.push(args.code); fakeAddon = newAddon; } return out({ ok: true, result: fakeAddon }); }
    if (cmd === "edit" && fakeAddon !== newAddon) return r.end(JSON.stringify({ ok: false, error: "没有这个命令：edit" }));
    if (cmd === "edit") return out({ changed: [{ name: "课桌" }], did: ["挪"] });
    if (cmd === "delete") return out({ deleted: args.objects || ["Cube"] });
    if (cmd === "layout") return out({ floating: [], loose_piles: [], far: [] });
    if (cmd === "scene") return out({ blender: "4.2.0", count: objects.length, objects: objects.map((n) => ({ name: n })) });
    if (cmd === "run") {
      if (/boom/.test(args.code)) return out({ ok: false, error: "AttributeError: 'NoneType' object has no attribute 'location'", line: 2, code_line: "x.location = (1,2,3)", hints: ["拿到的是 None：名字写错了"], printed: "", changes_before_error: { added: ["讲台"] } });
      objects.push("课桌"); return out({ ok: true, printed: "好了\n", result: objects.length, changes: { added: ["课桌"] } });
    }
    if (cmd === "api") return out({ type: args.query, props: [{ name: "location", type: "FLOAT", len: 3 }] });
    if (cmd === "shot" || cmd === "render") {
      const f = path.join(tmp, (cmd === "shot" ? "快照-" : "渲染-") + seen.length + (args.kind === "animation" ? ".mp4" : ".png"));
      fs.writeFileSync(f, args.kind === "animation" ? Buffer.from("mp4") : PNG);
      return out(cmd === "shot" ? { image: f, view: args.view || "iso" } : args.kind === "animation" ? { video: f, frame_range: [1, 120], engine: "BLENDER_EEVEE_NEXT", secs: 3 } : { image: f, engine: "BLENDER_EEVEE_NEXT", secs: 1 });
    }
    if (cmd === "undo") return out({ ok: true });
    if (cmd === "persist") return out({ installed: "addons/laolao_blender.py", updated: true, enabled: true });
    if (cmd === "file") return out({ saved: args.path || "x.blend" });
    r.end(JSON.stringify({ ok: false, error: "没有这个命令：" + cmd }));
  });
});

(async () => {
  const dir = path.join(tmp, "data");
  const b = B.create({ dir, spawn: () => ({ unref() {} }) });
  // ---------- 没连上：说清楚怎么连；插件文件放到数据文件夹里 ----------
  let st = await b.status();
  assert.equal(st.connected, false); assert.match(st.error, /还没连上/);
  assert.ok(fs.readFileSync(st.addon, "utf8").includes("捞小智连接"), "插件文件复制到数据文件夹（Blender 读不到安装包里的文件）");
  await assert.rejects(b.open({ exe: null, waitMs: 1 }).catch((e) => { if (e.code === "NOEXE" || /没连上/.test(e.message)) throw e; }), /Blender/);
  ok("没连上：告诉老师点「打开 Blender」或者装插件；插件文件放在数据文件夹里（想一直用就在 Blender 里从磁盘安装）");

  // ---------- 多开 Blender 抢端口（「口令不对」）：很快说清楚，不干等两分钟；正在启动的不再开第二个；装过的旧插件先换新 ----------
  {
    const other = http.createServer((q, r) => { r.writeHead(401); r.end(JSON.stringify({ ok: false, error: "口令不对" })); });
    await new Promise((r) => other.listen(0, "127.0.0.1", r));
    fs.writeFileSync(process.env.LAOLAO_BLENDER_LINK, JSON.stringify({ port: other.address().port, token: "tok" }));
    const cfgRoot = path.join(tmp, "bcfg"); const ad = path.join(cfgRoot, "5.2", "scripts", "addons"); fs.mkdirSync(ad, { recursive: true });
    fs.writeFileSync(path.join(ad, "laolao_blender.py"), "# old");
    let spawns = 0;
    const b2 = B.create({ dir: path.join(tmp, "d2"), blenderConfigRoots: [cfgRoot], spawn: () => (spawns++, { pid: process.pid, unref() {} }) });
    const s2 = await b2.status(); assert.equal(s2.code, "TOKEN"); assert.match(s2.error, /全部关掉/);
    const t0 = Date.now();
    await assert.rejects(b2.open({ exe: process.execPath, pollMs: 20, tokenGiveUpMs: 150 }), (e) => e.code === "TOKEN");
    assert.ok(Date.now() - t0 < 3000, "不干等两分钟");
    assert.ok(fs.readFileSync(path.join(ad, "laolao_blender.py"), "utf8").includes("捞小智连接"), "Blender 里装过的旧插件换成新的");
    await assert.rejects(b2.open({ exe: process.execPath, pollMs: 20, tokenGiveUpMs: 150 }), (e) => e.code === "TOKEN");
    assert.equal(spawns, 1, "刚打开的还在启动：不再开第二个 Blender");
    other.close();
  }
  ok("多开 Blender 抢了端口：20 秒内说清楚「把 Blender 全关掉再开」；正在启动的不重复打开；Blender 里装过的旧插件先换成新的");

  // ---------- 连上：插件写的连接信息（端口 + 口令） ----------
  await new Promise((r) => fake.listen(0, "127.0.0.1", r));
  fs.writeFileSync(process.env.LAOLAO_BLENDER_LINK, JSON.stringify({ port: fake.address().port, token: "tok" }));
  st = await b.status(); assert.equal(st.connected, true); assert.equal(st.blender, "4.2.0");
  const opened = await b.open(); assert.equal(opened.connected, true, "已经连着就不再开一个");
  const shots = [], files = [];
  const T = Object.fromEntries(b.tools({ look: async (imgs, q) => { shots.push(imgs[0].slice(0, 22)); return "画面中间有一张课桌，没有穿插。" + (q.includes("课桌") ? "课桌在讲台前面。" : ""); }, onImage: (u) => (files.push(u.slice(0, 22)), files.length) }).map((t) => [t.name, t]));
  assert.deepEqual(Object.keys(T), ["blender_open", "blender_scene", "blender_object", "blender_run", "blender_api", "blender_check", "blender_edit", "blender_delete", "blender_look", "blender_render", "blender_avatar", "blender_undo", "blender_file"]);
  assert.equal(hot.length, 1, "Blender 里是旧版插件：连上时当场换成新版（不用关 Blender）"); assert.match(hot[0], /CMDS/);
  await b.status(); assert.equal(hot.length, 1, "换过了就不再换");
  fakeAddon = "old000000000";
  const ed = await b.call("edit", { objects: ["课桌"], move: [1, 0, 0] });
  assert.ok(ed !== undefined && hot.length === 2, "用到新命令时发现插件又是旧的：先换新版再发");
  ok("连上了：读插件写的端口和口令；已经连着就不重复打开；Blender 里的插件是旧版就当场换成新版");

  // ---------- 跑代码：成功带回 result、改了什么；出错带回行号、改法提示、出错前的改动 ----------
  const r1 = await T.blender_run.run({ goal: "加课桌", code: "lx.add('cube', name='课桌')" });
  assert.equal(r1.result, 4); assert.deepEqual(r1.changes, { added: ["课桌"] });
  await assert.rejects(T.blender_run.run({ goal: "挪", code: "x = None\nboom" }), (e) => /第 2 行：x\.location/.test(e.message) && /名字写错/.test(e.message) && /讲台/.test(e.message));
  await assert.rejects(T.blender_run.run({ goal: "坏事", code: "import os\nos.remove('C:/a.txt')" }), /为了安全不能用「os\.remove」/);
  assert.ok(!seen.some((x) => x.cmd === "run" && /os\.remove/.test(x.args.code)), "危险的代码根本不发给 Blender");
  ok("blender_run：成功带回 result 和改动；出错抛出（界面标红），带出错的行、代码、改法提示、出错前已经改了的；删文件 / 开程序 / 联网的代码不发过去");

  // ---------- 实时预览：改一步截一张给界面（看的不截、存盘不截） ----------
  const pvs = [];
  const TP = Object.fromEntries(b.tools({ onPreview: (p) => pvs.push(p) }).map((t) => [t.name, t]));
  await TP.blender_run.run({ goal: "加黑板", code: "lx.add('plane', name='黑板')" });
  for (let i = 0; i < 40 && !pvs.length; i++) await new Promise((r) => setTimeout(r, 25));
  assert.ok(pvs[0].url.startsWith("data:image/png;base64,") && pvs[0].view === "viewport" && /加黑板/.test(pvs[0].step), "改了就截一张，标上是哪一步");
  assert.equal(seen.filter((q) => q.cmd === "shot").pop().args.view, "viewport", "默认截 Blender 窗口里的 3D 视图");
  await TP.blender_scene.run({}); await new Promise((r) => setTimeout(r, 80)); assert.equal(pvs.length, 1, "只是看场景：不截");
  ok("实时预览：Blender 里每改一步截一张（默认截 Blender 窗口里的 3D 视图，Blender 那边照样看得到）给捞小智界面，标上是哪一步；只是看的不截");

  // ---------- 快照：存下来、界面能显示、本机看图模型说画面；渲染：图放进 files、能插 PPT ----------
  const lk = await T.blender_look.run({ view: "front", question: "课桌在讲台前面吗" });
  assert.ok(lk.preview.startsWith("data:image/png;base64,") && fs.existsSync(path.join(dir, "blender-shots", lk.image)));
  const fm = JSON.parse(lk.forModel); assert.match(fm.seen, /课桌在讲台前面/); assert.ok(!lk.forModel.includes("base64"), "给模型的只有文字（DeepSeek 看不了图），图片不进上下文");
  const rd = await T.blender_render.run({ kind: "still", name: "教室" });
  assert.ok(fs.existsSync(path.join(dir, "files", rd.file)) && rd.image_no === 1 && /insert_image（image=1）/.test(rd.note));
  const rv = await T.blender_render.run({ kind: "animation" });
  assert.ok(/\.mp4$/.test(rv.file) && rv.kind.includes("视频") && !rv.image_no);
  ok("blender_look：快照显示给老师，本机能看图的模型对照问题说画面（给模型的只有文字）；blender_render：图 / mp4 放进 files 显示给老师，图能直接 insert_image 放进 PPT");

  // ---------- 智能体：说要做什么 → 看场景 → 跑代码出错 → 照提示改 → 看一眼 → 渲染；回合数比平时多 ----------
  const AG = require("../core/agent");
  const P = (v) => { const p = Promise.resolve(v); p.abort = () => {}; return p; };
  const call = (name, args) => ({ id: "c" + Math.random(), type: "function", function: { name, arguments: JSON.stringify(args) } });
  const plan = [
    [call("blender_scene", {})], [call("blender_run", { goal: "加讲台", code: "x = None\nboom" })], [call("blender_api", { query: "Object" })],
    [call("blender_run", { goal: "加讲台（改好了）", code: "lx.add('cube', name='讲台')" })],
    ...Array.from({ length: 8 }, (_, i) => [call("blender_run", { goal: "第 " + i + " 排课桌", code: "lx.add('cube')" })]),
    [call("blender_look", { view: "iso", question: "课桌摆齐了吗" })], [call("blender_render", { kind: "still" })],
  ];
  let k = 0; const msgs = [];
  const llm = { start: async () => {}, chat: (ms, x) => { msgs.push(ms); const tc = plan[k++]; return P(tc ? { content: "", tool_calls: tc } : { content: "做好了：讲台和 8 排课桌，渲了一张图。", tool_calls: [] }); } };
  const ev = [];
  const ag = AG.create({ llm, deck: () => null, ppt: false, tools: Object.values(T), system: "s", onEvent: (e) => ev.push(e), maxRounds: (names) => (names && names.has("blender_run") ? 30 : 10), pick: () => new Set(Object.keys(T)) });
  await ag.send("搭一间教室：讲台和 8 排课桌，渲一张图");
  const done = ev.filter((e) => e.type === "tool" && e.stage === "done");
  assert.equal(done.length, plan.length, "14 步都做了（平时 10 回合就停）");
  assert.equal(done[1].ok, false); const toolMsg = msgs[2].find((m) => m.role === "tool" && /第 2 行/.test(m.content)); assert.ok(toolMsg, "出错的行和提示回给模型");
  assert.equal(ev[ev.length - 1].type, "done"); assert.ok(!ev[ev.length - 1].note, "没有被「步骤太多」打断");
  ok("智能体：Blender 的活一步一步做（看场景 → 出错 → 查接口 → 改好 → 看一眼 → 渲染），出错信息回给模型照着改；带 Blender 工具时回合数放宽到 30");

  // ---------- 模型通用性：参数 JSON 坏了（字符串里直接换行、多逗号）自动修；修不好让它重发；把代码贴在回答里不调工具 → 提醒它去执行 ----------
  {
    const bad = { id: "b1", type: "function", function: { name: "blender_run", arguments: '{"goal": "加讲台", "code": "lx.add(\'cube\')\nresult = 1",}' } };
    const broken = { id: "b2", type: "function", function: { name: "blender_scene", arguments: "{oops" } };
    const steps = [{ content: "好的，代码如下：\n```python\nlx.box('讲台', (1.2, 0.6, 1.0))\n```", tool_calls: [] }, { content: "", tool_calls: [bad] }, { content: "", tool_calls: [broken] }, { content: "做好了", tool_calls: [] }];
    let n = 0; const seenMsgs = [];
    const ev2 = [];
    const ag2 = AG.create({ llm: { start: async () => {}, chat: (ms) => { seenMsgs.push(ms); return P(steps[n++]); } }, deck: () => null, ppt: false, tools: Object.values(T), system: "s", onEvent: (e) => ev2.push(e), pick: () => new Set(Object.keys(T)) });
    const before = seen.length;
    await ag2.send("搭个讲台");
    assert.ok(seenMsgs[1].some((m) => m.role === "user" && /调用 blender_run/.test(m.content)), "把代码贴在回答里 → 提醒它调用 blender_run");
    const runs = seen.slice(before).filter((x) => x.cmd === "run");
    assert.equal(runs.length, 1); assert.equal(runs[0].args.code, "lx.add('cube')\nresult = 1", "坏掉的 JSON 修好了照样执行");
    const d2 = ev2.filter((e) => e.type === "tool" && e.stage === "done");
    assert.equal(d2[1].ok, false); assert.match(d2[1].result.error, /不是合法的 JSON/);
    assert.equal(AG.parseArgs("{\"x\": True, \"y\": None}").value.x, true);
    // 编了不存在的工具名：意思对得上的换成真的；对不上的说清楚有哪些（不再报「老师还没打开 PPT」这种不相干的错）
    const fake2 = [{ content: "", tool_calls: [call("blender_run_python", { code: "lx.add('text', text='捞小智')" }), call("blender_add_text", { text: "捞小智" }), call("blender_remove_object", { objects: ["Cube"] })] }, { content: "好了", tool_calls: [] }];
    let m2 = 0; const ev3 = [];
    const ag3 = AG.create({ llm: { start: async () => {}, chat: () => P(fake2[m2++]) }, deck: () => null, tools: Object.values(T), system: "s", onEvent: (e) => ev3.push(e), pick: () => new Set(Object.keys(T)) });
    const b4 = seen.length;
    await ag3.send("在地面上写上捞小智");
    const d3 = ev3.filter((e) => e.type === "tool" && e.stage === "done");
    assert.equal(d3[0].ok, true); assert.ok(seen.slice(b4).some((x) => x.cmd === "run" && /捞小智/.test(x.args.code)), "blender_run_python → blender_run");
    assert.equal(d3[1].ok, false); assert.match(d3[1].result.error, /没有「blender_add_text」/); assert.match(d3[1].result.error, /lx\.add\('text'/); assert.doesNotMatch(d3[1].result.error, /PPT/);
    assert.ok(seen.slice(b4).some((x) => x.cmd === "delete"), "blender_remove_object → blender_delete");
  }
  ok("模型通用性：工具参数的 JSON 坏了自动修（修不好让模型重发）；代码贴在回答里不调工具会被提醒去执行；编了不存在的工具名能对上的自动换、对不上的告诉它有哪些");

  // ---------- 捞小智：说到建模 / 渲染 / 动画才带 Blender 工具；提示词里带 Blender 的规矩 ----------
  const XZ = require("../core/xiaozhi");
  let sys = "";
  const x = XZ.create({ dir: path.join(tmp, "xz"), llm: { start: async () => {}, chat: (ms) => { sys = ms[0].content; return P({ content: "好", tool_calls: [] }); } }, web: false, mindmap: false, blender: b });
  await x.ready();
  assert.ok(x.pick("用 Blender 做一个太阳系模型").has("blender_run")); assert.ok(x.pick("渲染一张图").has("blender_render"));
  assert.ok(!x.pick("明天有什么课？").has("blender_run"), "说教务的事不带");
  assert.ok(b.live(), "连接信息在（插件写的）就算开着");
  assert.ok(x.pick("搭一间教室").has("blender_run"), "Blender 开着：没说别的事（教务、PPT…）就带 Blender 工具——「搭一间教室」直接动手做");
  assert.ok(x.pick("在blande里做一个木桶").has("blender_run"), "打错字（blande）也认");
  assert.ok(x.pick("在地面上写上捞小智").has("blender_run") && x.pick("把屋顶删掉").has("blender_delete"), "「在地面上写上…」「把屋顶删掉」：Blender 开着就带 Blender 工具");
  assert.ok(seen.some((q) => q.cmd === "persist"), "连上以后自动把插件装进 Blender（以后直接打开 Blender 就能连上）");
  const p0 = x.pick("做一段转台动画");
  assert.ok(p0.has("blender_run") && !p0.has("get_timetable"), "说 Blender 的事不顺带教务工具（省上下文）");
  await x.send("用 Blender 搭一间教室");
  assert.match(sys, /lx\.add/); assert.match(sys, /blender_look/); assert.match(sys, /不要只讲/); assert.match(sys, /已经开着、连上了/);
  const x2 = XZ.create({ dir: path.join(tmp, "xz2"), llm: { start: async () => {}, chat: () => P({ content: "好", tool_calls: [] }) }, web: false, mindmap: false });
  await x2.ready(); assert.ok(!x2.pick("用 Blender 建模").has("blender_run"), "没接 Blender 就不带");
  ok("捞小智：说到 Blender / 建模 / 渲染 / 动画才带 Blender 工具，不顺带教务的；提示词里写着 lx 帮手和每步核对的规矩");

  // ---------- 给外面的 AI（MCP）：同一套工具换成 MCP 格式，快照带图片 ----------
  const mt = b.mcpTools();
  assert.ok(mt.every((t) => t.name && t.description && t.inputSchema.type === "object"));
  assert.match(mt.find((t) => t.name === "blender_run").description, /lx\.add/, "blender_run 的说明里带着规矩（外面的 AI 没有捞小智的提示词）");
  const mr = await b.mcpCall("blender_look", { view: "top" });
  assert.equal(mr.content[1].type, "image"); assert.equal(mr.content[1].mimeType, "image/png");
  const me = await b.mcpCall("blender_run", { code: "boom", goal: "x" }).catch((e) => e);
  assert.ok(me instanceof Error && /第 2 行/.test(me.message));
  ok("MCP：同一套 Blender 工具（说明里带规矩），快照把图片也给外面的 AI（Claude 能看图）");

  // ---------- 插件本身（假 bpy） ----------
  const py = ["python3", "python"].find((p) => { try { execFileSync(p, ["--version"], { stdio: "ignore" }); return true; } catch (e) { return false; } });
  if (py) { const out = execFileSync(py, [path.join(__dirname, "blender_addon_check.py")], { encoding: "utf8", env: { ...process.env, LAOLAO_BLENDER_LINK: "", PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" } }); assert.match(out, /全部通过/); ok("Blender 连接插件（假 bpy）：" + out.trim().split("\n").filter((l) => l.startsWith("✓")).length + " 项通过"); 
    const g = execFileSync(py, [path.join(__dirname, "blender_geo_check.py")], { encoding: "utf8", env: { ...process.env, LAOLAO_BLENDER_LINK: "", PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" } }); assert.match(g, /全部通过/); ok("几何检查和精细修改（假 bpy）：" + g.trim().split("\n").filter((l) => l.startsWith("✓")).length + " 项通过"); }
  fake.close();
  console.log("Blender：全部通过");
})().catch((e) => { console.error(e); process.exit(1); });
