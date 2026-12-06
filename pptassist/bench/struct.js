// 结构的基准：「到微信找到文件传输助手，发一条消息」（假的微信，会话个数、文件传输助手在第几个、正开着哪个聊天都随机；文件传输助手总在屏幕外面）
//   比四种做法（同一个假微信、同一批任务）：
//   · 旧引擎·照常：上一版的捞小智，大脑照常用工具——找不到就 pc_scroll（不给位置就在屏幕中间滚），往「输入框」打字
//   · 旧引擎·熟悉微信的大脑：还是上一版，但大脑本来就知道微信长什么样——在左边那一栏滚、点右下角再打字（给旧引擎的最好情况）
//   · 新引擎·聊天框：这一版，什么都不预先知道——pc_find 找不到自己在能滚的那块里翻；pc_type 往「聊天框」打
//   · 新引擎·输入框：同上，只说「输入框」
//   另外量「看」准不准：每个页面看出来的能滚的那块、能打字的那块和真的差多少（IoU），酷狗的页面里有没有乱报
// 跑法：OLD=/tmp/oldeng/pptassist node bench/struct.js（OLD 是上一版的 pptassist 目录；结果写 bench/struct.json）
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const FD = require("../test/fake-desktop");
const SIGHT = require("../core/sight");
const NEW = require("../core/pc");
const OLD = process.env.OLD ? require(path.join(process.env.OLD, "core/pc")) : null;

let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const SUR = "赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦尤许何吕施张孔曹严华金魏陶姜", GIV = "一二三四五六七八九十明华强军伟芳娜敏静丽";
const N = +process.env.N || 12;
function task(i) {
  const names = new Set(); while (names.size < 44) names.add(pick([...SUR]) + pick([...GIV]));
  const pool = [...names], count = 14 + Math.floor(rnd() * 26), at = 11 + Math.floor(rnd() * (count - 11));
  const list = pool.slice(0, count); list.splice(at, 0, "文件传输助手");
  return { i, chats: list, at, open: list[Math.floor(rnd() * 5)], text: pick(["下午三点开会", "资料我放共享盘了", "明天带电脑", "收到，马上改", "晚上七点出发"]) };
}
const by = (T, n) => T.find((t) => t.name === n);
async function run(policy, tk) {
  const d = FD.create({ app: "wechat", chats: tk.chats.map((n) => ({ name: n, msgs: [{ me: false, text: "好的" }] })) });
  d.st.chat = tk.open;
  const PC = policy.startsWith("old") ? OLD : NEW;
  const pc = PC.create({ driver: d.drv, workdir: fs.mkdtempSync(path.join(os.tmpdir(), "bench-st-")), rng: () => 0.5, sight: true, debugFind: false, ...(policy.startsWith("old") ? {} : { ear: false }) });
  const T = pc.tools({ look: null });
  const t0 = Date.now(); let calls = 0;
  const call = async (n, a) => { calls++; try { return await by(T, n).run(a); } catch (e) { return { ok: false, note: e.message }; } finally { await d.waitIdle(); } };
  const L = { x: Math.round((d.WIN.x + 200) / (FD.W - 1) * 1000), y: 500 };
  if (policy === "new-chat" || policy === "new-field") {
    const f = await call("pc_find", { what: "文件传输助手" });
    if (f.found && f.clicked) await call("pc_type", { text: tk.text, into: policy === "new-chat" ? "聊天框" : "输入框", enter: true });
  } else {
    let f = await call("pc_find", { what: "文件传输助手" });
    for (let k = 0; k < 8 && !(f.found && f.clicked); k++) {
      await call("pc_scroll", policy === "old-smart" ? { dir: "down", amount: 3, ...L } : { dir: "down", amount: 3 });
      f = await call("pc_find", { what: "文件传输助手" });
    }
    // 大脑看到「找到并点了」才打字
    if (f.found && f.clicked) {
      if (policy === "old-smart") { await call("pc_click", { x: 700, y: 760 }); await call("pc_type", { text: tk.text, enter: true }); }
      else await call("pc_type", { text: tk.text, into: "输入框", enter: true });
    }
  }
  const ms = Date.now() - t0;
  const target = d.st.chats["文件传输助手"], sent = target.some((m) => m.me && m.text === tk.text);
  const wrong = Object.entries(d.st.chats).some(([n, ms2]) => n !== "文件传输助手" && ms2.some((m) => m.me)) || d.st.wsearch.includes(tk.text.slice(0, 2));
  pc.stop && pc.stop();
  return { policy, i: tk.i, opened: d.st.chat === "文件传输助手", sent, wrong, calls, ms, inputs: d.st.inputs };
}
// 看准不准：每个页面一次（不动手）
async function detect(tk) {
  const d = FD.create({ app: "wechat", chats: tk.chats.map((n) => ({ name: n, msgs: [{ me: false, text: "好的" }] })) }); d.st.chat = tk.open; await d.waitIdle();
  const s = SIGHT.create({ driver: d.drv, dir: fs.mkdtempSync(path.join(os.tmpdir(), "bench-sd-")) }); await s.perceive();
  const R = s.struct(), iou = require("../core/sight-struct").iou;
  const trueList = { x: d.WIN.x + 56, y: d.WIN.y + 56, w: 294, h: d.WIN.h - 56 }, trueComp = { x: d.WIN.x + 360, y: d.WIN.y + 590, w: d.WIN.w - 360, h: 110 };
  const S = R.filter((r) => r.role === "scroll" && r.id), T = R.filter((r) => r.role === "type" && r.id && !r.field);
  return { list: S.length ? Math.max(...S.map((r) => iou(r.rect, trueList))) : 0, comp: T.length ? Math.max(...T.map((r) => iou(r.rect, trueComp))) : 0, extraScroll: S.filter((r) => iou(r.rect, trueList) < 0.5).length, extraType: T.filter((r) => iou(r.rect, trueComp) < 0.5).length };
}
async function negatives() {
  const out = [];
  for (const page of ["home", "results"]) {
    const d = FD.create(); if (page === "results") { d.st.page = "results"; d.st.results = FD.SONGS.slice(); } await d.waitIdle();
    const s = SIGHT.create({ driver: d.drv, dir: fs.mkdtempSync(path.join(os.tmpdir(), "bench-sn-")) }); await s.perceive();
    const R = s.struct();
    out.push({ page: "酷狗" + (page === "home" ? "首页" : "搜索结果"), scroll: R.filter((r) => r.role === "scroll" && r.id).length, typeBlank: R.filter((r) => r.role === "type" && r.id && !r.field).length, fields: R.filter((r) => r.role === "type" && r.field).length });
  }
  return out;
}

