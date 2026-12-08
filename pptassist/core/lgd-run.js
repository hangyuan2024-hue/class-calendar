// 通话字典 lg-dict 1.0.0（scripts/vendor-lg.js 拷来的，别在这里改：改源仓库再拷一次）
// 参考执行器：照着字典程序一步一步做，每步自己核对。
//   「描述的是哪一个」「想要的结果怎么一下一下做到」交给执行一方的本地视觉语言模型（env.locate / env.decide）；
//   这里只管：按 8 个原语动手、按状态词核对、没反应换做法、要确认的先确认、失败照实回报。没有任何软件的规则
//   env（见 SPEC.md 第 6 节）：
//     world() → { entities, win?, overlay?, screen?, sounds?, cursor? }   lg.world/1 的快照 + 现在的窗口、最上层那块
//     changes(t0) → Change[]   wait(ms) → Promise（世界一变就醒）   now()   stopped?()
//     locate({ prim, desc, text, states, nth, within }) → { ok, x, y, id?, box?, why?, code? }       模型指出位置
//     decide({ goal, history, expect }) → { action?: { prim, x, y, x2, y2, text, keys, dir }, done?, why? }   模型挑下一下
//     act: { open, focus, click(pt,{double,button,id,alt}), drag(p0,p1,o), type(text), keys(combo), scroll(dir,n,pt),
//            confirm(text)→bool, say, ask(text,choices)→回答, alt?(what,info)→[其他做法], learn?(note), why?(pt) }
//     practice?(sample)   做成 / 没做成的每一下（给模型微调用；记不记由执行的一方决定）
"use strict";
const V = require("./lgd-vocab");
const S = require("./lgd-select");
const K = require("./lgd-check");
const E = require("./lgd-explain");
const P = require("./lgd-parse");

const DEF = { find: 4, click: 2.5, type: 3, open: 12, wait: 8, check: 1.5, doMax: 5 };
const fail = (code, why, extra) => Object.assign(new Error(why), { code, ...extra });
const INPUTY = /框|输入|搜索|地址栏|打字|编辑|文本/;

