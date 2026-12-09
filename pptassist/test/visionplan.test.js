"use strict";
// 看图本地+云端混合调度：按电脑性能决定先走谁、本机参与多少；前面的不成换后面的。
const assert = require("assert");
const VPLAN = require("../core/visionplan");
const { wrap } = require("../core/cloud");

// 1) 纯调度：各种电脑 / 可用情况下的先后与比例
{
  const strong = VPLAN.plan({ tierKey: "4b", hasLocal: true, hasCloud: true });
  assert.deepEqual(strong.order, ["local", "cloud"]); assert.ok(strong.ratio >= 0.85, "强显卡本机为主");
  const weak = VPLAN.plan({ tierKey: "cpu", hasLocal: true, hasCloud: true });
  assert.deepEqual(weak.order, ["cloud", "local"]); assert.ok(weak.ratio <= 0.4, "没显卡云端为主，本机只兜底");
  const noLocal = VPLAN.plan({ tierKey: null, hasLocal: false, hasCloud: true });
  assert.deepEqual(noLocal.order, ["cloud"]);
  const noCloud = VPLAN.plan({ tierKey: "4b", hasLocal: true, hasCloud: false });
  assert.deepEqual(noCloud.order, ["local"]); assert.equal(noCloud.ratio, 1);
  const offline = VPLAN.plan({ tierKey: "4b", hasLocal: true, hasCloud: true, online: false });
  assert.deepEqual(offline.order, ["local"]);
  const forcedL = VPLAN.plan({ forced: "local", hasLocal: true, hasCloud: true, tierKey: "2b" });
  assert.deepEqual(forcedL.order, ["local"]);
  const forcedC = VPLAN.plan({ forced: "cloud", hasLocal: true, hasCloud: true, tierKey: "4b" });
  assert.deepEqual(forcedC.order, ["cloud"]);
  const none = VPLAN.plan({ hasLocal: false, hasCloud: false });
  assert.deepEqual(none.order, []);
  console.log("✓ 看图调度：强显卡本机为主、没显卡云端为主、离线纯本机、设置钉死优先、两边都没有时说清楚");
}

