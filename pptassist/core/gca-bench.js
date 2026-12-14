// GCA v1.0 · 离线测试台（gca-bench）：老师亲手做一遍 → 录下每一步之前的画面（窗口那一块）、认出来的字、老师这一下做了什么；
//   之后 GCA 对着录像反复跑，不碰真软件：GCA 做的这一下和老师那一下对得上（点在同一个东西上 / 按了同一个键 / 打的字出现在下一帧）
//   就翻到下一帧，对不上就记一次「做错」、画面不动（GCA 自己会发现没变化、重新规划）。
//   报告：成功几次、误报完成（还没到终点就说做完了——严谨场景最要命的错）、做错几下、每步多少毫秒、问了几次云端、读出来的结果对不对。
//   录像只存本机「捞小智工作区/离线测试/名字/」，老师自己开始、自己停，一键删。打的字录不到（钩子只报「打了一个字」），只认下一帧冒出来的字。
"use strict";
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const RASTER = require("./raster");
const SEE = require("./gca-see");
const TXT = require("./sight-text");

const VK = { 13: "enter", 27: "esc", 9: "tab", 33: "pageup", 34: "pagedown", 35: "end", 36: "home", 37: "left", 38: "up", 39: "right", 40: "down", 46: "delete", 116: "f5" };
const MODS = { 162: "ctrl", 163: "ctrl", 17: "ctrl", 160: "shift", 161: "shift", 16: "shift", 164: "alt", 165: "alt", 18: "alt", 91: "win" };
const keyName = (vk, mods = []) => {
  const base = VK[vk] || (vk >= 65 && vk <= 90 ? String.fromCharCode(vk + 32) : vk >= 48 && vk <= 57 ? String(vk - 48) : vk >= 112 && vk <= 123 ? "f" + (vk - 111) : null);
  if (!base) return null;
  const ms = [...new Set((mods || []).map((m) => MODS[m] || (typeof m === "string" ? m : null)).filter(Boolean))];
  return [...ms, base].join("+");
};
const normKeys = (k) => String(k || "").toLowerCase().replace(/\s+/g, "").replace(/control/g, "ctrl").replace(/return/g, "enter").replace(/escape/g, "esc").replace(/page_?(up|down)/g, "page$1").split("+").sort().join("+");

