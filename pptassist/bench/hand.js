// 手的闭环：同一个模拟桌面（这一版的 test/fake-desktop.js），换上一版 / 这一版的 core 比
//   node bench/hand.js                      这一版
//   ROOT=上一版的 pptassist 目录 node bench/hand.js   上一版
//   比：点一下多久（中位数）；鼠标停在行上长歌名被挡掉半截还点不点得到；空档里老师动鼠标以后下一件事会不会被打断；
//       拖进度条；按住 Ctrl 点多选；鼠标点不动的开关；管理员窗口点不动时说没说清为什么
"use strict";
const path = require("path"), os = require("os"), fs = require("fs");
const ROOT = path.resolve(process.env.ROOT || path.join(__dirname, ".."));
const FD = require("../test/fake-desktop"), PC = require(path.join(ROOT, "core/pc.js"));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "bh-"));
const mk = (opt = {}) => { const d = FD.create({ mind: false, ...opt }); const pc = PC.create({ driver: d.drv, workdir: tmp(), rng: () => 0.5, sight: true, debugFind: false, leanIn: false }); const T = pc.tools({ look: null }); return { d, pc, go: (a) => T.find((t) => t.name === "pc_do").run(a) }; };
const idOf = (text, label) => { const pat = [...label.replace(/\s+/g, "")].map((c) => c.replace(/[()]/g, "\\$&")).join("\\s*"); const m = new RegExp("#(\\d+)[a-zA-Z]* " + pat + "(?=[~%*^!…, \\]→=]|$)", "m").exec(text); return m ? +m[1] : null; };
const first = (r) => (r.forModel ? r.forModel.split("\n")[0] : r.interrupted ? "（被打断：" + (r.understood || r.purpose || "") + "）" : JSON.stringify(r).slice(0, 80));
const results = (d) => { d.st.search = "周杰伦"; d.st.page = "results"; d.st.results = FD.SONGS.slice(); };

(async () => {
  const out = { 版本: process.env.ROOT ? "上一版" : "这一版" };
  // 点一下多久：同一首歌双击 5 次，取中位数
  {
    const t = [];
    for (let k = 0; k < 5; k++) {
      const { d, pc, go } = mk(); results(d); await d.waitIdle();
      const s = (await go({ full: true })).forModel, t0 = Date.now();
      const r = await go({ steps: "dc #" + idOf(s, "七里香") }); t.push(Date.now() - t0);
      if (!r.ok) t[t.length - 1] = NaN;
      pc.stop();
    }
    t.sort((a, b) => a - b); out["双击一首歌（毫秒，中位数）"] = t[2];
  }
  // 鼠标停在行上，长歌名被挡掉半截
  {
    const ex = [["告白气球 (变速)", "金生", "告白气球", "02:09"]];
    const { d, pc, go } = mk({ rowHover: true, extraSongs: ex }); d.st.search = "周杰伦"; d.st.page = "results"; d.st.results = [...FD.SONGS, ...ex]; await d.waitIdle();
    const s = (await go({ full: true })).forModel, r = await go({ steps: "dc #" + idOf(s, "告白气球 (变速)") }); await d.waitIdle();
    out["长歌名被挡掉半截"] = d.st.playing && d.st.playing[0] === "告白气球 (变速)" ? "点到了" : "没点：" + first(r);
    pc.stop();
  }
  // 空档里老师动了鼠标，下一件事
  {
    const { d, pc, go } = mk(); results(d); await d.waitIdle();
    let s = (await go({ full: true })).forModel; await go({ steps: "dc #" + idOf(s, "七里香") }); await d.waitIdle();
    d.user({ k: "m", x: 0.2, y: 0.2 }); d.user({ k: "m", x: 0.6, y: 0.7 }); d.user({ k: "d", x: 0.6, y: 0.7 }); d.user({ k: "u", x: 0.6, y: 0.7 });
    await new Promise((r) => setTimeout(r, 50));
    s = (await go({ full: true })).forModel || "";
    const r = await go({ steps: "dc #" + idOf(s, "稻香") }); await d.waitIdle();
    out["空档里动过鼠标，下一件事"] = r.ok ? "照常做完" : first(r);
    pc.stop();
  }
  // 拖进度条到 70%
  {
    const { d, pc, go } = mk(); d.st.playing = FD.SONGS[1]; await d.waitIdle();
    const s = (await go({ full: true })).forModel, m = /#(\d+)s=/.exec(s), k = idOf(s, "拖动点");
    const r = m && k ? await go({ steps: `dr #${k} > #${m[1]}@0.7` }) : await go({ steps: "dr 进度 > +140,0" }); await d.waitIdle();
    out["拖进度条到 70%"] = d.st.seekDrags ? `拖到了 ${Math.round(d.st.seek * 100)}%` : "没拖：" + first(r) + (m ? "" : "（一屏里没有进度条）");
    pc.stop();
  }
  // 按住 Ctrl 点多选
  {
    const { d, pc, go } = mk({ select: true }); results(d); await d.waitIdle();
    const s = (await go({ full: true })).forModel, r = await go({ steps: `c #${idOf(s, "晴天")}\nctrl c #${idOf(s, "稻香")}` }); await d.waitIdle();
    out["按住 Ctrl 点多选"] = d.st.picked.size === 2 ? "选了两首" : "没成：" + first(r);
    pc.stop();
  }
  // 鼠标点不动的开关（两次）
  {
    const { d, pc, go } = mk({ uiaOnly: ["桌面歌词"] }); d.st.page = "settings"; await d.waitIdle();
    let s = (await go({ full: true })).forModel, r = await go({ steps: "c #" + idOf(s, "桌面歌词") }); await d.waitIdle();
    const a = d.st.sw.lyrics ? "拨过去了" : "没拨动：" + first(r);
    s = (await go({ full: true })).forModel; const n0 = d.st.inputLog.filter((l) => l.kinds.includes("down")).length, v0 = !!d.st.sw.lyrics, t0 = Date.now();
    r = await go({ steps: "c #" + idOf(s, "桌面歌词") }); const ms = Date.now() - t0; await d.waitIdle();
    out["鼠标点不动的开关"] = a + "；第二次：" + (!!d.st.sw.lyrics !== v0 ? `又拨了一次（${d.st.inputLog.filter((l) => l.kinds.includes("down")).length - n0 ? "先白点了一下" : "没先白点"}，${ms} 毫秒）` : `还是没拨动（${ms} 毫秒）`);
    pc.stop();
  }
  // 管理员窗口
  {
    const { d, pc, go } = mk({ elevated: true }); d.st.page = "settings"; await d.waitIdle();
    const s = (await go({ full: true })).forModel, r = await go({ steps: "c #" + idOf(s, "开机启动") });
    out["管理员窗口点不动"] = first(r).slice(0, 70);
    pc.stop();
  }
  console.log(JSON.stringify(out, null, 1));
  if (!process.env.ROOT) fs.writeFileSync(path.join(__dirname, "hand.json"), JSON.stringify(out, null, 1) + "\n");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
