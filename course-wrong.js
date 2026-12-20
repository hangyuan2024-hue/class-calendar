/* course-wrong.js —— 错题合成一份：「我的课」做错的题 + 「课内学习」里自己记的错题
 *   题目各在各的地方，不复制：我的课的在课程服务器，课内学习的在本人账号的备份里。这里只管让两边互相看得见、做完互相记上。
 *   课内学习打开时把还没复习好的错题写进账号的 /meta/wrong.json；别的页面读它，一起做；做的结果写进 /meta/wrong-done.json，
 *   课内学习下次打开时按它自己的复习步骤补记（有复习历史、排期也跟着走）。只有本人的账号读得到，不经过课程服务器，老师的统计里也没有。
 * 上半部分给首页、我的课用（KnWrong.load / of / answer），下半部分给课内学习用（pack / apply）。依赖 auth.js；对课名时要 course/day.js。 */
(function () {
  "use strict";
  const LS = "kn_wrong_v1", P1 = "/meta/wrong.json", P2 = "/meta/wrong-done.json", DAILY = 5;
  const ls = () => { try { return JSON.parse(localStorage.getItem(LS)) || null; } catch (e) { return null; } };
  const A = () => window.CCAuth, pad = (n) => String(n).padStart(2, "0"), dayOf = (t) => { const d = new Date(t); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); };
  // C：{ uid, at, items, done: { 题号: { ok, pick, t, at, rv } }, wait: [还没传上去的题号], dup: { 题号: 1 } }
  let C = ls(), ver = 1, busy = null, lastErr = 0;
  const keep = () => { ver++; try { C ? localStorage.setItem(LS, JSON.stringify(C)) : localStorage.removeItem(LS); } catch (e) {} };

  // ---------- 账号里的两个小文件 ----------
  const dec = (s) => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0))));
  async function read(paths) { const got = (await A().rpc("learn_fs_get", { p_paths: paths })) || [], o = {}; for (const g of got) if (g && g.data) try { o[g.p] = dec(g.data); } catch (e) {} return o; }
  async function write(p, obj) { const u = new TextEncoder().encode(JSON.stringify(obj)), h = new Uint8Array(await crypto.subtle.digest("SHA-256", u)); let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return A().rpc("learn_fs_put", { p_path: p, p_sha: Array.from(h, (x) => x.toString(16).padStart(2, "0")).join(""), p_data: btoa(s) }); }
  // 两份结果合起来：同一道题以后做的为准
  const merge = (a, b) => { const o = { ...(a || {}) }; for (const [k, v] of Object.entries(b || {})) if (!o[k] || v.t >= o[k].t) o[k] = v; return o; };

  // force：刚在别处改过。平时两分钟内不重复拿，连不上就歇五分钟；拿不到就用上次的，不打扰
  function load(force) {
    if (busy) return busy; if (!force && ((C && Date.now() - C.at < 120000) || Date.now() - lastErr < 300000)) return Promise.resolve(C);
    return (busy = (async () => {
      try {
        const s = A() && (await A().session()), uid = (s && s.user_id) || ""; if (!uid) { if (C) { C = null; keep(); } return null; }
        if (C && C.uid !== uid) { C = null; keep(); }
        const r = await read([P1, P2]), mine = {}, w = r[P1]; for (const k of (C && C.wait) || []) if (C.done[k]) mine[k] = C.done[k];
        C = { uid, at: Date.now(), items: w && Array.isArray(w.items) ? w.items : [], done: merge((r[P2] || {}).done, mine), wait: Object.keys(mine), dup: (C && C.dup) || {} }; keep();
        if (C.wait.length) send(); return C;
      } catch (e) { lastErr = Date.now(); return C; } finally { busy = null; }
    })());
  }
  let sending = null;
  function send() {
    return (sending = (sending || Promise.resolve()).then(async () => {
      if (!C || !C.wait.length) return; const ids = C.wait.slice(), me = C.uid, at = {}; for (const k of ids) at[k] = C.done[k].t;
      const old = ((await read([P2]))[P2] || {}).done; if (!C || C.uid !== me) return; const out = merge(old, Object.fromEntries(ids.map((k) => [k, C.done[k]]))); await write(P2, { at: Date.now(), done: out });
      C.wait = C.wait.filter((k) => !(k in at) || C.done[k].t !== at[k]); C.done = merge(out, C.done); keep();
    }).catch(() => {}));   // 没传上去：留在 wait 里，下次再传
  }

  // ---------- 还没做对的 ----------
  const norm = (s) => String(s || "").replace(/〔图[^〕]*〕/g, "").replace(/[\s\p{P}\p{S}]+/gu, "").toLowerCase().slice(0, 60);
  const uidNow = () => (typeof currentUser !== "undefined" && currentUser ? currentUser.id : C ? C.uid : "");
  const left = () => (C && C.uid === uidNow() ? C.items.filter((x) => { const d = C.done[x.id]; return !(d && d.ok && d.at === x.at && d.rv === x.rv); }) : []);
  // 课名对课：先用全站那套规则；对不上再认「高数、大物、线代」这样的简称（首字一样、字都按顺序在里面），几门都像就认名字最短的
  const abbr = (a, b) => { a = CourseDay.norm(a); b = CourseDay.norm(b); if (a.length < 2 || a.length > 3 || b.length <= a.length || a[0] !== b[0]) return false; let i = 0; for (const ch of b) if (ch === a[i]) i++; return i === a.length; };
  const find = (name, L) => L.find((c) => c.name === name) || CourseDay.same(name, L) || L.filter((c) => abbr(name, c.name)).sort((a, b) => a.name.length - b.name.length)[0] || null;
  let NM = [];   // 本人所有的课，join 的时候记下
  const match = (x, c) => { const h = find(x.c, NM.some((n) => n.name === c.name) ? NM : [...NM, { name: c.name }]); return !!h && h.name === c.name; };
  const all = (c) => left().filter((x) => match(x, c));
  const of = (c) => all(c).filter((x) => x.ok), blank = (c) => all(c).filter((x) => !x.ok);      // blank：没写答案的，没法对
  const count = (c) => of(c).filter((x) => !(C.dup || {})[x.id]).length;
  const due = (c) => { const t = dayOf(Date.now()); return of(c).filter((x) => { const d = C.done[x.id]; return !(d && dayOf(d.t) === t) && !(C.dup || {})[x.id]; }).slice(0, DAILY); };   // 今天做过的明天再考
  // 给课程清单加上课内学习那边的数：wrong 是合起来的，own 是我的课自己的，kn 是课内学习的，knDue 是今天排几道
  const memo = new WeakMap();
  function join(L) { if (!L || !L.length) return L || []; const k = ver + dayOf(Date.now()) + uidNow(), m = memo.get(L); if (m && m.k === k) return m.v; NM = L.map((c) => ({ name: c.name })); const v = L.map((c) => { const own = c.own == null ? c.wrong || 0 : c.own, n = count(c); return { ...c, own, kn: n, wrong: own + n, knDue: n ? due(c).length : 0 }; }); memo.set(L, { k, v }); return v; }
  // 「我的课」里没有的课：按课名分组
  const rest = (L) => { const g = new Map(); for (const x of left()) if (!find(x.c, L)) { if (!g.has(x.c)) g.set(x.c, []); g.get(x.c).push(x); } return [...g].map(([name, l]) => ({ name, n: l.length, cid: l[0].cid })); };

  // ---------- 变成「我的课」做题页认得的样子 ----------
  const L26 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ", link = (x) => `learn/courses/#open=mistake:${x.cid}:${x.id}`;
  const letters = (x, ids) => (ids || []).map((i) => x.o.findIndex((o) => o[0] === i)).filter((i) => i >= 0).sort((a, b) => a - b).map((i) => L26[i]).join("");
  // 记错题时打的标签对得上知识点的名字就用它，对不上再看题目里的词；像得不够就不配
  function pointOf(x, points) {
    const n = (s) => norm(s), T = points.map((p) => ({ id: p.id, t: n(p.title || p.t) })).filter((p) => p.t.length > 1);
    for (const k of x.n || []) { const a = n(k), h = a.length > 1 && (T.find((p) => p.t === a) || T.filter((p) => p.t.includes(a) || a.includes(p.t)).sort((p, q) => q.t.length - p.t.length)[0]); if (h) return h.id; }
    const s = n(x.t + x.q); let best = null; for (const p of T) for (let l = Math.min(8, p.t.length); l >= 3; l--) { let hit = false; for (let i = 0; i + l <= p.t.length && !hit; i++) hit = s.includes(p.t.slice(i, i + l)); if (hit) { if (!best || l > best.l) best = { id: p.id, l }; break; } } return best ? best.id : 0;
  }
  function toQ(x, points) { const g = x.o.length > 1 && x.as.length > 0, s = x.q || x.t; return { id: "k" + x.id, kn: x, point: pointOf(x, points || []), kind: g ? (x.m ? "multi" : "choice") : /#include|printf|scanf|def \w+\(|编程|写一个(程序|函数)/.test(s) ? "code" : "short", stem: s, options: g ? x.o.map((o, i) => ({ k: L26[i], t: o[1] })) : [], graded: g, last: 0, by: "", hidden: 0, from: "课内学习" + (x.q && x.t ? "「" + x.t.slice(0, 24) + "」" : "") }; }
  // 和我的课的错题放一起：同一道题两边都有，只留一道，做完两边都记
  function mix(qs, c, points, full) {
    const K = of(c), seen = new Map(qs.filter((q) => !q.kn).map((q) => [norm(q.stem), q]).filter(([k]) => k.length >= 8)), out = [], dup = { ...(C ? C.dup : {}) };
    for (const x of K) { const q = seen.get(norm(x.q || x.t)); if (q) { q.dup = x; dup[x.id] = 1; } else { if (full) delete dup[x.id]; out.push(x); } }
    if (C && JSON.stringify(dup) !== JSON.stringify(C.dup)) { C.dup = dup; keep(); }
    const D = full ? out : due(c).filter((x) => out.includes(x)); return [...qs, ...D.map((x) => toQ(x, points))];
  }
  // 做完一道。回的样子和课程服务器的一样；o 是 { choice: "AC" } 或 { ok: true }，都没有就只给答案
  function answer(x, o) {
    const ans = { answer: x.o.length && x.as.length ? letters(x, x.as) : x.a, explain: x.e || "", steps: [], mine: "你在课内学习里写的", src: [], kn: 1, pic: x.ap ? 1 : 0 }, g = x.o.length > 1 && x.as.length > 0; let ok, pick;
    if (g && o.choice) { ok = o.choice.split("").sort().join("") === ans.answer; pick = o.choice.split("").map((k) => x.o[L26.indexOf(k)]).filter(Boolean).map((z) => z[0]); } else if (o.ok != null) ok = !!o.ok; else return { graded: false, ...ans };
    if (C) { C.done[x.id] = { ok: ok ? 1 : 0, ...(pick ? { pick } : {}), t: Date.now(), at: x.at, rv: x.rv }; if (!C.wait.includes(x.id)) C.wait.push(x.id); if (ok) delete C.dup[x.id]; keep(); send(); }
    return { ok, graded: !!pick, ...ans };
  }

  // ---------- 课内学习这一边 ----------
  const cut = (s, n) => { s = String(s || "").replace(/!\[[^\]]*\]\([^)]*\)/g, "〔图〕").replace(/\r/g, "").trim(); return s.length > n ? s.slice(0, n) + "…" : s; };
  const opts = (s) => { try { const a = typeof s === "string" ? JSON.parse(s || "[]") : s; return (Array.isArray(a) ? a : []).map((o, i) => (typeof o === "string" ? [L26[i], o] : [String((o && o.id) || ""), String((o && o.text) || "")])).filter((o) => o[0] && o[1]).slice(0, 26); } catch (e) { return []; } };
  const right = (m, s) => { s = String(s || "").trim(); if (!s) return []; if (!m) return [s]; try { const a = JSON.parse(s); if (Array.isArray(a)) return a.map(String); } catch (e) {} return s.split(",").map((x) => x.trim()).filter(Boolean); };
  function one(r, c) {
    const m = r.choice_type === "multiple", ch = r.question_format === "choice", o = ch ? opts(r.options_json) : [], as = ch ? right(m, r.correct_option) : [], q = cut(r.content || r.ocr_text, 3000), a = cut(r.answer_content, 3000);
    return { id: r.id, cid: c.id, c: String(c.name).slice(0, 60), t: cut(r.title, 120), q, p: r.image_url ? 1 : 0, o, m: m ? 1 : 0, as, a, e: cut(r.explanation, 2000), ap: r.answer_image_url ? 1 : 0, n: (r.knowledge || []).map((k) => k.name).slice(0, 6), rv: r.review_revision, at: r.created_at, ok: (q || r.image_url) && (as.length || a || r.answer_image_url) ? 1 : 0 };
  }
  // 每门课还没复习好的错题。列表接口不带选择题的正确选项，要单独拿
  async function pack(api) { const out = []; for (const c of await api("/courses")) { const l = await api("/courses/" + c.id + "/mistakes?reviewStatus=unreviewed"); for (const r of (Array.isArray(l) ? l : l.items || []).slice(-200)) out.push(one(r.question_format === "choice" ? { ...(await api("/mistakes/" + r.id)), knowledge: r.knowledge } : r, c)); } let L = out.slice(-400); while (L.length && JSON.stringify(L).length > 1.2e6) L = L.slice(Math.ceil(L.length / 10)); return L; }
  // 把在别处做的结果按课内学习自己的步骤补记一遍。回处理完的题号；题目后来改过、删了的不记
  const NOTE = "（在「我的课」里重做的）";
  async function apply(api, done) {
    const fin = []; let n = 0; const post = (u, b) => api(u, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });
    for (const [id, d] of Object.entries(done || {})) {
      try {
        const r = await api("/mistakes/" + id); if (r.created_at !== d.at || r.review_revision !== d.rv || r.review_status === "reviewed") { fin.push(id); continue; }
        const u = `/courses/${r.course_id}/mistakes/${id}/review`; let v = await api(u), k = 0; if (!v.reviewable) { fin.push(id); continue; }
        const step = async (p, b) => { v = await post(p, { requestId: `crs-${id}-${d.t}-${++k}`, expectedVersion: v.version, ...b }); };
        await step(u, { action: v.allowedActions.includes("restart") ? "restart" : "start" });
        if (v.mode.id === "choice_reproduction") { const m = v.choice.type === "multiple", p = d.pick || (d.ok ? right(m, r.correct_option) : []); await step(u + "/events", { action: "choose", selectedOption: m ? p : p[0] || "" }); }
        else { await step(u + "/events", v.mistakeType === "knowledge" ? { action: "recall", recall: d.ok ? "clear" : "forgotten", firstAnswer: NOTE } : { action: "reveal_answer", firstAnswer: NOTE }); await step(u + "/events", { action: "judge", [["thinking", "unclassified"].includes(v.mistakeType) ? "mastered" : "correct"]: !!d.ok }); }
        fin.push(id); n++;
      } catch (e) { if (e.status >= 400 && e.status < 500) fin.push(id); console.warn("[错题] 没补记上", id, e.message); }
    }
    return { fin, n };
  }
  // 课内学习同步完以后跑一遍：先补记，再把最新的错题写出去，最后把处理过的结果清掉（顺序不能换，不然做完的题会闪回来）
  let sig = "", sync1 = null;
  function sync(api, uid) {
    return (sync1 = sync1 || (async () => {
      const r = await read([P1, P2]), done = (r[P2] || {}).done || {}, { fin, n } = await apply(api, done), items = await pack(api), s = uid + JSON.stringify(items);
      if (s !== sig && JSON.stringify((r[P1] || {}).items || []) !== JSON.stringify(items)) await write(P1, { at: Date.now(), items }); sig = s;
      if (fin.length) { const now = ((await read([P2]))[P2] || {}).done || {}; for (const k of fin) if (now[k] && now[k].t <= done[k].t) delete now[k]; await write(P2, { at: Date.now(), done: now }); }
      return { n, left: items.length };
    })().finally(() => (sync1 = null)));
  }

  addEventListener("storage", (e) => { if (e.key === LS) { C = ls(); ver++; } });
  window.KnWrong = { load, of, blank, count, due, join, rest, mix, toQ, answer, pointOf, find, link, norm, pack, apply, sync, flush: () => sending || Promise.resolve() };
})();