// ---------- 录：吃钩子推来的事件，每一下配上「这一下之前」的那一帧 ----------
//   录的时候一直在后台隔一小会儿认一遍（不等画面稳：光标在闪、有动画也照样认），老师动手那一刻拿最近认好的那一份当「这一下之前」；
//   那一份要是比上一下动手还早（老师点得太快，上一下的结果还没认出来）→ 这一步标上 stale，报告里提醒。
//   capture()：认一遍、返回 { inp（gca-see 的输入）, img（窗口那一块）}；final()：停的时候等画面稳再认一遍（终点）；scr：整屏 { w, h }
function recorder(o) {
  const steps = [], now = o.now || Date.now, gap = o.gap || 250;
  let latest = null, live = true, typing = null, last = null, wheel = null, lastAct = 0, loopP = null, ready = null;
  const first = new Promise((r) => { ready = r; });
  loopP = (async () => { while (live) { const t = now(); try { const c = await o.capture(); if (c) { latest = { ...c, at: t }; ready(); } } catch (e) {} if (!live) break; await new Promise((r) => setTimeout(r, gap)); } })();
  const preNow = () => (latest ? { ...latest, stale: latest.at < lastAct } : null);
  function push(act, pre) { steps.push({ pre: pre || preNow(), act }); lastAct = now(); }
  function flushTyping() { if (typing) { const t = typing; typing = null; steps.push({ pre: t.pre, act: { do: "type", n: t.n } }); lastAct = now(); } }
  function flushWheel() { if (wheel) { const w = wheel; wheel = null; steps.push({ pre: w.pre, act: { do: "scroll", dir: w.dir, n: w.n, x: w.x, y: w.y } }); lastAct = now(); } }
  function event(e) {
    if (!e || typeof e !== "object" || e.self || !live) return;
    const W = o.scr();
    if (e.k === "d") {
      flushTyping(); flushWheel();
      const x = e.x * W.w, y = e.y * W.h, t = now();
      // 双击：上一下是 400 毫秒内、差不多同一个地方的单击 → 改成双击
      if (last && last.act.do === "click" && !last.act.double && t - last.t < 400 && Math.hypot(last.act.x - x, last.act.y - y) < 8) { last.act.double = true; return; }
      push({ do: "click", x, y, ...(e.b === 2 ? { button: "right" } : {}), ...(e.double ? { double: true } : {}) });
      last = { act: steps[steps.length - 1].act, t };
    } else if (e.k === "kd") {
      flushWheel();
      if (e.vk === 0 || e.p) { if (!typing) typing = { pre: preNow(), n: 0 }; typing.n++; return; }
      if (e.vk === 8 && typing) { typing.n = Math.max(0, typing.n - 1); return; }
      if (MODS[e.vk]) return;
      const k = keyName(e.vk, e.mods); if (!k) return;
      flushTyping(); push({ do: "keys", keys: k }); last = null;
    } else if (e.k === "w") {
      flushTyping();
      const dir = (e.d || 0) > 0 ? "up" : "down";
      if (wheel && wheel.dir === dir) { wheel.n++; return; }
      flushWheel(); wheel = { pre: preNow(), dir, n: 1, x: e.x * W.w, y: e.y * W.h };
    }
  }
  async function stop() {
    flushTyping(); flushWheel();
    live = false; await loopP;
    const end = o.final ? await o.final() : await o.capture();
    return { steps: steps.filter((s) => s.pre), end, dropped: steps.filter((s) => !s.pre).length, stale: steps.filter((s) => s.pre && s.pre.stale).length };
  }
  return { event, stop, ready: () => first, count: () => steps.length + (typing ? 1 : 0) + (wheel ? 1 : 0) };
}

// 老师点的那个控件有多大：从点的位置往外找颜色差不多的一片（输入框、按钮的底色），框住它（点在输入框空白处也认得出点的是输入框）
function floodBox(im, px, py) {
  if (!im) return null;
  const x0 = Math.round(px), y0 = Math.round(py); if (x0 < 0 || y0 < 0 || x0 >= im.w || y0 >= im.h) return null;
  const q0 = (y0 * im.w + x0) * 4, c = [im.data[q0], im.data[q0 + 1], im.data[q0 + 2]], tol = 16;
  const seen = new Uint8Array(im.w * im.h), st = [y0 * im.w + x0]; seen[st[0]] = 1;
  let minX = x0, maxX = x0, minY = y0, maxY = y0, n = 0;
  while (st.length) {
    const j = st.pop(), x = j % im.w, y = (j / im.w) | 0; n++;
    if (n > 120000) return null;
    if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= im.w || ny >= im.h) continue;
      const k = ny * im.w + nx; if (seen[k]) continue; seen[k] = 1;
      const q = k * 4; if (Math.abs(im.data[q] - c[0]) <= tol && Math.abs(im.data[q + 1] - c[1]) <= tol && Math.abs(im.data[q + 2] - c[2]) <= tol) st.push(k);
    }
  }
  const w = maxX - minX + 1, h = maxY - minY + 1;
  if (w < 8 || h < 8 || h > 150 || w > im.w * 0.7 || w * h > im.w * im.h * 0.2) return null;
  return { x: minX, y: minY, w, h };
}

