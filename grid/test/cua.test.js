// 直驱（看着屏幕一步步操作电脑）的离线测试：不碰真电脑、不问真模型
"use strict";
const assert = require("assert");
const path = require("path");
const R = require(path.join(__dirname, "..", "app", "ppt", "raster.js"));
const CUA = require("../app/cua");
const ok = (m) => console.log("✓ " + m);

(async () => {
  // 1. 认模型的回答
  assert.deepEqual(CUA.parseAct('```json\n{"think":"点搜索","act":"click","n":3}\n```'), { think: "点搜索", act: "click", n: 3 });
  assert.equal(CUA.parseAct('<|begin_of_box|>{"act":"done","say":"好了"}<|end_of_box|>').say, "好了");
  assert.equal(CUA.parseAct("我觉得应该点一下"), null);
  ok("认模型的回答：包在 ```json 里、带 <|begin_of_box|> 都认得；不是 JSON 不乱猜");

  // 2. 哪些话交给直驱
  for (const t of ["打开网易云音乐放晴天", "帮我在百度搜一下光合作用的视频", "把桌面上的第三课发到班级群", "点一下右上角的登录", "关掉这个网页"]) assert.ok(CUA.wantsHands(t), t);
  for (const t of ["光合作用是什么", "帮我做一份讲光合作用的PPT", "把这一页的标题改成红色", "出几道分数加法的题", "为什么天是蓝的"]) assert.ok(!CUA.wantsHands(t), t);
  ok("让电脑做事（打开、搜、发、点、关）交给直驱；问问题、做课件、改 PPT 还交给大脑");

  // 3. 一件事从头做到尾：点编号 → 打字回车 → 问老师确定 → 点坐标 → 做完
  let screen = 0;
  const shot = () => R.make(1920, 1080, screen % 2 ? [40, 40, 40] : [240, 240, 240]);
  const inputs = [], asked = [], steps = [], confirms = [];
  const script = [
    '{"think":"先点搜索框","act":"click","n":2}',
    '{"think":"打字","act":"type","text":"光合作用 视频","enter":true}',
    '{"think":"要发出去，先问","act":"confirm","say":"发到班级群"}',
    '{"think":"点发送","act":"click","box":[900,950,960,990]}',
    '{"act":"done","say":"发好了"}',
  ];
  const view = () => ({ screen: { w: 1920, h: 1080 }, entities: [
    { id: 1, kind: "window", box: { x: 0, y: 0, w: 1920, h: 1080 } },
    { id: 2, kind: "control", box: { x: 100, y: 50, w: 200, h: 40 }, name: "返回" },
    { id: 3, kind: "control", box: { x: 800, y: 50, w: 400, h: 40 }, text: { value: "搜索" } },
    { id: 4, kind: "panel", box: { x: 0, y: 0, w: 1920, h: 1000 } },
  ] });
  const C = CUA.create({ raster: R, grab: async () => shot(), view, sleep: async () => {},
    input: async (ev) => { inputs.push(ev); if (ev.some((e) => e.t === "up" || e.t === "text" || (e.t === "key" && !e.down))) screen++; return { sent: ev.length }; },
    keyEvents: (c) => [{ t: "key", vk: c === "enter" ? 13 : 0, down: true }, { t: "key", vk: c === "enter" ? 13 : 0, down: false }],
    ask: async (m) => { asked.push(m); return script.shift(); } });
  const r = await C.run("在班级群里发光合作用的视频", { onStep: (t) => steps.push(t), confirm: async (w) => { confirms.push(w); return true; } });
  assert.ok(r.ok && r.say === "发好了", JSON.stringify(r));
  const clicks = inputs.filter((e) => e[0].t === "move" && e.length >= 3).map((e) => [Math.round(e[1].x * 1920), Math.round(e[1].y * 1080)]);
  assert.deepEqual(clicks[0], [1000, 70], "点 2 号框（「搜索」）的正中");
  assert.deepEqual(clicks[1], [Math.round(0.93 * 1920), Math.round(0.97 * 1080)], "没框住的按 0～1000 坐标点");
  assert.ok(inputs.some((e) => e[0].t === "text" && e[0].s === "光合作用 视频"), "打字");
  assert.ok(inputs.some((e) => e[0].t === "key" && e[0].vk === 13), "回车");
  assert.deepEqual(confirms, ["发到班级群"], "收不回来的事先问老师");
  const u = asked[1][1].content;
  assert.ok(u[0].image_url.url.startsWith("data:image/"), "每一步都给模型看截图");
  assert.ok(/2:搜索/.test(u[1].text) && /1:返回/.test(u[1].text), "框出来的东西带编号和字：" + u[1].text);
  assert.ok(/点了2 号「搜索」，屏幕变了/.test(asked[1][1].content[1].text), "告诉模型上一步做了什么、屏幕变没变");
  assert.ok(/老师已经同意：发到班级群/.test(asked[3][1].content[1].text));
  assert.ok(steps.includes("看一下屏幕") && steps.includes("先点搜索框"), "灵动条上显示在做哪一步");
  ok("直驱做完一件事：点编号框、打字回车、发之前问老师、点坐标、做完一句话告诉老师；每步带截图、编号、做过的和屏幕变没变");

  // 4. 老师没说确定：不做
  script.length = 0; script.push('{"act":"confirm","say":"删掉这个文件"}', '{"act":"click","n":1}');
  const r2 = await C.run("删掉它", { confirm: async () => false });
  assert.ok(!r2.ok && /没有删掉这个文件/.test(r2.say));
  ok("老师没说「确定」：收不回来的那一步不做，说清楚");

  // 5. 同一步一直没用：停下
  screen = 0; const stuck = CUA.create({ raster: R, grab: async () => shot(), view, sleep: async () => {}, input: async () => ({ sent: 1 }), keyEvents: () => [], ask: async () => '{"act":"click","n":1}' });
  const r3 = await stuck.run("点返回");
  assert.ok(!r3.ok && /好几次都没反应/.test(r3.say), JSON.stringify(r3));
  ok("同一步点了好几次屏幕都没变：停下来，不瞎点");

  // 6. 老师说停：马上停；看图模型用不了：告诉上面（交回大脑）
  let release; const gate = new Promise((res) => (release = res));
  const slow = CUA.create({ raster: R, grab: async () => shot(), view, sleep: async () => {}, input: async () => ({ sent: 1 }), keyEvents: () => [], ask: async () => { await gate; return '{"act":"click","n":1}'; } });
  const p = slow.run("点返回"); await new Promise((res) => setTimeout(res, 5)); slow.stop(); release();
  assert.ok((await p).stopped);
  const none = CUA.create({ raster: R, grab: async () => shot(), view, input: async () => ({}), keyEvents: () => [], ask: async () => { throw new Error("没登录"); } });
  await assert.rejects(none.run("打开微信"), (e) => e.noModel === true);
  ok("说「停」马上停；看图模型用不了时报出来（实时模式就交回大脑）");

  console.log("直驱：全部通过");
})().catch((e) => { console.error(e); process.exit(1); });
