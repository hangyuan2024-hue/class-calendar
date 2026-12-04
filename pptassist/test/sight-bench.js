"use strict";
// 对比：原来的找法 vs 慧眼。同一个假桌面（test/fake-desktop.js）、同一串任务、同一个「知道答案」的看图模型。
//   量得准的（和电脑快慢无关）：看图几次、视觉 token 多少（按每张发过去的图的真实像素算，Qwen-VL 每 28×28 像素一个 token）、点没点对
//   真实测的（这台机器上）：本机花的时间（截屏、认字、框东西、世界模型、点完等画面的时间、假软件慢半拍的延迟）——不含看图模型
//   估算的（写清楚是假设）：按两种看图速度把看图时间加上去
//     · 弱显卡（MX 系列 / 核显跑 2B 看图模型）：每次 700 毫秒固定开销 + 每个视觉 token 2.5 毫秒
//     · 纯 CPU（4 核笔记本跑 2B 看图模型）：每次 1500 毫秒 + 每个视觉 token 12 毫秒
//   用法：node test/sight-bench.js [--json 结果.json]
const fs = require("fs");
const os = require("os");
const path = require("path");
const PC = require("../core/pc");
const FD = require("./fake-desktop");

const PROFILES = { "弱显卡": { fixed: 700, perTok: 2.5 }, "纯CPU": { fixed: 1500, perTok: 12 } };
const tokOf = (url) => {   // 从发过去的图（PNG / JPEG）读出宽高 → 视觉 token
  const m = /^data:image\/(png|jpeg);base64,(.*)$/.exec(url || ""); if (!m) return 0;
  const b = Buffer.from(m[2].slice(0, 4000), "base64");
  let w = 0, h = 0;
  if (m[1] === "png") { w = b.readUInt32BE(16); h = b.readUInt32BE(20); }
  else for (let i = 2; i < b.length - 9; i++) if (b[i] === 0xff && (b[i + 1] === 0xc0 || b[i + 1] === 0xc2)) { h = b.readUInt16BE(i + 5); w = b.readUInt16BE(i + 7); break; }
  return Math.ceil(w / 28) * Math.ceil(h / 28) + 2;
};

async function run(mode) {
  const d = FD.create();
  const answer = (q) => {
    const m = q.match(/「第(.)首歌的播放按钮」/);
    if (m) { const n = "一二三四五六七八九".indexOf(m[1]) + 1, ws = d.layout().filter((w) => w.name === "播放" && w.shape === "tri"); const w = ws[n - 1]; return w && { x: w.x + 10, y: w.y + 10, box: { x: w.x, y: w.y, w: 20, h: 20 } }; }
    if (/「搜索框」/.test(q)) return d.where((w) => w.kind === "input");
    if (/「设置」/.test(q)) return d.where((w) => w.name === "设置");
    if (/「我的音乐」/.test(q)) return d.where((w) => w.text === "我的音乐");
    return null;
  };
  // 原来的找法靠 trace 知道候选框、核对的点在哪；慧眼的靠 meta
  let cands = [], reg = null, lastVerify = null;
  const trace = (e) => { if (e.t === "cands") { cands = e.items; reg = e.reg; } if (e.t === "verify") lastVerify = e; };
  const calls = [];
  const or = FD.oracle((q) => answer(q));
  const look = async (imgs, q, meta) => {
    calls.push({ tok: tokOf(imgs[0]), tag: meta && meta.tag ? meta.tag : /bbox_2d/.test(q) ? "ground" : /编号/.test(q) ? "pick" : /红色圆圈/.test(q) ? "verify" : /格子/.test(q) ? "grid" : "look" });
    if (meta && meta.tag) return or.look(imgs, q, meta);
    const p = answer(q);
    if (/bbox_2d/.test(q)) {
      if (!p) return '{"found":false}';
      const R0 = reg || { x: 0, y: 0, w: FD.W, h: FD.H }, b = p.box, f = (v, o, L) => Math.round(((v - o) / L) * 1000);
      return `{"bbox_2d":[${f(b.x - 4, R0.x, R0.w)},${f(b.y - 3, R0.y, R0.h)},${f(b.x + b.w + 6, R0.x, R0.w)},${f(b.y + b.h + 4, R0.y, R0.h)}]}`;   // 小模型框得粗一点
    }
    if (/编号/.test(q)) { const it = p && cands.find((c) => { const x = c.x * FD.W, y = c.y * FD.H; return p.x >= x && p.x <= x + c.w * FD.W && p.y >= y && p.y <= y + c.h * FD.H; }); return it ? String(it.n) : "0"; }
    if (/红色圆圈/.test(q)) { if (!p || !lastVerify) return "不是"; const x = lastVerify.x * FD.W, y = lastVerify.y * FD.H, b = p.box; return x >= b.x - 3 && x <= b.x + b.w + 3 && y >= b.y - 3 && y <= b.y + b.h + 3 ? "是" : "不是"; }
    return "无";
  };
  const pc = PC.create({ driver: d.drv, workdir: fs.mkdtempSync(path.join(os.tmpdir(), "bench-")), rng: () => 0.5, trace, debugFind: false, sight: mode === "慧眼" ? true : false });
  const T = pc.tools({ look });
  const by = (n) => T.find((t) => t.name === n);
  const tasks = [
    { name: "点搜索框", run: () => by("pc_find").run({ what: "搜索框" }), ok: () => d.st.focused },
    { name: "打字回车出结果", run: () => by("pc_type").run({ text: "晴天", enter: true }), ok: () => d.st.page === "results" },
    { name: "第二首歌的播放按钮", run: () => by("pc_find").run({ what: "第二首歌的播放按钮" }), ok: () => d.st.playing && d.st.playing[0] === FD.SONGS[1][0] },
    { name: "第五首歌的播放按钮", run: () => by("pc_find").run({ what: "第五首歌的播放按钮" }), ok: () => d.st.playing && d.st.playing[0] === FD.SONGS[4][0] },
    { name: "设置（齿轮图标）", run: () => by("pc_find").run({ what: "设置" }), ok: () => d.st.page === "settings" },
    { name: "我的音乐", run: () => by("pc_find").run({ what: "我的音乐" }), ok: () => d.st.page === "mine" },
  ];
  const out = [];
  for (const t of tasks) {
    const c0 = calls.length, t0 = Date.now();
    if (process.env.BENCH_LOG) console.error(mode, "→", t.name);
    let err = null; try { await t.run(); await d.waitIdle(); } catch (e) { err = e.message; }
    if (process.env.BENCH_LOG) console.error(mode, "←", t.name, Date.now() - t0, "ms", err || "");
    const cs = calls.slice(c0);
    out.push({ task: t.name, ok: !err && !!t.ok(), calls: cs.length, tokens: cs.reduce((s, c) => s + c.tok, 0), localMs: Date.now() - t0, tags: cs.map((c) => c.tag + ":" + c.tok), ...(err ? { err } : {}) });
  }
  return out;
}