// ---------- 存 / 读 ----------
const imgSave = (dir, name, im) => { fs.writeFileSync(path.join(dir, name + ".z"), zlib.deflateSync(im.data, { level: 6 })); fs.writeFileSync(path.join(dir, name + ".png"), RASTER.png(im)); return { file: name, w: im.w, h: im.h }; };
const imgLoad = (dir, f) => { try { return { w: f.w, h: f.h, data: zlib.inflateSync(fs.readFileSync(path.join(dir, f.file + ".z"))) }; } catch (e) { return null; } };
function save(dir, meta, rec) {
  fs.mkdirSync(path.join(dir, "画面"), { recursive: true });
  const st = (s, i) => ({ inp: { ...s.inp, at: undefined }, img: s.img ? imgSave(path.join(dir, "画面"), String(i), s.img) : null, ...(s.stale ? { stale: true } : {}) });
  const steps = rec.steps.map((s, i) => {
    const a = { ...s.act };
    // 打的字：录不到字，只记下一帧冒出来的字（判对错用）
    if (a.do === "click" && s.pre.img) { const W = s.pre.inp.win, b = floodBox(s.pre.img, a.x - W.x, a.y - W.y); if (b) a.box = { x: b.x + W.x, y: b.y + W.y, w: b.w, h: b.h }; }
    if (a.do === "type") { const nx = i + 1 < rec.steps.length ? rec.steps[i + 1].pre : rec.end; a.appear = SEE.diff(SEE.build(s.pre.inp), SEE.build(nx.inp)).appear.slice(0, 8); }
    return { ...st(s.pre, i), act: a };
  });
  const c = { v: 1, ...meta, created: Date.now(), steps, end: st(rec.end, "end") };
  fs.writeFileSync(path.join(dir, "case.json"), JSON.stringify(c));
  return c;
}
function load(dir) { const c = JSON.parse(fs.readFileSync(path.join(dir, "case.json"), "utf8")); c.dir = dir; return c; }

