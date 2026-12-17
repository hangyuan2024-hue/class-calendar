// 实时模式：听写（假的 sherpa）→ 反射按键（假的手）/ 交给大脑；字幕条；同意；危险操作要说「确定」
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const ok = (m) => console.log("✓ " + m);

(async () => {
  // 1. 听写小进程：协议（假的 sherpa-onnx-node：按收到的声音长度吐字）
  {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lg-rt-"));
    const md = path.join(tmp, "asr", "m"); fs.mkdirSync(md, { recursive: true });
    fs.writeFileSync(path.join(md, "model.int8.onnx"), "x"); fs.writeFileSync(path.join(md, "tokens.txt"), "x");
    const fake = path.join(tmp, "fake-sherpa.js");
    fs.writeFileSync(fake, `
      class OnlineRecognizer { constructor(c) { if (!c.modelConfig.zipformer2Ctc.model) throw new Error("no model"); this.c = c; }
        createStream() { return { n: 0, sil: 0, acceptWaveform(w) { let loud = 0; for (const v of w.samples) if (Math.abs(v) > 0.1) loud++; if (loud > w.samples.length / 2) { this.n += w.samples.length; this.sil = 0; } else this.sil += w.samples.length; } }; }
        isReady(s) { return false; } decode() {}
        isEndpoint(s) { return s.n > 0 && s.sil >= 16000 * this.c.rule2MinTrailingSilence; }
        getResult(s) { const words = ["下", "一", "页"]; return { text: words.slice(0, Math.min(3, Math.floor(s.n / 1600))).join("") }; }
        reset(s) { s.n = 0; s.sil = 0; } }
      module.exports = { OnlineRecognizer };`);
    const RA = require("../app/rtasr");
    const A = RA.create({ base: () => tmp, modelDir: md, node: process.execPath, workerScript: path.join(__dirname, "..", "app", "rtasr-worker.js"), env: { LG_SHERPA: fake, ELECTRON_RUN_AS_NODE: "" }, endSil: 0.3 });
    const got = [];
    await A.start((m) => got.push(m));
    const loud = new Float32Array(1600).fill(0.5), quiet = new Float32Array(1600);
    for (let i = 0; i < 3; i++) { A.feed(loud); await new Promise((r) => setTimeout(r, 30)); }
    for (let i = 0; i < 4; i++) { A.feed(quiet); await new Promise((r) => setTimeout(r, 30)); }
    await new Promise((r) => setTimeout(r, 200));
    A.stop();
    assert.deepEqual(got.filter((m) => !m.final).map((m) => m.text), ["下", "下一", "下一页"], JSON.stringify(got));
    assert.ok(got.some((m) => m.final && m.text === "下一页"), "停顿 0.3 秒算一句说完");
    ok("实时听写小进程：一边收声音一边出字（下 → 下一 → 下一页），停顿算一句说完；模型路径、停顿时长从界面那边给");
  }

  // 2. 实时模式：反射 → 按键；别的话交给大脑；危险操作要说确定；没同意不开
  {
    let cb = null; const fed = [];
    const asr = { start: async (f) => { cb = f; }, feed: (x) => fed.push(x.length), stop: () => { cb = null; }, modelOk: () => true };
    const sent = [], bars = [], inputs = [], sentLLM = [];
    const driver = { input: async (ev) => { inputs.push(ev); return { sent: ev.length, failed: 0 }; } };
    let t = 1000;
    const RT = require("../app/realtime").create({ asr, driver, send: async (x) => sentLLM.push(x.split("\n\n（")[0]), bar: (s) => bars.push(s), emit: (e) => sent.push(e), now: () => t, stable: 300 });
    await assert.rejects(RT.start({}), /同意/);
    await RT.start({ consent: true });
    assert.ok(RT.on && bars.length && bars[bars.length - 1].on, "字幕条出来了");
    RT.audio(new Float32Array(1024)); assert.deepEqual(fed, [1024], "声音送去听写");
    const say = async (x, fin, dt = 0) => { t += dt; await cb({ text: x, final: fin }); };
    await say("下一", false); await say("下一页", false, 50);
    assert.equal(inputs.length, 0, "句尾的等稳");
    t += 400; await new Promise((r) => setTimeout(r, 120));   // 定时器叫一下
    assert.equal(inputs.length, 1, "稳住就按：" + inputs.length);
    assert.deepEqual(inputs[0].map((e) => [e.vk, e.down]), [[34, true], [34, false]], "PageDown");
    await say("下一页", true, 50);
    assert.equal(inputs.length, 1, "说完不重按");
    await say("第十二页", true, 10);
    assert.deepEqual(inputs[1].filter((e) => e.down).map((e) => e.vk), [49, 50, 13], "第十二页：按 1 2 回车");
    await say("音量大一点", true, 10);
    assert.equal(inputs[2].filter((e) => e.down).length, 3, "音量键按 3 下");
    await say("暂停 然后打开网易云音乐放晴天", true, 10);
    assert.equal(inputs[3][0].vk, 179, "先暂停"); assert.deepEqual(sentLLM, ["打开网易云音乐放晴天"], "剩下的交给捞小智：" + JSON.stringify(sentLLM));
    await say("帮我把这页的标题改成红色", true, 10);
    assert.equal(sentLLM[1], "帮我把这页的标题改成红色");
    // 危险：关窗口要说确定
    const n0 = inputs.length;
    await say("关掉这个窗口", true, 10);
    assert.equal(inputs.length, n0, "先不关"); assert.ok(/确定/.test(bars[bars.length - 1].risky), "字幕条上问「确定」");
    await say("确定", true, 500);
    assert.deepEqual(inputs[n0].filter((e) => e.down).map((e) => e.vk), [18, 115], "说了确定才按 Alt+F4（不按回车）");
    await say("关掉这个窗口", true, 10); t += 6000; await new Promise((r) => setTimeout(r, 120)); await say("确定", true, 10);
    assert.equal(inputs[inputs.length - 1].filter((e) => e.down)[0].vk, 13, "过了 5 秒没确认：取消，后来的「确定」就是回车");
    // 方向：边说边按
    const k0 = inputs.length;
    await say("左", false, 10); await say("左下", false, 10); await say("左下左", false, 10);
    assert.deepEqual(inputs.slice(k0).map((ev) => ev[0].vk), [37, 40, 37], "左 下 左 边说边按");
    await say("左下左上", true, 10);
    const st = RT.state(); assert.ok(st.stats.acts >= 9 && st.stats.llm === 2 && st.done.length, JSON.stringify(st.stats));
    // 直接用手（不经过大模型）、上课技能
    const done = []; RT2: {
      let t2 = 0, cb2 = null; const bars2 = [];
      const RT2 = require("../app/realtime").create({ asr: { start: async (f) => { cb2 = f; }, feed: () => {}, stop: () => {} }, driver, send: async () => {}, bar: (x) => bars2.push(x), now: () => t2, stable: 0,
        pcDo: async (n, a) => { done.push([n, a]); return n === "pc_find" && a.what === "不存在的按钮" ? { found: false, note: "屏幕上没找到「不存在的按钮」" } : { ok: true }; },
        roster: () => ["张三", "李四", "王五"], random: () => 0, level: (l) => done.push(["level", l]) });
      await RT2.start({ consent: true });
      await cb2({ text: "点发送", final: true }); assert.deepEqual(done.shift(), ["pc_find", { what: "发送" }]);
      await cb2({ text: "点不存在的按钮", final: true }); done.shift(); assert.ok(/没找到/.test(bars2[bars2.length - 1].done.slice(-1)[0].t), "找不到说清楚");
      await cb2({ text: "随机点名", final: true }); assert.equal(bars2[bars2.length - 1].call, "请 张三 回答");
      await cb2({ text: "再点一个名", final: true }); assert.equal(bars2[bars2.length - 1].call, "请 李四 回答", "不连着点同一个人");
      await cb2({ text: "计时两分钟", final: true }); let b = bars2[bars2.length - 1]; assert.ok(b.timer && b.timer.left === 120 && b.timer.total === 120, JSON.stringify(b));
      t2 = 60000; await new Promise((r) => setTimeout(r, 120)); b = bars2[bars2.length - 1]; assert.equal(b.timer.left, 60, "小精灵上每秒倒数");
      t2 = 121000; await new Promise((r) => setTimeout(r, 120)); assert.ok(bars2.some((x) => x && x.done && x.done.some((d) => /时间到/.test(d.t))), "到点了");
      RT2.audio(new Float32Array(1024).fill(0.1)); assert.ok(done.some((d) => d[0] === "level" && d[1] > 0.3), "小精灵跟着声音动");
      RT2.stop();
    }
    ok("直接用手：「点发送」不经过大模型直接找、直接点；找不到说清楚；随机点名（不连着点同一个）；计时两分钟每秒倒数、到点提醒；小精灵跟着声音动");
    RT.stop("测试"); assert.ok(!RT.on && bars[bars.length - 1] === null && sent.some((e) => e.type === "rt" && e.on === false), "关了：字幕条收起，界面收到");
    ok("实时模式：句尾命令稳住就按（PageDown）、跳页按数字加回车、音量 3 下、先暂停再把剩下的话交给大脑、关窗口要说「确定」（5 秒没说就取消）、方向键边说边按；没同意不开；关了字幕条收起");
  }
  // 2.5 第三期：大脑在做事时显示做到哪一步、做完念一句、「算了」「停」打断它、带上现在用的软件、开的时候先把眼睛睁开
  {
    let cb, t = 0, warmed = 0; const bars = [], said = [], sent = [], aborted = [];
    let release; const gate = new Promise((r) => (release = r));
    const RT = require("../app/realtime").create({ asr: { start: async (f) => { cb = f; }, feed: () => {}, stop: () => {} }, driver: { input: async () => {} },
      send: async (x) => { sent.push(x); RT.onShow({ type: "tool", stage: "start", say: "打开浏览器" }); await gate; RT.onShow({ type: "delta", text: "**好了**，已经打开浏览器。还有别的吗" }); },
      abort: () => aborted.push(1), speak: async (x) => said.push(x), warm: async () => { warmed++; }, front: async () => ({ app: "PowerPoint", title: "第三课.pptx" }),
      bar: (x) => bars.push(x), now: () => t, stable: 0 });
    await RT.start({ consent: true }); await new Promise((r) => setTimeout(r, 10));
    assert.equal(warmed, 1, "开的时候眼睛先睁开");
    const p = cb({ text: "帮我把这一页做成思维导图", final: true });
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(/口语/.test(sent[0]) && /PowerPoint · 第三课/.test(sent[0]), "带上现在用的软件：" + sent[0]);
    let b = bars[bars.length - 1]; assert.ok(b.thinking && b.step === "打开浏览器", JSON.stringify(b));
    await cb({ text: "算了", final: true }); assert.equal(aborted.length, 1, "说「算了」打断");
    await cb({ text: "停", final: true }); assert.equal(aborted.length, 2, "大脑在做事时「停」是叫它停，不是按暂停键");
    release(); await p; await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(said, ["好了，已经打开浏览器。"], "做完念第一句（去掉 markdown）");
    b = bars[bars.length - 1]; assert.ok(!b.thinking && !b.step);
    await cb({ text: "算了", final: true }); assert.equal(aborted.length, 2, "没在做事时「算了」什么也不做");
    RT.stop();
    ok("第三期：小精灵上显示大脑做到哪一步、做完念一句结果、「算了」「停」打断、带上现在用的软件、开的时候先睁眼");
  }
  // 2.6 「关掉这个弹窗」「点刚才弹出来的那个」「点第二个」：不再用本机屏幕记忆，截一眼交给云端看图找
  {
    let cb; const points = [];
    const cua = { stop: () => {}, canResume: () => false, point: async (w) => { points.push(w); return { ok: true, say: "点了" }; }, run: async () => ({ ok: true, say: "" }) };
    const RT = require("../app/realtime").create({ asr: { start: async (f) => { cb = f; }, feed: () => {}, stop: () => {} }, driver: { input: async () => ({ sent: 1 }) }, send: async () => {}, cua, bar: () => {}, now: () => 0, stable: 0 });
    await RT.start({ consent: true });
    await cb({ text: "关掉这个弹窗", final: true }); await cb({ text: "点刚才弹出来的那个", final: true }); await cb({ text: "点第二个", final: true });
    await new Promise((q) => setTimeout(q, 10));
    assert.ok(/关闭按钮/.test(points[0]) && /主按钮/.test(points[1]) && /第 2 个/.test(points[2]), JSON.stringify(points));
    RT.stop();
    ok("「关掉这个弹窗」「点刚才弹出来的那个」「点第二个」：交给云端看图找着点（本机不再一直认字记屏幕）");
  }
  // 2.7 第四期：学生模式（问作业、引导、不碰电脑、能打断、换一题）
  {
    let cb; const bars = [], said = [], asks = [], inputs = []; let aborted = 0;
    let release; let gate = Promise.resolve();
    const RT = require("../app/realtime").create({ asr: { start: async (f) => { cb = f; }, feed: () => {}, stop: () => {} }, driver: { input: async (e) => inputs.push(e) },
      tutor: (m) => { asks.push(m); const p = gate.then(() => "你先想想，12 是几个 3 相加？"); p.abort = () => { aborted++; }; return p; },
      speak: async (x) => said.push(x), bar: (x) => bars.push(x), now: () => 0, stable: 0 });
    await RT.start({ consent: true, mode: "student" });
    assert.equal(RT.state().mode, "student");
    await cb({ text: "下一页", final: true }); assert.equal(inputs.length, 0, "学生模式不按键");
    assert.ok(asks[0][0].role === "system" && /不直接给最终答案/.test(asks[0][0].content) && asks[0][1].content === "下一页");
    await cb({ text: "十二除以三等于多少", final: true });
    assert.equal(asks[1].length, 4, "带着前面聊的");
    assert.deepEqual(said.slice(-1), ["你先想想，12 是几个 3 相加？"], "念出来");
    gate = new Promise((r) => (release = r));
    const p = cb({ text: "那四乘五呢", final: true }); await new Promise((r) => setTimeout(r, 5));
    assert.ok(bars[bars.length - 1].thinking && bars[bars.length - 1].mode === "student");
    await cb({ text: "停", final: true }); assert.equal(aborted, 1, "「停」打断");
    release(); await p;
    await cb({ text: "换一题", final: true }); gate = Promise.resolve();
    await cb({ text: "什么是分数", final: true }); assert.equal(asks[asks.length - 1].length, 2, "换一题：前面的忘掉");
    RT.stop(); assert.equal(RT.state().on, false);
    ok("学生模式：说的都交给家教（不直接给答案的规矩）、不按键、带着前面聊的、念出来、「停」打断、「换一题」清空");
  }
  // 2.8 第五期：口令、说完就念、学生答题卡
  {
    let cb; const inputs = [], sent = [], said = [], cards = []; let cmds = [];
    let release; let gate = Promise.resolve();
    const RT = require("../app/realtime").create({ asr: { start: async (f) => { cb = f; }, feed: () => {}, stop: () => {} }, driver: { input: async (e) => inputs.push(e) },
      send: async (x) => { sent.push(x); RT.onShow({ type: "delta", text: "好的，我来打开第三课。" }); await gate; RT.onShow({ type: "tool", stage: "start", say: "打开文件" }); RT.onShow({ type: "delta", text: "打开了，已经开始放映。" }); },
      cmds: () => cmds, learn: async (c) => { cmds = cmds.filter((x) => x.say !== c.say); if (!c.del) cmds.push({ say: c.say, do: c.do }); },
      speak: async (x) => said.push(x), card: (x) => cards.push(x), bar: () => {}, now: () => 0, stable: 0 });
    await RT.start({ consent: true });
    await cb({ text: "记住，以后说下课就结束放映，回桌面", final: true }); await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(cmds, [{ say: "下课", do: "结束放映回桌面" }], "用语音教口令");
    await cb({ text: "好 下课吧", final: true });
    assert.equal(inputs.length, 2, "口令里认得的直接按（Esc、Win+D）：" + JSON.stringify(inputs)); assert.equal(sent.length, 0);
    cmds.push({ say: "上课", do: "打开桌面上的第三课.pptx 并开始放映" });
    gate = new Promise((r) => (release = r));
    const p = cb({ text: "上课", final: true }); await new Promise((r) => setTimeout(r, 5));
    assert.ok(/^打开桌面上的第三课\.pptx 并开始放映/.test(sent[0]), "认不出的交给大脑：" + sent[0]);
    assert.deepEqual(said, ["好的，我来打开第三课。"], "第一句出来就念，不等做完");
    release(); await p;
    assert.deepEqual(said, ["好的，我来打开第三课。", "打开了，已经开始放映。"], "做完再念结果");
    await cb({ text: "忘掉口令上课", final: true }); await new Promise((r) => setTimeout(r, 5));
    assert.ok(!cmds.some((c) => c.say === "上课"));
    RT.stop();
    // 学生模式的答题卡
    const RS = require("../app/realtime").create({ asr: { start: async (f) => { cb = f; }, feed: () => {}, stop: () => {} }, tutor: () => Promise.resolve("先想想 12 里有几个 3？"), card: (x) => cards.push(x), bar: () => {}, now: () => 0, stable: 0 });
    cards.length = 0; await RS.start({ consent: true, mode: "student" });
    await cb({ text: "十二除以三是多少", final: true });
    assert.ok(cards[0].a && cards.some((c) => c && c.thinking && c.q === "十二除以三是多少"));
    assert.deepEqual(cards[cards.length - 1], { q: "十二除以三是多少", a: "先想想 12 里有几个 3？" }, "答题卡上大字显示");
    RS.stop(); assert.equal(cards[cards.length - 1], null, "关了收起");
    ok("第五期：用语音教口令 / 删口令、口令里认得的直接按、认不出的交给大脑；大脑第一句出来就念、做完念结果；学生答题卡");
  }
  // 2.9 直驱：让电脑做事的话交给直驱（看着屏幕动手），收不回来的事说「确定」才做；用不了就交回大脑
  {
    let cb, t = 0; const sent = [], said = [], bars = [], steps = [];
    let noModel = false;
    const cua = { stop: () => steps.push("stop"), run: async (goal, x) => {
      if (noModel) throw Object.assign(new Error("没登录"), { noModel: true });
      x.onStep("点搜索框"); steps.push(bars[bars.length - 1].step);
      const yes = await x.confirm("发到班级群"); steps.push(yes);
      return yes ? { ok: true, say: "发好了" } : { ok: false, say: "没发" };
    } };
    const RT = require("../app/realtime").create({ asr: { start: async (f) => { cb = f; }, feed: () => {}, stop: () => {} }, driver: { input: async () => ({ sent: 1 }) },
      send: async (x) => sent.push(x), cua, speak: async (x) => said.push(x), bar: (x) => bars.push(x), now: () => t, stable: 0 });
    await RT.start({ consent: true });
    const p = cb({ text: "把光合作用的视频发到班级群", final: true }); await new Promise((r) => setTimeout(r, 5));
    assert.equal(steps[0], "点搜索框", "灵动条上显示直驱在做哪一步");
    assert.ok(/发到班级群/.test(bars[bars.length - 1].risky), "要发之前问一句");
    await cb({ text: "确定", final: true }); await p;
    assert.deepEqual(steps.slice(1), [true]); assert.deepEqual(said.slice(-1), ["发好了"]); assert.equal(sent.length, 0, "没交给大脑");
    // 8 秒没说确定：不做
    const p2 = cb({ text: "把这个文件发给王老师", final: true }); await new Promise((r) => setTimeout(r, 5));
    t = 9000; await new Promise((r) => setTimeout(r, 120)); await p2;
    assert.equal(steps[steps.length - 1], false, "没说确定就不做");
    // 看图模型用不了：交回大脑
    noModel = true; await cb({ text: "去B站搜光合作用", final: true });
    assert.ok(/^去B站搜光合作用/.test(sent[0] || ""), "交回大脑");
    // 问问题还是交给大脑
    noModel = false; await cb({ text: "光合作用是什么", final: true }); assert.equal(sent.length, 2);
    RT.stop();
    assert.ok(steps.includes("stop"), "关实时模式：直驱也跟着停（以前关了它还在后台接着点）");
    ok("直驱：让电脑做事的话交给直驱、灵动条显示步骤、发之前说「确定」才做（8 秒不说就算了）；看图模型用不了交回大脑；问问题还交给大脑");
  }
  // 2.10 接着说、你接着做
  {
    let cb; const calls = [], bars = [];
    const cua = { stop: () => {}, canResume: () => true, run: async (g) => { calls.push(["run", g]); return g === "去B站搜光合作用" ? { ok: true, say: "搜出来了" } : { ok: false, stopped: true, say: "你动了鼠标键盘，我先停下，交给你" }; }, resume: async () => { calls.push(["resume"]); return { ok: true, say: "放上了" }; } };
    const RT = require("../app/realtime").create({ asr: { start: async (f) => { cb = f; }, feed: () => {}, stop: () => {} }, driver: { input: async () => ({ sent: 1 }) },
      send: async () => {}, cua, pcDo: async (n, a) => { calls.push(["pcDo", n]); return {}; }, screen: { look: () => {}, run: async () => { calls.push(["screen"]); return "点了"; }, pops: () => [], clear: () => {} }, bar: (x) => bars.push(x), now: () => 0, stable: 0 });
    await RT.start({ consent: true });
    await cb({ text: "去B站搜光合作用", final: true });
    await cb({ text: "点第二个视频", final: true });
    assert.deepEqual(calls.slice(1), [["run", "点第二个视频"]], "刚用直驱做完事：「点第二个视频」交给直驱，不用屏幕记忆：" + JSON.stringify(calls));
    assert.ok(bars.some((b) => b && b.done && b.done.some((d) => /你接着做/.test(d.t))), "老师接手了：提示说「你接着做」");
    await cb({ text: "好了你接着做", final: true }); await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(calls[calls.length - 1], ["resume"]);
    RT.stop();
    ok("接着说：刚用直驱做完事，「点第二个视频」交给直驱；老师接手后提示「你接着做」，说了就接着做");
  }
  // 2.11 看屏幕回答：老师问屏幕上的题，念出来、卡片上大字显示；学生模式下带着引导的规矩看屏幕
  {
    let cb; const looks = [], cards = [], said = [], sent = [];
    const look = async (q, opt) => { looks.push([q, opt]); return "这道题先算括号里的。3 加 5 等于 8，再乘 2，答案是 16。还有别的问题吗"; };
    const RT = require("../app/realtime").create({ asr: { start: async (f) => { cb = f; }, feed: () => {}, stop: () => {} }, driver: { input: async () => ({ sent: 1 }) },
      send: async (x) => sent.push(x), look, card: (x) => cards.push(x), speak: async (x) => said.push(x), bar: () => {}, now: () => 0, stable: 0 });
    await RT.start({ consent: true });
    await cb({ text: "这道题怎么做", final: true });
    assert.equal(looks[0][0], "这道题怎么做"); assert.equal(sent.length, 0, "不交给大脑");
    assert.deepEqual(cards[cards.length - 1], { q: "这道题怎么做", a: "这道题先算括号里的。3 加 5 等于 8，再乘 2，答案是 16。还有别的问题吗" });
    assert.deepEqual(said, ["这道题先算括号里的。3 加 5 等于 8，再乘 2，答案是 16。"], "念前两句");
    RT.stop();
    await RT.start({ consent: true, mode: "student" });
    await cb({ text: "这道题我不会", final: true });
    assert.ok(/不直接给最终答案/.test(looks[1][1].system), "学生模式：看屏幕也照引导的规矩");
    RT.stop();
    ok("看屏幕回答：「这道题怎么做」看一眼屏幕回答、念前两句、卡片上大字全文；学生模式下照引导的规矩");
  }
  // 2.12 上课：讲课的话不当指令（叫名字的一定听；像指令的先问一句）；做事时插话：关音乐马上做、纠正并进去；讲解板、窗口
  {
    let cb, wake = "smart"; const sent = [], looks = [], asksA = [], inputs = [], boards = [], steers = [], places = [];
    let release; const gate = new Promise((q) => (release = q));
    const cua = { stop: () => {}, canResume: () => false, steer: (t) => { steers.push(t); return true; }, run: async (g) => { await gate; return { ok: true, say: "放上了" }; } };
    const RT = require("../app/realtime").create({ asr: { start: async (f) => { cb = f; }, feed: () => {}, stop: () => {} },
      driver: { input: async (e) => { inputs.push(e); return { sent: 1 }; }, winRect: async () => ({ id: 7, x: 100, y: 100, w: 800, h: 600, fx: 100 / 1920, fy: 100 / 1080, fw: 800 / 1920, fh: 600 / 1080 }), place: async (id, r) => { places.push([id, r]); return true; } },
      send: async (x) => sent.push(x), look: async (q) => { looks.push(q); return "这是二次函数"; }, cua, board: (c) => boards.push(c),
      wake: () => wake, addressed: async (m) => { asksA.push(m[1].content); return /帮我打开/.test(m[1].content) ? "是" : "否"; }, bar: () => {}, now: () => 0, stable: 0 });
    await RT.start({ consent: true });
    await cb({ text: "同学们我们今天来学习二次函数的图像", final: true });
    assert.equal(sent.length + looks.length, 0, "讲课的话：不当指令"); assert.equal(asksA.length, 0, "一点不像指令的，连问都不问");
    await cb({ text: "大家看这一页上面的这个图", final: true });
    assert.equal(looks.length, 0, "像指令但其实是对学生说的：问了一句，说不是"); assert.equal(asksA.length, 1);
    await cb({ text: "小智 这一页讲的是什么", final: true });
    assert.deepEqual(looks, ["这一页讲的是什么"], "叫名字的一定听（名字去掉）");
    wake = "name"; await cb({ text: "帮我看一下这道题", final: true }); assert.equal(looks.length, 1, "只听叫名字的：没叫不听");
    wake = "all";
    // 做事做到一半：关音乐马上做；纠正并进去
    const p = cb({ text: "打开网易云音乐放晴天", final: true }); await new Promise((q) => setTimeout(q, 5));
    await cb({ text: "先把音乐关了", final: true });
    assert.ok(inputs.some((e) => e.some((k) => k.vk === 178)), "做事做到一半：「先把音乐关了」马上按停止键");
    await cb({ text: "不对是周杰伦的晴天", final: true });
    assert.deepEqual(steers, ["不对是周杰伦的晴天"], "纠正：并进正在做的事");
    release(); await p;
    // 讲解板、窗口
    await cb({ text: "这道题怎么做", final: true });
    await cb({ text: "把刚才那句话放大", final: true }); await cb({ text: "讲解板放到左边", final: true });
    assert.deepEqual(boards.slice(-2), [{ op: "text", a: "这是二次函数" }, { kind: "board", op: "pos", pos: "left", say: "挪讲解板" }]);
    await cb({ text: "把窗口放大一点", final: true }); await new Promise((q) => setTimeout(q, 5));
    assert.deepEqual(places[0], [7, { x: 20, y: 40, w: 960, h: 720 }], "窗口放大 1.2 倍、中心不动");
    RT.stop();
    ok("上课：讲课的话不当指令（一点不像的连问都不问，像的问一句）、叫「小智」的一定听、可以设成只听叫名字的；做事时「先把音乐关了」马上做、「不对是…」并进去；讲解板写上刚才的话、挪地方；窗口放大");
  }
  // 2.13 视频直连：判断是对它说的那句，原声 + 说话时的画面交给 Omni；前半截照反射做了的只交剩下的文字；它自己说话时听到的不算；叫名字打断
  {
    let cb, t = 1000; const turns = [], sent = [], emits = []; let interrupts = 0, opened = 0, shots = 0, busy = false, cbs = null;
    const omni = (x) => { cbs = x; return { open: async () => { opened++; }, turn: async (q) => { turns.push(q); }, interrupt: () => { interrupts++; }, close: () => {}, busy: () => busy }; };
    const RT = require("../app/realtime").create({ asr: { start: async (f) => { cb = f; }, feed: () => {}, stop: () => {} }, driver: { input: async () => ({ sent: 1 }) },
      send: async (x) => sent.push(x), omni, liveOn: () => true, liveShot: async () => "IMG" + ++shots, emit: (e) => emits.push(e), bar: () => {}, now: () => t, stable: 0 });
    await RT.start({ consent: true }); await new Promise((q) => setTimeout(q, 5));
    assert.equal(opened, 1, "开实时模式就先连上");
    for (let i = 0; i < 20; i++) { RT.audio(new Float32Array(1600).fill(0.05)); t += 100; }
    await cb({ text: "帮我看看", final: false }); t += 1000; for (let i = 0; i < 10; i++) { RT.audio(new Float32Array(1600).fill(0.05)); t += 100; }
    await cb({ text: "帮我看看这道题怎么做", final: true });
    assert.equal(turns.length, 1); assert.ok(turns[0].pcm instanceof Int16Array && turns[0].pcm.length >= 16000, "交的是这一句的原声"); assert.deepEqual(turns[0].images, ["IMG1", "IMG2"], "开口时一张、说完一张");
    assert.equal(sent.length, 0, "不再交给原来的大脑");
    await cb({ text: "暂停然后打开网易云音乐放晴天", final: true });
    assert.ok(!turns[1].pcm && /打开网易云音乐放晴天/.test(turns[1].text), "前半截照反射做了（暂停）：只把剩下的话用文字交过去");
    // 它在说话：喇叭里的声音又进了麦克风，不算；叫名字打断
    cbs.onAudio("A".repeat(64000)); busy = true;
    await cb({ text: "好的我来打开网易云", final: true }); assert.equal(turns.length, 2, "它自己说话时听到的不算");
    await cb({ text: "小智等一下", final: false }); assert.ok(interrupts >= 1, "叫名字：马上打断");
    assert.ok(emits.some((e) => e.type === "rt-pcm"), "它的声音交给界面放");
    RT.stop();
    // 网络抖一下：这句照普通办法做（不丢），下句还用视频直连
    {
      let cb2; const sent2 = [], turns2 = []; let fail = true;
      const omni2 = () => ({ open: async () => {}, turn: async (q) => { turns2.push(q); if (fail) throw new Error("断开了"); }, interrupt: () => {}, close: () => {}, busy: () => false });
      const R2 = require("../app/realtime").create({ asr: { start: async (f) => { cb2 = f; }, feed: () => {}, stop: () => {} }, driver: { input: async () => ({ sent: 1 }) },
        send: async (x) => sent2.push(x), omni: omni2, liveOn: () => true, liveShot: async () => null, bar: () => {}, now: () => 0, stable: 0 });
      await R2.start({ consent: true });
      await cb2({ text: "给我讲讲光合作用", final: true });
      assert.equal(turns2.length, 1); assert.ok(/^给我讲讲光合作用/.test(sent2[0] || ""), "这句照普通办法交给大脑");
      fail = false; await cb2({ text: "再讲讲呼吸作用", final: true });
      assert.equal(turns2.length, 2, "下句还用视频直连"); assert.equal(sent2.length, 1);
      R2.stop();
    }
    ok("视频直连：对它说的那句原声 + 开口时 / 说完时两张画面交给 Omni；前半截照反射做了的只交剩下的文字；它自己说话时听到的不算；叫名字马上打断");
  }
  // 2.14 看我做一遍：老师示范时说的话都不当指令；说「好了」学完、问名字、存成学会的事 + 口令；以后说名字照着做
  {
    let cb; const sent = [], taught = [], learned = [], ran = []; let onT = false, cnt = 0;
    const teacher = { get on() { return onT; }, cancelled: false, count: () => cnt, start: () => { onT = true; cnt = 0; }, stop: async () => { onT = false; return { steps: [{ act: "click", pos: { x: 0.1, y: 0.1 }, label: "PowerPoint" }, { act: "key", keys: "f5" }], typed: 0 }; }, cancel: () => { onT = false; } };
    let cmds = [];
    const cua = { stop: () => {}, canResume: () => false, steer: () => false, teach: (n, st) => { taught.push([n, st.length]); return "点「PowerPoint」 → 按 f5"; }, hasSkill: (n) => taught.some((x) => x[0] === n), run: async (g) => { ran.push(g); return { ok: true, say: "照你教的做好了" }; } };
    const RT = require("../app/realtime").create({ asr: { start: async (f) => { cb = f; }, feed: () => {}, stop: () => {} }, driver: { input: async () => ({ sent: 1 }) },
      send: async (x) => sent.push(x), cua, teacher, cmds: () => cmds, learn: async (c) => { learned.push(c); cmds.push({ say: c.say, do: c.do }); }, bar: () => {}, now: () => 0, stable: 0 });
    await RT.start({ consent: true });
    await cb({ text: "小智看我做一遍", final: true });
    assert.ok(onT, "开始看老师做");
    await cb({ text: "先打开这个PPT然后下一页", final: true });
    assert.equal(sent.length, 0, "示范的时候说的话都不当指令");
    await cb({ text: "好了", final: true }); await new Promise((q) => setTimeout(q, 5));
    assert.ok(!onT);
    await cb({ text: "叫上课准备", final: true }); await new Promise((q) => setTimeout(q, 5));
    assert.deepEqual(taught, [["上课准备", 2]]); assert.deepEqual(learned, [{ say: "上课准备", do: "上课准备" }], "也记成口令");
    await cb({ text: "上课准备", final: true }); await new Promise((q) => setTimeout(q, 5));
    assert.deepEqual(ran, ["上课准备"], "说名字：照教的做");
    RT.stop();
    ok("看我做一遍：示范时说的话不当指令；「好了」学完、问名字、存成学会的事 + 口令；以后说名字照着做");
  }
  // 3. 接到捞小智里：界面能开关、记住同意、Esc 也停
  {
    const { createService } = require("../app/service");
    const calls = [];
    const fakeRt = { start: async (x) => { calls.push(["start", x.consent]); if (!x.consent) throw new Error("要先勾选同意"); return { on: true }; }, stop: (w) => { calls.push(["stop", w]); return { on: false }; }, audio: (f) => calls.push(["audio", f.length]), text: async () => {}, state: () => ({ on: false }) };
    const svc = createService({ user: fs.mkdtempSync(path.join(os.tmpdir(), "lg-rts-")), version: "t", python: "python3", send: () => {}, realtimeFactory: () => fakeRt, rtAsr: {}, rtBar: null, pcDriver: { available: () => true, input: async () => ({}) } });
    let st = await svc.H.rtState(); assert.ok(!st.consent && st.win);
    await assert.rejects(svc.H.rtStart({}), /同意/);
    await svc.H.rtStart({ consent: true }); st = await svc.H.rtState(); assert.ok(st.consent, "记住同意");
    await svc.H.rtStart({}); assert.deepEqual(calls.filter((c) => c[0] === "start").map((c) => c[1]), [false, true, true], "同意过的下次直接开");
    await svc.H.rtAudio(new Float32Array(1024)); assert.ok(calls.some((c) => c[0] === "audio" && c[1] === 1024));
    await svc.H.showStop("你连按了两下 Esc").catch(() => {}); assert.ok(calls.some((c) => c[0] === "stop" && c[1] === "Esc"), "连按两下 Esc 也关实时模式");
    assert.equal(await svc.H.rtCmds("上课 = 打开第三课并放映\n乱写的一行\n安静：计时一分钟\n上课 = 重复的"), "上课 = 打开第三课并放映\n安静 = 计时一分钟", "设置里的口令：一行一条，乱写的、重复的不要");
    ok("接到捞小智里：界面开关、第一次要同意（记住）、麦克风的声音送进来、连按两下 Esc 也关");
  }
  // 3.1 真的接线：service 里的看图请求是流式的，第一个动作没等全写完就点了；老师喊停，请求断开；老的调度中心不会流式也照样能用
  {
    const { createService } = require("../app/service"), RS = require("../app/ppt/raster.js"), nap = (ms) => new Promise((q) => setTimeout(q, ms));
    let opt = null, mode = "live", aborted = 0; const ins = [], bodies = [], t0 = Date.now();
    const call = (a, say) => `Action: ${say}\n<tool_call>{"name":"computer_use","arguments":${JSON.stringify(a)}}</tool_call>`;
    const A = call({ action: "left_click", coordinate: [500, 500] }, "点一下"), DONE = call({ action: "terminate", status: "success" }, "好了");
    const fake = async (u, x) => {
      if (/\/gui$/.test(u)) return new Response(JSON.stringify({ models: [{ model: "qwen3.7-plus", protocol: "qwen" }], ...(mode === "quota" ? { fast: { model: "qwen3.8-flash", protocol: "qwen" } } : {}) }), { status: 200, headers: { "content-type": "application/json" } });
      if (!/chat\/completions/.test(u)) return new Response("{}", { status: 404 });
      const b = JSON.parse(x.body); bodies.push(b); const first = bodies.length === 1;
      if (mode === "quota") return b.model === "qwen3.7-plus" ? new Response(JSON.stringify({ error: { code: "AllocationQuota.FreeTierOnly", message: "The free tier of the model has been exhausted." } }), { status: 403, headers: { "content-type": "application/json" } }) : new Response(JSON.stringify({ choices: [{ message: { content: A } }] }), { status: 200, headers: { "content-type": "application/json" } });
      if (mode === "old") return new Response(JSON.stringify({ choices: [{ message: { content: first ? A : DONE } }] }), { status: 200, headers: { "content-type": "application/json" } });
      const enc = new TextEncoder(), d = (c) => enc.encode("data: " + JSON.stringify({ choices: [{ delta: { content: c } }] }) + "\n\n");
      return new Response(new ReadableStream({ async start(c) { x.signal.addEventListener("abort", () => { aborted++; try { c.error(new Error("断开")); } catch (e) {} });
        if (mode === "hang") return; if (!first) { c.enqueue(d(DONE)); c.close(); return; }
        c.enqueue(d(A.slice(0, 40))); await nap(20); c.enqueue(d(A.slice(40))); await nap(500); try { c.enqueue(enc.encode("data: [DONE]\n\n")); c.close(); } catch (e) {} } }), { status: 200, headers: { "content-type": "text/event-stream" } });
    };
    const make = (cal) => { const user = fs.mkdtempSync(path.join(os.tmpdir(), "lg-rtl-")); if (cal) fs.writeFileSync(path.join(user, "grid.json"), JSON.stringify({ cal: { token: "t-test", server: "https://example.test" } })); opt = null;
    createService({ user, version: "t", python: "python3", send: () => {}, fetch: fake, rtAsr: {}, rtBar: null, teach: null, realtimeFactory: (x) => { opt = x; return { state: () => ({}), stop: () => {} }; },
      pcDriver: { available: () => true, grab: async (q) => RS.make(q.maxW || 480, 270, [9, 9, 9]), encode: () => "data:image/jpeg;base64,AA==", windows: async () => [], open: async () => ({ ok: true }), input: async (e) => { ins.push([Date.now(), e]); return { sent: 1 }; } } }).H.rtState(); return opt.cua; };
    const login = await make(false).run("点一下", { once: true }).catch((e) => e); assert.ok(/登录/.test(login.message), "没登录说清楚：" + (login.message || JSON.stringify(login)));
    let C = make(true), t1 = Date.now(), r = await C.point("那个按钮");
    assert.ok(r.ok && bodies[0].stream === true && bodies[0].enable_thinking === false, JSON.stringify([r, bodies.length]));
    assert.ok(ins[0][0] - t1 < 450, "没等它写完就点了：" + (ins[0][0] - t1));
    mode = "hang"; bodies.push({}); aborted = 0; const p = C.point("那个按钮"); await nap(250); const t2 = Date.now(); C.stop(); r = await p; assert.ok(r.stopped && Date.now() - t2 < 100 && aborted === 1, "喊停：请求断开 " + aborted);
    mode = "old"; bodies.length = 0; ins.length = 0; r = await make(true).point("那个按钮"); assert.ok(r.ok && ins.length === 1, "老的调度中心：" + JSON.stringify(r));
    // 阿里免费额度用完（403 FreeTierOnly）：这件事换快模型做完；下一件不再去撞它
    mode = "quota"; bodies.length = 0; C = make(true); r = await C.point("那个按钮"); assert.ok(r.ok, JSON.stringify(r)); const k1 = bodies.length;
    r = await C.point("那个按钮"); assert.ok(r.ok); assert.deepEqual(bodies.slice(k1).map((b) => b.model), ["qwen3.8-flash"], "下一件直接用能用的：" + bodies.map((b) => b.model));
    ok("强模型免费额度用完：换快模型接着做，半小时内不再去撞它");
    ok("接线：看图请求是流式的，第一个动作写完就点；喊停请求马上断开；老的调度中心一次给全也能用；没登录说清楚");
  }
  // 2.15 「正在想」卡住：大脑一直不回，45 秒没进展自己收回来（灵动条不一直挂着「正在想」）
  {
    let cb = null, t = 0, aborted = 0; const bars = [];
    const RT = require("../app/realtime").create({ asr: { start: async (f) => { cb = f; }, feed: () => {}, stop: () => {} }, driver: { input: async () => ({ sent: 1 }) },
      send: () => new Promise(() => {}), abort: () => { aborted++; }, bar: (x) => bars.push(x), now: () => t, stable: 0, stuckMs: 300 });
    await RT.start({ consent: true });
    cb({ text: "帮我想一下今天下午的安排", final: true });
    await new Promise((r) => setTimeout(r, 150));
    assert.ok(bars[bars.length - 1] && bars[bars.length - 1].thinking, "交给大脑后显示在想");
    t = 1000; await new Promise((r) => setTimeout(r, 150));
    t = 2000; await new Promise((r) => setTimeout(r, 150));
    const last = bars[bars.length - 1];
    assert.ok(last && !last.thinking, "卡住太久自己收回来");
    assert.ok(aborted >= 1, "顺手把大脑那边停掉");
    RT.stop();
    ok("「正在想」卡住：没进展太久自己收回来");
  }
  // 2.16 「自动判断」的模型没回 / 太慢：像命令的照做（以前一律当讲课，说了命令没反应）；判成不是对我说的，灵动条提示一句
  {
    let cb, mode = "slow"; const looks = [], bars = [];
    const RT = require("../app/realtime").create({ asr: { start: async (f) => { cb = f; }, feed: () => {}, stop: () => {} }, driver: { input: async () => ({ sent: 1 }) },
      look: async (q) => { looks.push(q); return "好的"; }, wake: () => "smart", addressedMs: 50,
      addressed: async () => { if (mode === "slow") return new Promise(() => {}); if (mode === "err") throw new Error("没联网"); return "否"; },
      bar: (x) => bars.push(JSON.stringify(x || {})), now: () => clk, stable: 0 });
    let clk = 0;
    await RT.start({ consent: true });
    await cb({ text: "帮我看一下这道题", final: true });
    assert.equal(looks.length, 1, "判断太慢：像命令的照做");
    clk += 60000; mode = "err"; await cb({ text: "看一下这一页讲什么", final: true });
    assert.equal(looks.length, 2, "判断出错：像命令的照做");
    clk += 60000; mode = "no"; await cb({ text: "帮我看一下这道题", final: true });
    assert.equal(looks.length, 2, "判成不是对我说的：不做");
    assert.ok(bars.some((b) => /先叫一声/.test(b)), "灵动条提示要先叫小智");
    RT.stop();
    ok("自动判断的模型没回 / 太慢：像命令的照做；判成不是对我说的，提示先叫「小智」");
  }
  // 2.17 窗口：「最小化」「把微信最小化」「切到网易云」「把 PPT 放到前台」「最大化」「窗口还原」：按名字找窗口直接操作；没开着的「切到」就打开
  {
    let cb; const cmds = [], shows = [], opens = [];
    const wins = [{ id: 11, title: "网易云音乐", app: "cloudmusic", min: false }, { id: 12, title: "微信", app: "WeChat", min: false }, { id: 13, title: "第三课.pptx - PowerPoint", app: "POWERPNT", min: true }];
    const RT = require("../app/realtime").create({ asr: { start: async (f) => { cb = f; }, feed: () => {}, stop: () => {} },
      driver: { input: async () => ({ sent: 1 }), windows: async () => wins, winCmd: async (id, how) => { cmds.push([id, how]); return true; }, show: async (id) => { shows.push(id); return true; }, open: async (t) => { opens.push(t); return { ok: true }; } },
      bar: () => {}, now: () => 0, stable: 0 });
    await RT.start({ consent: true });
    const say = async (t) => { await cb({ text: t, final: true }); await new Promise((r) => setTimeout(r, 30)); };
    await say("最小化"); await say("把微信最小化"); await say("切到网易云"); await say("把PPT放到前台"); await say("最大化"); await say("窗口还原"); await say("切到钉钉");
    assert.deepEqual(cmds, [[11, "min"], [12, "min"], [11, "max"], [11, "restore"]], "最前面的 / 说了名字的窗口：" + JSON.stringify(cmds));
    assert.deepEqual(shows, [11, 13], "切到网易云、把最小化了的 PPT 拿到前面：" + JSON.stringify(shows));
    assert.deepEqual(opens, ["钉钉"], "没开着的：打开它");
    RT.stop();
    ok("窗口：最小化 / 最大化 / 还原 / 切到某个软件，按名字找窗口直接操作；没开着就打开");
  }
  // 2.18 直驱不懂就问：念出问题，老师下一句话就是回答（不当指令、不去打断手上的事），带着回答接着做；说「算了」就不做了
  {
    let cb; const said = [], answers = [];
    const cua = { stop: () => {}, canResume: () => false, steer: () => true, hasSkill: () => false,
      run: async (g, x) => { const a1 = await x.askUser("有两个叫张老师的，发给哪一个？"); answers.push(a1); const a2 = await x.askUser("要用哪个账号？"); answers.push(a2); return { ok: true, say: "好了" }; } };
    const RT = require("../app/realtime").create({ asr: { start: async (f) => { cb = f; }, feed: () => {}, stop: () => {} }, driver: { input: async () => ({ sent: 1 }) }, cua,
      speak: async (t) => { said.push(t); }, bar: () => {}, now: () => 0, stable: 0 });
    await RT.start({ consent: true });
    const p = cb({ text: "帮我在微信里给张老师发个文件", final: true });
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(said.some((t) => /发给哪一个/.test(t)), "把问题念出来：" + JSON.stringify(said));
    await cb({ text: "数学组的那个", final: true }); await new Promise((r) => setTimeout(r, 40));
    await cb({ text: "算了", final: true }); await p; await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(answers, ["数学组的那个", null], "第一句是回答；说算了 = 不做了：" + JSON.stringify(answers));
    RT.stop();
    ok("直驱不懂就问：念出问题，老师下一句话就是回答，带着回答接着做；说「算了」不做了");
  }
  // 2.19 抢跑、插话先按住：话音一停就先想；只是讲课的话想了一半也作废；一开口「不对」先按住手；软件名一出来先打开
  {
    let cb, t = 1000, wake = "smart", release; let drops = 0; const primes = [], asks = [], holds = [], steers = [], runs = [], opens = [];
    let gate = null;
    const cua = { stop: () => {}, canResume: () => false, hasSkill: () => false, prime: (x) => { primes.push(x); return true; }, unprime: () => { drops++; }, hold: (ms) => holds.push(ms), steer: (x) => { steers.push(x); return true; }, run: async (g, x) => { runs.push([g, x.already]); if (gate) await gate; return { ok: true, say: "好了" }; } };
    const RT = require("../app/realtime").create({ asr: { start: async (f) => { cb = f; }, feed: () => {}, stop: () => {} }, cua, wake: () => wake, addressed: async (m) => { asks.push(m[1].content); return /这一句：去B站/.test(m[1].content) ? "是" : "否"; },
      driver: { input: async () => ({ sent: 1 }), windows: async () => [], open: async (a) => { opens.push(a); return { ok: true }; } }, bar: () => {}, now: () => t, stable: 0 });
    await RT.start({ consent: true });
    const nap = (ms) => new Promise((q) => setTimeout(q, ms));
    await cb({ text: "去B站搜光合作用的视频", final: false }); t += 100; await nap(90); assert.equal(asks.length, 0, "还在说：不急着想");
    t += 200; await nap(90); assert.equal(asks.length, 1, "话音停了：先判断是不是对它说的"); assert.equal(primes[0], "去B站搜光合作用的视频", "一边先想着"); assert.equal(drops, 0);
    await cb({ text: "去B站搜光合作用的视频", final: true }); assert.equal(asks.length, 1, "断句后不再问第二遍"); assert.equal(runs.length, 1);
    t += 60000; await cb({ text: "大家把书打开看一下课本", final: false }); t += 300; await nap(90); assert.equal(drops, 1, "讲课的话：想了一半也作废"); await cb({ text: "大家把书打开看一下课本", final: true }); assert.equal(runs.length, 1);
    // 话没说完先打开软件
    t += 60000; await cb({ text: "小智打开微信", final: false }); assert.equal(opens.length, 0, "只说到软件名：可能还没说完（打开微信小程序），不急");
    await cb({ text: "小智打开微信给张老师", final: false }); await nap(5); assert.deepEqual(opens, ["微信"], "后面接着别的事：先打开");
    gate = new Promise((q) => (release = q));
    const p = cb({ text: "小智打开微信给张老师发个通知", final: true }); await nap(20);
    assert.deepEqual(runs[1][1], ["微信"], "告诉直驱微信已经打开了：" + JSON.stringify(runs[1])); assert.equal(opens.length, 1);
    // 插话
    await cb({ text: "不对", final: false }); assert.deepEqual(holds, [4000], "刚说「不对」：先按住手");
    await cb({ text: "不对是李老师", final: true }); assert.deepEqual(steers, ["不对是李老师"]); assert.equal(holds[holds.length - 1], 0, "说完放开");
    await cb({ text: "同学们把课本翻到第三十二页我们来看第二段的内容", final: true }); assert.equal(steers.length, 1, "做事时讲课的话不并进去");
    release(); await p; RT.stop();
    ok("抢跑：话音一停就先判断、先想，断句后不重复问；讲课的话想了一半也作废；「打开微信给……」先打开微信；一开口「不对」先按住手；做事时讲课的话不并进去");
  }
  console.log("实时模式：全部通过");
})().catch((e) => { console.error(e); process.exit(1); });