(async () => {
  const res = { 原来: await run("原来"), 慧眼: await run("慧眼") };
  const est = (r, p) => r.localMs + r.calls * p.fixed + r.tokens * p.perTok;
  const rows = [];
  for (let i = 0; i < res.原来.length; i++) {
    const a = res.原来[i], b = res.慧眼[i];
    rows.push({ 任务: a.task, 原来: `${a.ok ? "✓" : "✗"} 看图${a.calls}次 ${a.tokens}tok 本机${a.localMs}ms`, 慧眼: `${b.ok ? "✓" : "✗"} 看图${b.calls}次 ${b.tokens}tok 本机${b.localMs}ms` });
  }
  console.table(rows);
  const sum = (L, k) => L.reduce((s, r) => s + r[k], 0);
  const tot = { 原来: { ok: res.原来.filter((r) => r.ok).length, calls: sum(res.原来, "calls"), tokens: sum(res.原来, "tokens"), localMs: sum(res.原来, "localMs") }, 慧眼: { ok: res.慧眼.filter((r) => r.ok).length, calls: sum(res.慧眼, "calls"), tokens: sum(res.慧眼, "tokens"), localMs: sum(res.慧眼, "localMs") } };
  console.log(`合计（${res.原来.length} 个任务）：原来 做对 ${tot.原来.ok} 个、看图 ${tot.原来.calls} 次、${tot.原来.tokens} 个视觉 token、本机 ${tot.原来.localMs} 毫秒；慧眼 做对 ${tot.慧眼.ok} 个、看图 ${tot.慧眼.calls} 次、${tot.慧眼.tokens} 个视觉 token、本机 ${tot.慧眼.localMs} 毫秒`);
  const estTab = {};
  for (const [name, p] of Object.entries(PROFILES)) {
    const A = res.原来.reduce((s, r) => s + est(r, p), 0), B = res.慧眼.reduce((s, r) => s + est(r, p), 0);
    estTab[name] = { 原来秒: Math.round(A / 100) / 10, 慧眼秒: Math.round(B / 100) / 10, 快几倍: Math.round((A / B) * 10) / 10 };
  }
  console.log("估算总时间（看图速度是假设，见文件开头）："); console.table(estTab);
  const j = process.argv.indexOf("--json");
  if (j > 0 && process.argv[j + 1]) fs.writeFileSync(process.argv[j + 1], JSON.stringify({ when: new Date().toISOString(), node: process.version, cpu: os.cpus()[0] && os.cpus()[0].model, profiles: PROFILES, res, tot, est: estTab }, null, 1));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