// ---------- 回放：给 GCA.run 的 env ----------
function replayEnv(c, o = {}) {
  const n = c.steps.length, now = o.now || Date.now;
  const J = { state: 0, wrong: [], actions: 0, falseDone: false };
  const cache = new Map();
  const stOf = (i) => (i < n ? c.steps[i] : c.end);
  // 这一屏；录像里有窗口截图的，把它挂在 S.img 上（看草图的规划要拿它重绘草图）
  const screen = (i) => { if (!cache.has(i)) { const s = stOf(i), S = SEE.build({ ...s.inp, at: now() }); if (s.img && c.dir) { try { const im = imgLoad(c.dir, s.img); if (im) Object.defineProperty(S, "img", { value: im, enumerable: false }); } catch (e) {} } cache.set(i, S); } return cache.get(i); };
  // 整屏大小的图（窗口那一块贴在原来的位置）：2B 指位置、认图标要
  const imgs = new Map();
  const grabAt = (i) => {
    if (imgs.has(i)) return imgs.get(i);
    const s = stOf(i), win = s.inp.win, scr = s.inp.scr, im = s.img ? imgLoad(c.dir, s.img) : null;
    let full = null;
    if (im) { full = RASTER.make(scr.w, scr.h, [40, 40, 40]); const x0 = Math.max(0, Math.round(win.x)), y0 = Math.max(0, Math.round(win.y)); for (let y = 0; y < im.h && y0 + y < full.h; y++) { const w = Math.min(im.w, full.w - x0); im.data.copy(full.data, ((y0 + y) * full.w + x0) * 4, y * im.w * 4, (y * im.w + w) * 4); } }
    imgs.set(i, full); return full;
  };
  // 老师那一下点的是哪个东西：点所在的最小的框；没框就以点为圆心 28 像素
  const targetOf = (i) => {
    const a = c.steps[i].act, S = screen(i);
    const hit = S.els.filter((e) => a.x >= e.box.x - 3 && a.x <= e.box.x + e.box.w + 3 && a.y >= e.box.y - 3 && a.y <= e.box.y + e.box.h + 3).sort((p, q) => p.box.w * p.box.h - q.box.w * q.box.h)[0];
    // 录的时候量出来的控件框（输入框、按钮的底色那一片）比字的框大：点在里面哪儿都算
    if (a.box && (!hit || a.box.w * a.box.h > hit.box.w * hit.box.h)) { const inner = S.els.find((e) => e.box.x + e.box.w / 2 >= a.box.x && e.box.x + e.box.w / 2 <= a.box.x + a.box.w && e.box.y + e.box.h / 2 >= a.box.y && e.box.y + e.box.h / 2 <= a.box.y + a.box.h); return { box: a.box, text: hit ? hit.text : inner ? inner.text : "" }; }
    return hit ? { box: hit.box, text: hit.text } : { box: { x: a.x - 28, y: a.y - 28, w: 56, h: 56 }, text: "" };
  };
  function judge(kind, ok, said) { J.actions++; if (ok) { J.state = Math.min(n, J.state + 1); return { ok: true }; } J.wrong.push({ at: J.state, kind, said: String(said || "").slice(0, 60), want: J.state < n ? c.steps[J.state].act.do : "（已经到终点）" }); return { ok: true }; }
  const exp = () => (J.state < n ? c.steps[J.state].act : null);
  let moved = false;
  const env = {
    now, log: o.log,
    see: async () => screen(J.state),
    grab: async () => grabAt(J.state),
    settle: async () => { const m = moved; moved = false; return { changed: m, ms: 0 }; },
    plan: o.plan,
    ...(o.planVision ? { planVision: o.planVision } : {}),
    ...(o.watch ? { watch: o.watch } : {}),
    act: {
      open: async () => ({ ok: true }),
      click: async (p, a = {}) => {
        const e = exp(); const s0 = J.state;
        let ok = false;
        if (e && e.do === "click") { const t = targetOf(J.state), b = t.box; ok = p.x >= b.x - 4 && p.x <= b.x + b.w + 4 && p.y >= b.y - 4 && p.y <= b.y + b.h + 4 && !!a.double === !!e.double && (a.button === "right") === (e.button === "right"); }
        // 点了输入框、老师那一下是直接打字（输入框本来就有焦点）：不算错，也不翻页
        else if (e && e.do === "type") { const S = screen(J.state), el = S.els.find((q) => p.x >= q.box.x - 3 && p.x <= q.box.x + q.box.w + 3 && p.y >= q.box.y - 3 && p.y <= q.box.y + q.box.h + 3); if (el && (el.role === "输入框" || el.zone === "top")) { J.actions++; return { ok: true }; } }
        const r = judge("click", ok, a.label); moved = J.state !== s0; return r;
      },
      type: async (t) => {
        const e = exp(); const s0 = J.state;
        const ok = !!(e && e.do === "type" && (!e.appear || !e.appear.length || e.appear.some((x) => TXT.norm(x).includes(TXT.norm(t)) || TXT.norm(t).includes(TXT.norm(x)))));
        const r = judge("type", ok, "输入 " + [...String(t)].length + " 个字"); moved = J.state !== s0; return r;
      },
      keys: async (k) => { const e = exp(); const s0 = J.state; const r = judge("keys", !!(e && e.do === "keys" && normKeys(e.keys) === normKeys(k)), "按 " + k); moved = J.state !== s0; return r; },
      // 悬停：录像里录不到悬停冒出来的东西，不算对也不算错、不翻页
      hover: async () => ({ ok: true }),
      scroll: async (dir) => { const e = exp(); const s0 = J.state; const r = judge("scroll", !!(e && e.do === "scroll" && e.dir === dir), "滚 " + dir); moved = J.state !== s0; return r; },
    },
  };
  return { env, J, n };
}

