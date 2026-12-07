// 视频流：同一个模拟桌面（各用自己那一版的 test/fake-desktop.js：上一版是「要一张截一张」，这一版是「画面变了才推一帧」），换上一版 / 这一版比
//   node bench/stream.js                              这一版
//   ROOT=上一版的 pptassist 目录 node bench/stream.js   上一版
//   比：双击一首歌多久；画面变完多久才知道稳了（多出来的那段）；一次动作要截几次整屏 / 拿多少像素；
//       盯着一个不动的屏幕 5 秒花多少；拖窗口以后屏幕上的东西编号还认不认得
"use strict";
const path = require("path"), os = require("os"), fs = require("fs");
const ROOT = path.resolve(process.env.ROOT || path.join(__dirname, ".."));
const FD = require(path.join(ROOT, "test/fake-desktop")), PC = require(path.join(ROOT, "core/pc.js")), SIGHT = require(path.join(ROOT, "core/sight.js"));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "bs-"));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const med = (a) => { const b = a.filter((x) => Number.isFinite(x)).sort((x, y) => x - y); return b.length ? b[b.length >> 1] : NaN; };
const idOf = (text, label) => { const pat = [...label.replace(/\s+/g, "")].map((c) => c.replace(/[()]/g, "\\$&")).join("\\s*"); const m = new RegExp("#(\\d+)[a-zA-Z]* " + pat + "(?=[~%*^!…, \\]→=]|$)", "m").exec(text); return m ? +m[1] : null; };
const results = (d) => { d.st.search = "周杰伦"; d.st.page = "results"; d.st.results = FD.SONGS.slice(); };
// 屏幕花费：上一版数整屏截图（frames 带像素、hashes 只要指纹），这一版数同步了多少行像素
const cost = (d) => ({ shots: (d.st.frames || 0) + (d.st.hashes || 0), px: (d.st.frames || 0) * d.W * d.H * 4 + (d.st.pixelRows || 0) * d.W * 4 });
const mb = (b) => Math.round((b / 1048576) * 10) / 10;

(async () => {
  const out = { 版本: process.env.ROOT ? "上一版" : "这一版" };
  // 1. 双击一首歌：总时间（中位数），以及这一次动作截了几次整屏、拿了多少像素
  {
    const t = [], shots = [], px = [];
    for (let k = 0; k < 5; k++) {
      const d = FD.create({ mind: false }), pc = PC.create({ driver: d.drv, workdir: tmp(), rng: () => 0.5, sight: true, debugFind: false, leanIn: false });
      const go = (a) => pc.tools({ look: null }).find((x) => x.name === "pc_do").run(a);
      results(d); await d.waitIdle();
      const s = (await go({ full: true })).forModel; await wait(50);
      const c0 = cost(d), t0 = Date.now();
      const r = await go({ steps: "dc #" + idOf(s, "七里香") });
      t.push(r.ok ? Date.now() - t0 : NaN); const c1 = cost(d); shots.push(c1.shots - c0.shots); px.push(c1.px - c0.px);
      pc.stop();
    }
    out["双击一首歌（毫秒，中位数）"] = med(t);
    out["一次双击：整屏截图（次）"] = med(shots);
    out["一次双击：拿的像素（MB）"] = mb(med(px));
  }
  // 2. 画面变完多久才知道稳了：点下去 100 毫秒后变，之后不动；量「稳了」比「最后一次变 + 安静 220」晚多少
  {
    const late = [];
    for (let k = 0; k < 7; k++) {
      const d = FD.create(), s = SIGHT.create({ driver: d.drv, dir: tmp() });
      await s.perceive(); const from = await s.hashes();
      let tc = 0; setTimeout(() => { d.st.page = d.st.page === "home" ? "settings" : "home"; tc = Date.now(); }, 100 + k * 7);
      const r = await s.settle({ from, max: 3000 });
      if (r.changed && r.stable) late.push(Date.now() - tc - 220);
    }
    out["变完到知道稳了，多等的（毫秒，中位数）"] = med(late);
  }
  // 3. 盯着一个不动的屏幕 5 秒（每 0.4 秒看一眼，像主动帮忙盯微信）
  {
    const d = FD.create({ app: "wechat" }), s = SIGHT.create({ driver: d.drv, dir: tmp() });
    await s.perceive(); await wait(50);
    const c0 = cost(d), p0 = d.st.paints || 0, t0 = Date.now(); let n = 0, busy = 0;
    while (Date.now() - t0 < 5000) { const a = Date.now(); await s.perceive({ quick: true }); busy += Date.now() - a; n++; await wait(400); }
    const c1 = cost(d);
    out["盯不动的屏幕 5 秒：整屏截图（次）"] = c1.shots - c0.shots;
    out["盯不动的屏幕 5 秒：看一眼要多久（毫秒，平均）"] = Math.round((busy / n) * 10) / 10;
    out["盯不动的屏幕 5 秒：拿的像素（MB）"] = mb(c1.px - c0.px);
    if (d.st.paints != null) out["（这一版的模拟桌面画了几次）"] = d.st.paints - p0;
  }
  // 4. 拖窗口以后：屏幕上的东西编号还是不是原来那个（模型手里的 #12 还能不能用）
  {
    const d = FD.create(), s = SIGHT.create({ driver: d.drv, dir: tmp() });
    await s.perceive();
    const before = new Map(s.world.list().filter((e) => e.label && e.kind === "text").map((e) => [e.label, e.id]));
    d.moveWin(-60, 40); await wait(60);
    await s.perceive();
    let same = 0; for (const e of s.world.list()) if (e.label && before.get(e.label) === e.id) same++;
    out["拖窗口以后编号没变的（个 / 共）"] = `${same} / ${before.size}`;
  }
  console.log(JSON.stringify(out, null, 1));
  if (!process.env.ROOT) fs.writeFileSync(path.join(__dirname, "stream.json"), JSON.stringify(out, null, 1) + "\n");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
