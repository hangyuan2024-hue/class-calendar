// 同样的电脑、同样看一眼，看懂了多少、看得准不准（假桌面，结果可复现）
//   比的是上一版（仓库 main 上的 pptassist/core，OLD=那个目录）和这一版，同一批画面：
//     · 密度：每个东西知道几样事（种类、名字、图标的意思、字的深浅、在哪个能滚 / 能打字的块里、角色、一组里第几个、状态、颜色算哪一类、记得点了会怎样）
//     · 花多少：看一眼（pc_see）用掉的 CPU 毫秒；每 CPU 毫秒得到几样事
//     · 准不准：和假桌面的真相比——角色（侧栏标签、工具栏、列表行、标题、窗口按钮、输入框、菜单项、主按钮）对不对、选中的是不是那一个、
//       颜色量得差多少（图标颜色、字的颜色，和画的时候用的颜色比）
//     · 逻辑：点了以后是哪一种（弹出一小块 / 换页 / 只是这里变了）记得对不对
// 跑法：OLD=/tmp/oldwt/pptassist node bench/understand.js（结果写 bench/understand.json）
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const FD = require("../test/fake-desktop");
const NEW = { pc: require("../core/pc"), name: "这一版" };
const OLD = process.env.OLD ? { pc: require(path.join(process.env.OLD, "core/pc")), name: "上一版" } : null;

// 假桌面上一个部件该是什么角色（照着假桌面怎么画的说）
//   alt：两种说法都对的（微信通讯录那一页的一项一项，说「列表行」「菜单项」都行）
function truthOf(w, d, app) {
  const W = d.WIN, inList = (x) => x > W.x + 56 && x < W.x + 350;
  if (w.glyph && /^(minimize|maximize|close)$/.test(w.glyph) && w.y - W.y <= 26) return { role: "winCtl" };
  if (w.kind === "text" && w.color && w.color[0] >= 130 && /搜索/.test(w.text || "") && w.y - W.y < 40) return { role: "hint" };   // 搜索框里的灰字提示
  if (app === "wechat") {
    if (w.kind === "icon" && Math.abs(w.x - (W.x + 17)) <= 2 && w.y > W.y + 60 && w.y < W.y + 400) return { role: "tabV", selected: ((d.st.wside || "聊天") === w.name) };
    if (w.kind === "icon" && ["表情", "文件", "截图", "聊天记录"].includes(w.name)) return { role: "tool" };
    if (w.kind === "text" && w.size === 18 && w.y - W.y < 40) return { role: "title" };
    if (w.kind === "input") return { role: "input" };
    if (w.kind === "text" && inList(w.x) && w.y > W.y + 50 && w.y < W.y + 700) return { role: w.color && w.color[0] >= 130 ? "rowSub" : "row" };
    if (w.kind === "panel" && w.w === 36 && w.h === 36 && inList(w.x)) return { role: "rowIcon" };
    if (w.kind === "button") return { role: "button" };                                                   // 「发送」
    if (w.kind === "text" && d.st.wside && d.st.wside !== "聊天" && w.x > W.x + 350 && w.y > W.y + 60) return { role: "row", alt: ["menuItem"] };   // 通讯录那一页的一项一项
  } else {
    if (w.kind === "icon" && ["后退", "前进", "刷新"].includes(w.name)) return { role: "tool" };
    if (w.kind === "icon" && ["上一首", "上一个", "播放", "暂停", "下一首", "下一个"].includes(w.name) && w.y > W.y + 660) return { role: "tool" };   // 底下的播放条（每一首歌那一行里的「播放」不是）
    if (w.kind === "icon" && ["主菜单", "设置"].includes(w.name) && w.y - W.y < 40) return { role: "tool" };
    if (w.kind === "text" && w.size === 18 && w.y - W.y < 40) return { role: "title" };                    // 左上角的软件名
    if (w.kind === "panel" && w.w === 160 && w.h === 160) return { role: "card" };                          // 歌单封面
    if (w.kind === "text" && d.st.page === "home" && w.size === 14 && Math.abs(w.y - (W.y + 80 + 222)) <= 2) return { role: "caption" };   // 歌单封面下面的名字
    if (w.kind === "text" && w.color && w.color[0] === 255 && w.color[1] === 255 && w.y - W.y > 60) return { role: "btnText" };   // 按钮上的白字
    if (d.st.page === "results" && w.kind === "icon" && w.y > W.y + 120 && w.y < W.y + 660) return { role: "rowIcon" };   // 每一首歌那一行的小图标
    if (w.kind === "text" && w.x - W.x === 30 && w.y > W.y + 80 && w.y < W.y + 320) return { role: "menuItem" };
    if (w.kind === "text" && w.size === 20) return { role: "title" };
    if (w.kind === "button" && w.color && Math.max(...w.color) - Math.min(...w.color) > 120) return { role: "primary" };
    if (w.kind === "input") return { role: "input" };
    if (d.st.page === "results" && w.kind === "text" && w.y > W.y + 120 && w.x > W.x + 210 && w.y < W.y + 700) return { role: w.y < W.y + 140 ? "head" : "row" };
  }
  return null;
}
const boxOfW = (w, textW) => (w.kind === "text" ? { x: w.x, y: w.y, w: textW(w.text, w.size), h: w.size } : { x: w.x, y: w.y, w: w.w, h: w.h });
const inside = (e, b) => { const cx = e.box.x + e.box.w / 2, cy = e.box.y + e.box.h / 2; return cx >= b.x - 3 && cx <= b.x + b.w + 3 && cy >= b.y - 3 && cy <= b.y + b.h + 3; };
const cerr = (a, b) => (a && b ? (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])) / 3 : null);

