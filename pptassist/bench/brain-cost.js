// 模型每一轮要读多少字：规矩 + 它看得见的工具说明（每轮都要重发）+ 一屏（看一眼的结果）
//   同样几屏（假微信、假酷狗搜索结果、假酷狗弹窗），上一版（pc_see、27 个 pc_ 工具）和这一版（大脑：pc_do 等几个）比
// 跑法：ROOT=某一版的 pptassist 目录 node bench/brain-cost.js（默认这一版）
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const ROOT = path.resolve(process.env.ROOT || path.join(__dirname, ".."));
const PC = require(path.join(ROOT, "core/pc")), FD = require(path.join(__dirname, "../test/fake-desktop"));
// 模型看得见哪些 pc 工具：这一版是 xiaozhi.js 里的 PC_FACE；上一版是全部 pc_ 开头的
const xz = fs.readFileSync(path.join(ROOT, "core/xiaozhi.js"), "utf8"), face = (xz.match(/PC_FACE = new Set\(\[([^\]]*)\]/) || [])[1];
const FACE = face ? new Set(face.split(",").map((x) => x.trim().replace(/"/g, ""))) : null;
const schema = (T) => JSON.stringify(T.map((t) => ({ name: t.name, description: t.desc, parameters: { type: "object", properties: t.params || {} } }))).length;
(async () => {
  const out = { 版本: FACE ? "大脑" : "pc_see + 27 个工具" };
  const mk = (opt) => { const d = FD.create({ mind: false, ...opt }); const pc = PC.create({ driver: d.drv, workdir: fs.mkdtempSync(path.join(os.tmpdir(), "bc-")), rng: () => 0.5, sight: true, debugFind: false, leanIn: false }); return { d, pc, T: pc.tools({ look: null }) }; };
  { const { pc, T } = mk({ app: "wechat" }); const pcT = T.filter((t) => t.name.startsWith("pc_")), seen = FACE ? pcT.filter((t) => FACE.has(t.name)) : pcT;
    out["模型看得见的 pc 工具"] = seen.length; out["工具说明（字）"] = schema(seen); out["规矩（字）"] = String(pc.RULES).length; out["每轮固定（字）"] = out["工具说明（字）"] + out["规矩（字）"]; pc.stop(); }
  const look = async (T) => { if (FACE) { const r = await T.find((t) => t.name === "pc_do").run({}); return r.forModel; } const r = await T.find((t) => t.name === "pc_see").run({}); return r.forModel || JSON.stringify(r); };
  const screens = {};
  { const { pc, T } = mk({ app: "wechat" }); screens["微信首页"] = (await look(T)).length; pc.stop(); }
  { const { d, pc, T } = mk({ gray: ["晴天", "夜曲"] }); d.st.search = "周杰伦"; d.st.page = "results"; d.st.results = FD.SONGS.slice(); await d.waitIdle(); screens["酷狗搜索结果（8 首）"] = (await look(T)).length;
    d.st.modal = { title: "歌曲暂无音源", sub: "暂时听不了这首歌", btn: "查看歌曲评论", song: "晴天" }; await d.waitIdle(); screens["酷狗弹窗"] = (await look(T)).length; pc.stop(); }
  out["一屏（字）"] = screens;
  console.log(JSON.stringify(out, null, 1));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
