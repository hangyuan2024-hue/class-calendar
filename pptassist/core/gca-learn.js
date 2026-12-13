// GCA v1.0 · 学习闭环（gca-learn）：影子模式 + 数据引擎 + 参数沙盒。
//   影子模式（特斯拉 FSD 的做法）：云端规划在开车，本机 2B 在旁边看同一份清单 + 截图，自己说「下一下我会怎么做」，不动手；
//     两边比一比，按软件记一致率。一个软件最近 30 次一致率 ≥ 85% 才「转正」：这个软件里先让 2B 出手，核对不过再请云端。
//   数据引擎：每一下记成一行 JSON（清单文字、云端的动作 = 老师、2B 的动作 = 学生、核对结果）；两边不一致、云端那下核对通过的，
//     另外记成 DPO 偏好对（chosen = 云端、rejected = 2B），以后微调 2B 用。只存文字，打的字只记几个字（练兵采集开着才存原字）。
//   参数沙盒：能自己调的只有白名单里的几个数，每个有上下限；每改一次留快照，改了以后成功率掉下去就自动退回上一版。
"use strict";
const fs = require("fs");
const path = require("path");
const PLAN = require("./gca-plan");
const SEE = require("./gca-see");
const TXT = require("./sight-text");
const RASTER = require("./raster");

// ---------- 影子模式 ----------
const SHADOW_PROMPT = (r) => `图是电脑软件窗口的截图；下面是同一个画面认出来的清单，[编号] 是每个东西的号。
【目标】${r.goal}
${r.history && r.history.length ? "【最近做了】" + r.history.slice(-3).map((h) => h.said + "→" + h.effect).join("；") + "\n" : ""}【清单】
${String(r.screen).slice(0, 2400)}
只回下一下要做的动作，一行 JSON：{"do":"click","id":编号} / {"do":"type","text":"字"} / {"do":"keys","keys":"enter"} / {"do":"scroll","dir":"down"} / {"do":"done"}`;

function sameAct(a, b, S) {
  if (!a || !b) return false;
  if (a.do !== b.do) return false;
  if (a.do === "type") return TXT.norm(a.text) === TXT.norm(b.text);
  if (a.do === "keys") return TXT.norm(a.keys) === TXT.norm(b.keys);
  if (a.do === "scroll") return a.dir === b.dir;
  if (a.do === "click") {
    const elOf = (x) => (x.id != null ? S.byId.get(x.id) : x.find ? SEE.findText(S, { text: x.find, near: x.near, nth: x.nth })[0] : null);
    const ea = elOf(a), eb = elOf(b);
    return !!(ea && eb && (ea === eb || (ea.list && ea.list === eb.list && ea.row === eb.row)));
  }
  return true;
}

