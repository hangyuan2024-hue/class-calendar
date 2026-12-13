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

  // 做成了：trace = [{ lm: 页面的字, act: 规划里的一下（已经解析出点的是什么字）, appear: 做完冒出来的字 }]
  // 记下一串做法：o.replay=false 只当提示（复盘说步数会随内容变、或者没复盘过）；o.replace 换掉旧的（复盘说这次的更好）；o.same 照记忆做成的，给原来那条加一次
  function record(app, goal, trace, o2 = {}) {
    const { key, params } = goalKey(goal), A = appKey(app);
    const F = (db.flows[A] = db.flows[A] || {});
    if (o2.same) { if (F[key]) { F[key].ok++; F[key].fail = 0; F[key].last = Date.now(); save(); } return; }
    const steps = trace.filter((t) => t.act && t.act.do !== "wait").slice(0, 40).map((t) => {
      const a = { do: t.act.do };
      if (t.act.do === "click" || t.act.do === "type" || t.act.do === "scroll") { const tx = t.text || t.act.find; if (tx) a.find = slot(tx, params); else if (t.act.desc) a.desc = t.act.desc; if (t.at) a.at = t.at; if (t.act.double) a.double = true; if (t.act.button) a.button = t.act.button; }
      if (t.act.do === "type") a.text = slot(t.act.text, params);
      if (t.act.do === "keys") a.keys = t.act.keys;
      if (t.act.do === "scroll") { a.dir = t.act.dir; a.n = t.act.n; }
      if (t.act.do === "open") a.app = t.act.app;
      if (t.act.risky) a.risky = true;
      // 预期只记规划时写明、而且核对通过的（画面上顺带冒出来的字——轮换的热搜词、广告——不当预期）
      const exp = t.ok !== false && t.act.expect && t.act.expect.appear ? t.act.expect.appear : [];
      return { lm: (t.lm || []).slice(0, 30), a, appear: exp.slice(0, 4).map((x) => slot(x, params)) };
    });
    if (!steps.length) return;
    const replay = o2.replay !== false;
    const f = F[key];
    // 同一串：动作一样、打的字 / 按键一样、点的是同一个东西（字一样，或者窗口里同一个位置——输入框里轮换的提示字）
    const sameA = (x, y) => x.do === y.do && (x.text || "") === (y.text || "") && (x.keys || "") === (y.keys || "") && !!x.double === !!y.double && ((x.find || "") === (y.find || "") || (x.at && y.at && Math.abs(x.at.fx - y.at.fx) < 0.03 && Math.abs(x.at.fy - y.at.fy) < 0.03));
    if (f && f.steps.length === steps.length && f.steps.every((s, i) => sameA(s.a, steps[i].a))) { f.ok++; f.last = Date.now(); f.fail = 0; f.replay = f.replay !== false && replay; }
    else if (!f || o2.replace || f.ok <= 1 || f.fail > 0) F[key] = { steps, ok: 1, fail: 0, last: Date.now(), replay };
    const ks = Object.keys(F); if (ks.length > 80) { ks.sort((a, b) => F[a].last - F[b].last); for (const k of ks.slice(0, ks.length - 80)) delete F[k]; }
    save();
  }
  const peek = (app, goal) => (db.flows[appKey(app)] || {})[goalKey(goal).key] || null;
  function confirm(app, goal) { const f = peek(app, goal); if (f) { f.ok++; f.fail = 0; f.last = Date.now(); save(); } }
  function failed(app, goal) { const { key } = goalKey(goal), f = (db.flows[appKey(app)] || {})[key]; if (f) { f.fail++; if (f.fail >= 2 && f.fail >= f.ok) delete db.flows[appKey(app)][key]; save(); } }

  // 这个目标以前做成过吗：现在在哪一步（页面的字最像、要点的字在屏幕上）→ 从那一步起的动作（空位填好）
  function suggest(app, goal, S) {
    const { key, params } = goalKey(goal), f = (db.flows[appKey(app)] || {})[key];
    if (!f) return null;
    const lm = S ? S.landmarks : [];
    let at = -1, best = 0;
    const okAt = (i) => { const s = f.steps[i]; return jacc(s.lm, lm) >= 0.5 && visOf(s); };
    const visOf = (s) => !s.a.find || !S || S.els.some((e) => TXT.sim(fill(s.a.find, params), e.text) >= 0.85) || (s.a.at && S.win && S.els.some((e) => { const px = S.win.x + s.a.at.fx * S.win.w, py = S.win.y + s.a.at.fy * S.win.h; return px >= e.box.x - 6 && px <= e.box.x + e.box.w + 6 && py >= e.box.y - 6 && py <= e.box.y + e.box.h + 6; }));
    f.steps.forEach((s, i) => { const j = jacc(s.lm, lm); const vis = !s.a.find || !S || S.els.some((e) => TXT.sim(fill(s.a.find, params), e.text) >= 0.85) || (s.a.at && S.win && S.els.some((e) => { const px = S.win.x + s.a.at.fx * S.win.w, py = S.win.y + s.a.at.fy * S.win.h; return px >= e.box.x - 6 && px <= e.box.x + e.box.w + 6 && py >= e.box.y - 6 && py <= e.box.y + e.box.h + 6; })); if (vis && j > best + 0.001) { best = j; at = i; } });
    // 第一步就套得上（在起始页面上）：从头做——一件事一般从头开始，不从中间某步接（中间几步的页面可能长得很像）
    if (at > 0 && f.steps.length && okAt(0)) at = 0;
    if (at < 0 || best < 0.5) return null;
    const acts = f.steps.slice(at).map((s) => { const a = { ...s.a }; if (a.find) a.find = fill(a.find, params); if (a.text) a.text = fill(a.text, params); if (s.appear && s.appear.length) a.expect = { appear: s.appear.map((x) => fill(x, params)), gone: [] }; return a; });
    return { from: at, acts, ok: f.ok, fail: f.fail, trusted: f.replay !== false && f.ok >= (o.trustAfter || 2) && f.fail === 0, replay: f.replay !== false, text: acts.map((a, i) => `${i + 1}. ${a.do}${a.find ? "「" + a.find + "」" : a.desc ? "（" + a.desc + "）" : ""}${a.do === "type" ? " 输入「" + a.text + "」" : ""}${a.keys ? " " + a.keys : ""}`).join("；") };
  }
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
  const stats = () => ({ apps: Object.keys(db.flows).length, flows: Object.values(db.flows).reduce((n, F) => n + Object.keys(F).length, 0), edges: Object.values(db.edges).reduce((n, E) => n + E.length, 0) });
  return { record, peek, confirm, failed, suggest, edge, leadsTo, routes, flush, stats, goalKey };
}

module.exports = { create, goalKey, jacc };