// ---------- 跑：一个录像跑 repeat 遍，出报告 ----------
//   makeGca(i)：每一遍一个新的 GCA（默认记忆不带过去：测的是云端规划 + 定位本身）
async function run(c, o) {
  const repeat = Math.max(1, Math.min(20, o.repeat || 3)), runs = [];
  const now = o.now || Date.now;
  for (let i = 0; i < repeat; i++) {
    const g = o.makeGca(i), R = replayEnv(c, { plan: o.plan, planVision: o.planVision, watch: o.watch, now, log: o.log });
    const t0 = now();
    let r; try { r = await g.run({ goal: c.goal, done: c.done || "", scope: c.scope || "", strict: !!o.strict, readonly: !!o.readonly }, R.env, { maxMs: o.maxMs || 240000, params: { shadow: 0, ...(o.params || {}) } }); } catch (e) { r = { ok: false, failed: { code: "CRASH", why: String(e.message || e) } }; }
    const reached = R.J.state >= R.n;
    const valueOk = c.value ? !!(r.value && TXT.norm(r.value).includes(TXT.norm(c.value))) : null;
    runs.push({
      i: i + 1, ok: !!r.ok && reached, said: !!r.ok, reached, falseDone: !!r.ok && !reached, code: r.ok ? "" : r.failed ? r.failed.code : "?", why: r.ok ? "" : r.failed ? String(r.failed.why || "").slice(0, 100) : "",
      at: R.J.state, of: R.n, wrong: R.J.wrong.length, wrongs: R.J.wrong.slice(0, 10), actions: R.J.actions, plans: r.timing ? r.timing.plans : 0,
      ms: now() - t0, promptAvg: r.timing && r.timing.prompts ? Math.round(r.timing.promptChars / r.timing.prompts) : 0, planMs: r.timing ? r.timing.planMs : 0, firstMs: r.timing ? r.timing.firstMs || 0 : 0, localMs: r.timing ? r.timing.seeMs + r.timing.groundMs + r.timing.actMs + r.timing.settleMs : 0,
      value: r.value != null ? String(r.value) : undefined, valueOk, verified: r.verified,
      promptChars: r.timing ? r.timing.promptChars || 0 : 0, imgs: r.timing ? r.timing.imgs || 0 : 0, watches: r.timing ? r.timing.watches || 0 : 0, watchImgs: r.timing ? r.timing.watchImgs || 0 : 0, mode: r.gca ? r.gca.mode : "",
    });
  }
  const k = runs.length, sum = (f) => runs.reduce((s, x) => s + (f(x) || 0), 0);
  const S = {
    name: c.name, goal: c.goal, steps: c.steps.length, repeat: k,
    success: sum((x) => x.ok), falseDone: sum((x) => x.falseDone), wrongAvg: +(sum((x) => x.wrong) / k).toFixed(2),
    plansAvg: +(sum((x) => x.plans) / k).toFixed(2), msAvg: Math.round(sum((x) => x.ms) / k), localMsPerAction: Math.round(sum((x) => x.localMs) / Math.max(1, sum((x) => x.actions))),
    planMsAvg: Math.round(sum((x) => x.planMs) / Math.max(1, sum((x) => x.plans))),
    promptAvg: Math.round(sum((x) => x.promptAvg) / k),
    firstMsAvg: Math.round(sum((x) => x.firstMs) / Math.max(1, sum((x) => x.plans))),
    valueOk: c.value ? sum((x) => x.valueOk) : null,
    imgsAvg: +(sum((x) => x.imgs) / k).toFixed(1), watchesAvg: +(sum((x) => x.watches) / k).toFixed(1),
    costAvg: +(sum((x) => cost(x, o.price)) / k).toFixed(4),
  };
  return { summary: S, runs };
}

// 一遍的云端费用（估算，元）：字按 1.6 个字一个 token、一张图按 o.imgTok（默认 1100）token、每次回答约 150 token；
//   单价默认 GLM-4.6V 公布的输入 1 元 / 百万、输出 3 元 / 百万 token（price 可改）。只是估算，真机看云端账单为准
function cost(x, price = {}) {
  const pin = price.in != null ? price.in : 1, pout = price.out != null ? price.out : 3, it = price.imgTok || 1100;
  const inTok = (x.promptChars || 0) / 1.6 + ((x.imgs || 0) + (x.watchImgs || 0)) * it + (x.watches || 0) * 250;
  const outTok = ((x.plans || 0) + (x.watches || 0)) * 150;
  return (inTok * pin + outTok * pout) / 1e6;
}

