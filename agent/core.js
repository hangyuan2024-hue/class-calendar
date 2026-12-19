// 捞小智 · 网站能力表：网站的每个功能登记成一个「能力」，谁来用都走这一个口子
//   · 谁能用：网页里的捞小智（听话直接做 / 云端大模型）、浏览器自带的 AI（WebMCP）、连进来的外部 AI（net.js 的遥控）
//   · 以后换更强的模型：能力表不用动，只换服务器上的模型设置
//   登记一个能力：LaoAgent.tool({ name, title, desc, args, need, risk, run })
//     risk：read 只看；write 改自己的东西（直接做，能撤销）；send 发给别人 / 对外生效；danger 删除、退出这类。后两种每次都要本人在页面上点「可以」
//     risk 也可以是函数 (args) => 上面四种之一；preview(args) 写给人看的确认内容；run 返回 { text, undo }，text 是给模型看的结果
//   这个文件不碰页面，能在 node 里测
(function (root, factory) { const a = factory(root); if (typeof module === "object" && module.exports) module.exports = a; else root.LaoAgent = a; })(typeof window !== "undefined" ? window : globalThis, function (root) {
  "use strict";
  const RISK = ["read", "write", "send", "danger"], MAX_STEP = 16, KEEP = 24, LONG = 4500;
  const tools = new Map(), subs = [], undos = [], log = [];
  const clip = (s, n) => { s = String(s == null ? "" : s); return s.length > n ? s.slice(0, n) + `…（后面还有 ${s.length - n} 字）` : s; };
  const emit = (e, x) => { for (const f of subs) try { f(e, x || {}); } catch (er) { if (root.console) console.error(er); } };
  const A = {
    version: 1, local: null, brain: null, store: null, where: () => ({}), confirm: null,   // 由页面填：local 听话直接做，brain 大模型，confirm 问本人
    on: (f) => { subs.push(f); return () => subs.splice(subs.indexOf(f), 1); }, emit,
    tool(d) { if (!/^[a-z][a-z0-9_]{1,50}$/.test(d.name) || typeof d.run !== "function" || !d.desc) throw new Error("能力登记得不对：" + d.name); tools.set(d.name, { title: d.name, args: {}, need: [], risk: "read", ...d }); emit("tools"); return A; },
    remove(n) { tools.delete(n); emit("tools"); },
    get: (n) => tools.get(n),
    // 现在能用的（ok() 返回文字 = 用不了的原因）
    list() { return [...tools.values()].filter((t) => { if (!t.ok) return true; try { return t.ok() === true; } catch (e) { return false; } }); },
    schema(t) { const p = {}; for (const [k, v] of Object.entries(t.args)) p[k] = typeof v === "string" ? { type: "string", description: v } : v; return { type: "object", properties: p, required: t.need, additionalProperties: false }; },
    forModel: () => A.list().map((t) => ({ type: "function", function: { name: t.name, description: t.desc, parameters: A.schema(t) } })),
    // 给外面的 AI（MCP 的样子）
    forMcp: () => A.list().map((t) => { const r = typeof t.risk === "function" ? "send" : t.risk; return { name: t.name, title: t.title, description: t.desc + (r === "send" || r === "danger" ? "（要本人在网页上点同意）" : ""), inputSchema: A.schema(t), annotations: { title: t.title, readOnlyHint: r === "read", destructiveHint: r === "danger", untrustedContentHint: !!t.outside } }; }),
    log, undos, running: false, msgs: [],
  };
  function check(t, args) {
    args = args && typeof args === "object" && !Array.isArray(args) ? args : {}; const out = {}, s = A.schema(t).properties;
    for (const [k, v] of Object.entries(args)) {
      const d = s[k]; if (!d) continue; if (v == null || v === "") continue; let x = v;
      if (d.type === "string" && typeof x !== "string") x = typeof x === "object" ? JSON.stringify(x) : String(x);
      if ((d.type === "integer" || d.type === "number") && typeof x !== "number") { x = Number(x); if (!isFinite(x)) throw new Error(`${k} 要写数字`); }
      if (d.type === "boolean" && typeof x !== "boolean") x = x === "true" || x === 1;
      if (d.type === "array" && !Array.isArray(x)) { try { x = JSON.parse(x); } catch (e) {} if (!Array.isArray(x)) x = [x]; }
      if (d.enum && !d.enum.includes(x)) throw new Error(`${k} 只能是：${d.enum.join(" / ")}`);
      if (typeof x === "string") x = x.slice(0, d.maxLength || 5000);
      out[k] = x;
    }
    const miss = t.need.filter((k) => out[k] == null); if (miss.length) throw new Error("还缺：" + miss.join("、")); return out;
  }
  // 用一个能力。by：谁在用（""=捞小智自己；外部 AI 传 { name, scope }）。只有这一条路，规矩都写在这里
  A.call = async function (name, raw, by) {
    const t = tools.get(name), me = by && by.name ? by.name : ""; if (!t) return { ok: false, text: `没有「${name}」这个能力。现在能用的：${A.list().map((x) => x.name).join("、")}` };
    const rec = { id: Math.random().toString(36).slice(2, 9), at: Date.now(), name, title: t.title, by: me, state: "run", note: "" };
    const done = (ok, text, state) => { rec.state = state || (ok ? "ok" : "bad"); rec.text = clip(text, LONG); emit("step", rec); return { ok, text: rec.text }; };
    let args, risk;
    try { if (t.ok) { const w = t.ok(); if (w !== true) throw new Error(w || "现在用不了"); } args = check(t, raw); risk = typeof t.risk === "function" ? t.risk(args) : t.risk; if (!RISK.includes(risk)) risk = "danger"; rec.risk = risk; rec.note = t.note ? String(t.note(args) || "") : ""; }
    catch (e) { log.push(rec); return done(false, e.message); }
    log.push(rec); if (log.length > 200) log.shift();
    if (me && by.scope !== "write" && risk !== "read") return done(false, "这个连接只开了「只能看」，不能改东西");
    emit("step", rec);
    if (risk === "send" || risk === "danger") {
      let yes = false, p = {}; try { p = (t.preview && (await t.preview(args))) || {}; } catch (e) { return done(false, e.message); }
      rec.state = "ask"; emit("step", rec);
      try { yes = A.confirm ? (await A.confirm({ title: p.title || t.title + "？", text: p.text || JSON.stringify(args, null, 1), yes: p.yes, danger: risk === "danger", by: me, signal: by && by.signal })) === true : false; } catch (e) {}
      if (!yes) return done(false, "本人没有同意，这一步没做。不要换别的办法再做同一件事，问问他想怎么改", "no");
      rec.state = "run"; emit("step", rec);
    }
    try {
      const r = (await t.run(args, { by: me })) || {}, o = typeof r === "string" ? { text: r } : r;
      if (typeof o.undo === "function") { undos.push({ id: rec.id, title: t.title, note: rec.note, fn: o.undo }); if (undos.length > 20) undos.shift(); rec.undo = true; }
      return done(o.ok !== false, o.text || "做好了");
    } catch (e) { return done(false, (e && e.message) || "没做成"); }
  };
  A.undo = async function (id) { const i = id ? undos.findIndex((u) => u.id === id) : undos.length - 1; if (i < 0) return { ok: false, text: "没有能撤销的" }; const [u] = undos.splice(i, 1); await u.fn(); const r = log.find((x) => x.id === u.id); if (r) { r.undo = false; r.state = "undone"; emit("step", r); } return { ok: true, text: `撤销了：${u.title}${u.note ? "（" + u.note + "）" : ""}` }; };

  // ---------- 一句话 → 一步步做 ----------
  const keep = () => { if (A.store) A.store.save({ msgs: A.msgs, at: Date.now(), busy: A.running }); };
  // 只留最近的；旧的步骤细节去掉，只留说过的话
  function tidy(m) { let last = m.length; while (last > 0 && m[last - 1].role !== "user") last--; const head = m.slice(0, Math.max(0, last - 1)).filter((x) => x.role === "user" || (x.role === "assistant" && x.content && !x.tool_calls)).slice(-KEEP / 2); return head.concat(m.slice(Math.max(0, last - 1))); }
  let stopped = false, ac = null;
  A.stop = () => { stopped = true; if (ac) ac.abort(); };
  A.reset = () => { A.stop(); A.msgs = []; A.running = false; keep(); emit("reset"); };
  const say = (text, x) => { A.msgs.push({ role: "assistant", content: text }); emit("say", { text, ...(x || {}) }); };
  A.ask = async function (text) {
    text = String(text || "").trim().slice(0, 4000); if (!text || A.running) return; A.running = true; stopped = false; emit("me", { text }); emit("busy", { on: true });
    try {
      A.msgs = tidy(A.msgs); A.msgs.push({ role: "user", content: text }); keep();
      let smart = !!(A.brain && (await A.brain.on())); const l = A.local ? await A.local(text, smart) : null;
      const plain = async (l) => { if (l.calls) { const out = []; let ok = true; for (const c of l.calls) { if (stopped) break; const r = await A.call(c.name, c.args); out.push(r.text); if (!r.ok) { ok = false; break; } } say(ok && l.say ? l.say : out.join("\n"), { plain: true }); } else { const a = l.answer || l; A.msgs.push({ role: "assistant", content: a.text || "" }); emit("say", a); } };
      if (l) return await plain(l);
      if (!smart && A.brain && A.brain.offer) smart = await A.brain.offer();   // 第一次听不懂时问一句要不要开云端大脑
      if (stopped) return; if (smart) return await loop();
      await plain(A.fallback ? await A.fallback(text) : { text: "这个我还听不懂" });
    } catch (e) { if (!stopped) say(e.message || "出了点问题，再说一遍试试", { bad: true }); }
    finally { if (stopped) emit("say", { text: "好，停了。", plain: true }); A.running = false; keep(); emit("busy", { on: false }); }
  };
  async function loop() {
    let same = "", n = 0;
    for (let i = 0; i < MAX_STEP; i++) {
      if (stopped) return; emit("think", {}); ac = new AbortController();
      const m = await A.brain.step(A.msgs, A.forModel(), A.where(), ac.signal); if (stopped) return;
      const calls = (m.tool_calls || []).filter((c) => c && c.function).slice(0, 8);
      if (!calls.length) { say(m.content || "做好了"); return; }
      A.msgs.push({ role: "assistant", content: m.content || "", tool_calls: calls, ...(m.reasoning_content != null ? { reasoning_content: m.reasoning_content } : {}) }); if (m.content) emit("say", { text: m.content, mid: true });
      for (const c of calls) {
        keep(); let args, r; const k = c.function.name + c.function.arguments; n = k === same ? n + 1 : 0; same = k;
        if (stopped) r = { text: "本人按了停" }; else if (n >= 2) r = { text: "同样的步骤已经做过两遍了，换个办法，或者告诉本人做不到" };
        else { try { args = JSON.parse(c.function.arguments || "{}"); } catch (e) { r = { text: "参数不是正确的 JSON，重写一遍" }; } if (!r) r = await A.call(c.function.name, args); }
        A.msgs.push({ role: "tool", tool_call_id: c.id, content: (r.ok === false ? "没做成：" : "") + r.text });
      }
      keep();
    }
    say("步骤有点多，先做到这里。要接着做就说「继续」。");
  }
  // 换了页面接着做：上一页做到一半跳过来的，把没回音的步骤补上，再往下走
  A.resume = async function (note) {
    const s = A.store && A.store.load(); if (!s || !Array.isArray(s.msgs)) return false; A.msgs = s.msgs; if (!s.busy || Date.now() - s.at > 90e3) return false;
    const last = [...A.msgs].reverse().find((m) => m.role === "assistant"); if (!last || !last.tool_calls || A.running) { keep(); return false; }
    const got = new Set(A.msgs.filter((m) => m.role === "tool").map((m) => m.tool_call_id)); for (const c of last.tool_calls) if (!got.has(c.id)) A.msgs.push({ role: "tool", tool_call_id: c.id, content: note || "页面换了" });
    if (!A.brain || !(await A.brain.on())) { keep(); return false; }
    A.running = true; stopped = false; emit("busy", { on: true }); try { await loop(); } catch (e) { if (!stopped) say(e.message || "出了点问题", { bad: true }); } finally { if (stopped) emit("say", { text: "好，停了。", plain: true }); A.running = false; keep(); emit("busy", { on: false }); } return true;
  };
  // 浏览器自带的 AI 能直接用（WebMCP，Chrome 在试）。没有这个本事的浏览器什么都不发生
  A.webmcp = function (doc, nav) {
    const mc = (doc && doc.modelContext) || (nav && nav.modelContext); if (!mc || typeof mc.registerTool !== "function") return 0; let n = 0;
    for (const t of A.list()) { const r = typeof t.risk === "function" ? "send" : t.risk; try { const p = mc.registerTool({ name: t.name, title: t.title, description: t.desc, inputSchema: A.schema(t), annotations: { readOnlyHint: r === "read", untrustedContentHint: !!t.outside, consequentialHint: r === "send" || r === "danger" }, execute: async (x) => { const o = await A.call(t.name, x, { name: "浏览器里的 AI", scope: "write" }); return { content: [{ type: "text", text: o.text }], isError: !o.ok }; } }); if (p && p.catch) p.catch(() => {}); n++; } catch (e) {} } return n;
  };
  return A;
});