// 一个东西知道几样事
function factsOf(e, S, regs) {
  let n = 1;                                   // 种类
  if (e.label) n++;                            // 名字 / 字
  if (e.icon && e.icon.sure) n++;              // 图标的意思
  if (e.kind === "text" && e.tone != null) n++; // 字的深浅（灰字 / 彩色字 / 正常）
  if (regs.some((R) => R.rect && e.box.x + e.box.w / 2 >= R.rect.x && e.box.x + e.box.w / 2 <= R.rect.x + R.rect.w && e.box.y + e.box.h / 2 >= R.rect.y && e.box.y + e.box.h / 2 <= R.rect.y + R.rect.h)) n++;   // 在能滚 / 能打字的块里
  if (e.role) n++; if (e.group) n++; if (e.state) n++; if (e.colorRole) n++; if (e.col) n++; if (e.caption || e.of) n++;   // 表格的哪一列、卡片 / 按钮的名字
  try { const app = S.app(); if (app && S.exp.meaning && S.exp.meaning({ app, win: S.world.win(), el: e })) n++; } catch (x) {}
  return n;
}

const SCREENS = [
  { app: "wechat", name: "微信：聊天", prep: async () => {} },
  { app: "wechat", name: "微信：通讯录", prep: async (d) => { d.st.wside = "通讯录"; } },
  { app: "kugou", name: "酷狗：首页", prep: async () => {} },
  { app: "kugou", name: "酷狗：搜索结果", prep: async (d) => { d.st.search = "周杰伦"; d.st.page = "results"; d.st.results = FD.SONGS.slice(); } },
];

async function runEngine(E) {
  const rows = [];
  for (const sc of SCREENS) {
    const d = FD.create({ app: sc.app, glyphs: "line", mind: false });
    await sc.prep(d); await d.waitIdle();
    const pc = E.pc.create({ driver: d.drv, workdir: fs.mkdtempSync(path.join(os.tmpdir(), "und-")), rng: () => 0.5, sight: true });
    const T = pc.tools({ look: null }), see = T.find((t) => t.name === "pc_see");
    await see.run({});                                     // 第一眼（看整屏）
    d.st.minds && (d.st.minds.length = 0);
    // 同一屏再看三次，取中间那次：比的是「看一眼」花的 CPU（第一眼要建世界，两版一样）
    const cs = [], ts = [];
    for (let k = 0; k < 3; k++) { const c0 = process.cpuUsage(), t0 = Date.now(); await see.run({}); const cu = process.cpuUsage(c0); cs.push((cu.user + cu.system) / 1000); ts.push(Date.now() - t0); }
    cs.sort((a, b) => a - b); ts.sort((a, b) => a - b);
    const cpu = cs[1], ms = ts[1];
    let rolesMs = null; try { const S0 = pc.sight(); const t1 = process.hrtime.bigint(); for (let k = 0; k < 20; k++) S0.roles && S0.roles({ fresh: true, struct: false }); rolesMs = S0.roles ? +(Number(process.hrtime.bigint() - t1) / 1e6 / 20).toFixed(2) : null; } catch (x) {}
    const S = pc.sight(), xw = S.world.win(), els = S.world.list(xw || undefined), regs = S.structCached ? S.structCached() : (S.struct ? S.struct() : []);
    const facts = els.reduce((a, e) => a + factsOf(e, S, regs), 0);
    // 准不准
    const L = d.layout(), tw = d.textW || FD.textW || ((s, z) => [...s].length * z);
    let gtN = 0, hit = 0, predN = 0, predOk = 0, selN = 0, selOk = 0; const cE = [];
    const used = new Set();
    for (const w of L) {
      const t = truthOf(w, d, sc.app), b = boxOfW(w, tw);
      const e = els.find((q) => !used.has(q) && q.box && inside(q, b) && (w.kind === "text" ? q.kind === "text" : q.kind !== "text"));
      if (e && w.color && (w.kind === "icon" || w.kind === "text")) { const c = w.kind === "text" ? e.ink && e.ink.ink : e.shape && e.shape.fg; const er = cerr(c, w.color); if (er != null) cE.push(er); }
      if (!t) continue;
      gtN++;
      if (!e) continue;
      used.add(e);
      const okRole = e.role === t.role || (t.alt || []).includes(e.role);
      if (e.role) { predN++; if (okRole) predOk++; }
      if (okRole) hit++;
      if (t.selected) { selN++; if (e.state === "选中") selOk++; }   // 选中的那一个认出来没有
    }
    // 表格的列认得对不对（假桌面：歌曲 / 歌手 / 专辑 / 时长 的左边界）
    let colN = 0, colOk = 0;
    if (sc.app === "kugou" && d.st.page === "results") { const mx = d.WIN.x + 210, cols = [["歌曲", 50], ["歌手", 290], ["专辑", 450], ["时长", 670]]; for (const e of els) if (e.role === "row" && e.kind === "text") { const t = cols.filter(([, dx]) => e.box.x >= mx + dx - 6).pop(); if (!t) continue; colN++; if (e.col === t[0]) colOk++; } }
    // 预测了角色、但假桌面里它不是那个角色（或没有对应的）：算错
    const extraEls = els.filter((e) => e.role && !used.has(e)), extra = extraEls.length;
    if (process.env.SHOWEXTRA) console.log("  多认的", sc.name, extraEls.map((e) => `${e.label || e.kind}=${e.role}`).join(" "));
    if (process.env.SHOWEXTRA) { for (const w of L) { const t = truthOf(w, d, sc.app); if (!t) continue; const b = boxOfW(w, tw); const e = els.find((q) => q.box && inside(q, b) && (w.kind === "text" ? q.kind === "text" : q.kind !== "text")); if (!e || e.role !== t.role) console.log("  错/漏", sc.name, w.name || w.text || w.kind, "该是", t.role, "认成", e ? e.role || "-" : "没看到"); } }
    cE.sort((a, b) => a - b);
    rows.push({ screen: sc.name, rolesMs, els: els.length, facts, perEl: +(facts / Math.max(1, els.length)).toFixed(2), cpu: +cpu.toFixed(1), ms, perCpuMs: +(facts / Math.max(0.1, cpu)).toFixed(2),
      roleRecall: gtN ? +(hit / gtN).toFixed(3) : null, colAcc: colN ? +(colOk / colN).toFixed(3) : null, rolePrecision: predN + extra ? +(predOk / (predN + extra)).toFixed(3) : null, gt: gtN, selected: selN ? +(selOk / selN).toFixed(3) : null, colorErrMedian: cE.length ? +cE[Math.floor(cE.length / 2)].toFixed(1) : null });
    pc.stop();
  }
  return rows;
}

