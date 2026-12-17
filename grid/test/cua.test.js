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
  const clicks = inputs.filter((e) => e[0].t === "move" && e.length >= 3).map((e) => [Math.round(e[0].x * 1920), Math.round(e[0].y * 1080)]);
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
  assert.ok(!r3.ok && /好几次/.test(r3.say), JSON.stringify(r3));
  ok("同一步点了好几次屏幕都没变：停下来，不瞎点");

  // 6. 老师说停：马上停；看图模型用不了：告诉上面（交回大脑）
  let release; const gate = new Promise((res) => (release = res));
  const slow = CUA.create({ raster: R, grab: async () => shot(), view, sleep: async () => {}, input: async () => ({ sent: 1 }), keyEvents: () => [], ask: async () => { await gate; return '{"act":"click","n":1}'; } });
  const p = slow.run("点返回"); await new Promise((res) => setTimeout(res, 5)); slow.stop(); release();
  assert.ok((await p).stopped);
  const none = CUA.create({ raster: R, grab: async () => shot(), view, input: async () => ({}), keyEvents: () => [], ask: async () => { throw new Error("没登录"); } });
  await assert.rejects(none.run("打开微信"), (e) => e.noModel === true);
  ok("说「停」马上停；看图模型用不了时报出来（实时模式就交回大脑）");

  // 7. 专门模型的说法：阿里 GUI-Plus（<tool_call> + 1000x1000）、豆包 UI-TARS（Thought / Action）
  let q = CUA.parseQwen('Action: 点击搜索框\n<tool_call>\n{"name": "computer_use", "arguments": {"action": "left_click", "coordinate": [500, 65]}}\n</tool_call>');
  assert.equal(q.act, "click"); assert.deepEqual(q.pt, { x: 0.5, y: 0.065 }); assert.equal(q.think, "点击搜索框");
  q = CUA.parseQwen('Action: 输入\n<tool_call>{"name":"computer_use","arguments":{"action":"type","text":"光合作用\\n"}}</tool_call>'); assert.ok(q.act === "type" && q.text === "光合作用" && q.enter);
  q = CUA.parseQwen('Action: 复制\n<tool_call>{"name":"computer_use","arguments":{"action":"key","keys":["ctrl","c"]}}</tool_call>'); assert.equal(q.keys, "ctrl+c");
  q = CUA.parseQwen('Action: 完成\n<tool_call>{"name":"computer_use","arguments":{"action":"terminate","status":"success"}}</tool_call>'); assert.equal(q.act, "done");
  q = CUA.parseQwen('Action: 发送前问一下\n<tool_call>{"name":"computer_use","arguments":{"action":"interact","text":"发给王老师"}}</tool_call>'); assert.ok(q.act === "confirm" && q.say === "发给王老师");
  let u2 = CUA.parseTars("Thought: 先点地址栏。\nAction: click(start_box='<|box_start|>(312,45)<|box_end|>')"); assert.ok(u2.act === "click" && Math.abs(u2.pt.x - 0.312) < 1e-9 && u2.think === "先点地址栏。");
  u2 = CUA.parseTars("Thought: 打字\nAction: type(content='bilibili.com\\n')"); assert.ok(u2.act === "type" && u2.text === "bilibili.com" && u2.enter);
  u2 = CUA.parseTars("Thought: x\nAction: hotkey(key='ctrl l')"); assert.equal(u2.keys, "ctrl+l");
  u2 = CUA.parseTars("Thought: 好了\nAction: finished(content='已经打开B站')"); assert.ok(u2.act === "done" && u2.say === "已经打开B站");
  u2 = CUA.parseTars("Thought: 需要扫码登录\nAction: call_user()"); assert.equal(u2.act, "ask");
  u2 = CUA.parseTars("Thought: 要发送消息了，先问老师\nAction: call_user()"); assert.equal(u2.act, "confirm");
  ok("专门模型的说法都认得：GUI-Plus 的 <tool_call>（点、打字带回车、按键、完成、先问）、UI-TARS 的 Thought/Action（点、打字、热键、完成、要人帮忙）");

  // 8. 用专门模型：不画框、点的落在本机认出的按钮里就对准正中；点「发送」本机先问老师；第一个用不了换下一个
  {
    screen = 0; const ins = [], cf = [], used = [];
    const view2 = () => ({ screen: { w: 1920, h: 1080 }, entities: [{ id: 9, kind: "control", box: { x: 1700, y: 1000, w: 120, h: 40 }, text: { value: "发送" } }] });
    const say = ['Action: 点发送\n<tool_call>{"name":"computer_use","arguments":{"action":"left_click","coordinate":[916,540]}}</tool_call>',
      'Action: 完成\n<tool_call>{"name":"computer_use","arguments":{"action":"answer","text":"发好了"}}</tool_call>'];
    const C2 = CUA.create({ raster: R, grab: async () => shot(), view: view2, sleep: async () => {}, backends: async () => [{ model: "doubao-x", protocol: "tars" }, { model: "gui-plus", protocol: "qwen" }],
      input: async (ev) => { ins.push(ev); screen++; return { sent: 1 }; }, keyEvents: () => [],
      ask: async (m, model) => { used.push(model); if (model === "doubao-x") throw new Error("没开通"); assert.ok(/1000x1000/.test(m[0].content)); return say.shift(); } });
    const r = await C2.run("把这句话发出去", { confirm: async (w) => { cf.push(w); return true; } });
    assert.ok(r.ok && r.say === "发好了" && r.model === "gui-plus", JSON.stringify(r));
    assert.deepEqual(used.slice(0, 2), ["doubao-x", "gui-plus"], "第一个用不了换下一个");
    assert.deepEqual(cf, ["发送"], "点「发送」之前本机先问老师");
    const c = ins.find((e) => e[0].t === "move"); assert.deepEqual([Math.round(c[0].x * 1920), Math.round(c[0].y * 1080)], [1760, 1020], "落在「发送」按钮里：对准按钮正中");
    ok("专门模型：一个用不了换下一个；点的落在本机认出的按钮里就对准正中；点「发送」之前先问老师");
  }
  // 9. 专门模型看的是一张正好 1000×1000 的图（屏幕等比缩进去、左上对齐），坐标不会因为「相对 / 像素」两种说法点偏；点到下面黑的空白处不点
  {
    const pics = [], ins = [];
    const C3 = CUA.create({ raster: R, grab: async () => shot(), view: () => null, sleep: async () => {}, backends: async () => [{ model: "gui-plus", protocol: "qwen" }],
      encode: (im) => { pics.push([im.w, im.h]); return "data:image/jpeg;base64,AA=="; }, input: async (ev) => { ins.push(ev); return { sent: 1 }; }, keyEvents: () => [],
      ask: (() => { const q = ['Action: 点任务栏\n<tool_call>{"name":"computer_use","arguments":{"action":"left_click","coordinate":[500,800]}}</tool_call>',
        'Action: 点任务栏上的记事本\n<tool_call>{"name":"computer_use","arguments":{"action":"left_click","coordinate":[500,550]}}</tool_call>',
        'Action: 好了\n<tool_call>{"name":"computer_use","arguments":{"action":"terminate","status":"success"}}</tool_call>']; return async (m) => { asked2.push(m); return q.shift(); }; })() });
    const asked2 = [];
    const r = await C3.run("打开记事本");
    assert.ok(r.ok, JSON.stringify(r));
    assert.ok(pics.every((p) => p[0] === 1000 && p[1] === 1000), "给模型的图正好 1000×1000：" + JSON.stringify(pics));
    const clicks = ins.filter((e) => e[0].t === "move" && e.some((x) => x.t === "down"));
    assert.equal(clicks.length, 1, "点到黑色空白处的那一步不点");
    assert.deepEqual([Math.round(clicks[0][0].x * 1920), Math.round(clicks[0][0].y * 1080)], [960, Math.round((550 / 563) * 1080)], "1000 格 → 屏幕：横着按 1000、竖着按图里屏幕那一块的高");
    assert.ok(/截图外面/.test(asked2[1][1].content[0].text), "告诉模型点歪了");
    ok("专门模型：屏幕等比缩进 1000×1000 的图，相对坐标、像素坐标是同一个数，不会点偏；点到图下面的空白处不点、告诉它点歪了");
  }

  // 10. 喊停、老师接手、太久、一直点同一个地方：都马上停，不再动鼠标
  {
    let userCb = null, offed = 0; const ins = [];
    const mk = (ask, extra = {}) => CUA.create({ raster: R, grab: async () => shot(), view: () => null, sleep: async () => {}, backends: async () => [{ model: "gui-plus", protocol: "qwen" }],
      input: async (ev) => { ins.push(ev); return { sent: 1 }; }, keyEvents: () => [], watchUser: (fn) => { userCb = fn; return () => { offed++; userCb = null; }; }, ask, ...extra });
    const click = 'Action: 点\n<tool_call>{"name":"computer_use","arguments":{"action":"left_click","coordinate":[300,300]}}</tool_call>';
    // 老师自己点了一下鼠标：停，之后一个都不发
    let n = 0; const C4 = mk(async () => { n++; if (n === 2) userCb({ k: "d", b: 0, x: 0.5, y: 0.5 }); return click; });
    let r = await C4.run("随便点点");
    assert.ok(r.stopped && /你动了鼠标/.test(r.say), JSON.stringify(r)); assert.equal(ins.length, 1, "老师一动，后面那一下就不点了"); assert.equal(offed, 1, "做完关掉钩子");
    // 鼠标一秒内大幅度动好几次也算接手；一点点抖不算
    ins.length = 0; n = 0; const C5 = mk(async () => { n++; if (n === 2) for (let i = 0; i < 6; i++) userCb({ k: "m", x: 0.1 * i, y: 0.5 }); return click; });
    r = await C5.run("随便点点"); assert.ok(r.stopped && ins.length === 1);
    // 同一个地方一直点（屏幕每次都有一点变化也算）：第 5 次停
    ins.length = 0; screen = 0; const C6 = CUA.create({ raster: R, grab: async () => shot(), view: () => null, sleep: async () => {}, backends: async () => [{ model: "gui-plus", protocol: "qwen" }],
      input: async (ev) => { ins.push(ev); screen++; return { sent: 1 }; }, keyEvents: () => [], ask: async () => click });
    r = await C6.run("点那里"); assert.ok(!r.ok && /同一个地方点了好几次/.test(r.say), JSON.stringify(r)); assert.equal(ins.length, 4, "点 4 次就停");
    // 太久：停
    ins.length = 0; let t = 0; const C7 = mk(async () => { await new Promise((q) => setTimeout(q, 30)); return click; });
    const p7 = C7.run("点那里", { maxMs: 50 }); r = await p7; assert.ok(!r.ok && /太久/.test(r.say), JSON.stringify(r));
    ok("老师自己点鼠标 / 按键 / 大幅度动鼠标：马上停、后面一下都不点、关掉钩子；同一个地方点 4 次就停；做太久停");
  }
  // 11. 先想后做：能直接做的直接做（站内搜索拼网址、打开程序、跟着打字），不用一步步点；剩下的才看屏幕
  {
    const P = CUA.parsePlan('```json\n{"steps":[{"do":"search","site":"bilibili","q":"光合作用 视频"},{"do":"keys","keys":"alt+f4"},{"do":"open_url","url":"javascript:alert(1)"}],"then":"","say":"搜出来了"}\n```');
    assert.deepEqual(P.steps, [{ do: "open_url", url: "https://search.bilibili.com/all?keyword=%E5%85%89%E5%90%88%E4%BD%9C%E7%94%A8%20%E8%A7%86%E9%A2%91", say: "在bilibili搜「光合作用 视频」" }], "网址这边拼；关窗口的快捷键、乱写的网址不做（后面的也不做了）：" + JSON.stringify(P.steps));
    assert.equal(CUA.parsePlan('{"steps":[{"do":"type","text":"乱打"}],"then":"x"}').steps.length, 0, "没先打开程序不准打字");
    const opened = [], ins = [], asked = [];
    const C = CUA.create({ raster: R, grab: async () => shot(), view: () => null, sleep: async () => {}, backends: async () => [{ model: "gui-plus", protocol: "qwen" }],
      input: async (ev) => { ins.push(ev); return { sent: 1 }; }, keyEvents: () => [], open: async (t) => { opened.push(t); return { ok: true }; },
      plan: async () => { throw new Error("常见的站内搜索不该问大脑"); },
      ask: async (m) => { asked.push(m); return ""; } });
    let r = await C.run("去B站搜光合作用");
    assert.ok(r.ok && r.planned && /光合作用/.test(r.say), JSON.stringify(r));
    assert.deepEqual(opened, ["https://search.bilibili.com/all?keyword=%E5%85%89%E5%90%88%E4%BD%9C%E7%94%A8"]); assert.equal(asked.length, 0, "直接做完了，不用看屏幕");
    // 打开程序以后剩下的交给看屏幕：看屏幕那一步知道已经做了什么、要接着做什么
    const C2 = CUA.create({ raster: R, grab: async () => shot(), view: () => null, sleep: async () => {}, backends: async () => [{ model: "gui-plus", protocol: "qwen" }],
      input: async (ev) => { ins.push(ev); return { sent: 1 }; }, keyEvents: () => [], open: async (t) => { opened.push(t); return { ok: true }; },
      plan: async () => '{"steps":[{"do":"open_app","app":"网易云音乐"},{"do":"wait","s":2}],"then":"搜晴天并播放第一首","say":""}',
      ask: async (m) => { asked.push(m); return 'Action: 好了\n<tool_call>{"name":"computer_use","arguments":{"action":"answer","text":"在放晴天了"}}</tool_call>'; } });
    r = await C2.run("在网易云里放晴天");
    assert.ok(r.ok && r.say === "在放晴天了"); assert.equal(opened[opened.length - 1], "网易云音乐");
    assert.ok(/打开了「网易云音乐」/.test(asked[0][1].content[0].text) && /搜晴天并播放第一首/.test(asked[0][1].content[0].text), asked[0][1].content[0].text);
    // 想不出来（大脑用不了）：照样看屏幕做
    const C3 = CUA.create({ raster: R, grab: async () => shot(), view: () => null, sleep: async () => {}, backends: async () => [{ model: "gui-plus", protocol: "qwen" }],
      input: async () => ({ sent: 1 }), keyEvents: () => [], plan: async () => { throw new Error("没网"); },
      ask: async () => 'Action: 好\n<tool_call>{"name":"computer_use","arguments":{"action":"terminate","status":"success"}}</tool_call>' });
    assert.ok((await C3.run("点一下")).ok);
    ok("先想后做：「去B站搜…」直接打开搜索结果页（网址这边拼，关窗口的快捷键、乱写的网址不做）；打开程序后剩下的交给看屏幕、带上已经做了什么；想不出来照样看屏幕做");
  }

  // 12. 做成一次就学会：下次同样的话照着做（按按钮上的字找、不问看图模型）；屏幕对不上就忘掉、接着看屏幕做
  {
    const tmpf = require("path").join(require("os").tmpdir(), "lg-cua-skill-" + process.pid + ".json");
    let ents = [{ id: 9, kind: "control", box: { x: 100, y: 100, w: 120, h: 40 }, text: { value: "新建" } }];
    const view = () => ({ screen: { w: 1920, h: 1080 }, entities: ents });
    const ins = []; let asks = 0;
    const script = ['Action: 点新建\n<tool_call>{"name":"computer_use","arguments":{"action":"left_click","coordinate":[83,63]}}</tool_call>',
      'Action: 打字\n<tool_call>{"name":"computer_use","arguments":{"action":"type","text":"你好"}}</tool_call>',
      'Action: 好了\n<tool_call>{"name":"computer_use","arguments":{"action":"answer","text":"写好了"}}</tool_call>'];
    const mk = () => CUA.create({ raster: R, grab: async () => { const im = shot(); for (const e of ents) R.fill(im, e.box.x, e.box.y, e.box.w, e.box.h, [30, 30, 30]); return im; }, view, sleep: async () => {}, backends: async () => [{ model: "gui-plus", protocol: "qwen" }], skillsFile: tmpf,
      input: async (ev) => { ins.push(ev); screen++; return { sent: 1 }; }, keyEvents: () => [], ask: async () => { asks++; return script.shift(); } });
    let r = await mk().run("请新建一个写你好");
    assert.ok(r.ok && asks === 3, JSON.stringify(r));
    ents = [{ id: 9, kind: "control", box: { x: 400, y: 300, w: 120, h: 40 }, text: { value: "新建" } }];   // 窗口挪了地方
    ins.length = 0; asks = 0;
    r = await mk().run("新建一个写你好吧");
    assert.ok(r.ok && r.learned && r.say === "写好了" && asks === 0, "学会了：不问看图模型 " + JSON.stringify(r));
    const c = ins.find((e) => e[0].t === "move"); assert.deepEqual([Math.round(c[0].x * 1920), Math.round(c[0].y * 1080)], [460, 320], "按「新建」这两个字找到它现在的位置点");
    assert.ok(ins.some((e) => e[0].t === "text" && e[0].s === "你好"));
    // 屏幕上没有「新建」了：忘掉这个做法，接着看屏幕做
    // （本机没认出字：先问看图模型「新建」在哪——找不到——再接着看屏幕做）
    ents = []; asks = 0; script.push('Action: 找不到\n<tool_call>{"name":"computer_use","arguments":{"action":"terminate","status":"failure"}}</tool_call>', 'Action: 好了\n<tool_call>{"name":"computer_use","arguments":{"action":"terminate","status":"success"}}</tool_call>');
    const C = mk(); r = await C.run("新建一个写你好");
    assert.ok(r.ok && !r.learned && asks === 2, JSON.stringify(r) + asks); assert.equal(C.learned().length, 0, "对不上的做法忘掉了");
    require("fs").rmSync(tmpf, { force: true });
    ok("做成一次就学会：同样的话（语气词、标点不算）照着做，按按钮上的字找到它现在在哪、不问看图模型；屏幕对不上就忘掉、接着看屏幕做");
  }
  // 13. 接着上一件说（「点第二个」知道是在刚才的搜索结果里）；老师接手后「你接着做」从停下的地方接着；卡住时深想
  {
    const asked = [], ins = []; let n = 0, userCb = null;
    const C = CUA.create({ raster: R, grab: async () => shot(), view: () => null, sleep: async () => {}, backends: async () => [{ model: "gui-plus", protocol: "qwen" }],
      input: async (ev) => { ins.push(ev); return { sent: 1 }; }, keyEvents: () => [], open: async () => ({ ok: true }), watchUser: (fn) => { userCb = fn; return () => {}; },
      plan: async (m) => { asked.push(["plan", m[1].content]); return n === 0 ? '{"steps":[{"do":"search","site":"bilibili","q":"光合作用"}],"then":"","say":"搜出来了"}' : '{"steps":[],"then":"在当前的搜索结果里点第二个视频","say":""}'; },
      ask: async (m, model, opt) => { asked.push(["ask", m[1].content[0].text, opt]); n++;
        if (n === 2) { userCb({ k: "d" }); return 'Action: 点\n<tool_call>{"name":"computer_use","arguments":{"action":"left_click","coordinate":[300,300]}}</tool_call>'; }
        if (n >= 3 && n < 6) return 'Action: 点\n<tool_call>{"name":"computer_use","arguments":{"action":"left_click","coordinate":[' + (300 + n * 50) + ',300]}}</tool_call>';
        return 'Action: 好了\n<tool_call>{"name":"computer_use","arguments":{"action":"answer","text":"在放第二个了"}}</tool_call>'; } });
    let r = await C.run("去B站搜光合作用"); assert.ok(r.ok);
    n = 1; r = await C.run("点第二个视频");
    assert.ok(!asked.some((q) => q[0] === "plan" && /点第二个/.test(q[1])), "接着上一件说的：不用先想，直接看屏幕");
    assert.ok(/前面刚做过：「去B站搜光合作用」→ 做好了/.test(asked.find((q) => q[0] === "ask" && /点第二个/.test(q[1]))[1]), "看屏幕那一步知道前面刚做过什么");
    assert.ok(r.stopped && /动了鼠标/.test(r.say) && C.canResume(), JSON.stringify(r));
    r = await C.resume();
    assert.ok(r.ok && r.say === "在放第二个了", JSON.stringify(r));
    const res = asked.filter((q) => q[0] === "ask").slice(1);
    assert.ok(/老师接手了一会儿/.test(res[1][1]), "接着做：带上停下之前做过的");
    assert.ok(!res[1][2].think && res.some((q) => q[2].think), "屏幕一直没变：后面那步深想");
    assert.ok(!C.canResume(), "做完了就没有要接着的了");
    ok("接着上一件说：大脑知道前面刚做过什么；老师接手后「你接着做」从停下的地方接着；屏幕连着没变就深想一步");
  }
  // 14. 一次说好几个动作：点搜索框 → 打字 → 回车 一步做完；屏幕变了就不再接着点
  {
    const ins = []; let asks = 0;
    const C = CUA.create({ raster: R, grab: async () => shot(), view: () => null, sleep: async () => {}, backends: async () => [{ model: "gui-plus", protocol: "qwen" }],
      input: async (ev) => { ins.push(ev); return { sent: 1 }; }, keyEvents: (c) => [{ t: "key", vk: c === "enter" ? 13 : 1, down: true }],
      ask: async () => { asks++; return asks === 1 ? 'Action: 搜晴天\n<tool_call>{"name":"computer_use","arguments":{"action":"left_click","coordinate":[500,30]}}</tool_call>\n<tool_call>{"name":"computer_use","arguments":{"action":"type","text":"晴天"}}</tool_call>\n<tool_call>{"name":"computer_use","arguments":{"action":"key","keys":["enter"]}}</tool_call>'
        : 'Action: 好了\n<tool_call>{"name":"computer_use","arguments":{"action":"terminate","status":"success"}}</tool_call>'; } });
    const r = await C.run("搜晴天");
    assert.ok(r.ok && asks === 2, "三个动作一步做完，只问了两次：" + asks);
    assert.ok(ins.some((e) => e[0].t === "text" && e[0].s === "晴天") && ins.some((e) => e[0].t === "key" && e[0].vk === 13));
    for (const t of ["这道题怎么做", "这页讲的是什么", "屏幕上这段是什么意思", "帮我看看这张图"]) assert.ok(CUA.wantsLook(t), t);
    for (const t of ["打开这页的链接", "把这一页做成思维导图", "把这一页的标题改成红色", "去B站搜光合作用"]) assert.ok(!CUA.wantsLook(t), t);
    ok("一次说好几个动作（点搜索框 → 打字 → 回车）一步做完；「这道题怎么做」「这页讲什么」是看屏幕回答，「打开这页的链接」「做成思维导图」不是");
  }
  // 15. 眼睛：看的时候到点之前，要点的地方弹出了东西就不点、重新看；说做好了先验收（没版权换了歌 = 没做成）；做的时候老师改主意马上听；说哪里点哪里
  {
    let pop = false, asks = 0, checks = 0; const ins = [], asked = [];
    const img = () => { const im = R.make(1920, 1080, [240, 240, 240]); if (pop) R.fill(im, 900, 500, 300, 200, [20, 20, 20]); return im; };
    let rel; const gate = new Promise((q) => (rel = q));
    let C;
    C = CUA.create({ raster: R, grab: async () => img(), view: () => null, sleep: async () => {}, backends: async () => [{ model: "gui-plus", protocol: "qwen" }],
      input: async (ev) => { ins.push(ev); return { sent: 1 }; }, keyEvents: () => [],
      check: async (g, sh) => { checks++; return checks === 1 ? { ok: false, why: "放的是另一首（原曲没版权）" } : { ok: true }; },
      ask: async (m) => { asks++; asked.push(m[1].content[0].text);
        if (asks === 1) { pop = true; return 'Action: 点\n<tool_call>{"name":"computer_use","arguments":{"action":"left_click","coordinate":[547,338]}}</tool_call>'; }   // 看完以后那里弹出了东西
        if (asks === 2) { C.steer("不对，是第二首"); await gate; return 'Action: 点\n<tool_call>{"name":"computer_use","arguments":{"action":"left_click","coordinate":[100,100]}}</tool_call>'; }
        return 'Action: 好了\n<tool_call>{"name":"computer_use","arguments":{"action":"terminate","status":"success"}}</tool_call>'; } });
    setTimeout(rel, 20);
    const r = await C.run("在网易云放晴天");
    assert.ok(r.ok, JSON.stringify(r));
    assert.ok(/要点的地方刚变了/.test(asked[1]), "弹出了东西：没点，告诉模型重新看");
    assert.ok(/老师刚补充：不对，是第二首/.test(asked[2]), "问的时候老师改主意：那个回答作废，带上新的话重问：" + asked[2]);
    assert.ok(/没做成：放的是另一首/.test(asked[asked.length - 1]), "说做好了先验收，没做成接着做");
    assert.equal(checks, 2);
    // 说哪里点哪里：看一眼、点一下就完
    const ins2 = []; let n2 = 0;
    const P = CUA.create({ raster: R, grab: async () => R.make(1920, 1080, [240, 240, 240]), view: () => null, sleep: async () => {}, backends: async () => [{ model: "gui-plus", protocol: "qwen" }],
      input: async (ev) => { ins2.push(ev); return { sent: 1 }; }, keyEvents: () => [], plan: async () => { throw new Error("点一下不用先想"); },
      ask: async (m) => { n2++; assert.ok(/只点一下屏幕上的「右上角的关闭」/.test(m[1].content[0].text)); return 'Action: 点关闭\n<tool_call>{"name":"computer_use","arguments":{"action":"left_click","coordinate":[990,10]}}</tool_call>'; } });
    const r2 = await P.point("右上角的关闭");
    assert.ok(r2.ok && n2 === 1 && ins2.filter((e) => e.some((q) => q.t === "down")).length === 1, JSON.stringify(r2));
    ok("看的时候到点之前那里弹出了东西：不点、重新看；说做好了先验收，没版权换了歌算没做成、接着做；做的时候老师改主意马上听；说哪里点哪里：看一眼点一下就完");
  }
  // 16. 不卡、不认错：每一步只截一张大图给模型（其余都是小图）；灵动条那块抹掉、点到那里不点；老师挪鼠标就停（不装全局钩子）；搜东西点输入框
  {
    const sizes = []; let cur = { x: 0.5, y: 0.5 }; let n = 0; const ins = [], asked = [];
    const grab = async (opt = {}) => { sizes.push(opt.maxW || "整屏"); const w = opt.maxW || 1920, h = Math.round((w * 1080) / 1920); const im = R.make(w, h, [240, 240, 240]); R.fill(im, Math.round(w * 0.45), 0, Math.round(w * 0.1), Math.round(h * 0.05), [0, 0, 0]); return im; };
    const C = CUA.create({ raster: R, grab, view: () => null, sleep: async () => {}, backends: async () => [{ model: "gui-plus", protocol: "qwen" }],
      encode: (im) => { const k = ((0.03 * im.h) | 0) * im.w * 4 + ((0.5 * im.w) | 0) * 4; asked.push(["px", im.data[k]]); return "data:image/jpeg;base64,AA=="; },
      masks: () => [{ x: 0.44, y: 0, w: 0.12, h: 0.06 }], cursor: () => cur,
      input: async (ev) => { ins.push(ev); const m = ev.find((e) => e.x != null); if (m) cur = { x: m.x, y: m.y }; return { sent: 1 }; }, keyEvents: () => [],
      ask: async (m) => { n++; asked.push(["q", m[1].content[0].text]);
        if (n === 1) return 'Action: 点灵动条\n<tool_call>{"name":"computer_use","arguments":{"action":"left_click","coordinate":[500,15]}}</tool_call>';
        if (n === 2) return 'Action: 点\n<tool_call>{"name":"computer_use","arguments":{"action":"left_click","coordinate":[300,300]}}</tool_call>';
        cur = { x: 0.9, y: 0.9 }; await new Promise((q) => setTimeout(q, 450));   // 老师把鼠标挪走了
        return 'Action: 点\n<tool_call>{"name":"computer_use","arguments":{"action":"left_click","coordinate":[400,300]}}</tool_call>'; } });
    const r = await C.run("随便点点");
    assert.ok(r.stopped && /动了鼠标/.test(r.say), "老师挪走鼠标：停（不装钩子）" + JSON.stringify(r));
    assert.ok(asked.filter((q) => q[0] === "px").every((q) => q[1] === 240), "灵动条那块在截图上抹掉了");
    assert.ok(/捞小智自己的灵动条/.test(asked.filter((q) => q[0] === "q")[1][1]), "点到灵动条：不点，告诉模型");
    assert.equal(ins.filter((e) => e.some((q) => q.t === "down")).length, 1, "只点了一下（灵动条那下没点、老师接手后那下没点）");
    assert.ok(!sizes.includes("整屏"), "不截整屏"); assert.equal(sizes.filter((x) => x === 1366).length, n, "每一步只截一张给模型看的大图，别的都是小图：" + sizes.join(","));
    assert.ok(/Do NOT click the magnifier/.test(CUA.SYS_QWEN) && /不是旁边的放大镜/.test(CUA.SYS_JSON), "搜东西：点输入框，不先点搜索按钮");
    ok("不卡、不认错：每步只截一张给模型看的图（不截整屏，别的都是小图）；灵动条那块抹掉、点到那里不点；老师挪鼠标就停（不装全局钩子）；搜东西点输入框不点按钮");
  }
  // 17. 强模型（Qwen3.7-Plus）：第一步深想、定计划；后面每步带着计划、给「上一步之前」和「现在」两张图
  {
    const asked = []; let n = 0;
    const C = CUA.create({ raster: R, grab: async () => R.make(1920, 1080, [240, 240, 240]), view: () => null, sleep: async () => {}, backends: async () => [{ model: "qwen3.7-plus", protocol: "qwen" }],
      input: async () => ({ sent: 1 }), keyEvents: () => [], encode: () => "data:image/jpeg;base64,S" + n,
      ask: async (m, model, opt) => { n++; asked.push([m, opt]); return n === 1 ? 'Plan: 1. 打开网易云 2. 搜晴天 3. 播放\nAction: 打开\n<tool_call>{"name":"computer_use","arguments":{"action":"key","keys":["win"]}}</tool_call>' : 'Action: 好了\n<tool_call>{"name":"computer_use","arguments":{"action":"terminate","status":"success"}}</tool_call>'; } });
    const r = await C.run("在网易云放晴天");
    assert.ok(r.ok);
    assert.ok(asked[0][1].think && !asked[1][1].think, "第一步深想，后面不");
    const u2 = asked[1][0][1].content;
    assert.ok(/你定的计划：\n1\. 打开网易云/.test(u2[0].text), "后面每步带着计划");
    assert.deepEqual(u2.filter((c) => c.type === "image_url").length, 2, "给两张图：上一步之前、现在");
    assert.ok(/Plan:/.test(CUA.SYS_QWEN) && /two screenshots/.test(CUA.SYS_QWEN));
    ok("强模型：第一步深想、定计划；后面每步带着计划、给「上一步之前」和「现在」两张图，看得出上一下有没有用");
  }
  // 18. 系统读出来的控件（UI Automation，不吃本机算力）：写给模型参考；点在输入框边上也对准输入框正中；宽的一行只借名字、不挪位置；被挡住的不算
  {
    const asked = [], ins = []; let n = 0;
    const items = [{ type: "输入框", name: "搜索音乐、歌手", x: 0.3, y: 0.05, w: 0.3, h: 0.04 }, { type: "按钮", name: "搜索", x: 0.61, y: 0.05, w: 0.03, h: 0.04 },
      { type: "按钮", name: "广告后面的", x: 0.1, y: 0.5, w: 0.05, h: 0.04, cover: true }, { type: "列表项", name: "晴天 周杰伦", x: 0.2, y: 0.3, w: 0.6, h: 0.04 }, { type: "窗格", name: "大块", x: 0, y: 0, w: 1, h: 1 }];
    const C = CUA.create({ raster: R, grab: async () => R.make(1920, 1080, [240 - n, 240, 240]), view: () => null, sleep: async () => {}, backends: async () => [{ model: "gui-plus", protocol: "qwen" }],
      ui: async () => ({ window: "酷狗音乐", items }), input: async (e) => { ins.push(e); return { sent: 1 }; }, keyEvents: () => [], encode: () => "data:image/jpeg;base64,S" + n,
      ask: async (m) => { n++; asked.push(m); const pts = [[310, 40], [300, 182]]; if (n <= 2) return `Action: 点\n<tool_call>{"name":"computer_use","arguments":{"action":"left_click","coordinate":[${pts[n - 1]}]}}</tool_call>`;
        return 'Action: 好了\n<tool_call>{"name":"computer_use","arguments":{"action":"terminate","status":"success"}}</tool_call>'; } });
    const r = await C.run("在酷狗搜晴天");
    assert.ok(r.ok, JSON.stringify(r));
    const t1 = asked[0][1].content[0].text;
    assert.ok(/酷狗音乐/.test(t1) && /输入框「搜索音乐、歌手」\(450,39\)/.test(t1) && /按钮「搜索」/.test(t1), "控件写给模型（坐标按截图那张 1000 格的图）：" + t1);
    assert.ok(!/广告后面的/.test(t1) && !/大块/.test(t1), "被挡住的、整块的不写");
    const downs = ins.map((e) => e.find((q) => q.t === "down")).filter(Boolean);
    assert.ok(Math.abs(downs[0].x - 0.45) < 0.01 && Math.abs(downs[0].y - 0.07) < 0.01, "点在输入框边上：对准输入框正中 " + JSON.stringify(downs[0]));
    assert.ok(Math.abs(downs[1].x - 0.3) < 0.01, "宽的一行（列表项）：不挪到行中间 " + JSON.stringify(downs[1]));
    const um = CUA.uiMarks({ items }, { w: 1000, h: 1000 });
    assert.deepEqual(um.map((m) => m.label), ["搜索音乐、歌手", "搜索", "晴天 周杰伦"], "uiMarks：只留能点的、没被挡住的");
    ok("系统读出来的控件：写给模型参考、点输入框对准正中、一整行不挪位置、被挡住的不算");
  }
  // 19. 读控件很慢的软件：不等（这一步照常看图），连着两次读不出来，过一阵再读
  {
    let calls = 0, n = 0;
    const C = CUA.create({ raster: R, grab: async () => R.make(800, 600, [200 - n, 200, 200]), view: () => null, sleep: async () => {}, backends: async () => [{ model: "gui-plus", protocol: "qwen" }], uiMs: 50,
      ui: () => { calls++; return new Promise((res) => setTimeout(() => res({ items: [] }), 200)); }, input: async () => ({ sent: 1 }), keyEvents: () => [],
      ask: async () => { n++; return n < 4 ? `Action: 点\n<tool_call>{"name":"computer_use","arguments":{"action":"left_click","coordinate":[${100 * n},100]}}</tool_call>` : 'Action: 好\n<tool_call>{"name":"computer_use","arguments":{"action":"terminate","status":"success"}}</tool_call>'; } });
    const t0 = Date.now(); const r = await C.run("点几下"); 
    assert.ok(r.ok && calls === 2, "读不出来两次就先不读了：" + calls);
    assert.ok(Date.now() - t0 < 1500, "不干等");
    ok("读控件慢的软件：不等，连着读不出就先不读");
  }
  // 20. 打开程序：直接开太慢 / 开不了，不卡在「正在打开」，改成按 Windows 键搜名字回车
  {
    const sent = []; let n = 0;
    const C = CUA.create({ raster: R, grab: async () => R.make(800, 600, [200 - n, 200, 200]), view: () => null, sleep: async () => {}, backends: async () => [{ model: "gui-plus", protocol: "qwen" }], openMs: 50,
      open: () => new Promise(() => {}), input: async (e) => { sent.push(e); return { sent: 1 }; }, keyEvents: (c) => [{ t: "key", c }], plan: async () => JSON.stringify({ steps: [{ do: "open_app", app: "文件管理器" }] }),
      ask: async () => { n++; return 'Action: 好\n<tool_call>{"name":"computer_use","arguments":{"action":"terminate","status":"success"}}</tool_call>'; } });
    const t0 = Date.now(); const r = await C.run("打开文件管理器");
    assert.ok(r.ok && Date.now() - t0 < 1500, "不卡：" + JSON.stringify(r));
    const flat = sent.flat();
    assert.ok(flat.some((e) => e.c === "win") && flat.some((e) => e.t === "text" && e.s === "文件管理器") && flat.some((e) => e.c === "enter"), "按 win 搜名字回车：" + JSON.stringify(flat));
    ok("打开程序：直接开太慢 / 开不了，改成按 Windows 键搜名字回车，不卡在「正在打开」");
  }
  // 21. 不懂就问：模型 interact 一个问题（不是发 / 删）→ 问老师，回答写进历史接着做；没地方问（对话里）→ 把问题交回去
  {
    let n = 0; const asked = [], qs = [];
    const mk = (askUser) => CUA.create({ raster: R, grab: async () => R.make(800, 600, [200 - n, 200, 200]), view: () => null, sleep: async () => {}, backends: async () => [{ model: "gui-plus", protocol: "qwen" }],
      input: async () => ({ sent: 1 }), keyEvents: () => [],
      ask: async (m) => { n++; asked.push(m[1].content[0].text); return /数学组/.test(m[1].content[0].text) ? 'Action: 好\n<tool_call>{"name":"computer_use","arguments":{"action":"terminate","status":"success"}}</tool_call>'
        : 'Action: 问\n<tool_call>{"name":"computer_use","arguments":{"action":"interact","text":"有两个张老师，发给哪一个？"}}</tool_call>'; } });
    let r = await mk().run("给张老师发文件", { askUser: async (q) => { qs.push(q); return "数学组的那个"; } });
    assert.ok(r.ok && /哪一个/.test(qs[0]) && /老师回答：「数学组的那个」/.test(asked[asked.length - 1]), JSON.stringify(r));
    r = await mk().run("给张老师发文件");
    assert.ok(!r.ok && /哪一个/.test(r.ask), "对话里：把问题交回去 " + JSON.stringify(r));
    const c = CUA.parseQwen('<tool_call>{"name":"computer_use","arguments":{"action":"interact","text":"要发送吗？"}}</tool_call>');
    assert.equal(c.act, "confirm", "发 / 删之前那种还是「说确定」");
    ok("不懂就问：问老师、带着回答接着做；对话里把问题交回去；发删之前照旧要确定");
  }
  // ---------- 2026-12 提速：像 ChatGPT Skydive 那样边看边做 ----------
  const TC = (args, say = "点") => `Action: ${say}\n<tool_call>{"name":"computer_use","arguments":${JSON.stringify(args)}}</tool_call>`;
  const real = (ms) => new Promise((q) => setTimeout(q, ms));
  const mk = (x) => CUA.create({ raster: R, view: () => null, sleep: (ms) => real(Math.min(ms, 5)), grab: async () => R.make(1920, 1080, [240, 240, 240]), input: async () => ({ sent: 1 }), keyEvents: () => [], backends: async () => [{ model: "gui-plus", protocol: "qwen" }], ...x });
  // 22. 边写边做：第一个动作写完就做，不等后面的
  {
    const t0 = Date.now(), at = []; let n = 0;
    const C = mk({ input: async (e) => { at.push([Date.now() - t0, e]); return { sent: 1 }; },
      ask: async (m, model, { onText }) => { if (n++) return TC({ action: "terminate", status: "success" }, "好了");
        const a = TC({ action: "left_click", coordinate: [500, 30] }, "点输入框"), b = a + '\n<tool_call>{"name":"computer_use","arguments":{"action":"type","text":"晴天"}}</tool_call>';
        onText(a.slice(0, 30)); await real(20); onText(a); await real(400); onText(b); return b; } });
    const r = await C.run("搜晴天");
    assert.ok(r.ok && at.length === 2, JSON.stringify(r) + at.length);
    assert.ok(at[0][0] < 300, "第一下没等全写完就点了：" + at[0][0]); assert.ok(at[1][0] >= 400 && at[1][1][0].s === "晴天", "后面的写完了接着做、没有重复点");
    ok("边写边做：第一个动作一写完整就先点，后面的写完接着做，不重复做");
  }
  // 23. 插话：正在等模型回答，老师改主意 / 喊停，马上不等了、连接断开
  {
    let n = 0, aborted = 0; const qs = [], ins = [];
    let C; C = mk({ input: async (e) => { ins.push(e); return { sent: 1 }; }, ask: (m, model, { signal }) => { qs.push(m[1].content[0].text); n++; if (n === 1) { signal.addEventListener("abort", () => aborted++); setTimeout(() => C.steer("不对，是第二首"), 20); return new Promise(() => {}); } return Promise.resolve(TC({ action: "terminate", status: "success" }, "好了")); } });
    const t0 = Date.now(), r = await C.run("点第一首"); assert.ok(r.ok && aborted === 1 && Date.now() - t0 < 1500, "一直不回的那个请求没拖住：" + (Date.now() - t0));
    assert.ok(/不对，是第二首/.test(qs[1]));
    const D = mk({ ask: () => new Promise(() => {}) }); const p = D.run("点一下"); await real(60); const t1 = Date.now(); D.stop(); assert.ok((await p).stopped && Date.now() - t1 < 100, "喊停：立刻停");
    ok("插话：改主意、喊停时正在等的回答马上作废、连接断开，不用等它答完");
  }
  // 24. 一开口先按住手：「不对……」说完之前不点；说完是纠正，那一下作废
  {
    let n = 0; const ins = []; let C;
    C = mk({ input: async (e) => { ins.push(e); return { sent: 1 }; }, ask: async () => { n++; if (n === 1) { C.hold(4000); setTimeout(() => C.steer("不对，点右边那个"), 150); return TC({ action: "left_click", coordinate: [100, 100] }); } return n === 2 ? TC({ action: "left_click", coordinate: [900, 100] }) : TC({ action: "terminate", status: "success" }, "好了"); } });
    const r = await C.run("点左边那个"); const cl = ins.filter((e) => e.some((q) => q.t === "down"));
    assert.ok(r.ok && cl.length === 1 && Math.abs(cl[0][0].x - 0.9) < 0.01, "左边那下没点出去：" + JSON.stringify(cl.map((e) => e[0].x)));
    n = 10; ins.length = 0; let k = 0; const D = mk({ input: async (e) => { ins.push(e); return { sent: 1 }; }, ask: async () => { if (k++) return TC({ action: "terminate", status: "success" }, "好了"); D.hold(4000); setTimeout(() => D.hold(0), 60); return TC({ action: "left_click", coordinate: [100, 100] }); } });
    assert.ok((await D.run("点左边那个")).ok && ins.length === 1, "不是纠正：放开手接着点");
    ok("一开口（「不对…」「等等…」）先按住手；说完是纠正，那一下作废、照新的做；不是就接着做");
  }
  // 25. 抢跑：先想好，话没变直接用；话变了作废
  {
    let plans = 0, dead = 0; const C = mk({ plan: async (m, { signal }) => { plans++; signal.addEventListener("abort", () => dead++); await real(150); return '{"steps":[{"do":"open_app","app":"记事本"}],"then":"","say":"打开了"}'; }, open: async () => ({ ok: true }), ask: async () => "" });
    assert.ok(C.prime("帮我打开记事本写")); await real(170); const t0 = Date.now(); const r = await C.run("打开记事本写吧");
    assert.ok(r.ok && plans === 1 && Date.now() - t0 < 1500, "没有再想一遍：" + plans);
    C.prime("新建一个表格"); C.prime("新建一个表格填成绩"); assert.ok(dead >= 1, "话变了：前面想的断开");
    C.unprime(); ok("抢跑：话音一停就先想，断句后话没变直接用；话变了就作废（只想、不动手）");
  }
  // 26. 看得清：Qwen3.7 看原样大小的屏幕（不再缩成 1000 见方），坐标照 0～1000 换算；控件读得慢不拖住
  {
    const pics = [], ins = []; let n = 0;
    const C = mk({ backends: async () => [{ model: "qwen3.7-plus", protocol: "qwen" }], encode: (im) => { pics.push(im.w + "x" + im.h); return "data:image/jpeg;base64,S" + pics.length; }, input: async (e) => { ins.push(e); return { sent: 1 }; },
      grab: async (q) => R.make(q.maxW, Math.round((q.maxW * 9) / 16), [240, 240, 240]), uiGrace: 20, ui: async () => { await real(150); return { window: "记事本", items: [{ type: "按钮", name: "播放", x: 0.49, y: 0.79, w: 0.04, h: 0.04 }] }; },
      ask: async () => { if (n++) return TC({ action: "terminate", status: "success" }, "好了"); await real(300); return TC({ action: "left_click", coordinate: [500, 800] }); } });
    assert.ok((await C.run("点那个")).ok); assert.equal(pics[0], "1920x1080"); assert.ok(pics.includes("960x540"), "上一步之前的图用小的：" + pics);
    const c = ins.find((e) => e.some((q) => q.t === "down"))[0]; assert.ok(Math.abs(c.x - 0.51) < 1e-6 && Math.abs(c.y - 0.81) < 1e-6, "晚到的控件也拿来对准正中：" + JSON.stringify(c));
    assert.ok(CUA.isRel("qwen3.8-flash") && CUA.isRel("qwen4-max") && CUA.isRel("qwen3-vl-plus") && !CUA.isRel("gui-plus") && !CUA.isRel("qwen2.5-vl-72b"));
    ok("看得清：Qwen3.7 看 1920×1080 的原图，上一步的图用小的；控件读得慢先问模型，晚到了照样用来对准");
  }
  // 27. 点了没反应、认不出点的是什么：放大那一块再认一次
  {
    let n = 0; const ins = [], crops = [];
    const C = mk({ backends: async () => [{ model: "qwen3.7-plus", protocol: "qwen" }], input: async (e) => { ins.push(e); return { sent: 1 }; },
      ask: async (m) => { const t = m[1].content[0].text; if (/放大的图/.test(t)) { crops.push(t); return TC({ action: "left_click", coordinate: [600, 500] }); } n++; return n === 1 ? TC({ action: "left_click", coordinate: [500, 500] }, "点小图标") : n === 2 ? TC({ action: "left_click", coordinate: [505, 500] }, "再点小图标") : TC({ action: "terminate", status: "success" }, "好了"); } });
    assert.ok((await C.run("点那个")).ok); const cl = ins.filter((e) => e.some((q) => q.t === "down"));
    assert.equal(crops.length, 1, "第一下不放大，没反应才放大"); assert.ok(Math.abs(cl[1][0].x - (0.505 - 0.125 + 0.6 * 0.25)) < 0.002, "放大图上的点换算回屏幕：" + cl[1][0].x);
    // 放大一看是「删除」：当场问，没说确定就不点
    let k = 0; const ins2 = [], cf = []; const D = mk({ backends: async () => [{ model: "qwen3.7-plus", protocol: "qwen" }], input: async (e) => { ins2.push(e); return { sent: 1 }; }, ui: async () => ({ window: "x", items: [{ type: "按钮", name: "删除", x: 0.5, y: 0.48, w: 0.04, h: 0.04 }] }),
      ask: async (m) => /放大的图/.test(m[1].content[0].text) ? TC({ action: "left_click", coordinate: [680, 500] }) : TC({ action: "left_click", coordinate: [k++ ? 470 : 460, 500] }, "点小图标") });
    const rd = await D.run("点那个", { confirm: async (w) => { cf.push(w); return false; } }); assert.ok(!rd.ok && cf[0] === "删除" && ins2.filter((e) => e.some((q) => q.t === "down")).length === 1, JSON.stringify([rd, cf]));
    ok("点了没反应：放大那一块再认一次，换算回屏幕上的位置");
  }
  // 28. 「发」的事：聊天里打字带回车 / 按回车就是发出去，模型没说也先问；搜人的回车不问；同意一次只管一次
  {
    const run = async (acts, goal) => { const cf = [], ins = []; let i = 0; const C = mk({ input: async (e) => { ins.push(e); return { sent: 1 }; }, keyEvents: (c) => [{ t: "key", k: c }], ask: async () => acts[i++] || TC({ action: "terminate", status: "success" }, "好了") }); const r = await C.run(goal, { confirm: async (w) => { cf.push(w); return true; } }); return { r, cf, ins }; };
    let z = await run([TC({ action: "type", text: "文件传输助手\n" }, "搜联系人"), TC({ action: "type", text: "你好\n" }, "在输入框输入你好")], "给文件传输助手发一句你好");
    assert.equal(z.cf.length, 1, "搜人的回车不问、发出去的那下问：" + JSON.stringify(z.cf));
    z = await run([TC({ action: "type", text: "你好" }, "打字") + '\n<tool_call>{"name":"computer_use","arguments":{"action":"key","keys":["enter"]}}</tool_call>', TC({ action: "key", keys: ["enter"] }, "按回车")], "给张三发一句你好");
    assert.equal(z.cf.length, 1); assert.equal(z.ins.filter((e) => e[0].k === "enter").length, 1, "连着的回车没偷偷发出去，问过以后才按");
    z = await run([TC({ action: "interact", text: "要发送你好" }, "先问"), TC({ action: "left_click", coordinate: [500, 900] }, "点输入框"), TC({ action: "type", text: "你好\n" }, "输入并发送"), TC({ action: "type", text: "再来\n" }, "输入并发送")], "给张三发一句你好");
    assert.equal(z.cf.length, 2, "问过一次：中间点输入框不重复问；再发一条要重新问：" + JSON.stringify(z.cf));
    ok("发消息：聊天里的回车就是发出去，一定先问（搜人的回车不问）；问过一次管到发出去那一下，再发要重新问");
  }
  // 29. 只指给人看：圈出来、不点
  {
    const marks = [], ins = []; const C = mk({ point: (p) => marks.push(p), input: async (e) => { ins.push(e); return { sent: 1 }; }, ask: async () => TC({ action: "left_click", coordinate: [500, 300] }, "点右下角的发送") });
    const r = await C.show("发送按钮在哪"); assert.ok(r.ok && !ins.length && marks.some((p) => p && p.stay && Math.abs(p.x - 0.5) < 1e-6), JSON.stringify(marks));
    for (const t of ["发送按钮在哪", "教我怎么插入图片", "指给我看保存在哪里"]) assert.ok(CUA.wantsShow(t), t); for (const t of ["北京在哪里", "打开设置", "教我读这个词"]) assert.ok(!CUA.wantsShow(t), t);
    ok("「发送按钮在哪」：在屏幕上圈出来，不替他点");
  }
  // 30. 快模型做普通步骤；屏幕没变换强模型；快模型说做不了、用不了也换强模型
  {
    const go = async (f) => { const used = []; let v = 240; const list = [{ model: "qwen3.7-plus", protocol: "qwen" }]; list.fast = { model: "qwen3.8-flash", protocol: "qwen" };
      const C = mk({ backends: async () => list, plan: async () => '{"steps":[],"then":"点那个","say":""}', grab: async () => R.make(480, 270, [v, v, v]), input: async () => ({ sent: 1 }), ask: async (m, model) => { used.push(model === "qwen3.8-flash" ? "快" : "强"); return f(used.length, model, () => { v -= 40; }); } });
      return [await C.run("点那个"), used.join(""), C, used]; };
    const K = (n) => TC({ action: "left_click", coordinate: [100 * n, 300] }), END = TC({ action: "terminate", status: "success" }, "好了");
    let [r, u] = await go((n, m, change) => { if (n <= 2) { change(); return K(n); } return END; }); assert.ok(r.ok && u === "快快快", u);
    [r, u] = await go((n) => (n <= 2 ? K(n) : END)); assert.ok(r.ok && /^快强/.test(u), "屏幕没变：换强的 " + u);
    [r, u] = await go((n) => (n === 1 ? TC({ action: "terminate", status: "failure" }, "找不到") : END)); assert.ok(r.ok && u === "快强", "快的说做不了：强的再看 " + u);
    let C, used; [r, u, C, used] = await go((n, m) => { if (m === "qwen3.8-flash") throw new Error("没开通"); return END; }); assert.ok(r.ok && u === "快强", u);
    used.length = 0; await C.run("点那边"); assert.equal(used.join(""), "强", "用不了：10 分钟内不再试");
    [r, u] = await go((n, m) => { if (m !== "qwen3.8-flash") throw new Error("free tier exhausted"); return END; }); assert.ok(r.ok && u.endsWith("快"), "强的用不了：快的顶上 " + u);
    ok("快模型做普通的步骤；屏幕没变、说做不了、用不了：换强模型，不会因为快就做错");
  }
  console.log("直驱：全部通过");
})().catch((e) => { console.error(e); process.exit(1); });
