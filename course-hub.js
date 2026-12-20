/* course-hub.js —— 各板块共用的「课程中枢」：以「课」为主线，把首页、作业、日历、复习排期、番茄钟、成长、备忘录、思维导图、写代码和「我的课」串起来
 *   拿：今天每门课要学什么、一条作业/通知说的是哪门课、每门课的知识点目录（复习排期、思维导图用）
 *   记：学完一个知识点、做完一组题、专注了多久、记了什么笔记 —— 都写进账号里原来就有的那几份记录（done_log_v1 / pomo_log_v1 / personal_events_v1），
 *       所以成长曲线、云宠、打卡、备忘录、手机小程序自动就有，不另起一套
 * 依赖：auth.js、course/plan.js、course/day.js。没登录、服务器没开「我的课」时什么都不显示，别的照常 */
(function () {
  "use strict";
  const ROOT = new URL(".", document.currentScript.src).href, local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname), HOST = (local && (new URLSearchParams(location.search).get("api") || sessionStorage.getItem("course_api"))) || "https://dl.laolaokechengbiao.cn", BASE = HOST + "/dl/course/api";
  if (local && new URLSearchParams(location.search).get("api")) sessionStorage.setItem("course_api", HOST);
  const ls = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } }, put = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  const day = () => CoursePlan.key(new Date()), esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const K = { hub: "course_hub_v1", tree: "course_tree_v1", time: "study_log_v1", pomo: "pomo_state_v1", plog: "pomo_log_v1", inbox: "mm_inbox_v1", task: "code_task_v1", done: "code_done_v1" };
  const subs = [], KW = window.KnWrong; let D = ls(K.hub, null), uid = "", busy = null, lastErr = 0;
  const emit = () => subs.forEach((f) => { try { f(); } catch (e) { console.error(e); } });

  // ---------- 和「我的课」说话（口令和 course/ 页共用） ----------
  async function call(m, p, b, again) {
    const s = await CCAuth.session(); if (!s) throw Object.assign(new Error("没登录"), { status: 401 }); let c = ls("cc_course_v1", null);
    const raw = async (mm, pp, bb, tok) => { const r = await fetch(BASE + pp, { method: mm, headers: { ...(bb ? { "content-type": "application/json" } : {}), ...(tok ? { authorization: "Bearer " + tok } : {}) }, body: bb ? JSON.stringify(bb) : undefined, signal: AbortSignal.timeout(20000) }), j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || "服务器出了点问题"), { status: r.status }); return j; };
    if (!c || c.uid !== s.user_id || !c.token || again) { const r = await raw("POST", "/login", { access_token: s.access_token }); c = { uid: s.user_id, token: r.token }; put("cc_course_v1", c); }
    try { return await raw(m, p, b, c.token); } catch (e) { if (e.status === 401 && !again) return call(m, p, b, true); throw e; }
  }
  // force：刚在别处做完，马上要新的；平时两分钟内不重复拿，服务器连不上就歇十分钟
  function refresh(force) {
    if (busy) return busy; if (!force && ((D && D.uid === uid && Date.now() - D.at < 120000) || Date.now() - lastErr < 600000)) return Promise.resolve(D);
    return (busy = (async () => { try { const s = await CCAuth.session(); uid = (s && s.user_id) || ""; if (!uid) { if (D) { D = null; put(K.hub, null); emit(); } return null; } if (D && D.uid !== uid) D = null; const m = await call("GET", "/me"); D = { uid, at: Date.now(), day: day(), courses: m.courses }; put(K.hub, D); emit(); if (KW) KW.load(force).then(emit); return D; } catch (e) { lastErr = Date.now(); if (e.status === 503) { D = null; put(K.hub, null); emit(); } return D; } finally { busy = null; } })());
  }
  const me = () => (typeof currentUser !== "undefined" && currentUser ? currentUser.id : (ls("cc_course_v1", null) || {}).uid || "");
  // 错题数是「我的课」和「课内学习」合起来的（course-wrong.js）
  const courses = () => { const L = D && D.uid === me() && D.day === day() ? D.courses : []; return KW ? KW.join(L) : L; }, byId = (id) => courses().find((c) => c.id === id) || null;
  const url = (h) => ROOT + "course/" + h;
  // 一句话（作业、通知、课名）说的是哪门课
  const of = (text) => { const L = courses(); return L.length ? CourseDay.about(text, L) || CourseDay.same(text, L) : null; };
  const same = (name) => CourseDay.same(name, courses());
  const todo = () => CourseDay.todo(courses(), day());

  // ---------- 知识点目录：复习排期、思维导图、作业对知识点 ----------
  let T = ls(K.tree, {}) || {};
  async function tree(id) { const c = byId(id), old = T[id]; if (old && c && old.stamp === c.stamp && Date.now() - old.at < 6e5) return old; const v = await call("GET", "/c/" + id); T[id] = { at: Date.now(), stamp: v.course.stamp, name: v.course.name, exam_at: v.course.exam_at, wrong: v.wrong, points: v.points.filter((p) => !p.hidden && p.by !== "talk").map((p) => ({ id: p.id, t: p.title, ch: p.chapter, st: v.state[p.id] || "", n: p.n, e: p.emph })) }; for (const k in T) if (!byId(k) && k !== id) delete T[k]; put(K.tree, T); return T[id]; }
  const trees = () => Promise.all(courses().map((c) => tree(c.id).catch(() => null)));
  // 给「期末复习排期」：还没懂的在前；已经懂的不再排第一轮
  function outline(name) { const c = same(name), t = c && T[c.id]; if (!t || !t.points.length) return null; const left = t.points.filter((p) => p.st !== "ok"); return { name: t.name, src: "course", cid: c.id, all: t.points.length, topics: (left.length ? left : t.points).slice().sort((a, b) => (b.st === "hard") - (a.st === "hard")).map((p) => ({ t: p.t, k: 1, d: 1, id: p.id })), mistakes: t.wrong + (c.kn || 0) }; }
  // 作业最像哪几个知识点：共有的词越长越像
  const SKIP = /^(这个|一个|作业|练习|完成|提交|下周|本周|周[一二三四五六日]|之前|内容|知识|问题|课本|教材|习题|大家|同学|老师|截止|上交)$/;
  function points(text, id) { const t = T[id]; if (!t) return []; const s = String(text).replace(/\s/g, "").toLowerCase(), g = (w) => { const r = new Set(); for (const run of w.toLowerCase().split(/[^\u4e00-\u9fffa-z0-9]+/)) for (let n = 4; n >= 2; n--) for (let i = 0; i + n <= run.length; i++) r.add(run.slice(i, i + n)); return r; }; return t.points.map((p) => { let k = 0; for (const w of g(p.t)) if (!SKIP.test(w) && s.includes(w)) k = Math.max(k, w.length); return { ...p, k }; }).filter((p) => p.k >= 2).sort((a, b) => b.k - a.k || b.e - a.e).slice(0, 3); }

  // ---------- 记：学了什么 → 成长曲线、云宠养料（和勾完成同一份记录） ----------
  const touch = () => put("cc_touched_v1", Date.now());
  function act(key, on = true) { const g = ls("done_log_v1", {}) || {}; if (on ? g[key] : !g[key]) return false; if (on) g[key] = day(); else delete g[key]; put("done_log_v1", g); touch(); if (typeof doneLog !== "undefined") try { doneLog = g; } catch (e) {} DaySrc.push([{ ns: "done_log_v1", k: key, v: on ? g[key] : null, t: Date.now() }]); return true; }
  // 老师布置的练习同时发到了班级作业：在「我的课」做完，班级作业那条也勾上
  async function tickClass(cid, tid) { const it = DaySrc.items().find((r) => !r.done && r.sum.includes(`#/task/${cid}/${tid}`)); if (it) try { await DaySrc.done(it, true); touch(); } catch (e) {} }
  // 今天学了什么（成长页、捞小智用）
  const did = (k = day()) => { const g = ls("done_log_v1", {}) || {}, n = { p: 0, d: 0, t: 0 }; for (const [x, d] of Object.entries(g)) { const m = d === k && /^crs:([pdt])/.exec(x); if (m) n[m[1]]++; } return n; };

  // ---------- 番茄钟：在哪个板块开始都是同一个，专注的时间记到课上 ----------
  const focus = {
    get: () => { const p = ls(K.pomo, null); return p && (p.mode === "focus" || p.mode === "paused") ? p : null; },
    start({ cid = "", name = "", title = "", h = "", len = 25 } = {}) { put(K.pomo, { ...(ls(K.pomo, {}) || {}), len, mode: "focus", end: Date.now() + len * 60000, left: 0, task: [name, title].filter(Boolean).join(" · ") || "专注", cid, h }); touch(); chip(); },
    stop() { put(K.pomo, { ...(ls(K.pomo, {}) || {}), mode: "idle" }); touch(); chip(); },
    // 到点：谁先发现谁记，别的页面看到状态变了就不再记
    finish() { const p = ls(K.pomo, null); if (!p || p.mode !== "focus" || Date.now() < p.end) return null; put(K.pomo, { ...p, mode: "break", end: Date.now() + 5 * 60000 }); const g = ls(K.plog, {}) || {}, k = day(); g[k] = (+g[k] || 0) + 1; put(K.plog, g); const L = [{ ns: K.plog, k, v: g[k], t: Date.now() }]; const m = spent(p); if (m) L.push(m); touch(); DaySrc.push(L); return p; },
  };
  function spent(p) { const c = p.cid || (p.task && (of(p.task) || {}).id); if (!c) return null; const s = ls(K.time, {}) || {}, k = day() + "|" + c; s[k] = (+s[k] || 0) + (+p.len || 25); const old = CoursePlan.add(day(), -120); for (const x in s) if (x.slice(0, 10) < old) delete s[x]; put(K.time, s); return { ns: K.time, k, v: s[k], t: Date.now() }; }
  const minutes = (cid, n = 7) => { const s = ls(K.time, {}) || {}, from = CoursePlan.add(day(), 1 - n); return Object.entries(s).reduce((a, [k, v]) => a + (k.slice(0, 10) >= from && k.slice(11) === cid ? +v : 0), 0); };
  let box = null, timer = 0, over = "";
  function chip() {   // 除了首页（它自己有番茄钟），别的板块右下角一直看得到还剩多久
    if (window.HUB_QUIET) return; if (typeof renderPomo === "function") { if (typeof pomoAdopt === "function") pomoAdopt(); return; } clearTimeout(timer); const f = focus.finish(); if (f) { over = f.task; try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch (e) {} emit(); } const p = focus.get(); if (!p && !over) { if (box) box.hidden = true; return; }
    if (!box) { box = document.createElement("div"); box.id = "focusChip"; box.setAttribute("role", "status"); const st = document.createElement("style"); st.textContent = "#focusChip{position:fixed;right:16px;bottom:calc(150px + env(safe-area-inset-bottom));z-index:60;display:flex;align-items:center;gap:10px;max-width:min(340px,calc(100vw - 32px));padding:8px 8px 8px 14px;border-radius:999px;background:#1c2333;color:#fff;font:500 14px/1.3 system-ui,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.22)}#focusChip[hidden]{display:none}#focusChip b{font-variant-numeric:tabular-nums;font-size:16px}#focusChip span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;opacity:.82}#focusChip button{flex:none;min-height:32px;padding:0 12px;border:0;border-radius:999px;background:rgba(255,255,255,.16);color:inherit;font:inherit;cursor:pointer}#focusChip button:focus-visible{outline:2px solid #fff;outline-offset:2px}@media print{#focusChip{display:none}}"; document.head.append(st); document.body.append(box); box.onclick = (e) => { if (!e.target.closest("button")) return; if (over) over = ""; else focus.stop(); chip(); }; }
    box.hidden = false; const s = p ? Math.max(0, Math.ceil(((p.mode === "paused" ? p.left : p.end - Date.now()) || 0) / 1000)) : 0, h = over && !p ? `<b>专注完成</b><span>起来走走，歇 5 分钟</span><button>好</button>` : `<b>${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}</b><span>${esc(p.task)}</span><button>结束</button>`; if (box.innerHTML !== h) box.innerHTML = h; if (p) { over = ""; timer = setTimeout(chip, p.mode === "paused" ? 5000 : 1000); }
  }

  // ---------- 笔记：记在备忘录里（同一份），带上课和知识点，两边都能翻到 ----------
  const notes = (cid, pid) => (ls("personal_events_v1", []) || []).filter((r) => r && r.crs === cid && !r.dplan && (pid == null || +r.crp === +pid)).map((r) => ({ id: r.id, title: r.subject, text: String(r.note || ""), pid: r.crp || 0 }));
  async function addNote({ cid, pid = 0, title, text }) { const a = ls("personal_events_v1", []) || [], r = { id: "p" + Date.now() + "_c" + Math.floor(Math.random() * 1e4), subject: String(title).slice(0, 60), event_time: "", location: "", note: String(text).slice(0, 4000), done: false, crs: cid, crp: pid }; a.push(r); put("personal_events_v1", a); if (typeof mine !== "undefined") try { mine = a; } catch (e) {} touch(); await DaySrc.push([{ ns: "personal_events_v1", k: r.id, v: r, t: Date.now() }]); return r; }
  async function delNote(id) { const a = (ls("personal_events_v1", []) || []).filter((r) => r && r.id !== id); put("personal_events_v1", a); if (typeof mine !== "undefined") try { mine = a; } catch (e) {} touch(); await DaySrc.push([{ ns: "personal_events_v1", k: id, v: null, t: Date.now() }]); }

  // ---------- 送去别的板块，带着内容过去 ----------
  async function mindmap(id) { const t = await tree(id); if (!t.points.length) throw new Error("这门课还没有知识点，先丢一份课件进来"); const L = ["# " + t.name]; let ch = null; const many = new Set(t.points.map((p) => p.ch)).size > 1; for (const p of t.points) { if (many && p.ch !== ch) { ch = p.ch; L.push("## " + (ch || "其他")); } L.push((many ? "### " : "## ") + p.t + (p.st === "ok" ? "（懂了）" : p.st === "hard" ? "（没懂）" : "")); for (const n of notes(id, p.id).slice(0, 3)) L.push("- " + n.text.replace(/\s+/g, " ").slice(0, 60)); } put(K.inbox, { t: Date.now(), cid: id, title: t.name, text: L.join("\n") }); if (typeof showView === "function" && document.querySelector('[data-view="mindmap"]')) { showView("mindmap"); const f = document.querySelector("#mmBox iframe"); if (f) f.contentWindow.postMessage({ mmb: 1, t: "inbox" }, location.origin); } else location.href = ROOT + "index.html#mindmap"; return t.points.length; }
  // 程序题去写代码：题目、开头的代码带过去；写完点「交回练习」，代码和运行结果自动填回来
  const langOf = (s) => (/iostream|cout|cin\s*>>|std::|vector</.test(s) ? "cpp" : /\bdef |print\(|input\(|python/i.test(s) && !/printf/.test(s) ? "python" : "c");
  function code(q) { const stem = String(q.stem).replace(/〔[^〕]*〕/g, ""), m = /(#include[\s\S]+\})\s*$/.exec(stem) || /```\w*\n([\s\S]+?)```/.exec(stem); put(K.task, { t: Date.now(), q: q.id, title: q.title || "练习题", desc: m ? stem.replace(m[0], "").trim() || stem : stem, lang: langOf(stem + " " + (q.course || "")), code: q.code || (m ? m[1].trim() + "\n" : ""), back: q.back || "" }); return ROOT + "code/run/#course"; }

  addEventListener("storage", (e) => { if (e.key === K.hub) { D = ls(K.hub, null); emit(); } else if (e.key === K.pomo) chip(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { chip(); if (D || uid) refresh(); } });
  window.Hub = { ROOT, call, refresh, courses, byId, of, same, todo, tree, trees, outline, points, act, tickClass, did, focus, spent, minutes, notes, addNote, delNote, mindmap, code, url, on: (f) => subs.push(f), K, ls, put, esc, chip, day };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", chip); else setTimeout(chip, 0);
})();