// 逻辑：在微信里点几样东西（≡ 两次、通讯录 / 聊天各两次），再问它「点 ≡ 是哪一种、点通讯录是哪一种」
async function logicCheck(E) {
  const d = FD.create({ app: "wechat", glyphs: "line", mind: false });
  const pc = E.pc.create({ driver: d.drv, workdir: fs.mkdtempSync(path.join(os.tmpdir(), "undl-")), rng: () => 0.5, sight: true });
  const T = pc.tools({ look: null }), by = (n) => T.find((t) => t.name === n);
  const at = (name) => { const w = d.where((q) => q.kind === "icon" && q.name === name); return { x: Math.round((w.x / d.W) * 1000), y: Math.round((w.y / d.H) * 1000) }; };
  await by("pc_see").run({});
  for (let i = 0; i < 2; i++) { await by("pc_click").run(at("更多")); await d.waitIdle(); await by("pc_keys").run({ keys: "esc" }); await d.waitIdle(); await by("pc_click").run(at("通讯录")); await d.waitIdle(); await by("pc_click").run(at("聊天")); await d.waitIdle(); }
  const S = pc.sight(), app = S.app(), xw = S.world.win(), el = (name) => S.world.list().find((e) => e.kind === "icon" && (e.label || "").includes(name));
  const eff = (n) => { try { const r = S.exp.effOfEl ? S.exp.effOfEl({ app, win: xw, el: el(n) }) : null; return r ? r.eff : null; } catch (x) { return null; } };
  const out = { menu: eff("更多"), contacts: eff("联系人") };
  out.ok = (out.menu === "menu" ? 1 : 0) + (out.contacts === "page" ? 1 : 0);
  pc.stop();
  return out;
}

(async () => {
  const res = { at: new Date().toISOString(), engines: {} };
  for (const E of [OLD, NEW].filter(Boolean)) {
    const rows = await runEngine(E), logic = await logicCheck(E);
    const sum = (k) => rows.reduce((a, r) => a + (r[k] || 0), 0), avg = (k) => { const v = rows.map((r) => r[k]).filter((x) => x != null); return v.length ? +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(3) : null; };
    res.engines[E.name] = { rows, total: { facts: sum("facts"), els: sum("els"), cpu: +sum("cpu").toFixed(1), perEl: +(sum("facts") / sum("els")).toFixed(2), perCpuMs: +(sum("facts") / sum("cpu")).toFixed(2), roleRecall: avg("roleRecall"), rolePrecision: avg("rolePrecision"), selected: avg("selected"), colorErrMedian: avg("colorErrMedian") }, logic };
    console.log(`== ${E.name}`); for (const r of rows) console.log(JSON.stringify(r)); console.log("合计", JSON.stringify(res.engines[E.name].total), "逻辑", JSON.stringify(logic));
  }
  fs.writeFileSync(path.join(__dirname, "understand.json"), JSON.stringify(res, null, 1));
  process.exit(0);
})();
