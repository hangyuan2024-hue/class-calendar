"use strict";
// 宏观并行（core/conductor.js）：一件长任务拆成几条线，在几个软件里同时做，做完一段交给下一段
//   假大模型（每次想要一段时间）+ 假的几个软件（每次动手要一段时间）：
//   · 一只手：任何时候只有一条线在动鼠标键盘，动之前它的软件已经在前面
//   · 快：A 线在想的时候手去给 B 线用 → 比一条一条做快好几倍
//   · 衔接：后面的线拿到前面几条交出来的东西；前面没做成，后面的跳过（说清为什么）
//   · 同一个软件里的两件事排着做；老师动鼠标时所有 gui 线停下；老师接手某条线 / 还回来；暂停、停下
//   · 接上真的 pc.js（假桌面）：线里只给能用的那几个 pc 工具，切窗口由指挥做
const assert = require("assert");
const CD = require("../core/conductor");

const ok = (m) => console.log("✓ " + m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 假大模型：看这是哪条线、已经走到第几步，按剧本出下一步
function fakeLLM(scripts, thinkMs = 120) {
  const calls = [];
  return {
    calls,
    chat: async (msgs, opt) => {
      const u = msgs.find((m) => m.role === "user").content;
      const title = (u.match(/你这条线：([^\n（]+)/) || [])[1];
      if (!title) {   // 拆任务
        await sleep(20);
        return { content: JSON.stringify({ lanes: [{ id: "a", title: "找歌单", kind: "gui", app: "酷狗", todo: "找到周杰伦的歌单", gives: "歌单" }, { id: "b", title: "建表", kind: "gui", app: "WPS", todo: "新建一张表" }, { id: "c", title: "填表", kind: "gui", app: "WPS", todo: "把歌名填进表", needs: ["a", "b"] }] }) };
      }
      const n = msgs.filter((m) => m.role === "assistant").length;
      calls.push({ title, n, at: Date.now(), user: u, tools: (opt.tools || []).map((t) => t.function.name) });
      await sleep(typeof thinkMs === "function" ? thinkMs(title) : thinkMs);
      const step = (scripts[title] || [])[n];
      if (!step) return { content: "做完了" };
      if (typeof step === "string") return { content: step };
      return { content: "", tool_calls: step.map((c, i) => ({ id: `${title}-${n}-${i}`, function: { name: c[0], arguments: JSON.stringify(c[1] || {}) } })) };
    },
  };
}
// 假的几个软件：动一次手要 handMs；记下同时有几条线在动、动的时候前面是哪个软件
function fakeKit(handMs = 40, switchMs = 25) {
  const k = { front: null, inHand: 0, maxInHand: 0, log: [], fronts: [], opened: [], idle: Infinity, running: new Set(["酷狗", "WPS", "微信"]) };
  const gui = (name) => ({ name, desc: name, params: { lane: { type: "string" }, app: { type: "string" } }, say: (a) => `${name}@${a.app || ""}`,
    run: async (a) => {
      k.inHand++; k.maxInHand = Math.max(k.maxInHand, k.inHand);
      const at = Date.now();
      assert.ok(k.idle > 2000, "老师在动鼠标的时候不许动手");
      await sleep(handMs);
      k.log.push({ name, app: a.app, front: k.front, at, end: Date.now() });
      k.inHand--;
      return { ok: true, saw: `${a.app} 上的东西` };
    } });
  k.tools = (kind) => (kind === "gui" ? [gui("pc_see"), gui("pc_click"), gui("pc_type")] : kind === "web" ? [{ name: "web_search", desc: "搜", params: {}, say: () => "搜", run: async () => { await sleep(60); return { hits: ["一条结果"] }; } }] : []);
  k.front_ = async (lane, how) => { await sleep(switchMs); k.front = lane.app; k.fronts.push([lane.app, !!(how && how.teacher)]); return true; };
  k.ensure = async (lane) => { if (k.running.has(lane.app)) return false; k.opened.push(lane.app); k.running.add(lane.app); await sleep(30); k.front = lane.app; return true; };
  return { kit: { tools: k.tools, front: (l, h) => k.front_(l, h), ensure: (l) => k.ensure(l), userIdleMs: () => k.idle }, k };
}
const G = (app, lane) => [["pc_see", { app, lane }]];
const C = (app, lane) => [["pc_click", { app, lane }]];
const T = (app, lane) => [["pc_type", { app, lane }]];

(async () => {
  // ---------------- 拆好的计划：洗一遍 ----------------
  {
    const p = CD.normPlan({ lanes: [
      { id: "a", title: "找歌单", kind: "gui", app: "酷狗音乐", todo: "找歌单", gives: "歌单" },
      { id: "b", title: "建表", kind: "gui", app: "WPS", todo: "建表" },
      { id: "c", title: "填表", kind: "gui", app: "wps", todo: "填表", needs: ["a", "b", "zz"] },
      { id: "d", title: "查资料", kind: "web", todo: "查", needs: ["e"] },
      { id: "e", title: "写总结", kind: "think", todo: "写", needs: ["d"] },
      { id: "f", title: "没写软件", kind: "gui", todo: "点点" },
      { id: "g", title: "第七条", kind: "think", todo: "多出来的" },
    ] });
    const L = Object.fromEntries(p.lanes.map((l) => [l.id, l]));
    assert.equal(p.lanes.length, 6, "最多 6 条线");
    assert.deepEqual(L.c.needs.sort(), ["a", "b"], "不认识的 needs 去掉");
    assert.ok(!(L.d.needs.includes("e") && L.e.needs.includes("d")), "互相等的去掉一头");
    assert.equal(L.f.kind, "think", "gui 线没写软件：改成只动脑");
    assert.ok(L.a.prio > L.c.prio && L.b.prio > L.c.prio, "关键路径：后面还有线等着的优先：" + [L.a.prio, L.b.prio, L.c.prio]);
    const q = CD.normPlan([{ id: "x", title: "放歌", kind: "gui", app: "酷狗", todo: "放歌" }, { id: "y", title: "收藏", kind: "gui", app: "酷狗音乐", todo: "收藏" }]);
    assert.deepEqual(q.lanes[1].needs, ["x"], "同一个软件里的两件事排着做");
    assert.ok(q.notes.some((n) => /排着做/.test(n)) && p.notes.length >= 3, "改了什么都说出来：" + p.notes.join("；"));
    ok("拆好的计划洗一遍：最多 6 条、不认识的先后去掉、互相等的断开、gui 线没写软件改成只动脑、同一个软件排着做；关键路径长的优先");
  }

  // ---------------- 一只手、快、衔接 ----------------
  {
    const scripts = {
      找歌单: [G("酷狗", "a"), C("酷狗", "a"), T("酷狗", "a"), G("酷狗", "a"), [["lane_done", { result: "找到了", give: "晴天、稻香、七里香" }]]],
      建表: [G("WPS", "b"), C("WPS", "b"), C("WPS", "b"), G("WPS", "b"), [["board_put", { key: "表格", value: "D:/歌单.xlsx" }]], [["lane_done", { result: "建好了" }]]],
      找图片: [G("微信", "c"), C("微信", "c"), G("微信", "c"), C("微信", "c"), [["lane_done", { result: "找到了", give: "封面.png" }]]],
      写说明: ["歌单（晴天、稻香、七里香）在 D:/歌单.xlsx，封面是 封面.png"],
    };
    const llm = fakeLLM(scripts, 150), { kit, k } = fakeKit(40, 25), events = [];
    const cd = CD.create({ llm, kit, onEvent: (e) => events.push(e), teacherQuietMs: 2000 });
    const t0 = Date.now();
    const res = await cd.tool.run({ goal: "做一份歌单表", lanes: [
      { id: "a", title: "找歌单", kind: "gui", app: "酷狗", todo: "找周杰伦的歌", gives: "歌单" },
      { id: "b", title: "建表", kind: "gui", app: "WPS", todo: "新建表格", gives: "表格" },
      { id: "c", title: "找图片", kind: "gui", app: "微信", todo: "找封面", gives: "封面" },
      { id: "d", title: "写说明", kind: "think", todo: "写一段说明", needs: ["a", "b", "c"], gives: "说明" },
    ] });
    const wall = Date.now() - t0;
    assert.ok(res.ok && res.lanes.every((l) => l.ok), "四条线都做完了：" + JSON.stringify(res.lanes));
    assert.equal(k.maxInHand, 1, "一只手：任何时候只有一条线在动鼠标键盘");
    for (const x of k.log) assert.equal(x.front, x.app, `动「${x.app}」之前它已经在前面（当时前面是 ${x.front}）`);
    const order = k.log.slice().sort((p, q) => p.at - q.at);
    for (let i = 1; i < order.length; i++) assert.ok(order[i].at >= order[i - 1].end - 2, "前一下动完了下一下才开始");
    const d = llm.calls.find((c) => c.title === "写说明");
    assert.ok(/晴天、稻香、七里香/.test(d.user) && /D:\/歌单\.xlsx/.test(d.user) && /封面\.png/.test(d.user), "写说明的线拿到了前面三条交来的东西：" + d.user);
    assert.ok(llm.calls.find((c) => c.title === "写说明").at >= Math.max(...k.log.map((x) => x.end)) - 5, "前面三条都做完了才开始写");
    assert.ok(!llm.calls.find((c) => c.title === "写说明").tools.some((n) => /^pc_/.test(n)), "只动脑的线拿不到 pc 工具");
    // 一条一条做：每条线 5～6 次想（150ms）+ 4 次动手（40ms），三条 gui 线 ≈ 3×(5.3×150+4×40) + 写说明 150 ≈ 3.0 秒
    assert.ok(res.stats.speedup >= 2, `比一条一条做快 2 倍以上：快 ${res.stats.speedup} 倍（实际 ${wall} 毫秒，一条一条做约 ${res.stats.serialMs} 毫秒）`);
    assert.ok(res.stats.switches >= 3 && res.board["表格"] === "D:/歌单.xlsx" && res.board["歌单"] === "晴天、稻香、七里香", "切了几次窗口、黑板上交接的东西都在结果里");
    const st = new Set(events.map((e) => e.stage));
    for (const s of ["plan", "lane", "hand", "board", "done"]) assert.ok(st.has(s), "发了「" + s + "」事件（操控台照着画）");
    assert.ok(events.some((e) => e.stage === "lane" && e.lane.id === "a" && /pc_click@酷狗/.test(e.say || "")), "每一步说了在做什么");
    ok(`一只手轮流伺候三条 gui 线（任何时候只有一条在动，动之前它的软件已经在前面）：比一条一条做快 ${res.stats.speedup} 倍；写说明的线等前面三条做完、拿到它们交来的东西；每一步都发事件`);
  }

  // ---------------- 前面没做成：后面跳过；别的照做 ----------------
  {
    const scripts = { 找歌单: [G("酷狗", "a"), [["lane_done", { ok: false, result: "酷狗要登录才能看歌单" }]]], 查天气: [[["web_search", {}]], "明天晴"], 写说明: ["不该走到这里"] };
    const llm = fakeLLM(scripts, 40), { kit } = fakeKit();
    const res = await CD.create({ llm, kit }).start({ goal: "x", lanes: [
      { id: "a", title: "找歌单", kind: "gui", app: "酷狗", todo: "找" }, { id: "w", title: "查天气", kind: "web", todo: "查明天天气" }, { id: "d", title: "写说明", kind: "think", todo: "写", needs: ["a", "w"] }] }).wait();
    const L = Object.fromEntries(res.lanes.map((l) => [l.id, l]));
    assert.ok(!res.ok && L.a.state === "fail" && /要登录/.test(L.a.error) && L.w.ok && L.d.state === "skip" && /找歌单/.test(L.d.error), "没做成的说清卡在哪，等它的跳过，不相干的照做：" + JSON.stringify(res.lanes));
    assert.ok(!llm.calls.some((c) => c.title === "写说明"), "跳过的线一次都没想");
    ok("前面那条没做成：说清卡在哪；等它的线跳过（说清是因为谁）；不相干的线照做");
  }

  // ---------------- 同一个软件排着做、软件没开先打开 ----------------
  {
    const scripts = { 放歌: [G("酷狗", "x"), C("酷狗", "x"), "放了"], 收藏: [G("酷狗", "y"), C("酷狗", "y"), "收藏了"], 发消息: [G("钉钉", "z"), C("钉钉", "z"), "发了"] };
    const llm = fakeLLM(scripts, 50), { kit, k } = fakeKit();
    const res = await CD.create({ llm, kit }).start({ goal: "x", lanes: [{ id: "x", title: "放歌", kind: "gui", app: "酷狗", todo: "放" }, { id: "y", title: "收藏", kind: "gui", app: "酷狗", todo: "收藏" }, { id: "z", title: "发消息", kind: "gui", app: "钉钉", todo: "发" }] }).wait();
    assert.ok(res.ok);
    const lx = k.log.filter((x) => x.app === "酷狗"), firstY = llm.calls.find((c) => c.title === "收藏");
    assert.ok(firstY.at >= Math.max(...k.log.filter((x, i) => i < 2 && x.app === "酷狗").map((x) => x.end)) - 5 && lx.length === 4, "同一个软件里的两件事排着做");
    assert.deepEqual(k.opened, ["钉钉"], "钉钉没开：先打开了");
    ok("同一个软件里的两件事排着做（一个窗口不能同时干两件事）；软件没开先打开（打开也算用手）");
  }

  // ---------------- 老师动鼠标：gui 线停下；老师接手一条线、还回来；暂停、停下 ----------------
  {
    const long = (app, id) => Array.from({ length: 8 }, (_, i) => (i % 2 ? C(app, id) : G(app, id))).concat(["做完了"]);
    const scripts = { 甲: long("酷狗", "p"), 乙: long("WPS", "q") };
    const llm = fakeLLM(scripts, 60), { kit, k } = fakeKit(30, 10), events = [];
    const run = CD.create({ llm, kit, onEvent: (e) => events.push(e), teacherQuietMs: 300 }).start({ goal: "x", lanes: [{ id: "p", title: "甲", kind: "gui", app: "酷狗", todo: "甲" }, { id: "q", title: "乙", kind: "gui", app: "WPS", todo: "乙" }] });
    await sleep(250);
    k.idle = 0; const tStop = Date.now();   // 老师抓起了鼠标
    await sleep(400);
    const during = k.log.filter((x) => x.at > tStop + 60);
    assert.equal(during.length, 0, "老师在用鼠标：没有一条线动手");
    assert.ok(events.some((e) => e.stage === "hand" && e.teacher), "告诉操控台：老师在用，几条线先等着");
    k.idle = Infinity;   // 老师放手了
    await sleep(200);
    assert.ok(k.log.some((x) => x.at > tStop + 400), "老师停手以后接着做");
    // 老师接手「乙」那条线：所有 gui 线让手，乙的窗口拿到前面；还回来以后接着做
    await run.takeover("q");
    const tT = Date.now(); await sleep(300);
    assert.ok(!k.log.some((x) => x.at > tT + 60) && k.fronts.some(([a, t]) => a === "WPS" && t), "老师接手：谁都不动手，乙的软件拿到前面给老师");
    run.giveBack(); await sleep(150);
    assert.ok(k.log.some((x) => x.at > tT + 300), "还回来以后接着做");
    run.pause("p"); const nP = llm.calls.filter((c) => c.title === "甲").length; await sleep(300);
    assert.ok(llm.calls.filter((c) => c.title === "甲").length <= nP + 1, "暂停的线不再往下想");
    run.stop();
    const res = await run.wait();
    assert.ok(res.lanes.every((l) => ["stopped", "done"].includes(l.state)), "停下：每条线都停了：" + JSON.stringify(res.lanes.map((l) => l.state)));
    ok("老师一动鼠标键盘，所有 gui 线停下、老师停手几秒后接着做；老师接手某条线（窗口拿到前面给老师）、还回来接着做；暂停一条、全部停下");
  }

  // ---------------- 一句话目标让大模型拆 ----------------
  {
    const llm = fakeLLM({}, 10), { kit } = fakeKit();
    const p = await CD.create({ llm, kit }).plan("在酷狗里找周杰伦的歌单，再在 WPS 里建个表把歌名填进去");
    assert.ok(p.lanes.length === 3 && p.lanes.find((l) => l.id === "c").needs.length === 2 && p.lanes.find((l) => l.id === "c").needs.includes("b"), "拆成三条：找歌单、建表同时做，填表等它们：" + JSON.stringify(p.lanes.map((l) => [l.id, l.needs])));
    ok("只给一句话：让大模型拆成几条线，再洗一遍（同一个软件的排好先后）");
  }

  // ---------------- 接上真的 pc.js（假桌面）：线里的工具、切窗口 ----------------
  {
    const fs = require("fs"), os = require("os"), path = require("path");
    const PC = require("../core/pc"), FD = require("./fake-desktop");
    const d = FD.create({});
    let stage = null;
    const pc = PC.create({ driver: d.drv, workdir: fs.mkdtempSync(path.join(os.tmpdir(), "cd-")), rng: () => 0.5, sight: true, debugFind: false, stage: () => stage });
    const kit = pc.laneKit({});
    const names = kit.tools("gui").map((t) => t.name);
    assert.ok(names.includes("pc_find") && names.includes("pc_click") && names.includes("pc_type") && !names.some((n) => ["pc_focus", "pc_windows", "pc_open", "pc_wait", "pc_watch", "pc_health"].includes(n)), "gui 线只拿到动手、看的工具，切窗口 / 开软件 / 干等不给：" + names.join(","));
    assert.deepEqual(kit.tools("cmd").map((t) => t.name).sort(), ["cmd_run", "file_read", "file_write"]);
    assert.equal(await kit.ensure({ app: "酷狗音乐" }), false, "酷狗开着：不用再开");
    assert.ok(await kit.front({ app: "酷狗音乐" }), "切到酷狗（按别名找到 KuGou 的窗口）");
    assert.ok(!d.st.placed && d.st.focused.length >= 1, "操控台没开：只切过去，不挪窗口");
    stage = { x: 320, y: 90, w: 1280, h: 860 };
    await kit.front({ app: "酷狗" });
    assert.deepEqual(d.st.placed[0].r, stage, "操控台开着：先把软件放进舞台再切过去");
    await kit.front({ app: "酷狗" }, { teacher: true });
    assert.equal(d.st.placed.length, 1, "老师接手时不挪窗口（老师自己摆）");
    stage = null;
    await assert.rejects(kit.front({ app: "Photoshop" }), /没找到「Photoshop」/);
    assert.ok(kit.userIdleMs() > 1e6, "老师没动过鼠标");
    // 一条真的 gui 线：在酷狗里搜歌
    const scripts = { 搜歌: [[["pc_find", { what: "搜索框" }]], [["pc_type", { text: "周杰伦", enter: true }]], [["lane_done", { result: "搜到了" }]]], 记下来: ["记好了"] };
    const res = await CD.create({ llm: fakeLLM(scripts, 20), kit }).start({ goal: "x", lanes: [{ id: "s", title: "搜歌", kind: "gui", app: "酷狗", todo: "搜周杰伦" }, { id: "n", title: "记下来", kind: "think", todo: "记", needs: ["s"] }] }).wait();
    await d.waitIdle();
    assert.ok(res.ok && d.st.search === "周杰伦", "真的在假桌面上搜了：" + JSON.stringify(res.lanes) + " 搜索框：" + d.st.search);
    ok("接上真的 pc.js：gui 线只拿到看和动手的工具（切窗口、开软件、干等由指挥统一做）；按软件名的别名找窗口；在假桌面上真的搜了歌");
  }
  console.log("宏观并行：全部通过");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
