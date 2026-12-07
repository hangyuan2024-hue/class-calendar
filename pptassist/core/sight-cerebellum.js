// 慧眼 · 小脑：大模型（大脑）一次说清楚要做的几步，小脑在本机一步一步做完、每步自己核对，做完才回报一次
//   以前：大模型想一步 → 调一个工具 → 等结果 → 再想下一步……一件「在酷狗里搜一首歌放出来」要来回七八轮，
//         每轮都要大模型重新读一遍前面所有的话，本机 4B 模型一轮就要好几秒到十几秒
//   现在：大模型写一个小计划（几步、每步要看到什么），小脑照着做：
//     · 找东西用慧眼（本机认字 + 框 + 端口，拿不准才看一小块图），点完等画面稳了再走下一步（不是固定等）
//     · 每步可以写「做完应该看到什么」（出现某段字 / 某段字消失 / 画面有变化），没看到就停下，把卡在哪一步、屏幕现在什么样回报给大模型
//     · 计划里的 {歌名} 这种空，用 vars 填——同一个计划换首歌还能用（见 sight-skills.js：做成过的计划存成「技能」）
//   计划可以是 JSON 数组，也可以一行一步写中文：
//     打开 酷狗音乐
//     点击 搜索框
//     输入 "{歌名}" 回车
//     等待 出现 "{歌名}"
//     双击 第一首歌
"use strict";

// 动作：中文、英文，和「大脑」用的短写（core/brain.js：o f c dc rc dr t k s w ?；前面可加 ctrl / shift / alt）
const ACTS = {
  open: /^(打开|启动|运行|open|launch|o)$/i, focus: /^(切换到|切换|切到|focus|switch|f)$/i,
  click: /^(点击|点|单击|click|tap|c)$/i, double: /^(双击|double|dblclick|dc)$/i, right: /^(右键|右击|右键点击|rightclick|right|rc)$/i,
  drag: /^(拖|拖动|拖到|drag|dr)$/i,
  type: /^(输入|打字|填写|填|type|input|t)$/i, keys: /^(按键|按|快捷键|keys|key|press|k)$/i, scroll: /^(滚动|滚|scroll|s)$/i,
  wait: /^(等待|等|wait|w)$/i, check: /^(确认|检查|核对|check|assert|\?)$/i,
};
// 写在动作前面的修饰键：ctrl c #12（按住 Ctrl 点：多选）、shift c #20（连选）、ctrl dr …（复制着拖）
const MODS = /^(ctrl|control|shift|alt)(\+(ctrl|control|shift|alt))*$/i;
// 拖到哪：另一个东西（#30、"文字"、S1），或者按截图的像素挪：+200,0 / -40,+80
const BY = /^([+-]\d+)\s*,\s*([+-]?\d+)$/;
// 目标后面带 @0.7 / @0.7,0.2：这个东西里从左往右 70%（从上往下 20%）的地方（进度条、滑块、一长条里的某一处）
const AT = /^(.*?)@(0?\.\d+|[01](?:\.0+)?)(?:\s*,\s*(0?\.\d+|[01](?:\.0+)?))?$/;
function splitAt(t) { const m = String(t || "").match(AT); return m ? { t: m[1].trim(), fx: +m[2], fy: m[3] != null ? +m[3] : null } : { t: String(t || ""), fx: null, fy: null }; }
function pointOf(r, sp) { if (sp.fx == null || !r.box) return { x: r.x, y: r.y }; return { x: r.box.x + r.box.w * sp.fx, y: r.box.y + r.box.h * (sp.fy == null ? 0.5 : sp.fy) }; }
// 「+"字"」= 出现、「-"字"」= 消失（短写）；后面可跟「 5s」等几秒
const APPEAR = /^([+-])\s*(.+?)(?:\s+(\d+(?:\.\d+)?)\s*s)?$/i;
const unq = (s) => String(s || "").trim().replace(/^["“「『]|["”」』]$/g, "");

