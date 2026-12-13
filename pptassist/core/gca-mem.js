// GCA v1.0 · 记忆（gca-mem）：做成过的事记成「工作流」（Agent Workflow Memory 的做法：把成功的一串动作抽成带空位的模板），
//   页面按「顶部 + 左侧的字」认（不按像素），页面之间点什么到哪记成状态图。
//   下次同一类目标：做成两次以上、最近没失败 → 直接照做（每一下照样核对，对不上马上交回云端）；只做成一次 → 当提示给云端看。
//   只存字（软件名、按钮上的字、动作），打的字换成 $1 这样的空位，不存截图。
"use strict";
const fs = require("fs");
const path = require("path");
const TXT = require("./sight-text");

const PARAM = /[「《“"]([^」》”"]{1,60})[」》”"]/g;
function goalKey(goal) { const params = []; const key = TXT.compact(String(goal || "")).replace(PARAM, (m, p) => { params.push(p); return "$" + params.length; }).replace(/\s+/g, ""); return { key, params }; }
const jacc = (a, b) => { if (!a.length && !b.length) return 1; const A = new Set(a), B = new Set(b); let n = 0; for (const x of A) if (B.has(x)) n++; return n / (A.size + B.size - n || 1); };
const fill = (s, params) => String(s).replace(/\$(\d)/g, (m, i) => (params[i - 1] != null ? params[i - 1] : m));
const slot = (s, params) => { const i = params.findIndex((p) => p && TXT.norm(p) === TXT.norm(s)); return i >= 0 ? "$" + (i + 1) : s; };

function create(o = {}) {
  const file = o.workdir ? path.join(o.workdir, "gca", "memory.json") : null;
  let db = { v: 1, flows: {}, edges: {} };
  if (file) { try { const j = JSON.parse(fs.readFileSync(file, "utf8")); if (j && j.v === 1) db = j; } catch (e) {} }
  let dirty = false, saveT = null;
  const save = () => { dirty = true; if (!file || saveT) return; saveT = setTimeout(flush, 300); if (saveT.unref) saveT.unref(); };
  function flush() { clearTimeout(saveT); saveT = null; if (!file || !dirty) return; try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(db)); dirty = false; } catch (e) {} }
  const appKey = (app) => TXT.norm(app || "") || "?";

  // 一件事记成一条「做法」：名字和空位由复盘的模型给（「放一首歌」，空位「歌名」），不靠书名号认参数；
  //   没有云端复盘时退回老办法：目标里引号 / 书名号括起来的当空位。
  //   { name, slots: [空位名], steps, ok, fail, replay, last, ex: [{ goal, values }]（做成过的原话和当时填的值，最多 6 条）}
  const nameKey = (n) => TXT.norm(n || "") || "?";
  const sameA = (x, y) => x.do === y.do && (x.text || "") === (y.text || "") && (x.keys || "") === (y.keys || "") && !!x.double === !!y.double && ((x.find || "") === (y.find || "") || (x.at && y.at && Math.abs(x.at.fx - y.at.fx) < 0.03 && Math.abs(x.at.fy - y.at.fy) < 0.03));
  const addEx = (f, goal, values) => { f.ex = (f.ex || []).filter((e) => e.goal !== goal); f.ex.unshift({ goal: String(goal).slice(0, 120), values: (values || []).map(String) }); f.ex = f.ex.slice(0, 6); };
  function record(app, goal, trace, o2 = {}) {
    const A = appKey(app), F = (db.flows[A] = db.flows[A] || {});
    if (o2.same) { const f = F[o2.key]; if (f) { f.ok++; f.fail = 0; f.last = Date.now(); addEx(f, goal, o2.values); save(); } return; }
    let name, slotNames, values;
    if (o2.name) { name = String(o2.name).slice(0, 40); const sl = (o2.slots || []).filter((x) => x && x.value != null && String(x.value).trim()); slotNames = sl.map((x, i) => String(x.name || "空位" + (i + 1)).slice(0, 12)); values = sl.map((x) => String(x.value)); }
    else { const g = goalKey(goal); name = g.key; values = g.params; slotNames = values.map((_, i) => "空位" + (i + 1)); }
    const steps = trace.filter((t) => t.act && t.act.do !== "wait").slice(0, 40).map((t) => {
      const a = { do: t.act.do };
      if (t.act.do === "click" || t.act.do === "type" || t.act.do === "scroll") { const tx = t.text || t.act.find; if (tx) a.find = slot(tx, values); else if (t.act.desc) a.desc = t.act.desc; if (t.at) a.at = t.at; if (t.act.double) a.double = true; if (t.act.button) a.button = t.act.button; }
      if (t.act.do === "type") a.text = slot(t.act.text, values);
      if (t.act.do === "keys") a.keys = t.act.keys;
      if (t.act.do === "scroll") { a.dir = t.act.dir; a.n = t.act.n; }
      if (t.act.do === "open") a.app = t.act.app;
      if (t.act.risky) a.risky = true;
      // 预期只记规划时写明、而且核对通过的（画面上顺带冒出来的字——轮换的热搜词、广告——不当预期）
      const exp = t.ok !== false && t.act.expect && t.act.expect.appear ? t.act.expect.appear : [];
      return { lm: (t.lm || []).slice(0, 30), a, appear: exp.slice(0, 4).map((x) => slot(x, values)) };
    });
    if (!steps.length) return;
    const key = nameKey(name), replay = o2.replay !== false, f = F[key];
    if (f && f.steps.length === steps.length && f.steps.every((x, i) => sameA(x.a, steps[i].a))) { f.ok++; f.last = Date.now(); f.fail = 0; f.replay = f.replay !== false && replay; addEx(f, goal, values); }
    else if (!f || o2.replace || f.ok <= 1 || f.fail > 0) { F[key] = { name, slots: slotNames, steps, ok: 1, fail: 0, last: Date.now(), replay, ex: [] }; addEx(F[key], goal, values); }
    const ks = Object.keys(F); if (ks.length > 80) { ks.sort((x, y) => F[x].last - F[y].last); for (const k of ks.slice(0, ks.length - 80)) delete F[k]; }
    save();
  }
  // 这句目标是哪条做法、空位填什么：
  //   use（规划认出来的：{ id: "M1" 或做法名, fill: { 空位名: 值 } }）→ 照它；
  //   原话一模一样做成过 → 用当时的值；原话只是引号 / 书名号里换了字 → 按位置填（确定的字面匹配，不是推测）
  function match(app, goal, use) {
    const F = db.flows[appKey(app)] || {};
    if (use) {
      const cat = catalog(app), hit = cat.find((c) => c.id === use.id || c.key === nameKey(use.id) || c.key === nameKey(use.name));
      if (!hit) return null;
      const f = F[hit.key], fl = use.fill || {};
      const values = (f.slots || []).map((n, i) => (fl[n] != null ? String(fl[n]) : fl["$" + (i + 1)] != null ? String(fl["$" + (i + 1)]) : Array.isArray(use.fill) ? String(use.fill[i] || "") : ""));
      if (values.some((v) => !v.trim())) return null;
      return { key: hit.key, values };
    }
    const g = goalKey(goal);
    for (const [key, f] of Object.entries(F)) {
      for (const e of f.ex || []) {
        if (e.goal === goal) return { key, values: e.values };
        const ge = goalKey(e.goal);
        if (ge.key === g.key && g.params.length === (f.slots || []).length && ge.params.length === g.params.length && ge.params.every((p, i) => TXT.norm(p) === TXT.norm(e.values[i] || ""))) return { key, values: g.params };
      }
    }
    return null;
  }
  function suggest(app, goal, S, use) {
    const m0 = match(app, goal, use); if (!m0) return null;
    const f = (db.flows[appKey(app)] || {})[m0.key]; if (!f) return null;
    const params = m0.values;
    const lm = S ? S.landmarks : [];
    const visOf = (s) => !s.a.find || !S || S.els.some((e) => TXT.sim(fill(s.a.find, params), e.text) >= 0.85) || (s.a.at && S.win && S.els.some((e) => { const px = S.win.x + s.a.at.fx * S.win.w, py = S.win.y + s.a.at.fy * S.win.h; return px >= e.box.x - 6 && px <= e.box.x + e.box.w + 6 && py >= e.box.y - 6 && py <= e.box.y + e.box.h + 6; }));
    const okAt = (i) => jacc(f.steps[i].lm, lm) >= 0.5 && visOf(f.steps[i]);
    let at = -1, best = 0;
    f.steps.forEach((s, i) => { const j = jacc(s.lm, lm); if (visOf(s) && j > best + 0.001) { best = j; at = i; } });
    // 第一步就套得上（在起始页面上）：从头做——一件事一般从头开始，不从中间某步接（中间几步的页面可能长得很像）
    if (at > 0 && f.steps.length && okAt(0)) at = 0;
    if (at < 0 || best < 0.5) return null;
    const acts = f.steps.slice(at).map((s) => { const a = { ...s.a }; if (a.find) a.find = fill(a.find, params); if (a.text) a.text = fill(a.text, params); if (s.appear && s.appear.length) a.expect = { appear: s.appear.map((x) => fill(x, params)), gone: [] }; return a; });
    return { key: m0.key, values: params, name: f.name, from: at, acts, ok: f.ok, fail: f.fail, trusted: f.replay !== false && f.ok >= (o.trustAfter || 2) && f.fail === 0, replay: f.replay !== false, text: acts.map((a) => `${a.do}${a.find ? "「" + a.find + "」" : a.desc ? "（" + a.desc + "）" : ""}${a.do === "type" ? " 输入「" + a.text + "」" : ""}${a.keys ? " " + a.keys : ""}`).map((x, i) => `${i + 1}. ${x}`).join("；") };
  }
  // 这个软件里记过的做法（给规划认：这句目标是不是其中一条）
  function catalog(app, max = 8) {
    const F = db.flows[appKey(app)] || {};
    return Object.entries(F).sort((x, y) => y[1].last - x[1].last).slice(0, max).map(([key, f], i) => ({ id: "M" + (i + 1), key, name: f.name || key, slots: f.slots || [], ok: f.ok, replay: f.replay !== false, example: f.ex && f.ex[0] ? f.ex[0].goal : "" }));
  }
  // 别的软件里做过的事（换到没用过的软件时给规划参考，不照做）
  const brief = (f) => f.steps.slice(0, 8).map((s) => (s.a.do === "click" ? (s.a.double ? "双击" : "点") + (s.a.find ? "「" + s.a.find + "」" : "图标") : s.a.do === "type" ? "打字" + (s.a.text && /^\$\d$/.test(s.a.text) ? "（" + s.a.text + "）" : "") : s.a.do === "keys" ? "按" + s.a.keys : s.a.do)).join(" → ");
  function others(app, max = 5) {
    const A = appKey(app), out = [];
    for (const [B, F] of Object.entries(db.flows)) { if (B === A) continue; for (const f of Object.values(F)) if (f.ok >= 1) out.push({ app: B, name: f.name, slots: f.slots || [], steps: brief(f), last: f.last }); }
    return out.sort((x, y) => y.last - x.last).slice(0, max);
  }
  const peekKey = (app, key) => (db.flows[appKey(app)] || {})[key] || null;
  // 照记忆做失败了：key 是用的那条做法
  function failed(app, key) { const F = db.flows[appKey(app)] || {}, f = F[key]; if (f) { f.fail++; if (f.fail >= 2 && f.fail >= f.ok) delete F[key]; save(); } }
  const peek = (app, goal) => { const m0 = match(app, goal); return m0 ? peekKey(app, m0.key) : null; };
  function confirm(app, key, goal, values) { const f = peekKey(app, key); if (f) { f.ok++; f.fail = 0; f.last = Date.now(); if (goal) addEx(f, goal, values); save(); } }
  // 状态图：在什么页面点了什么字，到了什么页面（只记字）
  function edge(app, fromLm, what, toLm) {
    const A = appKey(app), E = (db.edges[A] = db.edges[A] || []);
    const k = TXT.norm(what || ""); if (!k) return;
    const hit = E.find((e) => e.what === k && jacc(e.from, fromLm) >= 0.7);
    if (hit) { hit.n++; hit.to = toLm.slice(0, 20); } else { E.push({ from: fromLm.slice(0, 20), what: k, to: toLm.slice(0, 20), n: 1 }); if (E.length > 300) E.splice(0, E.length - 300); }
    save();
  }
  function leadsTo(app, lm, what) { const E = db.edges[appKey(app)] || [], k = TXT.norm(what || ""); const hit = E.find((e) => e.what === k && jacc(e.from, lm) >= 0.7); return hit ? hit.to : null; }
  // 在这一页点过什么、到了哪（给规划参考：找不到入口时先走过去）
  function routes(app, lm, max = 6) {
    const E = db.edges[appKey(app)] || [];
    return E.filter((e) => jacc(e.from, lm) >= 0.7 && e.to && e.to.length).sort((a, b) => b.n - a.n).slice(0, max).map((e) => ({ what: e.what, to: e.to.filter((t) => !lm.includes(t)).slice(0, 4), n: e.n })).filter((r) => r.to.length);
  }
  // 悬停过哪里、冒出了什么（这个软件里「要悬停才出现的按钮」）
  function hover(app, where, appear) {
    const A = appKey(app), H = (db.hovers = db.hovers || {})[A] = (db.hovers[A] || []);
    const w = String(where || "").slice(0, 16), ap = (appear || []).filter(Boolean).slice(0, 8);
    if (!w || !ap.length) return;
    const hit = H.find((h) => h.where === w);
    if (hit) { hit.appear = [...new Set([...ap, ...hit.appear])].slice(0, 8); hit.n++; } else { H.push({ where: w, appear: ap, n: 1 }); if (H.length > 20) H.shift(); }
    save();
  }
  const hovers = (app) => ((db.hovers || {})[appKey(app)] || []).slice().sort((a, b) => b.n - a.n).slice(0, 3);
  const stats = () => ({ apps: Object.keys(db.flows).length, flows: Object.values(db.flows).reduce((n, F) => n + Object.keys(F).length, 0), edges: Object.values(db.edges).reduce((n, E) => n + E.length, 0) });
  return { record, peek, peekKey, confirm, failed, suggest, match, catalog, others, hover, hovers, edge, leadsTo, routes, flush, stats, goalKey };
}

module.exports = { create, goalKey, jacc };
