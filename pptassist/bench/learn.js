"use strict";
// 论文实验：边做边学省了多少（假桌面上跑，node bench/learn.js）
//   一个「老实的大模型」：先单击，没反应再双击（大模型常见的做法）。每调一次工具算一轮大模型。
//   比：没有经验（每次都是新经验本） / 在酷狗里边做边学 / 第一次用 QQ 音乐（有没有酷狗的经验）
const fs = require("fs"), os = require("os"), path = require("path");
const PC = require("../core/pc"), FD = require("../test/fake-desktop");
const by = (T, n) => T.find((t) => t.name === n);
const nOf = (screen, name) => { const m = screen.match(new RegExp("(\\d+) \\[字\\] " + name)); return m ? +m[1] : null; };
const SONGS = ["稻香", "夜曲", "晴天", "七里香", "告白气球", "青花瓷"];

async function trial(pc, d, song) {
  const T = pc.tools({ look: null });
  d.st.search = ""; await d.waitIdle();
  await by(T, "pc_find").run({ what: "搜索框" }); await by(T, "pc_type").run({ text: "周杰伦", enter: true }); await d.waitIdle();
  d.st.focused = false; await d.waitIdle();
  const in0 = d.st.inputLog.length, t0 = Date.now();
  let rounds = 0, wasted = 0;
  const see = await by(T, "pc_see").run({}); rounds++;
  const n = nOf(see.screen, song);
  let r = await by(T, "pc_click").run({ n }); rounds++; await d.waitIdle();
  const auto = /按经验直接双击|双击了一下就好了/.test(r.note || "");
  if (/双击了一下就好了/.test(r.note || "")) wasted++;          // 先单击没反应、自己补了双击（没多一轮大模型）
  if (!r.changed) { wasted++; r = await by(T, "pc_click").run({ n, double: true }); rounds++; await d.waitIdle(); }
  return { song, ok: !!(d.st.playing && d.st.playing[0] === song), rounds, wasted, auto, inputs: d.st.inputLog.slice(in0).filter((l) => (l.kinds || []).includes("down")).length, ms: Date.now() - t0 };
}
const mk = (d, dir) => PC.create({ driver: d.drv, workdir: dir, rng: () => 0.5, sight: true, debugFind: false });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "lb-"));

(async () => {
  const rows = [];
  // A. 没有经验：每次换一个新的经验本（新的工作区）
  for (let i = 0; i < 4; i++) { const d = FD.create({}); const pc = mk(d, tmp()); rows.push({ cond: "没有经验", i: i + 1, ...(await trial(pc, d, SONGS[i])) }); pc.idle(); }
  // B. 在酷狗里边做边学：同一个经验本，连着放 6 首
  const shared = tmp();
  { const d = FD.create({}); const pc = mk(d, shared); for (let i = 0; i < 6; i++) rows.push({ cond: "边做边学（酷狗）", i: i + 1, ...(await trial(pc, d, SONGS[i])) }); pc.idle(); (await pc.experience()).flush(); }
  // C. 第一次用 QQ 音乐：没有经验 / 带着酷狗的经验
  { const q = FD.create({ appName: "QQMusic", win: { x: 120, y: 90, w: 1320, h: 820 } }); const pc = mk(q, tmp()); rows.push({ cond: "第一次用 QQ 音乐（没有经验）", i: 1, ...(await trial(pc, q, "稻香")) }); pc.idle(); }
  { const q = FD.create({ appName: "QQMusic", win: { x: 120, y: 90, w: 1320, h: 820 } }); const pc = mk(q, shared); rows.push({ cond: "第一次用 QQ 音乐（带着酷狗的经验）", i: 1, ...(await trial(pc, q, "稻香")) }); pc.idle(); }
  console.log("条件\t第几次\t放对了\t大模型轮数\t白点的次数\t按经验自动双击\t按键次数\t本机用时ms");
  for (const r of rows) console.log([r.cond, r.i, r.ok ? "是" : "否", r.rounds, r.wasted, r.auto ? "是" : "", r.inputs, r.ms].join("\t"));
  const sum = (c) => { const xs = rows.filter((r) => r.cond === c); return { rounds: xs.reduce((s, r) => s + r.rounds, 0) / xs.length, wasted: xs.reduce((s, r) => s + r.wasted, 0) / xs.length }; };
  console.log("\n平均：", JSON.stringify({ 没有经验: sum("没有经验"), 边做边学: sum("边做边学（酷狗）") }));
  fs.writeFileSync(path.join(__dirname, "learn.json"), JSON.stringify(rows, null, 1));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
