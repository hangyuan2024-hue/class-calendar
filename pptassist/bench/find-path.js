// 找按钮：模型每一步都做对时，点击这一层会不会帮倒忙；只含着图标字的名字会不会被当成那个图标点下去（假桌面，没有看图模型）
//   A. 「消息通知」在两层以下（≡ → 设置 → 消息通知）；B. 改版后「设置」挪进没名字的 ⋯ 里，屏幕上还把它认成「设罝」
//   每个情形两次：第一次模型一步一步点（看被拦下几次、到没到），第二次换一个会话、同一本经验，只说「找它」（看是不是按记忆走过去）
//   C. 几个只是含着图标字的名字（「消息通知」含「消息」、「发送文件」含「文件」、「播放全部」含「播放」），屏幕上都没有：不该点任何东西
// 跑法：ROOT=某一版的 pptassist 目录 node bench/find-path.js（默认这一版）
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const ROOT = path.resolve(process.env.ROOT || path.join(__dirname, ".."));
const PC = require(path.join(ROOT, "core/pc")), FD = require(path.join(__dirname, "../test/fake-desktop"));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "fp-"));
function session(dir, opt = {}) {
  const d = FD.create({ app: "wechat", glyphs: "line", mind: false, ...opt });
  const pc = PC.create({ driver: d.drv, workdir: dir, rng: () => 0.5, sight: true, debugFind: false });
  const T = pc.tools({ look: null }), by = (n) => T.find((x) => x.name === n);
  const at = (name) => { const w = d.where((q) => q.kind === "icon" && q.name === name); return { x: Math.round((w.x / d.W) * 1000), y: Math.round((w.y / d.H) * 1000) }; };
  return { d, pc, by, at };
}
const nOf = (screen, re) => { const m = new RegExp("(\\d+) \\[字\\] " + re).exec(screen); return m ? +m[1] : null; };
async function walk(s, steps, what, reached) {
  // 模型：先找；没有就照正确的路一步一步点，每一步之后再找
  const t0 = Date.now(); let refused = 0, stuck = false;
  await s.by("pc_see").run({});
  let r = await s.by("pc_find").run({ what, learn: false, scroll: false });
  for (const st of steps) {
    if (r.found) break;
    const a = st.icon ? s.at(st.icon) : { n: nOf(String((await s.by("pc_see").run({})).screen), st.text) };
    if (a.n === null) { stuck = true; break; }   // 下一步要点的东西不在屏幕上（上一步被拦下、或者被替它关掉了）
    const c = await s.by("pc_click").run(a); await s.d.waitIdle();
    if (c.ok === false || c.refused) refused++;
    r = await s.by("pc_find").run({ what, click: false, learn: false, scroll: false });
  }
  return { ok: !!r.found && reached(s.d), refused, stuck, ms: Date.now() - t0 };
}
async function recall(s, what, reached) {
  const t0 = Date.now(), c0 = s.d.st.clicks.length;
  await s.by("pc_see").run({});
  const r = await s.by("pc_find").run({ what, learn: false, scroll: false }); await s.d.waitIdle();
  return { ok: !!r.found && reached(s.d), byMemory: !!r.planned, clicks: s.d.st.clicks.length - c0, ms: Date.now() - t0 };
}
(async () => {
  const out = {};
  const cases = [
    { name: "A 两层以下（消息通知）", opt: {}, what: "消息通知", steps: [{ icon: "更多" }, { text: "设[置罝]" }], reached: (d) => !!d.st.wsettings },
    { name: "B 没名字的 ⋯ 里、认错字（设置）", opt: { settingsIn: "info" }, what: "设置", steps: [{ icon: "聊天信息" }], reached: (d) => !!(d.st.winfo || d.st.wsettings) },
  ];
  for (const c of cases) {
    const dir = tmp();
    const s1 = session(dir, c.opt); const w = await walk(s1, c.steps, c.what, c.reached); s1.pc.stop();
    const s2 = session(dir, c.opt); const m = await recall(s2, c.what, c.reached); s2.pc.stop();
    out[c.name] = { firstOk: w.ok, refused: w.refused, stuck: w.stuck, firstMs: w.ms, nextOk: m.ok, nextByMemory: m.byMemory, nextClicks: m.clicks, nextMs: m.ms };
  }
  // C：只是含着图标字的名字
  const C = [];
  for (const [app, what] of [["wechat", "消息通知"], ["wechat", "发送文件"], ["kugou", "播放全部"], ["wechat", "消息免打扰"]]) {
    const s = session(tmp(), { app }); await s.by("pc_see").run({});
    const c0 = s.d.st.clicks.length, r = await s.by("pc_find").run({ what, learn: false, scroll: false }); await s.d.waitIdle();
    C.push({ what, claimedFound: !!r.found, clicks: s.d.st.clicks.length - c0 }); s.pc.stop();
  }
  out["C 只含着图标字的名字（屏幕上没有）"] = C;
  console.log(JSON.stringify(out, null, 1));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