function create(o = {}) {
  const dir = o.workdir ? path.join(o.workdir, "gca") : null;
  const sfile = dir ? path.join(dir, "shadow.json") : null, pfile = dir ? path.join(dir, "profile.json") : null;
  const read = (f, d) => { if (!f) return d; try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return d; } };
  const write = (f, v) => { if (!f) return; try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v)); } catch (e) {} };
  const shadow = read(sfile, { apps: {} });
  const now = o.now || Date.now;
  const encode = (im) => { try { const u = o.encode ? o.encode(im) : null; if (u) return u; } catch (e) {} return RASTER.toDataUrl(im); };
  const appKey = (a) => TXT.norm(a || "") || "?";
  const WIN = 30;

  // 2B 说它会怎么做（不动手）
  async function propose(r, S, img, po = {}) {
    const V = po.bg && o.vlmBg ? o.vlmBg : o.vlm;
    if (!V) return null;
    try {
      let imgs = [];
      if (img && S) { const W = S.win, x = Math.max(0, Math.round(W.x)), y = Math.max(0, Math.round(W.y)), w = Math.min(img.w - x, Math.round(W.w)), h = Math.min(img.h - y, Math.round(W.h)); if (w > 8 && h > 8) { const c = RASTER.crop(img, x, y, w, h), k = Math.min(1, 1024 / Math.max(w, h)); imgs = [encode(k < 1 ? RASTER.scale(c, Math.round(w * k), Math.round(h * k)) : c)]; } }
      const t0 = now(), text = await V(imgs, SHADOW_PROMPT(r), { temperature: 0, maxTokens: 48, gui: true, shadow: true });
      const j = PLAN.firstJson(text); if (!j) return { raw: String(text).slice(0, 80), ms: now() - t0 };
      if (String(j.do || j.action || "").toLowerCase() === "done") return { act: { do: "done" }, ms: now() - t0 };
      return { act: PLAN.normAction(j), ms: now() - t0 };
    } catch (e) { return null; }
  }
  function judge(app, teacher, student, S) {
    const A = (shadow.apps[appKey(app)] = shadow.apps[appKey(app)] || { n: 0, agree: 0, recent: [] });
    const ok = sameAct(teacher, student, S);
    A.n++; if (ok) A.agree++; A.recent.push(ok ? 1 : 0); if (A.recent.length > WIN) A.recent.shift();
    write(sfile, shadow);
    return ok;
  }
  function rate(app) { const A = shadow.apps[appKey(app)]; if (!A || !A.recent.length) return { n: 0, rate: 0 }; return { n: A.recent.length, rate: A.recent.reduce((s, x) => s + x, 0) / A.recent.length, total: A.n }; }
  const promoted = (app) => { const r = rate(app); return r.n >= WIN && r.rate >= (o.promoteAt || 0.85); };
  // 转正以后 2B 自己开错了（核对不过）：记一笔，一致率掉下去自然就降回影子
  function demote(app) { const A = shadow.apps[appKey(app)]; if (A) { A.recent.push(0); if (A.recent.length > WIN) A.recent.shift(); write(sfile, shadow); } }

  // ---------- 数据引擎 ----------
  const mask = (a) => (a && a.do === "type" && !(o.capture && o.capture()) ? { ...a, text: `<${[...String(a.text)].length}字>` } : a);
  function log(rec) {
    if (!dir || o.collect === false) return;
    const d = new Date(now()), day = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
    const line = { t: now(), ...rec, ...(rec.teacher ? { teacher: mask(rec.teacher) } : {}), ...(rec.student ? { student: mask(rec.student) } : {}), ...(rec.chosen ? { chosen: mask(rec.chosen) } : {}), ...(rec.rejected ? { rejected: mask(rec.rejected) } : {}) };
    try { fs.mkdirSync(path.join(dir, "data"), { recursive: true }); fs.appendFileSync(path.join(dir, "data", day + ".jsonl"), JSON.stringify(line) + "\n"); } catch (e) {}
  }

  // ---------- 参数沙盒 ----------
  const SPEC = { settleMax: [800, 6000, 2500], settleQuiet: [120, 1000, 300], chunk: [1, 5, 4], replans: [3, 30, 14], steps: [5, 80, 40], ocrScale: [1, 2, 1.5], zoom: [0, 1, 1], shadow: [0, 1, 1], icons: [0, 1, 1], iconAsk: [0, 30, 12], stream: [0, 1, 1], budget: [2000, 12000, 5000] };
  const defaults = () => Object.fromEntries(Object.entries(SPEC).map(([k, v]) => [k, v[2]]));
  const prof = read(pfile, null) || { v: 1, cur: defaults(), hist: [], outcomes: [] };
  for (const k of Object.keys(SPEC)) if (typeof prof.cur[k] !== "number") prof.cur[k] = SPEC[k][2];
  function set(k, v, why) {
    if (!SPEC[k]) return { ok: false, why: `「${k}」不在能调的白名单里` };
    const [lo, hi] = SPEC[k], x = Math.max(lo, Math.min(hi, Number(v)));
    if (!Number.isFinite(x)) return { ok: false, why: "不是数" };
    prof.hist.push({ t: now(), prev: { ...prof.cur }, why: String(why || "").slice(0, 80), base: prof.outcomes.slice(-10) });
    if (prof.hist.length > 20) prof.hist.shift();
    prof.cur[k] = x; prof.outcomes = []; write(pfile, prof);
    return { ok: true, k, v: x };
  }
  function rollback(why) { const h = prof.hist.pop(); if (!h) return false; prof.cur = h.prev; prof.outcomes = h.base || []; prof.rolled = { t: now(), why }; write(pfile, prof); return true; }
  // 每件事做完记一笔：改了参数以后 8 件里成功率比改之前低 25% 以上 → 退回
  function outcome(ok) {
    prof.outcomes.push(ok ? 1 : 0); if (prof.outcomes.length > 40) prof.outcomes.shift();
    const h = prof.hist[prof.hist.length - 1];
    if (h && h.base && h.base.length >= 5 && prof.outcomes.length >= 8) { const r = (a) => a.reduce((s, x) => s + x, 0) / a.length; if (r(prof.outcomes.slice(-8)) < r(h.base) - 0.25) { rollback("改了以后成功率掉了"); return { rolled: true }; } }
    write(pfile, prof); return {};
  }
  return { propose, judge, rate, promoted, demote, log, params: () => ({ ...prof.cur }), set, rollback, outcome, sameAct, profile: () => JSON.parse(JSON.stringify(prof)) };
}

module.exports = { create, sameAct, SHADOW_PROMPT };