// 一行中文 → 一步
function parseLine(line) {
  let s = String(line || "").trim().replace(/^\d+[.、)）]\s*/, "");
  if (!s || /^\/\//.test(s) || /^#(?!\d)/.test(s)) return null;   // 「#12」开头是编号（点它），别的 # 开头是注释
  // 「… => +"设置"」：这一步做完应该看到 / 不再看到什么
  let expect = null;
  const ex = s.match(/^(.*?)\s*=>\s*([+-].+)$/);
  if (ex) { s = ex[1]; const m2 = ex[2].trim().match(APPEAR); if (m2) expect = { [m2[1] === "+" ? "expectAppear" : "expectGone"]: unq(m2[2]), ...(m2[3] ? { timeout: +m2[3] } : {}) }; }
  const st0 = parseLine0(s);
  return st0 && expect ? { ...st0, ...expect } : st0;
}
function parseLine0(s) {
  let m = s.match(/^(\S+)\s*(.*)$/); if (!m) return null;
  let mods = null;
  if (MODS.test(m[1]) && m[2]) { mods = m[1].toLowerCase().replace(/control/g, "ctrl").split("+"); m = m[2].trim().match(/^(\S+)\s*(.*)$/); if (!m) return null; }
  const st0 = parseLine1(m[1], m[2].trim(), m[0]);
  return st0 && mods && (st0.act === "click" || st0.act === "drag") ? { ...st0, mods } : st0;
}
function parseLine1(head, rest, s) {
  const act = Object.keys(ACTS).find((k) => ACTS[k].test(head));
  if (!act) return { act: "click", target: unq(s) };   // 没写动作：当成点它
  const step = { act: act === "double" ? "click" : act === "right" ? "click" : act };
  if (act === "double") step.double = true;
  if (act === "right") step.button = "right";
  if (act === "type") {
    let r = rest;
    if (/\s*(回车|enter|⏎)\s*$/i.test(r)) { step.enter = true; r = r.replace(/\s*(回车|enter|⏎)\s*$/i, ""); }
    const into = r.match(/^(.*?)\s*(?:到|进|在|into|in)\s*(.+)$/);
    const quoted = r.match(/^["“「『](.*?)["”」』]\s*(?:(?:到|进|在|into|in)\s*(.+))?$/);
    if (quoted) { step.text = quoted[1]; if (quoted[2]) step.into = unq(quoted[2]); }
    else if (into && into[1]) { step.text = unq(into[1]); step.into = unq(into[2]); }
    else step.text = unq(r);
  } else if (act === "drag") {
    const t = rest.match(/^(.+?)\s*(?:>|→|到)\s*(.+)$/);
    if (!t) step.target = unq(rest);
    else { step.target = unq(t[1]); const by = t[2].trim().match(BY); if (by) step.by = { dx: +by[1], dy: +by[2] }; else step.to = unq(t[2]); }
  } else if (act === "keys") {
    const t = rest.match(/^(.+?)\s*(\d+)\s*(?:次|x)$/i); step.keys = t ? t[1].trim() : rest; if (t) step.times = +t[2];
  } else if (act === "scroll") {
    const t = rest.match(/^(上|下|up|down)?\s*(\d+)?\s*(?:格)?\s*(?:(?:在|at)\s*(.+))?$/i) || [];
    step.dir = /上|up/i.test(t[1] || "") ? "up" : "down"; step.amount = t[2] ? +t[2] : 5; if (t[3]) step.at = unq(t[3]);
  } else if (act === "wait" || act === "check") {
    const sec = rest.match(/^(\d+(?:\.\d+)?)\s*(秒|s)$/i);
    if (sec) { step.act = "wait"; step.seconds = +sec[1]; }
    else if (APPEAR.test(rest)) { const m2 = rest.match(APPEAR); step[m2[1] === "+" ? "appear" : "gone"] = unq(m2[2]); if (m2[3]) step.timeout = +m2[3]; }
    else {
      const t = rest.match(/^(出现|有|显示|消失|没有|不见)\s*(.+?)(?:\s+(\d+(?:\.\d+)?)\s*(秒|s))?$/i);
      if (t) { step[/消失|没有|不见/.test(t[1]) ? "gone" : "appear"] = unq(t[2]); if (t[3]) step.timeout = +t[3]; }
      else step.appear = unq(rest);
    }
  } else step.target = unq(rest);
  return step;
}
// 一段计划切成一行一行：换行，或者引号外面的 ；/ ;
function lines(s) { return String(s || "").split(/\r?\n|[；;](?=(?:[^"“”]*["“”][^"“”]*["“”])*[^"“”]*$)/).map((x) => x.trim()).filter(Boolean); }
// 计划 → 步骤数组（JSON 数组 / 一行一步的中文 / 混着）
function parse(plan) {
  if (Array.isArray(plan)) return plan.map((x) => (typeof x === "string" ? parseLine(x) : normStep(x))).filter(Boolean);
  if (typeof plan === "string") {
    const s = plan.trim();
    if (/^\[/.test(s)) { try { return parse(JSON.parse(s)); } catch (e) {} }
    return lines(s).map(parseLine).filter(Boolean);
  }
  return [];
}
function normStep(x) {
  if (!x || typeof x !== "object") return null;
  const a = String(x.act || x.action || x.do || "").toLowerCase();
  const act = { double_click: "click", dblclick: "click", doubleclick: "click", right_click: "click", press: "keys", key: "keys", hotkey: "keys", input: "type", launch: "open", switch: "focus", assert: "check" }[a] || a;
  if (!["open", "focus", "click", "drag", "type", "keys", "scroll", "wait", "check"].includes(act)) return null;
  const st = { ...x, act };
  if (/double/.test(a)) st.double = true; if (/right/.test(a)) st.button = "right";
  if (st.expect && typeof st.expect === "string") { const t = parseLine("等待 " + st.expect); if (t) { if (t.appear) st.expectAppear = t.appear; if (t.gone) st.expectGone = t.gone; } }
  else if (st.expect && typeof st.expect === "object") { if (st.expect.appear) st.expectAppear = st.expect.appear; if (st.expect.gone || st.expect.disappear) st.expectGone = st.expect.gone || st.expect.disappear; }
  return st;
}
// {歌名} → vars.歌名
function fill(s, vars) { return typeof s === "string" ? s.replace(/\{([^{}]{1,20})\}/g, (m0, k) => (vars && vars[k] != null ? String(vars[k]) : m0)) : s; }
const holes = (s) => (typeof s === "string" ? [...s.matchAll(/\{([^{}]{1,20})\}/g)].map((m) => m[1]) : []);

// env：{ find(target, hint)→{found,x,y,why,el,sure}, click(x,y,{double,button})→{changed}, type(text), keys(combo), scroll(dir,n,x,y), open(t), focus(t),
//        settle(o)→{stable,changed}, has(text)→bool, see()→text, stopped()→bool, sleep(ms), now() }
async function run(plan, env, o = {}) {
  const steps = parse(plan), vars = o.vars || {}, now = env.now || (() => Date.now()), sleep = env.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const out = { ok: false, done: 0, total: steps.length, steps: [], ms: 0, trace: [] };
  const t0 = now();
  if (!steps.length) { out.error = "计划是空的（或者一步都没看懂）"; return out; }
  const missing = [...new Set(steps.flatMap((s) => [s.target, s.text, s.into, s.appear, s.gone, s.at, s.expectAppear, s.expectGone].flatMap(holes)))].filter((k) => vars[k] == null);
  if (missing.length) { out.error = "计划里的空没填：" + missing.map((k) => "{" + k + "}").join("、") + "（写在 vars 里）"; return out; }
  const waitFor = async (text, gone, ms) => {
    const end = now() + ms;
    while (true) {
      const hit = await env.has(text);
      if (gone ? !hit : hit) return true;
      if (now() >= end || (env.stopped && env.stopped())) return false;
      await sleep(Math.min(400, Math.max(120, ms / 20)));
    }
  };
  // 找目标：找不到等一下再找一次（界面可能还没出来）；拿不准不动手
  const findIt = async (target, hint, risky) => {
    let r = await env.find(target, hint);
    if (!r.found) { await env.settle({ max: 1500 }); r = await env.find(target, hint); }
    if (!r.found) throw new Error(`没找到「${target}」：${r.why || r.note || ""}`);
    if (r.sure === false && !risky) throw new Error(`找到一个像「${target}」的，但拿不准，没动它（${r.why || ""}）`);
    return r;
  };
  for (let i = 0; i < steps.length; i++) {
    if (env.stopped && env.stopped()) { out.error = "老师点了停下"; break; }
    const st = Object.fromEntries(Object.entries(steps[i]).map(([k, v]) => [k, fill(v, vars)]));
    if (env.onStep) { try { env.onStep(i); } catch (e) {} }   // 意图层上的计划一览：走到第几步
    const t1 = now(), rec = { i: i + 1, act: st.act, what: st.target || st.text || st.keys || st.appear || st.gone || "", ok: false };
    try {
      if (st.act === "open") { await env.open(st.target); await env.settle({ max: 6000, quiet: 500 }); rec.ok = true; }
      else if (st.act === "focus") { await env.focus(st.target); await env.settle({ max: 1500 }); rec.ok = true; }
      else if (st.act === "type" && st.into && env.typeInto) { await env.typeInto(st.text, st.into, !!st.enter); rec.ok = true; }   // 往哪打字：交给最会打字的那一个（找框、关输入法、核对字进去了）
      else if (st.act === "click" || (st.act === "type" && st.into)) {
        const target = st.act === "click" ? st.target : st.into, sp = splitAt(target);
        const hint = (o.hints || [])[i] ? Object.fromEntries(Object.entries(o.hints[i]).map(([k, v]) => [k, fill(v, vars)])) : null;
        const r = await findIt(sp.t, hint, st.risky);
        const p = pointOf(r, sp);
        const c = await env.click(p.x, p.y, { double: !!st.double, button: st.button, target, mods: st.mods });
        rec.at = { x: Math.round(p.x * 1000), y: Math.round(p.y * 1000) }; rec.how = r.how;
        out.trace[i] = { target, el: r.el ? { label: r.el.label || "", kind: r.el.kind } : null, x: p.x, y: p.y, rel: r.rel || null };
        if (c && c.note) rec.why = c.note;
        if (c && c.changed === false && st.act === "click" && !st.expectAppear && !st.expectGone && !st.nochange) throw new Error(`点了「${target}」，但画面一点没变：${c.why || "多半没点中，或者软件不认模拟点击"}`);
        if (st.act === "type") { await sleep(120); await env.type(st.text); if (st.enter) { await sleep(80); await env.keys("enter"); } await env.settle({ max: 2500 }); }
        rec.ok = true;
      } else if (st.act === "drag") {
        if (!env.drag) throw new Error("这台电脑上还不会拖");
        if (!st.to && !st.by) throw new Error(`拖「${st.target}」到哪？写成 dr ${st.target} > #编号 或 dr ${st.target} > +200,0`);
        const a = splitAt(st.target), r0 = await findIt(a.t, null, st.risky), p0 = pointOf(r0, a);
        let to = st.by || null;
        if (!to) { const b = splitAt(st.to), r1 = await findIt(b.t, null, st.risky); to = pointOf(r1, b); }
        const c = await env.drag(p0.x, p0.y, to, { target: st.target, to: st.to || "", mods: st.mods });
        rec.at = { x: Math.round(p0.x * 1000), y: Math.round(p0.y * 1000) };
        if (c && c.note) rec.why = c.note;
        if (c && c.changed === false && !st.expectAppear && !st.expectGone) throw new Error(`拖「${st.target}」：${c.why || "画面一点没变"}`);
        rec.ok = true;
      } else if (st.act === "type") { await env.type(st.text); if (st.enter) { await sleep(80); await env.keys("enter"); } await env.settle({ max: 2500 }); rec.ok = true; }
      else if (st.act === "keys") { for (let k = 0; k < Math.max(1, Math.min(20, st.times || 1)); k++) { await env.keys(st.keys); await sleep(90); } await env.settle({ max: 2000 }); rec.ok = true; }
      else if (st.act === "scroll") {
        let x = 0.5, y = 0.5;
        if (st.at) { const r = await env.find(st.at); if (r.found) { x = r.x; y = r.y; } }
        await env.scroll(st.dir || "down", st.amount || 5, x, y); await env.settle({ max: 1500 }); rec.ok = true;
      } else if (st.act === "wait") {
        if (st.seconds) { await sleep(Math.min(30, st.seconds) * 1000); rec.ok = true; }
        else { const ok = await waitFor(st.appear || st.gone, !!st.gone, (st.timeout || 8) * 1000); if (!ok) throw new Error(st.gone ? `等了 ${st.timeout || 8} 秒「${st.gone}」还在` : `等了 ${st.timeout || 8} 秒没看到「${st.appear}」`); rec.ok = true; }
      } else if (st.act === "check") {
        const ok = await waitFor(st.appear || st.gone || st.target, !!st.gone, (st.timeout || 2) * 1000);
        if (!ok) throw new Error(st.gone ? `「${st.gone}」还在` : `屏幕上没有「${st.appear || st.target}」`); rec.ok = true;
      }
      // 这一步做完应该看到的
      if (st.expectAppear && !(await waitFor(st.expectAppear, false, (st.timeout || 6) * 1000))) throw new Error(`做完以后没看到「${st.expectAppear}」`);
      if (st.expectGone && !(await waitFor(st.expectGone, true, (st.timeout || 6) * 1000))) throw new Error(`做完以后「${st.expectGone}」还在`);
    } catch (e) {
      rec.ok = false; rec.why = String(e.message || e).slice(0, 200); rec.ms = now() - t1; out.steps.push(rec);
      if (e.halt) out.halt = true;
      if (e.code === "INTERRUPTED" || e.code === "CANCELLED") out.interrupted = e.code;   // 老师接手了：交给 core/pc.js 看老师做什么
      out.failed = { step: i + 1, act: st.act, why: rec.why };
      break;
    }
    rec.ms = now() - t1; out.steps.push(rec); out.done = i + 1;
  }
  out.ok = out.done === steps.length && !out.failed && !out.error;
  out.ms = now() - t0;
  if (!out.ok && !out.interrupted && env.see) { try { out.screen = await env.see(); } catch (e) {} }
  return out;
}

module.exports = { parse, parseLine, lines, run, fill, holes };
