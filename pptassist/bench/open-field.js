// 打开软件、找没有边线的框（假桌面，样子按真微信）：上一版和这一版比
//   托盘：微信关在托盘里，「打开微信」有没有再开一个（再开一个 = 要重新登录）
//   几个窗口：主窗口 + 单独弹出来的「张三」聊天窗口（在前面），「打开微信」切到哪个
//   搜索框：往「搜索框」打字，点了几下、有没有点到放大镜、字进没进框
//   学：要「表情」，自己学「先点一个会话」时，有没有把「搜索」当成第一个会话去点
// 跑法：ROOT=某一版的 pptassist 目录 node bench/open-field.js（默认这一版）
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const ROOT = path.resolve(process.env.ROOT || path.join(__dirname, ".."));
const PC = require(path.join(ROOT, "core/pc")), FD = require(path.join(__dirname, "../test/fake-desktop"));
const S = (opt = {}) => { const d = FD.create({ app: "wechat", glyphs: "line", mind: false, ...opt }); const pc = PC.create({ driver: d.drv, workdir: fs.mkdtempSync(path.join(os.tmpdir(), "of-")), rng: () => 0.5, sight: true, debugFind: false }); const T = pc.tools({ look: null }); return { d, pc, by: (n) => T.find((x) => x.name === n) }; };
(async () => {
  const out = {};
  { const { d, pc, by } = S({ tray: true }); await by("pc_open").run({ target: "微信" }); out["托盘：再开了一个（要重新登录）"] = !!d.st.relogin; out["托盘：叫出了原来的窗口"] = !d.st.tray; pc.stop(); }
  { const { d, pc, by } = S({ popouts: ["张三"] }); d.st.activeWin = 20; await by("pc_open").run({ target: "微信" }); out["几个窗口：打开微信后在前面的"] = d.st.activeWin === 7 ? "主窗口" : d.st.activeWin === 20 ? "张三的聊天窗口" : String(d.st.activeWin); out["几个窗口：再开了一个"] = !!d.st.relogin; pc.stop(); }
  { const { d, pc, by } = S(); await by("pc_see").run({}); const c0 = d.st.clicks.length, t0 = Date.now(); await by("pc_type").run({ text: "张三", into: "搜索框" }); await d.waitIdle();
    out["搜索框：点了几下"] = d.st.clicks.length - c0; out["搜索框：点到放大镜"] = d.st.glassClicks || 0; out["搜索框：字进了框"] = d.st.wsearch === "张三"; out["搜索框：用时 ms"] = Date.now() - t0; pc.stop(); }
  { const { d, pc, by } = S({ blank: true }); await by("pc_see").run({}); const L = await by("pc_learn").run({ what: "表情" });
    out["学：点进了一个会话、找到表情"] = !!(L.found && d.st.chat); out["学：把「搜索」当成会话点了"] = (L.learned || []).some((l) => l.opened === "搜索"); pc.stop(); }
  console.log(JSON.stringify(out, null, 1));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
