"use strict";
// 论文实验：宏观并行快多少（node bench/multi.js）
//   假大模型每想一次要 2.5～5.5 秒，手每动一下 0.3～0.9 秒，切一次窗口 0.4 秒（按 OSWorld-Human 量到的：时间大头在大模型）
//   为了跑得快，所有时间乘 SCALE；结果再换算回真实秒数。每条 gui 线 8 步，最后一条只动脑的线等前面全部做完、写两轮
//   比三种做法：一条一条做（serial）/ 几条线一起但谁先要手给谁（fifo）/ 我们的（少切窗口 + 关键路径优先 + 等太久的往前排）
const CD = require("../core/conductor");
const SCALE = +process.env.SCALE || 0.05, SEEDS = +process.env.SEEDS || 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms * SCALE));
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const APPS = ["酷狗", "WPS", "微信", "浏览器", "记事本"];
async function once(k, policy, seed) {
  const r = rng(seed * 97 + k * 13 + (policy === "serial" ? 1 : policy === "fifo" ? 2 : 3));
  const T0 = +process.env.THINK_MIN || 2500, T1 = +process.env.THINK_MAX || 5500;
  const think = () => T0 + r() * (T1 - T0), act = () => 300 + r() * 600;
  const STEPS = (process.env.STEPS || "").split(",").filter(Boolean).map(Number);   // 每条 gui 线几步（不写都是 8）
  const stepsOf = (title) => STEPS[(+title.replace(/\D/g, "") || 1) - 1] || 8;
  const llm = { chat: async (msgs) => {
    const u = msgs.find((m) => m.role === "user").content, title = (u.match(/你这条线：([^\n（]+)/) || [])[1] || "", n = msgs.filter((m) => m.role === "assistant").length;
    await sleep(think());
    if (title === "汇总") return n < 1 ? { content: "", tool_calls: [{ id: "t" + n, function: { name: "board_get", arguments: "{}" } }] } : { content: "汇总好了" };
    if (n >= stepsOf(title)) return { content: "", tool_calls: [{ id: "d", function: { name: "lane_done", arguments: JSON.stringify({ result: title + " 做完了" }) } }] };
    return { content: "", tool_calls: [{ id: "s" + n, function: { name: ["pc_see", "pc_click", "pc_type"][n % 3], arguments: "{}" } }] };
  } };
  let inHand = 0, maxIn = 0;
  const gui = (name) => ({ name, desc: name, params: {}, say: () => name, run: async () => { inHand++; maxIn = Math.max(maxIn, inHand); await sleep(act()); inHand--; return { ok: true }; } });
  const kit = { tools: (kind) => (kind === "gui" ? ["pc_see", "pc_click", "pc_type"].map(gui) : []), front: async () => { await sleep(400); return true; } };
  const perStep = ((T0 + T1) / 2 + 600) / 1000;   // 估每步要多久（大模型想 + 手动），让指挥知道哪条线长
  const lanes = Array.from({ length: k }, (_, i) => ({ id: "g" + i, title: "线" + (i + 1), kind: "gui", app: APPS[i], todo: "在" + APPS[i] + "里做几步", est: stepsOf("线" + (i + 1)) * perStep, needs: policy === "serial" && i ? ["g" + (i - 1)] : [] }));
  lanes.push({ id: "s", title: "汇总", kind: "think", todo: "汇总", needs: policy === "serial" ? ["g" + (k - 1)] : lanes.map((l) => l.id) });
  const cd = CD.create({ llm, kit, policy: policy === "fifo" ? "fifo" : undefined, conc: 8, sleep: (ms) => new Promise((res) => setTimeout(res, ms)) });
  const t0 = Date.now(); const res = await cd.start({ goal: "x", lanes }).wait();
  if (maxIn > 1) throw new Error("两条线同时动了手");
  return { wall: (Date.now() - t0) / SCALE / 1000, switches: res.stats.switches, wait: res.stats.handWaitMs / SCALE / 1000 / Math.max(1, res.stats.switches), ok: res.ok };
}
(async () => {
  const out = [];
  console.log("gui线数\t做法\t用时(秒)\t比一条一条做快\t切窗口次数\t每次等手(秒)");
  for (const k of (process.env.KS || "1,2,3,4").split(",").map(Number)) {
    const base = [];
    for (const policy of ["serial", "fifo", "ours"]) {
      const xs = []; for (let s = 1; s <= SEEDS; s++) xs.push(await once(k, policy, s));
      const m = (f) => xs.reduce((a, x) => a + f(x), 0) / xs.length;
      const row = { k, policy, wall: m((x) => x.wall), switches: m((x) => x.switches), wait: m((x) => x.wait), ok: xs.every((x) => x.ok) };
      if (policy === "serial") base.push(row.wall);
      row.speedup = base[0] / row.wall; out.push(row);
      console.log([k, { serial: "一条一条做", fifo: "谁先要给谁", ours: "我们的" }[policy], row.wall.toFixed(1), row.speedup.toFixed(2) + "×", row.switches.toFixed(1), row.wait.toFixed(2)].join("\t"));
    }
  }
  require("fs").writeFileSync(require("path").join(__dirname, (process.env.OUT || "multi") + ".json"), JSON.stringify(out, null, 1));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