async function run(program, env, opt = {}) {
  const now = env.now || Date.now, log = env.log || (() => {});
  let prog;
  try { prog = typeof program === "object" && program.steps && !opt.raw ? { ...program, steps: P.parse(program).steps } : P.parse(program); } catch (e) { return { ok: false, code: e.code || "INVALID", why: e.message, steps: [] }; }
  const chk = K.check(prog);
  if (!chk.ok) return { ok: false, code: "INVALID", why: chk.errors.map((x) => `${x.path}：${x.msg}`).join("；"), errors: chk.errors, steps: [] };
  const vars = { ...(prog.vars || {}), ...(opt.vars || {}) };
  const out = { ok: false, goal: prog.goal || "", plan: E.explain(prog), steps: [], vars, ms: 0 };
  const t0 = now();
  let since = now(), last = null, n = 0;
  const view = async () => (await env.world()) || { entities: [] };
  const stopped = () => !!(env.stopped && env.stopped());
  const sub = (s) => (typeof s === "string" ? s.replace(/\$([\p{L}\p{N}_]+)/gu, (m0, k) => (vars[k] == null ? m0 : String(vars[k]))).replace(/\{([^{}]{1,24})\}/g, (m0, k) => (vars[k] == null ? m0 : String(vars[k]))) : s);
  const tgt = (t) => (t ? { ...t, ...(t.desc ? { desc: sub(t.desc) } : {}), ...(t.text ? { text: Object.fromEntries(Object.entries(t.text).map(([k, v]) => [k, sub(v)])) } : {}) } : t);
  const ctx = () => ({ since, grayOf: env.grayOf, focusOf: env.focusOf, inAd: env.inAd });

  // ---------- 条件：能用世界直接看的直接看；要认「描述的那个」时问模型 ----------
  const isHoverOnly = (c) => c.op === "update" && (c.fields || []).every((f) => f === "state" || f === "style") && !c.cause;
  const located = new Map();   // 同一屏、同一个描述只问一次
  async function find(t, w) {
    const key = JSON.stringify(t) + "|" + (w.sig || "");
    if (w.sig && located.has(key)) return located.get(key);
    const r = await env.locate({ prim: "find", ...tgt(t) }, w);
    if (w.sig) located.set(key, r);
    return r;
  }
  async function holds(c, w) {
    w = w || (await view());
    switch (c.c) {
      case "appear": return !!(await find(c.target, w)).ok;
      case "gone": return !(await find(c.target, w)).ok;
      case "text": { const want = V.norm(sub(c.text)); return (w.entities || []).some((e) => V.norm((e.text && e.text.value) || e.name || "").includes(want)); }
      case "title": { const want = V.norm(sub(c.text)); return !!(w.win && V.norm(w.win.name || "").includes(want)); }
      case "becomes": { const r = await find(c.target, w); if (!r.ok || r.id == null) return false; const I = S.index(w), e = I.byId.get(r.id); return !!e && S.stateOk(e, c.state, I, ctx()); }
      case "overlay": return !!w.overlay;
      case "focused": {
        let e = null; const I = S.index(w);
        if (c.target) { const r = await find(c.target, w); e = r.ok && r.id != null ? I.byId.get(r.id) : null; } else if (last && last.id != null) e = I.byId.get(last.id);
        if (e && S.focused(e, I, ctx())) return true;
        if (c.target || !c.loose || !last || !last.box) return false;
        // 点进框的别的样子：框自己变了样、冒出一闪一闪的竖线、提示字没了（不是原地换了一个）、框下面弹出一块
        const b = last.box, ents = new Map((w.entities || []).map((q) => [q.id, q]));
        const inB = (bx, pad = 4) => !!bx && bx.x >= b.x - pad && bx.y >= b.y - pad && bx.x + bx.w <= b.x + b.w + pad && bx.y + bx.h <= b.y + b.h + pad;
        const cs = (env.changes(since) || []).filter((x) => x.kind !== "cursor" && !(ents.get(x.id) && ents.get(x.id).kind === "cursor"));
        const boxOf = (x) => (ents.get(x.id) && ents.get(x.id).box) || x.box;
        for (const x of cs) {
          if (x.op === "update" && x.cause && (x.fields || []).some((f) => f === "style" || f === "state")) { const q0 = ents.get(x.id); if (x.id === last.id || (q0 && q0.box && q0.box.x <= b.x + 2 && q0.box.y <= b.y + 2 && q0.box.x + q0.box.w >= b.x + b.w - 2 && q0.box.y + q0.box.h >= b.y + b.h - 2 && q0.box.w * q0.box.h <= b.w * b.h * 40)) return true; }   // 它自己、或者装着它的那个框变了样
          const q = ents.get(x.id);
          if (x.op === "add" && q && inB(q.box) && (q.role === "caret" || (q.kind === "line" && q.box.w <= 3))) return true;
          if (x.op === "add" && q && (q.kind === "panel" || q.role === "list") && q.box.y >= b.y + b.h - 4 && q.box.y <= b.y + b.h + 60 && q.box.x < b.x + b.w && b.x < q.box.x + q.box.w) return true;
          if (x.op === "remove" && inB(x.box) && !cs.some((y) => y.op === "add" && boxOf(y) && Math.abs(boxOf(y).x - x.box.x) <= 8 && Math.abs(boxOf(y).y - x.box.y) <= 6)) return true;
        }
        return false;
      }
      case "sound": case "silent": case "music": {
        const want = c.app ? V.norm(String(c.app).replace(/\.exe$/i, "")) : null;
        // 声音的来源是进程名（KuGou.exe），程序里写的是软件名（酷狗音乐）：看世界里标题含这个名字的窗口是哪个进程——不用查表
        const winApps = want ? (w.entities || []).filter((e) => e.kind === "window" && V.norm(e.name || "").includes(want)).map((e) => V.norm(String((e.ext && e.ext.app) || "").replace(/\.exe$/i, ""))).filter(Boolean) : [];
        const match = (src) => { if (!want) return true; const s = V.norm(String(src || "").replace(/\.exe$/i, "")); return !!s && (s.includes(want) || want.includes(s) || winApps.some((a) => s.includes(a) || a.includes(s)) || !!(env.sameApp && env.sameApp(src, c.app))); };
        if (c.c === "music") {   // 音乐：耳朵判成音乐的，或者同一来源连着响了 1.5 秒以上（提示音、说话不算）
          const t1 = now();
          return (env.changes(since) || []).some((x) => x.op === "sound" && x.kind === "start" && match(x.source) && (x.what === "music" || (!x.what && x.dur >= 1500))) || (w.sounds || []).some((s) => s.active && match(s.source) && (s.what === "music" || (!s.what && s.since != null && t1 - s.since >= 1500)));
        }
        const started = (env.changes(since) || []).some((x) => x.op === "sound" && x.kind === "start" && match(x.source));
        const active = (w.sounds || []).some((s) => s.active && match(s.source));
        return c.c === "sound" ? started || active : !active;
      }
      case "settled": return !(env.changes(now() - 300) || []).some((x) => !isHoverOnly(x));
      case "changed": { const ents = new Map((w.entities || []).map((e) => [e.id, e])); return (env.changes(since) || []).some((x) => !isHoverOnly(x) && x.kind !== "cursor" && !(ents.get(x.id) && ents.get(x.id).kind === "cursor")); }
      case "value": { const r = await find(c.target, w); const e = r.ok && r.id != null ? S.index(w).byId.get(r.id) : null; if (!e || e.value == null) return false; const v = e.value; return c.op === "<=" ? v <= c.value : c.op === "<" ? v < c.value : c.op === ">" ? v > c.value : c.op === "=" ? Math.abs(v - c.value) < 0.02 : v >= c.value; }
      case "not": return !(await holds(c.not, w));
      case "and": { for (const x of c.all) if (!(await holds(x, w))) return false; return true; }
      case "or": { for (const x of c.any) if (await holds(x, w)) return true; return false; }
      default: return false;
    }
  }
  async function waitFor(c, sec) {
    const end = now() + sec * 1000;
    while (true) {
      if (stopped()) throw fail("INTERRUPTED", "用户接手了");
      if (await holds(c)) return true;
      const left = end - now(); if (left <= 0) return false;
      await env.wait(Math.min(left, 250));
    }
  }
  // 问模型「是哪一个」：没认出来就等画面变（一变马上再问），到时间还没有才算没找到
  async function locate(prim, t, sec) {
    const end = now() + sec * 1000; let r;
    while (true) {
      if (stopped()) throw fail("INTERRUPTED", "用户接手了");
      const w = await view();
      r = await env.locate({ prim, ...tgt(t) }, w);
      if (r && r.ok) break;
      if (r && (r.code === "NO_MODEL" || r.code === "AMBIGUOUS")) break;
      const left = end - now(); if (left <= 0) break;
      await env.wait(Math.min(left, 400));
    }
    if (!r || !r.ok) throw fail((r && r.code) || "NOT_FOUND", `找 ${E.target(t)}：${(r && r.why) || "模型没认出来"}`);
    return r;
  }
  function risky(step, r, w) {
    if (step.risk === "high") return true;
    if (step.risk === "low" || !r || r.id == null) return false;
    const I = S.index(w), e = I.byId.get(r.id);
    return !!e && V.HIGH.test(I.own(e) || I.deep(e));
  }
  function expectOf(step, r, w) {
    if (step.expect) return step.expect;
    const e = r && r.id != null ? S.index(w).byId.get(r.id) : null;
    if ((step.do === "click" || step.do === "double") && ((e && e.role === "input") || INPUTY.test((step.target && step.target.desc) || ""))) return { c: "focused", loose: true };
    if (["click", "double", "right", "drag"].includes(step.do)) return { c: "changed" };
    return null;
  }
  // 动手一次、核对；没反应按执行一方给的其他做法再试（换一种点法、键盘、控件自己的接口），哪种成了告诉它记住
  async function actAndCheck(step, r, doIt, exp, sec, what) {
    since = now(); last = { id: r ? r.id : null, box: r ? r.box || null : null };
    const w0 = await view(), pre = { overlay: !!w0.overlay, title: w0.win ? w0.win.name || "" : null };
    const first = await doIt(null);
    if (first && first.code) throw fail(first.code, first.why || "做不了");
    if (first && first.at) since = first.at;   // 从真正按下去的那一刻算
    if (!exp) return { how: "plain" };
    if (await waitFor(exp, sec)) return { how: (first && first.via) || "plain" };
    // 软件明显有了反应（弹出一块、标题变了、响了一声），只是不是想要的样子（比如弹出「暂无音源」）：
    //   这一下其实点成了，不换点法再点一次（免得点两次、把弹窗后面的东西点了）
    const how = await reacted(pre);
    if (exp.c !== "changed" && how) throw fail("NO_EFFECT", `${E.step(step)}：点了，软件有反应（${how}），但没看到「${E.cond(exp)}」`);
    const alts = env.act.alt ? (await env.act.alt(what, { step, point: r })) || [] : [];
    for (const a of alts) {
      if (stopped()) throw fail("INTERRUPTED", "用户接手了");
      since = now();
      const res = await doIt(a);
      if (res && res.code) continue;
      if (res && res.at) since = res.at;
      if (await waitFor(exp, Math.min(sec, 2))) { if (env.act.learn) { try { env.act.learn({ what, how: a, ok: true }); } catch (e) {} } return { how: a.name || a.via || "alt" }; }
    }
    const why = env.act.why ? await env.act.why(r) : "";
    throw fail("NO_EFFECT", `${E.step(step)}：做了${alts.length ? `，又换了 ${alts.length} 种做法` : ""}，没看到「${E.cond(exp)}」${why ? "（" + why + "）" : ""}`);
  }
  async function reacted(pre) {
    const w = await view();
    if (w.overlay && !pre.overlay) return "弹出了一块";
    if (pre.title != null && w.win && (w.win.name || "") !== pre.title) return "标题变了";
    if ((env.changes(since) || []).some((x) => x.op === "sound" && x.kind === "start")) return "响了一声";
    return "";
  }
  const note = (sample) => { if (env.practice) { try { env.practice(sample); } catch (e) {} } };

  // ---------- 一步 ----------
  async function step1(s, path) {
    if (stopped()) throw fail("INTERRUPTED", "用户接手了");
    const rec = { i: ++n, path, do: s.do, said: E.step(s), ok: false }, tStep = now();
    if (env.onStep) { try { env.onStep(n, s, "start"); } catch (e) {} }
    out.steps.push(rec);
    try {
      const sec = s.timeout || null;
      switch (s.do) {
        case "open": case "focus": {
          const a = sub(s.app), r = await (s.do === "open" ? env.act.open(a) : env.act.focus(a));
          if (r && r.ok === false) throw fail(r.code || "NOT_FOUND", r.why || `打不开「${a}」`);
          since = now();
          if (s.expect && !(await waitFor(s.expect, sec || DEF.open))) throw fail("TIMEOUT", `打开「${a}」以后没看到「${E.cond(s.expect)}」`);
          break;
        }
        case "click": case "double": case "right": {
          const r = await locate(s.do, s.target, sec ? Math.min(sec, DEF.find) : DEF.find), w = await view();
          rec.target = { id: r.id, box: r.box, why: r.why };
          if (risky(s, r, w) && !(await env.act.confirm(E.step(s)))) throw fail("DECLINED", "这一步要确认，用户没让做");
          const exp = expectOf(s, r, w);
          const how = await actAndCheck(s, r, (a) => env.act.click({ x: r.x, y: r.y }, { id: r.id, box: r.box, double: s.do === "double", button: s.do === "right" ? "right" : "left", alt: a }), exp, sec || DEF.click, s.do);
          rec.how = how.how;
          note({ prim: s.do, target: tgt(s.target), at: { x: r.x, y: r.y, id: r.id }, ok: true });
          break;
        }
        case "drag": {
          const a = await locate("drag", s.target, DEF.find), b = await locate("drop", s.to, DEF.find), w = await view();
          rec.target = { id: a.id, box: a.box };
          if (risky(s, a, w) && !(await env.act.confirm(E.step(s)))) throw fail("DECLINED", "这一步要确认，用户没让做");
          await actAndCheck(s, a, (alt) => env.act.drag({ x: a.x, y: a.y }, { x: b.x, y: b.y }, { alt, id: a.id }), expectOf(s, a, w), sec || DEF.click, "drag");
          break;
        }
        case "type": {
          const text = sub(s.text);
          if (s.into) {
            const r = await locate("click", s.into, DEF.find);
            rec.target = { id: r.id, box: r.box, why: r.why };
            const h = await actAndCheck({ ...s, do: "click", target: s.into, expect: null }, r, (a) => env.act.click({ x: r.x, y: r.y }, { id: r.id, box: r.box, alt: a }), { c: "focused", loose: true }, DEF.click, "click");
            if (h.how !== "plain") rec.how = h.how;
            note({ prim: "click", target: tgt(s.into), at: { x: r.x, y: r.y, id: r.id }, ok: true });
          }
          since = now();
          const tr = await env.act.type(text);
          if (tr && tr.ok === false) throw fail(tr.code || "NO_EFFECT", tr.why || "字没打进去");
          if (V.norm(text).length >= 2 && !(await waitFor({ c: "text", text: text.slice(0, 8) }, sec || DEF.type))) throw fail("NO_EFFECT", `打了「${text.slice(0, 12)}」，屏幕上没看到这几个字：多半没点进框里，没按回车`);
          if (s.enter) { since = now(); await env.act.keys("enter"); }
          if (s.expect && !(await waitFor(s.expect, sec || DEF.wait))) throw fail("TIMEOUT", `${E.step(s)}：没看到「${E.cond(s.expect)}」`);
          break;
        }
        case "keys": {
          if (s.risk === "high" && !(await env.act.confirm(E.step(s)))) throw fail("DECLINED", "这一步要确认，用户没让做");
          since = now();
          for (let k = 0; k < Math.max(1, Math.min(20, s.times || 1)); k++) { const r = await env.act.keys(s.keys); if (r && r.code) throw fail(r.code, r.why || "没按成"); }
          if (s.expect && !(await waitFor(s.expect, sec || DEF.wait))) throw fail("TIMEOUT", `${E.step(s)}：没看到「${E.cond(s.expect)}」`);
          break;
        }
        case "scroll": {
          let pt = null;
          if (s.target) { const r = await locate("scroll", s.target, DEF.find); pt = { x: r.x, y: r.y }; rec.target = { id: r.id, box: r.box }; }
          const max = s.until ? Math.max(1, Math.min(50, s.max || 15)) : 1; let ok = !s.until;
          for (let k = 0; k < max; k++) { if (s.until && (await holds(s.until))) { ok = true; break; } since = now(); await env.act.scroll(s.dir || "down", s.amount || 3, pt); await env.wait(200); }
          if (s.until && !ok && !(await holds(s.until))) throw fail("TIMEOUT", `滚了 ${max} 次，没看到「${E.cond(s.until)}」`);
          break;
        }
        case "wait": {
          if (s.seconds) { const end = now() + Math.min(120, s.seconds) * 1000; while (now() < end) { if (stopped()) throw fail("INTERRUPTED", "用户接手了"); await env.wait(Math.min(250, end - now())); } }
          else if (!(await waitFor(s.until, sec || DEF.wait))) throw fail("TIMEOUT", `等了 ${sec || DEF.wait} 秒，没看到「${E.cond(s.until)}」`);
          break;
        }
        case "do": {
          // 只说想要什么：模型看着画面一下一下做（8 个原语），每做一下核对一次，成了就停
          if (!env.decide) throw fail("UNSUPPORTED", "执行的一方没有能自己做事的模型");
          const max = Math.max(1, Math.min(15, s.max || DEF.doMax)), hist = [];
          const goal = sub(s.goal);
          if (s.expect && (await holds(s.expect))) { rec.why = "本来就是这样，不用做"; break; }
          let done = false;
          for (let k = 0; k < max && !done; k++) {
            if (stopped()) throw fail("INTERRUPTED", "用户接手了");
            const w = await view(), d = await env.decide({ goal, history: hist, expect: s.expect ? E.cond(s.expect) : "" }, w);
            if (!d || d.code) throw fail((d && d.code) || "NO_MODEL", (d && d.why) || "模型没给下一步");
            if (d.done || !d.action) { done = true; break; }
            const a = d.action; hist.push(a);
            since = now(); last = { id: a.id != null ? a.id : null, box: a.box || null };
            if (V.HIGH.test(a.label || "") || s.risk === "high") { if (!(await env.act.confirm(`${goal}：${a.label || a.prim}`))) throw fail("DECLINED", "这一步要确认，用户没让做"); }
            let r = null;
            if (a.prim === "click" || a.prim === "double" || a.prim === "right") r = await env.act.click({ x: a.x, y: a.y }, { id: a.id, double: a.prim === "double", button: a.prim === "right" ? "right" : "left" });
            else if (a.prim === "drag") r = await env.act.drag({ x: a.x, y: a.y }, { x: a.x2, y: a.y2 }, { id: a.id });
            else if (a.prim === "type") r = await env.act.type(sub(a.text || ""));
            else if (a.prim === "keys") r = await env.act.keys(a.keys);
            else if (a.prim === "scroll") r = await env.act.scroll(a.dir || "down", a.amount || 3, a.x != null ? { x: a.x, y: a.y } : null);
            else if (a.prim === "wait") await env.wait(800);
            if (r && r.code) throw fail(r.code, r.why || "没做成");
            await env.wait(150);
            note({ prim: a.prim, goal, at: { x: a.x, y: a.y, id: a.id, ...(a.keys ? { keys: a.keys } : {}), ...(a.dir ? { dir: a.dir } : {}), ...(a.text != null ? { typed: [...String(a.text)].length } : {}) }, ok: null });   // 打的字不记，只记几个字
            if (s.expect && (await waitFor(s.expect, 1.5))) done = true;
          }
          if (s.expect && !(await waitFor(s.expect, sec || 2))) throw fail("NO_EFFECT", `「${goal}」做了 ${hist.length} 下，还没「${E.cond(s.expect)}」`);
          rec.how = `模型做了 ${hist.length} 下`;
          break;
        }
        case "check": if (!(await waitFor(s.cond, sec || DEF.check))) throw fail("NOT_FOUND", `确认没通过：${E.cond(s.cond)}`); break;
        case "read": {
          const r = await locate("read", s.target, sec || DEF.find), w = await view(), I = S.index(w), e = r.id != null ? I.byId.get(r.id) : null;
          const text = (e && (I.deep(e) || I.own(e))) || r.text || "";
          if (s.as) vars[s.as.slice(1)] = text;
          rec.got = String(text).slice(0, 40); rec.target = { id: r.id, box: r.box };
          break;
        }
        case "say": await env.act.say(sub(s.text || "")); break;
        case "ask": { const a = await env.act.ask(sub(s.text || ""), s.choices || null); if (s.as) vars[s.as.slice(1)] = a; rec.got = a; break; }
        case "stop": rec.ok = true; rec.ms = now() - tStep; throw Object.assign(new Error(s.text || "结束"), { code: "STOP", text: sub(s.text || "") });
        default: throw fail("UNSUPPORTED", "不会这个动作：" + s.do);
      }
      rec.ok = true;
    } catch (e) {
      rec.ms = now() - tStep;
      if (e.code === "STOP") throw e;
      rec.code = e.code || "NO_EFFECT"; rec.why = String(e.message || e).slice(0, 300);
      if (s.else && rec.code !== "INTERRUPTED" && rec.code !== "DECLINED") { rec.fallback = true; await steps(s.else, path + ".else"); rec.ok = true; return; }
      throw e;
    } finally { rec.ms = rec.ms || now() - tStep; if (env.onStep) { try { env.onStep(n, s, rec.ok ? "ok" : "fail", rec); } catch (e) {} } }
  }
  async function steps(list, path) {
    for (let i = 0; i < (list || []).length; i++) {
      const s = list[i], p = `${path}[${i}]`;
      if (s.if) { const ok = await holds(s.if); await steps(ok ? s.then : s.else || [], p + (ok ? ".then" : ".else")); continue; }
      if (s.repeat) { let k = 0; for (; k < (s.max || 10); k++) { if (s.until && (await holds(s.until))) break; await steps(s.repeat, p + ".repeat"); } if (s.until && !(await holds(s.until))) throw fail("TIMEOUT", `重复了 ${k} 次，还没「${E.cond(s.until)}」`); continue; }
      if (s.try) { let lastErr = null; for (let k = 0; k < s.try.length; k++) { try { await steps(s.try[k], `${p}.try[${k}]`); lastErr = null; break; } catch (e) { if (["INTERRUPTED", "DECLINED", "STOP", "NO_MODEL"].includes(e.code)) throw e; lastErr = e; } } if (lastErr) throw lastErr; continue; }
      if (s.par) { for (const l of s.par) { try { if (l.app) await step1({ do: "focus", app: l.app }, `${p}.par(${l.lane})`); await steps(l.steps, `${p}.par(${l.lane})`); } catch (e) { e.lane = l.lane; throw e; } } continue; }
      await step1(s, p);
    }
  }
  try { await steps(prog.steps, "steps"); out.ok = true; }
  catch (e) {
    if (e.code === "STOP") { out.ok = true; out.result = e.text; }
    else { const r = out.steps[out.steps.length - 1]; out.failed = { step: r ? r.i : 0, code: e.code || "NO_EFFECT", why: String(e.message || e).slice(0, 300), ...(e.lane ? { lane: e.lane } : {}) }; out.code = out.failed.code; }
  }
  out.ms = now() - t0;
  log(`字典程序：${out.ok ? "做完了" : "停在第 " + (out.failed && out.failed.step) + " 步（" + (out.failed && out.failed.code) + "）"}，${out.steps.length} 步，${out.ms} 毫秒`);
  return out;
}
module.exports = { run, DEF };
