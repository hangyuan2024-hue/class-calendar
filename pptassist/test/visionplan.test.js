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
    console.log("看图混合调度：全部通过");
  })().catch((e) => { console.error(e); process.exit(1); });
}
