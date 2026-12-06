// 多个助手一起干活（core/team.js）+ 省 token（agent.js 压缩历史、xiaozhi.js 提示词不变的部分在前）
"use strict";
const assert = require("assert"), fs = require("fs"), path = require("path"), os = require("os");
const TEAM = require("../core/team");
const AG = require("../core/agent");
const ok = (m) => console.log("✓ " + m);
const P = (v, ms = 20) => { const p = new Promise((r) => setTimeout(() => r(v), ms)); p.abort = () => {}; return p; };

(async () => {
  // ---------- 助手们同时做：干活模型、不带历史、只能查、限长、出错照实交 ----------
  const calls = []; let live = 0, peak = 0;
  const llm = { chat: (msgs, opt) => {
    calls.push({ msgs, opt }); live++; peak = Math.max(peak, live);
    const u = msgs[1].content, done = (v) => { const p = P(v, 30); p.then(() => live--); return p; };
    if (/第 3 件/.test(u)) { const p = Promise.reject(new Error("网断了")); p.abort = () => {}; live--; return p; }
    if (/第 1 件/.test(u) && msgs.length === 2) return done({ content: "", tool_calls: [{ id: "t1", function: { name: "web_search", arguments: '{"q":"A 校"}' } }] });
    if (/第 2 件/.test(u)) return done({ content: "长".repeat(5000), tool_calls: [] });
    return done({ content: "结论：" + u.slice(0, 10), tool_calls: [] });
  } };
  const ran = [];
  const tools = [{ name: "web_search", desc: "搜", params: { q: { type: "string" } }, run: async (a) => { ran.push(a.q); return { hits: ["x"] }; } },
    { name: "apply_leave", desc: "请假", params: {}, run: async () => { throw new Error("不该被调"); } }];
  const ev = [];
  const team = TEAM.create({ llm, tools: () => tools, worker: () => "deepseek/deepseek-flash", workerName: () => "DeepSeek · Flash", onEvent: (e) => ev.push(e), concurrency: 2 });
  await assert.rejects(team.run({ tasks: [{ title: "一件", todo: "做" }] }), /至少两件/);
  const r = await team.run({ goal: "比较三所学校的计算机专业", tasks: [{ title: "A 校", todo: "查 A 校" }, { title: "B 校", todo: "查 B 校" }, { title: "C 校", todo: "查 C 校" }, { title: "D 校", todo: "查 D 校" }] });
  assert.equal(r.helpers, 4); assert.equal(r.ok, 3); assert.equal(r.results[2].ok, false); assert.match(r.results[2].error, /网断了/);
  assert.ok(r.results[1].result.length < 1700 && /后面省了/.test(r.results[1].result), "每份结果限长");
  assert.match(r.results[0].result, /结论/); assert.deepEqual(ran, ["A 校"], "助手能联网查");
  assert.ok(calls.every((c) => c.opt.model === "deepseek/deepseek-flash" && c.opt.think === false), "用干活模型、不开思考");
  assert.ok(calls.every((c) => c.msgs.length <= 4 && /总任务：比较三所学校/.test(c.msgs[1].content)), "不带整段对话，只有总任务和自己那一件");
  const names = new Set(calls.flatMap((c) => (c.opt.tools || []).map((t) => t.function.name))); assert.ok(names.has("web_search") && !names.has("apply_leave"), "只能查、不能办");
  assert.ok(peak <= 2, "同时做的不超过设定的个数（" + peak + "）");
  assert.ok(ev.some((e) => e.stage === "plan" && e.tasks.length === 4) && ev.filter((e) => e.stage === "done").length === 4, "进度报给界面");
  ok("多个助手同时做：用便宜的干活模型、不开思考、只拿总任务和自己那件；只能查不能办；结果限长；做不成的照实交；同时做几个可以设");

  const solo = TEAM.create({ llm, tools: () => [], worker: () => "local", concurrency: 3 }); peak = 0;
  await solo.run({ tasks: [{ title: "甲", todo: "做甲" }, { title: "乙", todo: "做乙" }] }); assert.equal(peak, 1, "本机模型一次只做一件");
  ok("干活模型是本机：一件一件做");

  // ---------- 多模型协同：角色各用各的模型；按职责自动挑（也能指定）；审稿人最后挑错；本机的排队、云端的同时做 ----------
  {
    const seen2 = []; let liveL = 0, peakL = 0;
    const llm2 = { chat: (msgs, opt) => {
      seen2.push({ sys: msgs[0].content, user: msgs[msgs.length - 1].content, model: opt.model, tools: (opt.tools || []).map((t) => t.function.name) });
      if (opt.model === "local") { liveL++; peakL = Math.max(peakL, liveL); }
      const p = P(/审稿人/.test(msgs[0].content) ? { content: "第 2 份把 2026 写成了 2025，要改", tool_calls: [] } : { content: "结论：好", tool_calls: [] }, 25);
      p.then(() => { if (opt.model === "local") liveL--; }); return p;
    } };
    const crew = [{ name: "研究员", duty: "查资料、找事实和数据", model: "ds/flash", modelName: "Flash", tools: "read" },
      { name: "写手", duty: "写讲稿、方案、出题", model: "ds/pro", modelName: "Pro", tools: "read" },
      { name: "本机助理", duty: "整理格式", model: "local", modelName: "捞小智v1", tools: "none" },
      { name: "审稿人", duty: "", model: "ds/pro", modelName: "Pro", tools: "none", reviewer: true }];
    const ev2 = [];
    const t2 = TEAM.create({ llm: llm2, tools: () => tools, crew: () => crew, onEvent: (e) => ev2.push(e), concurrency: 4 });
    assert.match(t2.tool.desc, /研究员/); assert.match(t2.tool.desc, /审稿人/);
    const r = await t2.run({ goal: "做一份校运会方案", tasks: [{ title: "查往年数据", todo: "查往年校运会的项目和报名人数" }, { title: "写方案", todo: "写一份方案初稿" },
      { title: "排版甲", todo: "把格式整理一下", role: "本机助理" }, { title: "排版乙", todo: "把表格整理一下", role: "本机助理" }] });
    const by = (title) => seen2.find((x) => x.user.includes(title));
    assert.equal(by("查往年数据").model, "ds/flash", "查资料的交给研究员（便宜的模型）");
    assert.equal(by("写方案").model, "ds/pro", "写的交给写手");
    assert.ok(by("查往年数据").tools.includes("web_search") && !by("排版甲").tools.length, "能不能查资料按角色来");
    assert.match(by("写方案").sys, /你在团队里的角色：写手/);
    assert.equal(peakL, 1, "本机模型的角色排队做");
    assert.ok(r.review && /2026/.test(r.review.notes) && r.review.by === "审稿人", "审稿人最后挑错，意见交给捞小智汇总时改");
    assert.equal(seen2.filter((x) => /审稿人/.test(x.sys)).length, 1); assert.equal(r.results[1].role, "写手");
    assert.ok(ev2.find((e) => e.stage === "plan").tasks[0].startsWith("研究员："), "界面上看得到谁做哪件");
    const r2 = await t2.run({ review: false, tasks: [{ title: "甲", todo: "查甲" }, { title: "乙", todo: "查乙" }] });
    assert.ok(!r2.review, "这次不要审稿也行");
    assert.equal(TEAM.pickRole({ title: "建模", todo: "设计一间教室的 3D 部件和尺寸" }, [{ name: "写手", duty: "写文章" }, { name: "3D 规划师", duty: "设计场景" }]).name, "3D 规划师", "自定义的角色也能按职责挑中");
  }
  ok("多模型协同：研究员 / 写手 / 审稿人各用各的模型；按职责自动挑（也能指定）；审稿人最后挑错；本机的排队，云端的同时做");

  // ---------- 一句话里做很多步：早先的工具结果压短；老师的话不会被挤掉；模型说太长了就压得更狠再试一次 ----------
  {
    const sent = []; let k = 0, threw = false;
    const tc = (i) => ({ id: "s" + i, type: "function", function: { name: "big", arguments: JSON.stringify({ step: i }) } });   // 一步一步不一样（一模一样的调用、一模一样的结果连着 8 次，现在算原地打转）
    const llm3 = { start: async () => {}, chat: (msgs) => {
      sent.push(msgs);
      if (k === 12 && !threw) { threw = true; const p = Promise.reject(new Error("AI 服务出错（400）：This model's maximum context length is 131072 tokens")); p.abort = () => {}; return p; }
      return P(k++ < 30 ? { content: "", tool_calls: [tc(k)] } : { content: "做完了", tool_calls: [] }, 1);
    } };
    const ev4 = [];
    const ag4 = AG.create({ llm: llm3, deck: () => null, ppt: false, tools: [{ name: "big", desc: "x", params: {}, run: async () => ({ text: "长".repeat(3000) }) }], system: "规则", onEvent: (e) => ev4.push(e), maxRounds: 40, maxResult: 6000 });
    await ag4.send("搭一座悬索桥，三十步");
    const lastSent = sent[sent.length - 1];
    assert.ok(lastSent.some((m) => m.role === "user" && /悬索桥/.test(m.content)), "做到第 30 步，老师的话还在");
    const tools4 = lastSent.filter((m) => m.role === "tool");
    assert.ok(tools4.slice(-6).every((m) => m.content.length > 2900) && tools4.slice(0, -6).every((m) => m.content.length < 700), "最近 6 步的结果是全的，更早的压短了");
    const retry = sent[13]; assert.ok(retry.filter((m) => m.role === "tool" && m.content.length > 2900).length <= 2, "模型说太长了：压得更狠再试");
    assert.ok(ev4.some((e) => e.type === "note" && /压短/.test(e.text)) && ev4[ev4.length - 1].type === "done" && !ev4.some((e) => e.type === "error"), "没报错，接着做完了");
  }
  ok("一句话做很多步：早先的工具结果压短、老师的话不丢；模型说超长了就压得更狠自动再试，不报错");

  // ---------- 省 token：上一句以前的长工具结果、长回答压短；超过预算从最早的丢 ----------
  const seen = [];
  const big = "课表".repeat(2000);
  const fake = { start: async () => {}, chat: (msgs, opt) => { seen.push(JSON.parse(JSON.stringify(msgs))); const last = msgs[msgs.length - 1];
    if (last.role === "user" && /课表/.test(last.content)) return P({ content: "", tool_calls: [{ id: "c1", type: "function", function: { name: "get_timetable", arguments: "{}" } }] }, 1);
    return P({ content: last.role === "tool" ? "长回答".repeat(800) : "好的", tool_calls: [] }, 1); } };
  const ag = AG.create({ llm: fake, deck: () => null, ppt: false, tools: [{ name: "get_timetable", desc: "课表", params: {}, run: async () => ({ text: big }) }], system: "规则", maxResult: 6000 });
  await ag.send("看看我的课表");
  const first = seen[seen.length - 1]; assert.ok(first.find((m) => m.role === "tool").content.length > 3900, "这一句里工具结果是全的");
  await ag.send("那明天呢");
  const after = seen[seen.length - 1];
  assert.ok(after.find((m) => m.role === "tool").content.length < 400, "上一句的工具结果压短了"); assert.ok(after.filter((m) => m.role === "assistant" && m.content.length > 1300).length === 0, "上一句的长回答也压短了");
  assert.ok(!JSON.stringify(after).includes('"_c"'), "内部标记不发出去");
  const ag2 = AG.create({ llm: { start: async () => {}, chat: (msgs) => { seen.push(msgs); return P({ content: "答".repeat(1000), tool_calls: [] }, 1); } }, deck: () => null, ppt: false, tools: [], system: "规则", maxChars: 6000 });
  for (let i = 0; i < 12; i++) await ag2.send("第 " + i + " 个问题");
  const last = seen[seen.length - 1]; const chars = last.reduce((n, m) => n + String(m.content).length, 0);
  assert.ok(chars < 8000, "超过预算从最早的丢（" + chars + " 字）"); assert.match(last[last.length - 1].content, /第 11 个问题/); assert.equal(last[1].role, "user");
  ok("省 token：上一句以前的长工具结果只留开头、长回答截短（每问一句压一次，缓存照样命中）；对话太长从最早的一问一答开始丢");

  // ---------- 捞小智：大任务带上 team_work；提示词不变的规则在前、这一句的情况在最后 ----------
  const XZ = require("../core/xiaozhi");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xz-team-"));
  const x = XZ.create({ dir, llm: { start: async () => {}, chat: () => P({ content: "好", tool_calls: [] }, 1) }, web: false, mindmap: false });
  await x.ready();
  assert.ok(x.tools.some((t) => t.name === "team_work"));
  assert.ok(!x.pick("明天有什么课？").has("team_work")); assert.ok(x.pick("帮我对比一下三门选修课哪门好").has("team_work"));
  x.setTeam(true); assert.ok(x.pick("你好").has("team_work"), "开了「多个助手一起做」就一直带"); x.setTeam(false);
  ok("捞小智：说的是大任务（对比、整理、一整套…）或者开了「多个助手一起做」才带上 team_work，平时不带（省上下文）");
  console.log("多个助手 + 省 token：全部通过");
})().catch((e) => { console.error(e); process.exit(1); });