// 2) w.look 真按计划走：强显卡先本机；本机出错换云端
{
  const calls = [];
  const local = { start: async () => ({}), chat: async () => ({ content: "本机答" }) };
  const cloudEyes = { look: async () => { calls.push("cloud"); return "云端答"; }, eyesList: () => ["zhipu/glm-4v"], active: () => true, info: () => ({ eyes: "" }) };
  const eyes = { pick: () => ({ key: "4b" }), look: async () => { calls.push("local"); return "本机答"; } };
  const w = wrap(local, cloudEyes, { eyes, onRoute: () => {} });
  (async () => {
    const a = await w.look(["data:,x"], "挑一个");
    assert.equal(a, "本机答"); assert.deepEqual(calls, ["local"], "强显卡：只走了本机，一次云端都没发");
    assert.equal(w.visionPlan().order[0], "local");

    // 本机坏了 → 自动换云端
    calls.length = 0;
    const eyesBad = { pick: () => ({ key: "4b" }), look: async () => { calls.push("local"); throw new Error("本机炸了"); } };
    const w2 = wrap(local, cloudEyes, { eyes: eyesBad, onRoute: () => {} });
    const b = await w2.look(["data:,x"], "挑一个");
    assert.equal(b, "云端答"); assert.deepEqual(calls, ["local", "cloud"], "本机失败自动补云端");

    // 没显卡 → 先云端
    calls.length = 0;
    const eyesCpu = { pick: () => ({ key: "cpu" }), look: async () => { calls.push("local"); return "本机答"; } };
    const w3 = wrap(local, cloudEyes, { eyes: eyesCpu, onRoute: () => {} });
    const c = await w3.look(["data:,x"], "挑一个");
    assert.equal(c, "云端答"); assert.deepEqual(calls, ["cloud"], "没显卡：先走云端，省得本机慢");

    console.log("✓ w.look：强显卡全本机、本机坏了自动补云端、没显卡先云端——真按性能走，并记下这次的计划");

    // 本机显卡够强、但看图模型还没下好：这次先用云端（不让老师干等下载），后台把本机准备好；提示只说一次
    calls.length = 0;
    let warmed = 0, ready = false; const notes = [];
    const eyesCold = { pick: () => ({ key: "4b" }), ready: () => ready, warm: async () => { warmed++; ready = true; }, look: async () => { calls.push("local"); return "本机答"; } };
    const w4 = wrap(local, cloudEyes, { eyes: eyesCold, onRoute: (r) => notes.push(r.why) });
    const d1 = await w4.look(["data:,x"], "挑一个");
    assert.equal(d1, "云端答"); assert.deepEqual(calls, ["cloud"], "没下好：先用云端");
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(warmed, 1, "后台开始准备本机看图模型");
    const d2 = await w4.look(["data:,x"], "再挑一个");
    assert.equal(d2, "本机答", "准备好以后自动换回本机");
    const notes2 = notes.length; await w4.look(["data:,x"], "第三次"); await w4.look(["data:,x"], "第四次");
    assert.equal(notes.length, notes2, "同样的调度说明不重复刷屏");
    // 没下好、也没有云端：只能本机（带下载进度），照实说要先下载
    const pNo = VPLAN.plan({ tierKey: "4b", hasLocal: true, hasCloud: false, localReady: false });
    assert.deepEqual(pNo.order, ["local"]); assert.match(pNo.why, /下载/);
    console.log("✓ 本机看图模型没下好：先用云端、后台准备本机，好了自动换回；调度提示只说一次，不刷屏");

    // 操作电脑的决策大脑用 lookLocal：没显卡（计划先走云端）也只走本机，参数原样带过去；本机下没下好照实说
    calls.length = 0;
    let optSeen = null;
    const eyesCpu2 = { pick: () => ({ key: "cpu" }), ready: () => false, look: async (i, p, opt) => { calls.push("local"); optSeen = opt; return "本机答"; } };
    const w5 = wrap(local, cloudEyes, { eyes: eyesCpu2, onRoute: () => {} });
    assert.equal(await w5.lookLocal(["data:,x"], "找搜索框", { gui: true, maxTokens: 300 }), "本机答");
    assert.deepEqual(calls, ["local"], "只走本机，一次云端都没发");
    assert.ok(optSeen && optSeen.gui && optSeen.maxTokens === 300, "参数带过去了");
    assert.equal(w5.eyesReady(), false);
    console.log("✓ lookLocal（操作电脑的决策大脑用）：计划先走云端时也只走本机，截图不出这台电脑");

    // 专用动作小模型（捞小智电脑版的 2B，eyes.dedicated）：看照片这类先给云端，2B 兜底；操作电脑（lookLocal）照旧只走 2B
    const pD = VPLAN.plan({ tierKey: "2b", hasLocal: true, hasCloud: true, localReady: true, dedicated: true });
    assert.deepEqual(pD.order, ["cloud", "local"]); assert.match(pD.why, /专管操作电脑/);
    assert.deepEqual(VPLAN.plan({ tierKey: "2b", hasLocal: true, hasCloud: false, dedicated: true }).order, ["local"], "没接云端看图：2B 兜底");
    assert.deepEqual(VPLAN.plan({ tierKey: "2b", hasLocal: true, hasCloud: true, dedicated: true, forced: "local" }).order, ["local"], "设置里钉死只用本机：听设置的");
    calls.length = 0;
    const eyes2b = { dedicated: true, pick: () => ({ key: "2b" }), ready: () => true, look: async () => { calls.push("local"); return "本机答"; } };
    const w6 = wrap(local, cloudEyes, { eyes: eyes2b, onRoute: () => {} });
    assert.equal(await w6.look(["data:,x"], "这张照片里是什么"), "云端答"); assert.deepEqual(calls, ["cloud"], "照片：云端看");
    calls.length = 0; assert.equal(await w6.lookLocal(["data:,x"], "点哪个"), "本机答"); assert.deepEqual(calls, ["local"], "操作电脑：只走本机 2B");
    console.log("✓ 专用动作小模型（2B）：看照片先给云端、2B 兜底；操作电脑只走 2B；设置里钉死只用本机就听设置的");
    console.log("看图混合调度：全部通过");
  })().catch((e) => { console.error(e); process.exit(1); });
}
