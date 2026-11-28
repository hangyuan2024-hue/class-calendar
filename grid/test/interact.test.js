// 互动动作引擎（app/renderer/interact.js）+ 演说人的样子（personas.js）：不用浏览器，假的形象记下收到的动作
"use strict";
const assert = require("assert");
const ok = (m) => console.log("✓", m);
global.window = undefined;
const IX = require("../app/renderer/interact.js");
require("../app/renderer/personas.js");
const PS = globalThis.LaoPersonas;

(async () => {
  // 1. 每句话配什么动作
  const c = (t) => IX.cue(t)[0];
  assert.equal(c("同学们好，今天我们讲函数。"), "wave");
  assert.equal(c("对不起，这个我查不到。"), "bow");
  assert.equal(c("太棒了，完全正确！"), "happy");
  assert.equal(c("不对，这里的符号错了。"), "shake");
  assert.equal(c("注意，这一步是关键。"), "nod");
  assert.equal(c("我们看这道题的已知条件。"), "point");
  assert.equal(c("首先，我们把式子化简。"), "gesture");
  assert.equal(c("你还记得上节课的内容吗？"), "tilt");
  assert.equal(c("今天天气不错"), "happy", "不错也算夸");
  assert.equal(c("我们把这个数代进去。"), null, "平常的句子：引擎轮着比划、点头");
  ok("每句话按意思配动作：打招呼挥手、道歉鞠躬、夸人开心、「不对」摇头、「注意」点头、「这道题」指、「首先」比划、提问歪头");

  // 2. 重音：比前后都响、够响、隔 0.6 秒以上
  const lv = new Array(100).fill(0.2);
  lv[10] = 0.9; lv[12] = 0.8; lv[30] = 0.7; lv[31] = 0.75; lv[60] = 0.5; lv[80] = 0.95;
  const b = IX.beatsOf(lv);
  assert.deepEqual(b.map((x) => x[0]), [0.4, 1.24, 3.2]);
  assert.ok(b.every((x) => x[1] > 0 && x[1] <= 0.9));
  ok("声音里的重音：比前后都响、够响、隔开 0.6 秒以上的才点头（太轻的、挨得太近的不要）");

  // 3. 对话的节奏、眼神、戳它、没人理它
  let t = 0;
  const log = [];
  const av = { mood: (m, s) => log.push(["mood", m, s]), look: (x, y, h) => log.push(["look", +x.toFixed(2), +y.toFixed(2), h]), beat: (k) => log.push(["beat", +k.toFixed(2)]) };
  const listeners = {};
  const fakeEl = (rect) => ({ getBoundingClientRect: () => rect, addEventListener: (k, f) => (listeners[k] = f), removeEventListener() {} });
  const stage = fakeEl({ left: 800, top: 100, width: 300, height: 400 }), input = fakeEl({ left: 0, top: 700, width: 700, height: 60 });
  const win = { addEventListener: (k, f) => (listeners["win" + k] = f), removeEventListener() {} };
  const x = IX.create({ av: () => av, stage, input, window: win, now: () => t, idleMs: 20e3, sleepMs: 180e3 });
  // 鼠标在左边：往左看
  listeners.winmousemove({ clientX: 100, clientY: 228 }); t += 100;
  let L = log.filter((e) => e[0] === "look").pop();
  assert.ok(L[1] < -0.5 && Math.abs(L[2]) < 0.1, JSON.stringify(L));
  // 打字：看向输入框（左下）、往前倾着听；打字时鼠标动也不转头
  log.length = 0; listeners.input();
  assert.ok(log.some((e) => e[0] === "mood" && e[1] === "listen"));
  L = log.find((e) => e[0] === "look"); assert.ok(L[1] < 0 && L[2] < 0, "看向左下的输入框");
  log.length = 0; listeners.winmousemove({ clientX: 1500, clientY: 100 }); t += 100;
  assert.ok(!log.some((e) => e[0] === "look"), "在听你打字：不跟着鼠标转");
  // 发出去：点头「收到」→ 想
  log.length = 0; x.userSent("帮我讲讲这道题");
  assert.deepEqual(log[0].slice(0, 2), ["mood", "nod"]); assert.equal(x.state().mode, "think");
  await new Promise((r) => setTimeout(r, 900));
  assert.ok(log.some((e) => e[0] === "mood" && e[1] === "think"));
  // 开始说：按意思做动作、看着你、按重音点头
  log.length = 0; x.replyStart(); x.sentence("注意，这一步是关键。", lv, 4000);
  assert.ok(log.some((e) => e[0] === "mood" && e[1] === "nod")); assert.ok(log.some((e) => e[0] === "look" && e[1] === 0));
  await new Promise((r) => setTimeout(r, 1400));
  const beats = log.filter((e) => e[0] === "beat");
  assert.equal(beats.length, 2, JSON.stringify(log)); assert.ok(beats[0][1] > 0.5, "「注意」那句重音用力");
  x.speechEnd(); assert.equal(x.state().mode, "idle");
  ok("对话的节奏：看着鼠标；打字时看向输入框、往前倾着听；发出去先点头再托腮想；说话时看着你、按意思做动作、按重音点头");

  // 戳它：第一下开心，连着戳歪头、摇头；在说话时不插话
  log.length = 0;
  const lines = [x.poke(), x.poke(), x.poke()];
  assert.deepEqual(log.filter((e) => e[0] === "mood").map((e) => e[1]), ["happy", "tilt", "shake"]);
  assert.ok(lines.every((l) => typeof l === "string" && l.length > 3));
  x.replyStart(); assert.equal(x.poke(), null, "正在说话：只做动作，不说话"); x.speechEnd();
  t += 10e3; assert.equal(x.poke() !== null, true);
  ok("戳它：第一下开心，连着戳会歪头、摇头，还能配一句话；它在说话时只做动作不插嘴");

  // 没人理它：20 秒以后东张西望；3 分钟以后打瞌睡；有人动鼠标就醒过来挥手
  log.length = 0; t += 25e3;
  await new Promise((r) => setTimeout(r, 1100));
  assert.ok(log.length >= 1, "闲着会自己动一动");
  log.length = 0; t += 200e3;
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal(x.state().asleep, true); assert.ok(log.some((e) => e[0] === "mood" && e[1] === "bow"), "打瞌睡：低着头");
  log.length = 0; listeners.winmousemove({ clientX: 900, clientY: 200 });
  assert.equal(x.state().asleep, false); assert.ok(log.some((e) => e[0] === "mood" && e[1] === "wave"), "醒了挥手");
  x.dispose();
  ok("没人理它：过一阵东张西望、歪头、晃一晃；很久没人理打瞌睡；一动鼠标就醒过来打招呼");

  // 4. 演说人的样子
  assert.equal(PS.bySpeaker("speaker-zhao").name, "赵老师"); assert.equal(PS.bySpeaker("speaker-zhao").kind, "doll");
  assert.equal(PS.bySpeaker("laolao-voice").kind, "robot"); assert.equal(PS.bySpeaker("speaker-xxx").key, "zhi", "没有样子的演说人：用捞小智");
  const z = PS.byKey("zhao");
  assert.deepEqual(z.looks.map((l) => l.spec.hairStyle), ["bun", "long"]);
  assert.ok(z.looks.every((l) => l.spec.outfit === "modern" && l.spec.top === "#18181c" && !/photo|data:/.test(JSON.stringify(l.spec))), "只是一份数据，没有照片");
  global.window = undefined;
  ok("演说人的样子：赵老师是 Q版公仔（盘发 / 长发两套造型，黑色 V 领上衣、半身裙），只是数据不带照片；捞捞是机器人捞小智");
  console.log("互动动作引擎：全部通过");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
