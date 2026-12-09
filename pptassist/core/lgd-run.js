// 通话字典 lg-dict 2.0.0（scripts/vendor-lg.js 拷来的，别在这里改：改源仓库再拷一次）
// lg.dict/2 参考执行器：实时状态机（不是步骤列表）。
//   云端只给任务 { goal, scope, done_condition }。本机每 30 毫秒一拍，跑一遍 OODA：
//     Observe  取世界引擎最新的一帧（lg.world/1 快照）
//     Orient   ① 终态到了没有（放音乐的事：一响就停）② 老师接手 / 又说话了没有 ③ 锁定的软件窗口在不在最前面（不在就按句柄切回）
//              ④ 有没有突然冒出来的弹窗（压一层「先关弹窗」，关掉了弹回原来的目标）⑤ 超时
//     Decide   本机小模型 = 单步状态转移函数：目标 + 这一帧 + 最近 3 下 → 1 个原子动作，或者 GOAL_DONE / DISMISS_MODAL。
//              它想的时候拍子照走：想完画面已经变了就作废重想（不盲跑）；想太久算卡住，重想、再卡就停（不卡死）
//     Act      意图层：在锁定的窗口里吗？弹窗挡着吗？要确认吗？→ 预览、动手；动完等画面有反应、停稳了，再想下一下
//   env（SPEC.md 第 5 节）：
//     world() → lg.world/1 快照 + { win, overlay, sounds, sig }    changes(t0)    wait(ms)（世界一变就醒）    now()
//     stopped?()   heard?(t0)（老师又说话了）   decide(req, view) → { action } | { done, text } | { dismiss } | { code, why }
//     locate?(q, view)（条件里的 [描述] 是哪一个）   page?(within)   fresh?()（窗口列表马上再要一次）
//     act: { open(app), focus(app,{win}), click(pt,{double,button,id,box,within,label}), drag(p0,p1,o), type(text), keys(k), scroll(dir,n,pt), confirm(text)→bool }
//     onAct?(action, said)（意图层预览）   learn?(fact)（经验，只有字典词）   practice?(sample)（微调样本，lg.step/1）
"use strict";
const V = require("./lgd-vocab");
const S = require("./lgd-select");
const E = require("./lgd-explain");
const T = require("./lgd-task");
const F = require("./lgd-frame");
const SF = require("./lgd-stepfmt");

const DEF = { tick: 30, maxMs: 120000, maxActs: 40, think: 8000, settle: 1500, listen: 2500, calm: 150, open: 12000, modalActs: 4, stuck: 3 };
const fail = (code, why, extra) => ({ code, why, ...(extra || {}) });
const hasAudio = (c) => !!c && (c.c === "music" || c.c === "sound" || (c.all || c.any || []).some(hasAudio) || (c.not ? hasAudio(c.not) : false));
const MODEL_C = new Set(["appear", "gone", "becomes", "value"]);
const needsModel = (c) => !!c && (MODEL_C.has(c.c) || (c.c === "focused" && !!c.target) || (c.all || c.any || []).some(needsModel) || (c.not ? needsModel(c.not) : false));
const MODAL = { goal: "先关掉挡在前面的这个弹窗（点它自己的关闭、取消或确定；实在没有就按 Esc）", done: { c: "not", not: { c: "overlay" } }, modal: true };
const POINTY = new Set(["click", "double", "right", "drag"]);
const PLAYY = /播放|放|歌|曲|视频|play/i;
const exeOf = (w) => V.norm(String((w && w.ext && w.ext.app) || "").replace(/\.exe$/i, ""));
const boxKey = (b) => (b ? [b.x, b.y, b.w, b.h].map((v) => Math.round(v / 8)).join(",") : "");
const inB = (p, b, pad = 2) => !!b && p.x >= b.x - pad && p.y >= b.y - pad && p.x <= b.x + b.w + pad && p.y <= b.y + b.h + pad;
const hoverOnly = (c) => c.op === "update" && (c.fields || []).every((f) => f === "state" || f === "style") && !c.cause;