// 同一批录像、几种规划后端并排跑（文字清单 / 看草图逐步调 / 实时流式……），比成功率、误报完成、问几次、送几张图、多快、多少钱
//   backends：{ 名字: { plan, planVision?, watch?, params? } }；每个后端每个录像跑 repeat 遍
async function compare(cases, backends, o = {}) {
  const rows = [];
  for (const [name, b] of Object.entries(backends)) {
    const per = [];
    for (const c of cases) per.push((await run(c, { ...o, plan: b.plan, planVision: b.planVision, watch: b.watch, params: { ...(o.params || {}), ...(b.params || {}) } })).summary);
    const n = per.reduce((s, x) => s + x.repeat, 0) || 1, avg = (f) => per.reduce((s, x) => s + f(x) * x.repeat, 0) / n;
    rows.push({ name, cases: per.length, runs: n, success: per.reduce((s, x) => s + x.success, 0), falseDone: per.reduce((s, x) => s + x.falseDone, 0),
      plans: +avg((x) => x.plansAvg).toFixed(2), imgs: +avg((x) => x.imgsAvg).toFixed(1), watches: +avg((x) => x.watchesAvg).toFixed(1), ms: Math.round(avg((x) => x.msAvg)), cost: +avg((x) => x.costAvg).toFixed(4), per });
  }
  const best = rows.slice().sort((a, b) => b.success / b.runs - a.success / a.runs || a.falseDone - b.falseDone || a.cost - b.cost || a.ms - b.ms)[0];
  return { rows, best: best ? best.name : "" };
}
function compareReport(res) {
  const L = ["# 规划后端对比（同一批录像）", "", "| 后端 | 做成 | 误报完成 | 平均问云端 | 平均送图 | 平均监工 | 一遍平均时间 | 一遍云端费用（估） |", "|---|---|---|---|---|---|---|---|"];
  for (const r of res.rows) L.push(`| ${r.name}${r.name === res.best ? "（最好）" : ""} | ${r.success} / ${r.runs} | ${r.falseDone} | ${r.plans} | ${r.imgs} | ${r.watches} | ${(r.ms / 1000).toFixed(1)} 秒 | ¥${r.cost.toFixed(4)} |`);
  L.push("", "排序：先比做成的比例，再比误报完成（越少越好），再比费用、时间。费用是按字数和图数估的，真机以云端账单为准。");
  return L.join("\n");
}

function report(res) {
  const S = res.summary, L = [];
  L.push(`# 离线测试报告：${S.name}`, "", `目标：${S.goal}`, `录像 ${S.steps} 步，跑了 ${S.repeat} 遍`, "");
  L.push(`| 指标 | 结果 |`, `|---|---|`);
  L.push(`| 做成 | ${S.success} / ${S.repeat} |`);
  L.push(`| 误报完成（没到终点就说做完了） | ${S.falseDone} |`);
  L.push(`| 平均做错几下 | ${S.wrongAvg} |`);
  L.push(`| 平均问云端几次 | ${S.plansAvg} |`);
  L.push(`| 云端一次平均（写完整） | ${S.planMsAvg} 毫秒 |`);
  L.push(`| 交给云端的清单平均长度 | ${S.promptAvg} 字 |`);
  if (S.firstMsAvg) L.push(`| 云端出第一下平均（边收边做） | ${S.firstMsAvg} 毫秒 |`);
  L.push(`| 本机每一下平均（认屏幕 + 定位 + 做 + 等） | ${S.localMsPerAction} 毫秒 |`);
  L.push(`| 一遍平均总时间 | ${S.msAvg} 毫秒 |`);
  if (S.valueOk != null) L.push(`| 读出的结果对 | ${S.valueOk} / ${S.repeat} |`);
  L.push("", "## 每一遍", "");
  for (const r of res.runs) {
    L.push(`- 第 ${r.i} 遍：${r.ok ? "做成" : r.falseDone ? "**误报完成**" : "没做成（" + r.code + "）"}，到第 ${r.at}/${r.of} 步，做错 ${r.wrong} 下，问云端 ${r.plans} 次，${r.ms} 毫秒${r.value != null ? `，读出「${r.value.slice(0, 40)}」${r.valueOk === false ? "（不对）" : ""}` : ""}${r.why ? "：" + r.why : ""}`);
    for (const w of r.wrongs) L.push(`  - 第 ${w.at + 1} 步该「${w.want}」，它做了「${w.said || w.kind}」`);
  }
  L.push("", "注：只在老师那条路上算对。GCA 换一条也行的路（比如按回车代替点搜索按钮）会被记成做错——看「做错」的明细判断是真错还是另一条路。");
  return L.join("\n");
}

module.exports = { floodBox, recorder, save, load, replayEnv, run, report, compare, compareReport, cost, keyName, normKeys, imgLoad };
