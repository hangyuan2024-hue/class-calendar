// 看我做一遍：老师示范一遍，捞小智记下来，以后一句话照着做（离线：假的钩子、假的屏幕）
"use strict";
const assert = require("assert");
const path = require("path");
const R = require(path.join(__dirname, "..", "app", "ppt", "raster.js"));
const TEACH = require("../app/teach");
const CUA = require("../app/cua");
const ok = (m) => console.log("✓ " + m);

(async () => {
  // 屏幕：左上一个深色的「PowerPoint」图标、中间一个深色的「新建」按钮
  let moved = false;
  const screen = () => { const im = R.make(1920, 1080, [235, 235, 235]); R.fill(im, 80, 80, 60, 60, [200, 60, 30]); R.fill(im, moved ? 1100 : 900, 500, 120, 40, [30, 30, 30]); return im; };
  let t = 0, userCb = null; const labels = [];
  const T = TEACH.create({ now: () => t, grab: async () => screen(), watchUser: (fn) => { userCb = fn; return () => { userCb = null; }; },
    labelOf: async (im, p) => { labels.push(p); return p.x < 0.1 ? "PowerPoint" : "新建"; } });
  T.start(); await new Promise((r) => setTimeout(r, 10));
  assert.ok(userCb, "学的时候听老师的手");
  t = 500; userCb({ k: "d", b: 0, x: 110 / 1920, y: 110 / 1080 }); t = 700; userCb({ k: "d", b: 0, x: 110 / 1920, y: 110 / 1080 });   // 双击 PowerPoint
  t = 4000; userCb({ k: "d", b: 0, x: 960 / 1920, y: 520 / 1080 });   // 等了一会儿，点「新建」
  t = 4500; for (let i = 0; i < 5; i++) userCb({ k: "kd", vk: 0, p: 1 });   // 打了几个字（不知道是什么）
  t = 5000; userCb({ k: "kd", vk: 83, mods: ["Ctrl"] });   // ctrl+s
  t = 5200; userCb({ k: "kd", vk: 115, mods: ["Alt"] });   // alt+f4：收不回来，不学
  t = 5400; userCb({ k: "w", d: -120, x: 0.5, y: 0.5 }); userCb({ k: "w", d: -120, x: 0.5, y: 0.5 });
  assert.equal(T.count(), 5);
  const r = await T.stop();
  assert.ok(!userCb, "学完不再听");
  const acts = r.steps.map((s) => s.act + (s.label ? ":" + s.label : "") + (s.keys ? ":" + s.keys : "") + (s.double ? ":双击" : "") + (s.s ? ":" + s.s : ""));
  assert.deepEqual(acts, ["click:PowerPoint:双击", "wait:3", "click:新建", "key:ctrl+s", "scroll"], JSON.stringify(acts));
  assert.equal(r.typed, 1, "打的字只记「这里打过字」，不记是什么");
  assert.ok(!JSON.stringify(r.steps).includes("_im"), "屏幕不存下来");
  assert.ok(r.steps[0].tpl && r.steps[2].tpl, "记下点的那一小块的样子");
  ok("看我做一遍：记下点了哪（双击也认得、点的是什么）、等了多久、快捷键、滚轮；打的字不记是什么；关窗口这种不学；屏幕不存");

  // 学会了：一句话照着做——屏幕没变就直接点老地方（不问看图模型）；挪了地方按字找
  const ins = []; let asks = 0;
  const C = CUA.create({ raster: R, grab: async () => screen(), view: () => null, sleep: async () => {}, backends: async () => [{ model: "gui-plus", protocol: "qwen" }],
    input: async (ev) => { ins.push(ev); return { sent: 1 }; }, keyEvents: (c) => [{ t: "key", vk: c, down: true }],
    ask: async (m) => { asks++; const q = m[1].content[0].text; if (/只点一下屏幕上的「新建」/.test(q)) return 'Action: 点\n<tool_call>{"name":"computer_use","arguments":{"action":"left_click","coordinate":[602,281]}}</tool_call>'; return 'Action: 好\n<tool_call>{"name":"computer_use","arguments":{"action":"terminate","status":"success"}}</tool_call>'; } });
  const desc = C.teach("上课准备", r.steps, "上课准备好了");
  assert.ok(/点「PowerPoint」 → 点「新建」 → 按 ctrl\+s/.test(desc), desc);
  assert.ok(C.hasSkill("上课准备吧"));
  let res = await C.run("上课准备");
  assert.ok(res.ok && res.learned && res.say === "上课准备好了" && asks === 0, JSON.stringify(res) + asks);
  const clicks = ins.filter((e) => e.some((q) => q.t === "down")).map((e) => [Math.round(e[0].x * 1920), Math.round(e[0].y * 1080)]);
  assert.deepEqual(clicks, [[110, 110], [960, 520]], "屏幕和教的时候一样：直接点老地方");
  assert.ok(ins[0].filter((q) => q.t === "down").length === 2, "双击");
  assert.ok(ins.some((e) => e[0].vk === "ctrl+s"));
  // 「新建」挪了地方：老地方不像了，按字问看图模型在哪
  moved = true; ins.length = 0; asks = 0;
  res = await C.run("上课准备");
  assert.ok(res.ok && asks === 1, JSON.stringify(res) + asks);
  const c2 = ins.filter((e) => e.some((q) => q.t === "down")).map((e) => [Math.round(e[0].x * 1920), Math.round(e[0].y * 1080)]);
  assert.deepEqual(c2[1], [Math.round(0.602 * 1920), Math.round((281 / 563) * 1080)], "挪了地方：按「新建」两个字找到新位置");
  assert.ok(C.hasSkill("上课准备"), "老师亲手教的不会因为一次对不上就删掉");
  ok("学会了：说名字照着做——屏幕没变直接点老地方、不问看图模型；按钮挪了地方按上面的字找；老师教的不会随便删");
  console.log("看我做一遍：全部通过");
})().catch((e) => { console.error(e); process.exit(1); });