(async () => {
  const t0 = Date.now(), tasks = Array.from({ length: N }, (_, i) => task(i));
  const det = []; for (const tk of tasks) det.push(await detect(tk));
  const neg = await negatives();
  const policies = ["new-chat", "new-field", ...(OLD ? ["old-plain", "old-smart"] : [])], rows = [];
  for (const tk of tasks) for (const p of policies) { const r = await run(p, tk); rows.push(r); console.log(JSON.stringify(r)); }
  const sum = {};
  for (const p of policies) { const rs = rows.filter((r) => r.policy === p); sum[p] = { n: rs.length, sent: rs.filter((r) => r.sent).length, opened: rs.filter((r) => r.opened).length, wrong: rs.filter((r) => r.wrong).length, calls: +(rs.reduce((a, r) => a + r.calls, 0) / rs.length).toFixed(1), sec: +(rs.reduce((a, r) => a + r.ms, 0) / rs.length / 1000).toFixed(1) }; }
  const avg = (k) => +(det.reduce((a, r) => a + r[k], 0) / det.length).toFixed(3);
  const out = { at: new Date().toISOString(), n: N, offscreenAt: tasks.map((t) => t.at), detect: { listIoU: avg("list"), composeIoU: avg("comp"), extraScroll: det.reduce((a, r) => a + r.extraScroll, 0), extraType: det.reduce((a, r) => a + r.extraType, 0) }, negatives: neg, policies: sum, ms: Date.now() - t0 };
  fs.writeFileSync(path.join(__dirname, "struct.json"), JSON.stringify(out, null, 1));
  console.log("SUMMARY " + JSON.stringify(out));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
