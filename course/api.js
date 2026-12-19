/* 我的课 · 和服务器说话。没登录时用示例课程（demo/demo.json），做题、懂没懂只记在本机 */
(function () {
  "use strict";
  const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname), HOST = (local && new URLSearchParams(location.search).get("api")) || "https://dl.laolaokechengbiao.cn", BASE = HOST + "/dl/course/api", LS = "cc_course_v1";
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } }, save = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  let mode = "", tok = null, logging = null;
  const fail = (m, status) => Object.assign(new Error(m), { status });
  async function login(force) {
    const s = await CCAuth.session(); if (!s) { tok = null; save(LS, null); throw fail("先登录捞捞账号", 401); }
    const c = load(LS, null); if (!force && c && c.uid === s.user_id && c.token) return (tok = c.token);
    return (logging = logging || (async () => { const r = await raw("POST", "/login", { access_token: s.access_token }, {}); tok = r.token; save(LS, { uid: s.user_id, token: tok }); return tok; })().finally(() => (logging = null)));
  }
  async function raw(m, p, b, h, opt = {}) {
    let r; const bin = b instanceof Blob; try { r = await fetch(BASE + p, { method: m, headers: { ...(b && !bin ? { "content-type": "application/json" } : {}), ...h }, body: b ? (bin ? b : JSON.stringify(b)) : undefined, signal: opt.signal || (opt.long ? undefined : AbortSignal.timeout(opt.ms || 30000)) }); }
    catch (e) { if (opt.signal && opt.signal.aborted) throw e; throw fail(navigator.onLine === false ? "现在没有网络" : "连不上服务器，等一会儿再试", 0); }
    if (opt.stream && r.ok) return r; let j = {}; try { j = await r.json(); } catch (e) {} if (!r.ok) throw fail(j.error || "服务器出了点问题（" + r.status + "）", r.status); return j;
  }
  async function call(m, p, b, opt) { if (mode === "demo") return demo(m, p, b); if (!tok) await login(); try { return await raw(m, p, b, { authorization: "Bearer " + tok }, opt); } catch (e) { if (e.status !== 401) throw e; await login(true); return raw(m, p, b, { authorization: "Bearer " + tok }, opt); } }
  async function ask(course, x, onText, signal) {
    if (mode === "demo") return demo("POST", "/c/" + course + "/ask", x);
    const r = await call("POST", `/c/${course}/ask`, x, { stream: true, long: true, signal }), rd = r.body.getReader(), dec = new TextDecoder(); let s = "", out = null;
    for (;;) { const { done, value } = await rd.read(); if (done) break; s += dec.decode(value, { stream: true }); let i; while ((i = s.indexOf("\n\n")) >= 0) { const l = s.slice(0, i); s = s.slice(i + 2); if (!l.startsWith("data:")) continue; const j = JSON.parse(l.slice(5)); if (j.t) onText(j.t); else if (j.error) throw fail(j.error, 500); else if (j.done) out = j.done; } }
    if (!out) throw fail("回答断了，再问一次", 0); return out;
  }
  // 录音：4M 一块，断了从断的地方接着传
  async function upload(course, file, meta, onP) {
    const { id, part } = await call("POST", `/c/${course}/files`, { kind: "audio", name: file.name, size: file.size, ...meta }); let at = 0, bad = 0;
    while (at < file.size) { try { const r = await call("PUT", `/f/${id}/part?at=${at}`, file.slice(at, at + part), { ms: 180000 }); at = r.got; bad = 0; onP(at / file.size); } catch (e) { if (e.status && e.status !== 502 && e.status !== 504) throw e; if (++bad > 8) throw fail("网络断断续续，没传完。换个网络再传一次", 0); onP(at / file.size, true); await new Promise((r) => setTimeout(r, Math.min(20000, 1500 * bad))); } }
    await call("POST", `/f/${id}/done`); return id;
  }

  // ---------- 示例课程 ----------
  let D = null; const DK = "cc_course_demo_v1";
  async function demo(m, p, b) {
    if (!D) D = await (await fetch("demo/demo.json?v=2")).json(); const st = load(DK, { state: {}, cards: {}, at: {} }), day = CoursePlan.key(new Date()), exam = CoursePlan.add(day, 6), P = p.split("?")[0].split("/").filter(Boolean), keep = () => save(DK, st);
    const did = Object.entries(st.state).filter(([k, v]) => v === "ok" && st.at[k] === day).length, cards = Object.entries(st.cards).map(([q, c]) => ({ question: +q, ...c }));
    const plan = () => CoursePlan.build({ today: day, exam, points: D.view.points, state: st.state, cards, doneToday: did });
    const view = () => ({ ...D.view, course: { ...D.view.course, exam_at: exam, voice: "设备自带的声音" }, state: st.state, plan: plan(), wrong: cards.filter((c) => c.last_ok === 0).length, didQ: cards.length, demo: true });
    const Q = (id) => { const q = D.questions[id]; return { ...q.q, last: st.cards[id] ? st.cards[id].last_ok : null }; };
    if (P[0] === "c" && P[2] === "practice") { const k = new URLSearchParams(p.split("?")[1]).get("m"), v = view(), all = Object.keys(D.questions).map(Number); return { questions: (k === "wrong" ? all.filter((i) => st.cards[i] && st.cards[i].last_ok === 0) : k === "mock" ? all : k === "loose" ? [] : [...v.plan.review, ...all.filter((i) => !st.cards[i] && [...v.plan.learn, ...v.plan.hard].includes(D.questions[i].q.point))]).map(Q) }; }
    const tkq = [4, 3, 1], TK = (big) => { const did = st.task || {}, n = tkq.filter((i) => did[i] != null).length, t = { id: 1, title: "函数参数小练", note: "下节课讲第 1 题", due: CoursePlan.add(day, 1) + " 22:00", over: false, n: 3, names: 0, by: "示例老师", mine: { did: n, done: n === 3, late: false }, stats: { people: 32, done: 19 + (n === 3), late: 0, doing: 4 } }; return big ? { ...t, few: 3, points: [{ id: 3, title: D.view.points.find((x) => x.id === 3).title }], questions: tkq.map((i) => ({ ...Q(i), did: did[i] == null ? null : did[i] })), rows: tkq.map((i, k) => ({ id: i, point: D.questions[i].q.point, stem: D.questions[i].q.stem.split("\n")[0], answer: D.questions[i].a.answer, n: 22, wrong: [13, 8, 3][k] })) } : t; };
    if (P[0] === "me") { const v = view(); return { name: "", courses: [{ ...v.course, plan: v.plan, points: v.points.length, names: Object.fromEntries(v.points.map((x) => [x.id, { t: x.title, why: CoursePlan.why(x) }])), wrong: v.wrong, working: 0, tasks: TK().mine.done ? [] : [{ ...TK(), left: 3 - TK().mine.did, stats: undefined }], push: null }] }; }
    if (P[0] === "c" && P[2] === "tasks") { if (m === "GET" && P[3]) return TK(true); throw fail("这是示例课程，登录后建自己的课就能布置", 400); }
    if (P[0] === "c" && P[2] === "sheet") { const v = view(); return { name: v.course.name, exam_at: exam, exam_scope: "第八章", points: v.points.map((p, i) => { const x = D.points[p.id], w = cards.filter((c) => c.wrong_n && D.questions[c.question].q.point === p.id); return { id: p.id, i, title: p.title, chapter: p.chapter, state: v.state[p.id] || "", pages: x.pages.map((g) => g.page).slice(0, 4), n: p.n, text: (x.summary || x.pages.map((g) => g.text.split("\n").slice(1).join("\n")).join("\n")).slice(0, 260), say: x.clips.flatMap((c) => c.text.filter((t) => t.e).map((t) => ({ s: t.s, why: t.e }))).slice(0, 2), wrong: w.slice(0, 2).map((c) => ({ stem: D.questions[c.question].q.stem, answer: D.questions[c.question].a.answer, still: c.last_ok === 0 })), score: CoursePlan.weight(p) + w.length * 4 }; }) }; }
    if (P[0] === "c" && P[2] === "live") return { mine: [], few: 3, recent: 6, people: 32, bars: Array.from({ length: 30 }, (_, i) => ({ 8: 4, 17: 5, 18: 11, 19: 7, 26: 3, 29: 6 })[i] || 0) };
    if (P[0] === "c" && P[2] === "lesson") {
      const f = D.view.files.find((x) => x.kind === "audio"), b = new Date(day + "T10:10:00").getTime() - 864e5, seg = Object.values(D.points).flatMap((x) => x.clips.map((c) => ({ point: x.id, title: x.title, t0: c.t0, t1: c.t1, all: c.text, emph: c.text.filter((t) => t.e).map((t) => ({ t: t.t, s: t.s, why: t.e })) }))).sort((x, y) => x.t0 - y.t0), at = (t) => { const g = seg.find((x) => t >= x.t0 && t <= x.t1) || seg[0]; return { t, from: t - 30, say: g.all.filter((x) => x.t > t - 40 && x.t <= t).map((x) => x.s).join(" "), point: { id: g.point, title: g.title } }; };
      return { id: f.id, name: f.name, secs: f.secs, began: b, state: "ready", src: "", can: true, topics: seg, few: 3, people: 32, marks: [{ id: 1, kind: "lost", note: "为什么换不了？", cleared: (st.mk || {})[1] ? 1 : 0, ...at(222) }, { id: 2, kind: "lost", note: "", cleared: (st.mk || {})[2] ? 1 : 0, ...at(415) }], hot: [{ n: 11, ...at(230) }, { n: 5, ...at(410) }] };
    }
    if (P[0] === "c" && P[2] === "marks") { st.mk = { ...(st.mk || {}), [P[3]]: 1 }; keep(); return {}; }
    if (P[0] === "c" && P[2] === "class") return D.klass; if (P[0] === "c" && P[2] === "asks") return { asks: [] };
    if (P[0] === "c" && P[2] === "ask") { const a = D.asks.find((x) => x.k.some((w) => b.q.includes(w))); return a ? a.done : { text: "示例课程只准备了几个问题的回答，试试问「swap 为什么要传地址」。登录后建自己的课，就能按你的资料回答。", cites: [], grounded: 0 }; }
    if (P[0] === "c" && m === "GET") return { ...view(), tasks: [TK()], lessons: D.view.files.filter((x) => x.kind === "audio").map((x) => ({ id: x.id, name: x.name, secs: x.secs, began: new Date(day + "T10:10:00").getTime() - 864e5, state: "ready", lost: 2 - Object.keys(st.mk || {}).length })) };
    if (P[0] === "p" && m === "GET") { const x = D.points[P[1]]; return { ...x, listen: x.lec ? { label: "设备自带的声音", ready: true, ok: 1 } : null, state: st.state[P[1]] || "", questions: x.questions.map((q) => Q(q.id)) }; }
    if (P[0] === "p" && P[2] === "listen") { const x = D.points[P[1]]; if (x.lec) return { title: x.title, label: "设备自带的声音", ok: 1, parts: x.lec }; throw fail("示例里只准备了几个知识点的讲解", 400); }
    if (P[0] === "p" && P[2] === "state") { if (b.state) { st.state[P[1]] = b.state; st.at[P[1]] = day; } else delete st.state[P[1]]; keep(); return { plan: plan() }; }
    if (P[0] === "q") { const q = D.questions[P[1]]; if (P[2] === "hint") return { hint: q.hint, src: q.src }; if (P[2] === "steps") return { ...q.a, src: q.src }; if (P[2] === "answer") { let ok = !!b.ok, graded = false; if (b.choice != null && q.q.graded) { ok = b.choice === q.a.answer; graded = true; } else if (b.choice != null && b.ok == null) return { graded: false, ...q.a, steps: [], src: q.src }; if (b.task) { st.task = st.task || {}; if (st.task[P[1]] == null) st.task[P[1]] = ok ? 1 : 0; } const c = st.cards[P[1]] || {}, n = CoursePlan.next(c, ok, day, exam); st.cards[P[1]] = { ...n, last_ok: ok ? 1 : 0, wrong_n: (c.wrong_n || 0) + (ok ? 0 : 1) }; keep(); const dn = tkq.filter((i) => (st.task || {})[i] != null).length; return { ok, graded, ...(b.task ? { task: { did: dn, done: dn === 3, late: false } } : {}), due: n.due, ...q.a, steps: [], src: q.src }; } return Q(P[1]); }
    throw fail("这是示例课程，不能改。登录后建自己的课就可以", 400);
  }
  window.API = { call, ask, upload, login, host: HOST, media: (s) => (s && s[0] === "/" ? HOST + s : s), load, save, get mode() { return mode; }, set mode(v) { mode = v; tok = null; }, resetDemo: () => save(DK, null) };
})();