async function run(input, env, opt = {}) {
  const pt = T.parseTask(input);
  if (!pt.ok) return { ok: false, code: "INVALID", why: pt.errors.map((x) => `${x.path ? x.path + "：" : ""}${x.msg}`).join("；"), errors: pt.errors, acts: [] };
  const task = pt.task, o = { ...DEF, ...opt };
  const now = env.now || Date.now;
  const board = { ...(opt.board || {}) };
  const sub = (s) => String(s).replace(/\$([\p{L}\p{N}_]+)/gu, (m0, k) => (board[k] == null ? m0 : String(board[k])));
  const main = { goal: sub(task.goal), done: task.done, modal: false };
  const media = task.intent === "MEDIA_PLAY" || hasAudio(task.done);
  const t0 = now();
  const out = { ok: false, goal: main.goal, plan: E.task({ ...task, goal: main.goal }), acts: [], ticks: 0, ms: 0 };
  const stack = [main], hist = [];
  let scope = null, phase = "start", pending = null, acting = null, settle = null, waitUntil = 0, finished = null;
  let noProgress = 0, discards = 0, hangs = 0, doneClaims = 0, sameAct = 0, lastActKey = "", modalActs = 0, escTried = false;
  let overlay0 = "", overlaySeen = "", readSince = 0;
  const doneMemo = { sig: undefined, val: false, busy: false, at: 0 };
  const located = new Map();
  // 经验（只有字典词：哪种动作、点在哪种东西上、世界怎么了）：带进来的 + 这一次学到的，都写进「这一帧」给小模型看
  const facts = (opt.facts || []).map((f) => ({ ...f }));

  const stopped = () => !!(env.stopped && env.stopped());
  const view = async () => (await env.world()) || { entities: [] };
  const within = () => (scope ? { app: scope.app, win: scope.win } : null);
  const top = () => stack[stack.length - 1];
  const finish = (f, met) => { if (!finished) finished = f ? { ok: false, failed: f } : { ok: true, goalMet: met }; };
  const pageOf = async () => { try { return env.page ? (await env.page(within())) || null : null; } catch (e) { return null; } };
  const note = (fn, x) => { if (env[fn]) { try { env[fn](x); } catch (e) {} } };

  // ---------- 条件：能用世界直接看的直接看；[描述] 要问模型（同一屏、同一个描述只问一次） ----------
  async function find(t, w) {
    if (!env.locate) return { ok: false };
    const key = JSON.stringify(t) + "|" + (w.sig || "");
    if (w.sig && located.has(key)) return located.get(key);
    const r = (await env.locate({ prim: "find", ...t, within: within() }, w)) || { ok: false };
    if (w.sig) { located.set(key, r); if (located.size > 100) located.delete(located.keys().next().value); }
    return r;
  }
  async function holds(c, w, op = {}) {
    switch (c.c) {
      case "appear": return !!(await find(c.target, w)).ok;
      case "gone": return !(await find(c.target, w)).ok;
      case "text": { const want = V.norm(sub(c.text)); return (w.entities || []).some((e) => V.norm((e.text && e.text.value) || e.name || "").includes(want)); }
      case "title": { const want = V.norm(sub(c.text)); return !!(w.win && V.norm(w.win.name || "").includes(want)); }
      case "becomes": { const r = await find(c.target, w); if (!r.ok || r.id == null) return false; const I = S.index(w), e = I.byId.get(r.id); return !!e && S.stateOk(e, c.state, I, {}); }
      case "value": { const r = await find(c.target, w); const e = r.ok && r.id != null ? S.index(w).byId.get(r.id) : null; if (!e || e.value == null) return false; const v = e.value; return c.op === "<=" ? v <= c.value : c.op === "<" ? v < c.value : c.op === ">" ? v > c.value : c.op === "=" ? Math.abs(v - c.value) < 0.02 : v >= c.value; }
      case "overlay": return !!w.overlay;
      case "focused": { const I = S.index(w); if (c.target) { const r = await find(c.target, w); const e = r.ok && r.id != null ? I.byId.get(r.id) : null; return !!e && S.focused(e, I, {}); } return I.ents.some((e) => (e.state && e.state.focused && e.role === "input") || e.role === "caret"); }
      case "sound": case "silent": case "music": {
        const want = c.app ? V.norm(String(c.app).replace(/\.exe$/i, "")) : null;
        // 声音的来源是进程名（KuGou.exe），条件里写的是软件名（酷狗音乐）：看世界里标题含这个名字的窗口是哪个进程——不用查表
        const winApps = want ? (w.entities || []).filter((e) => e.kind === "window" && V.norm(e.name || "").includes(want)).map(exeOf).filter(Boolean) : [];
        const match = (src) => { if (!want) return true; const s = V.norm(String(src || "").replace(/\.exe$/i, "")); return !!s && (s.includes(want) || want.includes(s) || winApps.some((a) => s.includes(a) || a.includes(s))); };
        // 只算这次任务开始以后响起来的（开始前就在放的不算「做到了」）
        const fresh = (s) => !op.fresh || (s.since != null && s.since >= t0 - 300), t1 = now();
        const cs = (env.changes(t0) || []).filter((x) => x.op === "sound" && x.kind === "start" && match(x.source));
        if (c.c === "music") return cs.some((x) => x.what === "music" || (!x.what && x.dur >= 1500)) || (w.sounds || []).some((s) => s.active && fresh(s) && match(s.source) && (s.what === "music" || (!s.what && s.since != null && t1 - s.since >= 1500)));
        const active = (w.sounds || []).some((s) => s.active && fresh(s) && match(s.source));
        return c.c === "sound" ? cs.length > 0 || active : !active;
      }
      case "settled": return !(env.changes(now() - 300) || []).some((x) => !hoverOnly(x));
      case "changed": return (env.changes(hist.length ? hist[hist.length - 1].t0 : t0) || []).some((x) => !hoverOnly(x) && x.kind !== "cursor");
      case "not": return !(await holds(c.not, w, op));
      case "and": { for (const x of c.all) if (!(await holds(x, w, op))) return false; return true; }
      case "or": { for (const x of c.any) if (await holds(x, w, op)) return true; return false; }
      default: return false;
    }
  }
  // ① 终态：便宜的条件每一拍都看；要问模型的，画面变了才问、不等它（问完下一拍用）
  async function doneNow(w) {
    const c = main.done;
    if (c) {
      if (!needsModel(c)) { if (await holds(c, w, { fresh: hasAudio(c) })) return "goal"; }
      else {
        const sig = w.sig || null;
        if (doneMemo.val && doneMemo.sig === sig) return "goal";
        if (!doneMemo.busy && (doneMemo.sig !== sig || !sig) && now() - doneMemo.at >= 400) {
          doneMemo.busy = true; doneMemo.at = now();
          holds(c, w, { fresh: hasAudio(c) }).then((v) => { doneMemo.sig = sig; doneMemo.val = !!v; doneMemo.busy = false; }, () => { doneMemo.busy = false; });
        }
      }
    }
    // 放音乐的事：这次开始以后响起了连续的音乐 → 熔断（剩下的一下都不做）
    if (media && !(c && hasAudio(c)) && (await holds({ c: "music", ...(task.scope ? { app: task.scope } : {}) }, w, { fresh: true }))) return "music";
    return null;
  }
  // ③ 聚光灯：锁定的软件窗口（按窗口句柄认）
  const inScope = (w) => {
    if (!scope) return true;
    const f = w.win; if (!f) return false;
    if (scope.win != null) return f.id === scope.win;
    const want = V.norm(String(scope.app || "").replace(/\.exe$/i, ""));
    return !!want && (V.norm(f.name || "").includes(want) || (!!scope.exe && exeOf(f) === scope.exe));
  };
  const winFor = (w, app) => {
    const want = V.norm(String(app || "").replace(/\.exe$/i, "")); if (!want) return null;
    const hit = (w.entities || []).filter((e) => e.kind === "window" && e.box && !(e.state && e.state.minimized) && (V.norm(e.name || "").includes(want) || (!!exeOf(e) && (exeOf(e) === want || want.includes(exeOf(e))))));
    return hit.find((e) => e.state && e.state.focused) || hit[0] || null;
  };
  const scopeBox = (w) => { if (!scope) return null; const f = (w.entities || []).find((e) => e.kind === "window" && e.id === scope.win); return f ? f.box : null; };
  // 最前面换了窗口：同一个软件（同一个进程）自己开的（对话框、设置窗口）就跟过去；别的软件跳出来的就按句柄切回来
  async function follow(w) {
    const f = w.win;
    if (f && scope.exe && exeOf(f) === scope.exe && f.id !== scope.win) { scope = { ...scope, win: f.id }; out.adopted = (out.adopted || 0) + 1; return null; }
    return refocus();
  }
  async function refocus() {
    if (!env.act.focus) return null;
    const r = await env.act.focus(scope.app, { win: scope.win });
    if (r && r.ok === false) return fail("OUT_OF_SCOPE", `锁定的「${scope.app || "窗口"}」不在最前面，也切不回去：${r.why || ""}`, { fatal: true });
    out.refocus = (out.refocus || 0) + 1;
    return null;
  }
  async function start(w) {
    overlay0 = w.overlay ? boxKey(w.overlay) : "";
    if (!task.scope) { if (w.win) scope = { app: w.win.name || "", win: w.win.id, exe: exeOf(w.win) }; phase = "decide"; return null; }
    const f = winFor(w, task.scope);
    if (f) {
      scope = { app: task.scope, win: f.id, exe: exeOf(f) }; phase = "decide";
      if (!(w.win && w.win.id === f.id)) return refocus();
      return null;
    }
    // 还没开着：系统打开（不点界面），等它的窗口出来
    if (!env.act.open) return fail("OUT_OF_SCOPE", `没找到「${task.scope}」的窗口`);
    const r = await env.act.open(task.scope);
    if (r && r.ok === false) return fail("NOT_FOUND", `打不开「${task.scope}」：${r.why || ""}`);
    phase = "opening"; waitUntil = now() + o.open;
    return null;
  }

  // ---------- Act：意图层核对 → 预览 → 动手 ----------
  function startAct(a0, w, p) {
    const a = { ...a0 }, I = S.index(w);
    const ent = (id) => (id != null ? I.byId.get(id) || null : null);
    const e = ent(a.id);
    if (a.id != null && !e) return skipAct(a, "这一帧里没有这个编号");
    if (e && a.x == null) { const q = S.pointOf(e, I); a.x = q.x; a.y = q.y; }
    if (e) { a.box = e.box; if (!a.label) a.label = String(I.own(e) || I.deep(e) || "").slice(0, 24); }
    if (a.prim === "drag") { const e2 = ent(a.id2); if (a.id2 != null && !e2) return skipAct(a, "这一帧里没有这个编号"); if (e2 && a.x2 == null) { const q = S.pointOf(e2, I); a.x2 = q.x; a.y2 = q.y; a.label2 = String(I.own(e2) || "").slice(0, 16); } }
    const said = E.action(a);
    if (POINTY.has(a.prim)) {
      if (a.x == null || (a.prim === "drag" && a.x2 == null)) return skipAct(a, "没说点哪里");
      const sb = scopeBox(w);
      if (sb && (!inB(a, sb) || (a.prim === "drag" && !inB({ x: a.x2, y: a.y2 }, sb)))) return skipAct(a, "在锁定的窗口外面，没点");
      // 弹窗挡着：点的地方不在弹窗里 → 不隔着弹窗点后面的东西，先关弹窗
      if (w.overlay && !top().modal && !inB(a, w.overlay)) { pushModal(w); hist.push({ a, said, effect: "有弹窗挡着，先关弹窗", t: now(), t0: now() }); phase = "decide"; return; }
    }
    // 要确认：点的东西写着「发送 / 删除 / 付款……」，或者目标里有这些字时按回车
    const risky = (!!a.label && V.HIGH.test(a.label)) || (a.prim === "keys" && /enter/.test(a.keys || "") && V.HIGH.test(main.goal));
    const key = e ? F.keyOf(e, I) : null;
    const A = { a, said, key, t: now(), pre: { sig: w.sig || null, overlay: !!w.overlay, title: w.win ? w.win.name || "" : null }, res: null, p };
    acting = A; phase = "act";
    (async () => {
      // 动手前最后看一眼：锁定的窗口还在最前面吗（窗口列表现在就再要一次）
      if (scope && env.fresh) { try { await env.fresh(); } catch (x) {} const w2 = await view(); if (!inScope(w2)) { const f = await follow(w2); if (f) return f; } }
      if (risky && env.act.confirm) { const ok = await env.act.confirm(`${said}（为了：${main.goal.slice(0, 30)}）`); if (ok === false) return { code: "DECLINED", why: "老师拦下了这一下" }; }
      note("onAct", a); if (env.onAct) { try { env.onAct(a, said); } catch (x) {} }
      A.t = now();
      return doAct(a);
    })().then((r) => { A.res = r || { ok: true }; }, (x) => { A.res = { code: (x && x.code) || "NO_EFFECT", why: String((x && x.message) || x) }; });
  }
  function skipAct(a, why) { hist.push({ a, said: E.action(a), effect: why, t: now(), t0: now() }); noProgress++; phase = "decide"; }
  function doAct(a, alt) {
    const wi = within(), base = { id: a.id, box: a.box, within: wi, label: a.label || "", ...(alt ? { alt } : {}) };
    switch (a.prim) {
      case "click": return env.act.click({ x: a.x, y: a.y }, base);
      case "double": return env.act.click({ x: a.x, y: a.y }, { ...base, double: true });
      case "right": return env.act.click({ x: a.x, y: a.y }, { ...base, button: "right" });
      case "drag": return env.act.drag({ x: a.x, y: a.y }, { x: a.x2, y: a.y2 }, { within: wi });
      case "keys": return env.act.keys(a.keys);
      case "type": return env.act.type(sub(a.text));
      case "scroll": return env.act.scroll(a.dir || "down", a.n || 3, a.x != null ? { x: a.x, y: a.y } : null);
      case "wait": return Promise.resolve({ ok: true, wait: Math.round(Math.min(10, a.sec || 1) * 1000) });
      default: return Promise.resolve({ code: "UNSUPPORTED", why: "不会这个动作：" + a.prim });
    }
  }
  // 一下做完、世界有了结果：记进历史（最近 3 下）、经验（字典词）、微调样本（lg.step/1）
  function record(s0, w, cs) {
    const eff = effectOf(s0.A, cs, w), alt = s0.A.alt;
    if (alt && eff !== "没反应" && env.act.learn) { try { env.act.learn({ what: s0.A.a.prim, how: alt, ok: true }); } catch (x) {} }
    hist.push({ a: s0.A.a, said: s0.A.said + (alt ? `（${alt.via === "post" ? "投进窗口点的" : "换了一种点法"}）` : ""), effect: eff, t: now(), t0: s0.t });
    if (s0.A.key) {
      const f = { fmt: "lg.fact/1", do: s0.A.a.prim, on: s0.A.key, effect: eff }; note("learn", f);
      const ex = facts.find((x) => x.do === f.do && x.on === f.on && x.effect === f.effect); if (ex) ex.n = (ex.n || 1) + 1; else facts.push({ ...f, n: 1 });
    }
    if (s0.A.p) note("practice", SF.sample({ goal: s0.A.p.goal, frame: s0.A.p.frameM, history: s0.A.p.historyM, output: E.action(s0.A.a, { mask: true }), effect: eff, ok: eff !== "没反应" }));
    return eff;
  }
  function pushModal(w) { stack.push({ ...MODAL }); overlaySeen = w.overlay ? boxKey(w.overlay) : overlaySeen; modalActs = 0; escTried = false; out.modals = (out.modals || 0) + 1; }
  const playLike = (a) => a.prim === "double" || ((a.prim === "click" || a.prim === "right") && PLAYY.test(a.label || "")) || (a.prim === "keys" && /play|播放/i.test(a.keys || ""));
  function effectOf(A, cs, w) {
    if (w.overlay && !A.pre.overlay) return "弹出了一块";
    if (A.pre.title != null && w.win && (w.win.name || "") !== A.pre.title) return "标题变了";
    if (cs.some((x) => x.op === "sound" && x.kind === "start")) return "响了";
    if (cs.length || (A.pre.sig && w.sig && w.sig !== A.pre.sig)) return "变了";
    return "没反应";
  }

  // ---------- 一拍 ----------
  async function tick() {
    let w = await view();                                                      // Observe
    if (phase === "start") { const f = await start(w); if (f) finish(f); return; }
    if (phase === "opening") {
      const f = winFor(w, task.scope);
      if (f) { scope = { app: task.scope, win: f.id, exe: exeOf(f) }; phase = "decide"; if (!(w.win && w.win.id === f.id)) { const r = await refocus(); if (r) finish(r); } }
      else if (now() > waitUntil) finish(fail("NOT_FOUND", `打开了「${task.scope}」，${Math.round(o.open / 1000)} 秒还没看到它的窗口`));
      return;
    }
    // Orient ① 终态（要读东西的，等小模型把读到的字交回来）
    const met = await doneNow(w);
    if (met && !(task.as && out.value == null)) { finish(null, met); return; }
    // ② 老师接手了、又说话了
    if (stopped()) { finish(fail("INTERRUPTED", "老师接手了")); return; }
    if (env.heard && env.heard(t0)) { finish(fail("INTERRUPTED", "老师又说话了：先停下来听")); return; }
    // ③ 锁定的窗口不在最前面：按句柄切回去（手上有动作在做就等它做完）；它想到一半的作废
    if (scope && !acting && !inScope(w)) {
      const f = await follow(w); if (f) { finish(f); return; }
      if (pending) { pending = null; phase = "decide"; }
      w = await view();
    }
    // ④ 弹窗：关掉了就弹回原来的目标；突然冒出来的（不是刚动完手冒的、开始时也没有）压一层「先关弹窗」
    if (top().modal && !w.overlay) { stack.pop(); hist.push({ a: null, said: "（弹窗）", effect: "关掉了", t: now(), t0: now() }); }
    if (w.overlay && !top().modal) {
      const k = boxKey(w.overlay), last = hist[hist.length - 1];
      const fromUs = !!acting || !!settle || (last && now() - last.t <= 1500);
      if (k !== overlaySeen && k !== overlay0 && !fromUs) { pushModal(w); if (pending) { pending = null; phase = "decide"; } }
    }
    // ⑤ 时间
    if (now() - t0 > o.maxMs) { finish(fail("TIMEOUT", `${Math.round(o.maxMs / 1000)} 秒还没做到`, { page: await pageOf() })); return; }

    switch (phase) {
      case "pause": if (now() >= waitUntil) phase = "decide"; break;
      case "decide": {                                                         // Decide：问小模型，不等它
        if (hist.filter((h) => h.a).length >= o.maxActs) { finish(fail("REPLAN", `做了 ${o.maxActs} 下还没做到`, { page: await pageOf() })); return; }
        // 世界引擎的识别器还在认字（这一帧还没看清）：等它认完再问，最多 0.4 秒
        if (w.pending > 0) { if (!readSince) readSince = now(); if (now() - readSince < 400) break; }
        readSince = 0;
        const g = top();
        if (g.modal && modalActs >= o.modalActs) {
          if (!escTried) { escTried = true; startAct({ prim: "keys", keys: "esc" }, w, null); break; }
          finish(fail("BLOCKED", "有个弹窗关不掉", { page: await pageOf() })); return;
        }
        const history = hist.slice(-3).map((h) => `${h.said} → ${h.effect}`);
        const fr = F.frame(w, { within: within(), facts });
        const p = { sig: w.sig || null, at: now(), res: null, goal: g.goal, history, frame: fr, frameM: env.practice ? F.frame(w, { within: within(), facts, maskInputs: true }) : "", historyM: hist.slice(-3).map((h) => `${h.a ? E.action(h.a, { mask: true }) : h.said} → ${h.effect}`) };
        pending = p; phase = "think";
        Promise.resolve().then(() => env.decide({ goal: g.goal, history, frame: fr, within: within(), modal: !!g.modal }, w))
          .then((r) => { p.res = r || { code: "NO_EFFECT", why: "模型没回" }; }, (x) => { p.res = { code: (x && x.code) || "NO_MODEL", why: String((x && x.message) || x) }; });
        break;
      }
      case "think": {
        const p = pending; if (!p) { phase = "decide"; break; }
        if (!p.res) {
          if (now() - p.at > o.think) { hangs++; pending = null; phase = "decide"; out.hangs = hangs; if (hangs >= 2) { finish(fail("NO_MODEL", `本机小模型连着 ${hangs} 次想了 ${Math.round(o.think / 1000)} 秒还没回：卡住了，先停下`)); return; } }
          break;
        }
        pending = null;
        // 想的时候画面变了：这个答案是照旧的一帧想的，作废，照新的一帧重想（不盲跑）
        if (p.sig && w.sig && p.sig !== w.sig && discards < 2) { discards++; out.discarded = (out.discarded || 0) + 1; phase = "decide"; break; }
        discards = 0; hangs = 0;
        const r = p.res;
        const learnOut = (output, effect) => note("practice", SF.sample({ goal: p.goal, frame: p.frameM, history: p.historyM, output, effect }));
        if (r.code === "NO_MODEL" || r.code === "BLIND") { finish(fail(r.code, r.why)); return; }
        if (r.code === "ASK") { finish(fail("ASK", r.why || "要先问老师")); return; }
        if (r.done) {
          if (top().modal) { if (!w.overlay) stack.pop(); else modalActs++; phase = "decide"; break; }
          if (r.text != null && r.text !== "") out.value = String(r.text).slice(0, 400);
          if (!main.done) { learnOut(E.action({ done: true, text: r.text }), "做完了"); finish(null, "model"); return; }
          if (task.as && out.value != null && (await holds(main.done, w, { fresh: hasAudio(main.done) }))) { learnOut(E.action({ done: true, text: r.text }), "做完了"); finish(null, "goal"); return; }
          // 写了终态：小模型说做完了，可终态还没到——不信它，记一笔接着看
          doneClaims++; hist.push({ a: null, said: "GOAL_DONE", effect: `可「${E.cond(main.done)}」还没到`, t: now(), t0: now() });
          if (doneClaims >= o.stuck) { finish(fail("REPLAN", `小模型说做完了，可「${E.cond(main.done)}」一直没到`, { page: await pageOf() })); return; }
          waitUntil = now() + 500; phase = "pause"; break;
        }
        if (r.dismiss) {
          if (w.overlay && !top().modal) { learnOut("DISMISS_MODAL", "压一层关弹窗"); pushModal(w); }
          else { hist.push({ a: null, said: "DISMISS_MODAL", effect: "没看到弹窗", t: now(), t0: now() }); noProgress++; }
          phase = "decide"; break;
        }
        if (!r.action) {
          noProgress++; hist.push({ a: null, said: "（没想出来）", effect: r.why || "模型没给出能做的一下", t: now(), t0: now() });
          if (noProgress >= o.stuck) { finish(fail("REPLAN", `本机小模型想不出下一下：${r.why || ""}`, { page: await pageOf() })); return; }
          waitUntil = now() + 300; phase = "pause"; break;
        }
        startAct(r.action, w, p);                                              // Act
        break;
      }
      case "act": {
        if (!acting || !acting.res) break;
        const A = acting, r = A.res; acting = null;
        if (r.code === "DECLINED" || r.code === "INTERRUPTED" || r.fatal) { finish(fail(r.code, r.why)); return; }
        if (r.code) {
          hist.push({ a: A.a, said: A.said, effect: r.code === "OUT_OF_SCOPE" ? "在锁定的窗口外面，没点" : "没做成：" + (r.why || r.code), t: now(), t0: A.t });
          noProgress++; if (noProgress >= o.stuck) { finish(fail("REPLAN", "连着几下都没做成：" + (r.why || r.code), { page: await pageOf() })); return; }
          phase = "decide"; break;
        }
        if (top().modal) modalActs++;
        const tA = r.at || A.t;
        settle = { A, t: tA, until: now() + (r.wait ? r.wait : media && playLike(A.a) ? o.listen : o.settle), hold: r.wait ? now() + r.wait : 0, listen: media && playLike(A.a) };
        phase = "settle"; break;
      }
      case "settle": {
        const s0 = settle, cs = (env.changes(s0.t) || []).filter((x) => !hoverOnly(x) && x.kind !== "cursor");
        const lastT = cs.reduce((m, x) => Math.max(m, x.t || 0), 0), timeUp = now() >= s0.until;
        const reacted = cs.length > 0 || (!!s0.A.pre.sig && !!w.sig && w.sig !== s0.A.pre.sig);
        // 放音乐的那一下：听满一会儿（耳朵认出连续的音乐要一秒多；不等，下一下点击就先出去了），弹出东西了就不等
        const ready = s0.hold ? now() >= s0.hold : s0.listen ? timeUp || (!!w.overlay && !s0.A.pre.overlay) : (reacted && (!lastT || now() - lastT >= o.calm)) || timeUp;
        if (!ready) break;
        // 点了没反应：换一种点法再点这一下（不认模拟点击的软件：投进窗口），成了告诉执行的一方记住——不算小模型又想了一下
        if (!s0.A.alt && (s0.A.a.prim === "click" || s0.A.a.prim === "double" || s0.A.a.prim === "right") && effectOf(s0.A, cs, w) === "没反应" && env.act.alt) {
          let alts = []; try { alts = (await env.act.alt(s0.A.a.prim, { point: s0.A.a })) || []; } catch (x) { alts = []; }
          if (alts.length) {
            const A2 = { ...s0.A, alt: alts[0], res: null, t: now() }; settle = null; acting = A2; phase = "act";
            doAct(A2.a, alts[0]).then((r) => { A2.res = r || { ok: true }; }, (x) => { A2.res = { code: (x && x.code) || "NO_EFFECT", why: String((x && x.message) || x) }; });
            break;
          }
        }
        const eff = record(s0, w, cs);
        const k = s0.A.said + "|" + (s0.A.pre.sig || "");
        sameAct = k === lastActKey ? sameAct + 1 : 0; lastActKey = k;
        noProgress = eff === "没反应" ? noProgress + 1 : 0;
        settle = null;
        if (noProgress >= o.stuck || (sameAct >= 2 && eff === "没反应")) { finish(fail("REPLAN", `连着 ${noProgress} 下都没反应（${s0.A.said}）`, { page: await pageOf() })); return; }
        phase = "decide"; break;
      }
      default: break;
    }
  }

  while (!finished) {
    const ts = now();
    try { await tick(); } catch (x) { finish(fail((x && x.code) || "NO_EFFECT", String((x && x.message) || x))); }
    out.ticks++;
    if (finished) break;
    await env.wait(Math.max(1, o.tick - (now() - ts)));
  }
  // 手上还有动作在做：等它做完再交（最多 3 秒），别把鼠标丢在半路
  for (const end = now() + 3000; acting && !acting.res && now() < end; ) await env.wait(50);
  if (acting && acting.res && !acting.res.code) settle = { A: acting, t: acting.res.at || acting.t };
  // 最后一下（比如那一下双击，音乐一响终态就到了）还没记：照现在的世界记上
  if (settle) { try { const w = await view(); record(settle, w, (env.changes(settle.t) || []).filter((x) => !hoverOnly(x) && x.kind !== "cursor")); } catch (x) {} settle = null; }
  out.ok = finished.ok;
  if (finished.goalMet) out.goalMet = finished.goalMet;
  if (finished.failed) { out.failed = finished.failed; out.code = finished.failed.code; out.why = finished.failed.why; }
  out.acts = hist.map((h) => ({ said: h.said, effect: h.effect }));
  out.ms = now() - t0;
  out.scope = scope ? { app: scope.app, win: scope.win } : null;
  if (task.as && out.value != null) out.vars = { [task.as]: out.value };
  out.facts = facts.filter((f) => f.n);
  return out;
}
module.exports = { run, DEF };
