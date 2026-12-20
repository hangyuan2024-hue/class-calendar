/* 我的课 · 一天怎么过：课表 + 空档 + 该学的 + 要交的，排成一条时间线（不调用大模型，规则写死）
 *   下半部分的 DaySrc 负责读课表、班级事项、我的事项（和首页同一份数据），上半部分的 CourseDay 只算，不碰网页，测试也用它
 * 课表的周次、调课规则和 courses.js 一致，改了要一起换 */
(function (root, f) { if (typeof module === "object" && module.exports) module.exports = f(require("./plan.js")); else root.CourseDay = f(root.CoursePlan); })(typeof self !== "undefined" ? self : this, function (P) {
  "use strict";
  const T = { winter: ["08:00-08:50", "09:00-09:50", "10:10-11:00", "11:10-12:00", "14:00-14:50", "15:00-15:50", "16:10-17:00", "17:10-18:00", "19:10-20:00", "20:10-21:00"], summer: ["08:00-08:50", "09:00-09:50", "10:10-11:00", "11:10-12:00", "14:30-15:20", "15:30-16:20", "16:40-17:30", "17:40-18:30", "19:40-20:30", "20:40-21:30"] };
  const WEEK1 = "2026-09-14", MAXW = 20, RE = /^\d{2}:\d{2}-\d{2}:\d{2}$/, okT = (a) => Array.isArray(a) && a.length >= 4 && a.every((x) => RE.test(x));
  const min = (t) => { const m = /^(\d{1,2}):(\d{2})/.exec(t || ""); return m ? +m[1] * 60 + +m[2] : null; }, hm = (n) => ("0" + Math.floor(n / 60)).slice(-2) + ":" + ("0" + (n % 60)).slice(-2);

  // ---------- 课表 ----------
  function weeks(str) {
    const s = new Set(), t = typeof str === "string" ? str.trim() : ""; if (!t) { for (let i = 1; i <= 16; i++) s.add(i); return s; }
    const m = t.match(/^(\d+)\s*[-–—~至]\s*(\d+)\s*[（(]?\s*(单|双)\s*[）)]?$/); if (m) { for (let i = +m[1]; i <= +m[2] && i <= 30; i++) if ((m[3] === "单") === (i % 2 === 1)) s.add(i); return s; }
    for (const p of t.split(/[,，、;；\s]+/)) { const r = p.match(/^(\d+)\s*[-–—~至]\s*(\d+)$/); if (r) { const a = Math.min(+r[1], +r[2]), b = Math.max(+r[1], +r[2]); for (let i = a; i <= b && i <= 30; i++) s.add(i); } else if (/^\d+$/.test(p) && +p <= 30) s.add(+p); } return s;
  }
  function times(mode, custom, org, now) {   // 学校统一作息 > 冬夏两套
    const d = (org && org.data) || {}, t = (now.getMonth() + 1) * 100 + now.getDate(), md = (s, z) => { const m = /^(\d{2})-(\d{2})$/.exec(s || ""); return m ? +m[1] * 100 + +m[2] : z; }, sf = md(d.summer_from, 501), wf = md(d.winter_from, 1001);
    const o = !okT(d.summer) ? (okT(d.winter) ? d.winter : null) : !okT(d.winter) ? d.summer : (sf < wf ? t >= sf && t < wf : t >= sf || t < wf) ? d.summer : d.winter;
    return mode === "custom" && okT(custom) ? custom : o && (!mode || mode === "school") ? o : T[mode] || T[now.getMonth() >= 4 && now.getMonth() <= 9 ? "summer" : "winter"];
  }
  function classesOn(k, s) {
    if (!s || !Array.isArray(s.courses)) return []; const A = (Array.isArray(s.adj) ? s.adj : []).filter((a) => a && a.date === k), w1 = /^\d{4}-\d{2}-\d{2}$/.test(s.week1 || "") ? s.week1 : WEEK1, tm = okT(s.times) ? s.times : T.winter;
    const base = (d) => { const n = P.diff(d, w1), w = Math.floor(n / 7) + 1, p = d.split("-"), wd = (new Date(+p[0], p[1] - 1, +p[2]).getDay() + 6) % 7; return w < 1 || w > MAXW ? [] : s.courses.filter((c) => c && c.name && +c.day === wd && (Array.isArray(c.wl) && c.wl.length ? c.wl.includes(w) : weeks(c.weeks).has(w))); };
    const sw = A.find((a) => a.type === "swap"); let l = A.some((a) => a.type === "off") ? [] : base(sw ? sw.from : k);
    for (const a of A) if (a.type === "cancel") l = l.filter((c) => !(c.name === a.name && (!a.start || +a.start === +c.start))); for (const a of A) if (a.type === "add" && a.name) l = [...l, { ...a, end: a.end || a.start }];
    const r = l.map((c) => ({ name: String(c.name), where: String(c.location || ""), teacher: String(c.teacher || ""), a: min((tm[c.start - 1] || "").split("-")[0]), b: min((tm[c.end - 1] || "").split("-")[1]) })).filter((c) => c.a != null && c.b != null && c.b > c.a).sort((x, y) => x.a - y.a);
    const out = []; for (const c of r) { const q = out[out.length - 1]; if (q && q.name === c.name && q.where === c.where && c.a - q.b <= 25) q.b = Math.max(q.b, c.b); else out.push({ ...c }); } return out;   // 连着上的两节合成一条
  }

  // ---------- 课名对得上吗：「大学英语（3）」=「大学英语3」，「C语言」=「C 语言程序设计」；「大学英语」≠「大学物理」 ----------
  const norm = (s) => String(s || "").replace(/[（(【\[][^）)】\]]*[）)】\]]/g, "").replace(/[\s·、，,\-—_《》]/g, "").toLowerCase().replace(/(?:[ⅰⅱⅲⅳ一二三四]|[0-9]|上|下)$/, "");
  function same(name, list) {
    const a = norm(name); if (!a) return null; let best = null, sc = 0;
    for (const c of list) { const b = norm(c.name); if (!b) continue; const s = a === b ? 1 : Math.min(a.length, b.length) >= 2 && (a.includes(b) || b.includes(a)) && !/实验|实践|实训/.test(a.replace(b, "") + b.replace(a, "")) ? Math.min(a.length, b.length) / Math.max(a.length, b.length) : 0; if (s > sc) { sc = s; best = c; } }
    return sc >= 0.3 ? best : null;
  }
  // 一句通知、作业说的是哪门课
  const GEN = /大学|基础|概论|原理|程序设计|设计|技术|导论|应用|实验/g;
  function about(text, list) {
    const t = String(text || "").replace(/[\s·]/g, "").toLowerCase(); let best = null, n = 0;
    for (const c of list) { const b = norm(c.name), core = b.replace(GEN, ""); let s = b.length >= 2 && t.includes(b) ? 100 + b.length : core.length >= 2 && t.includes(core) ? 50 + core.length : 0; if (!s) { const ab = { 高等数学: ["高数", "数学作业"], 线性代数: ["线代"], 概率论与数理统计: ["概率论"], 大学英语: ["英语"], 大学物理: ["物理"], 思想道德与法治: ["思修"], 马克思主义基本原理: ["马原"], 中国近现代史纲要: ["近代史", "史纲"], 数据结构: ["数据结构"] }; for (const k in ab) if (b.includes(k) && ab[k].some((x) => t.includes(x))) s = 40; } if (s > n) { n = s; best = c; } }
    return best;
  }

  // ---------- 排时间 ----------
  const REST = [[720, 800], [1070, 1130]], START = 480, END = 1350;   // 吃饭的时候不排；晚上 22:30 以后不排
  const COST = { push: 10, review: 0, hard: 10, learn: 12, todo: 30, lost: 0, task: 0 };
  /* o：{ now（分钟）, classes: classesOn 的结果, tasks: [{ kind, min, … }]（已经按先后排好）, gapMin }
   * 回：{ lines: [{ t:"class", a, b, st:"past|now|next", … } | { t:"free", a, b, tasks:[{…, at}] }], left: 排不下的, on: 正在上的, next: 下一节, after: 刚下的 } */
  function line(o) {
    const now = o.now, cls = o.classes.map((c) => ({ t: "class", ...c, st: now >= c.b ? "past" : now >= c.a ? "now" : "next" })), busy = [...cls.map((c) => [c.a - 10, c.b + 5]), ...REST].sort((x, y) => x[0] - y[0]), free = [];
    let p = Math.max(START, Math.ceil(now / 5) * 5); for (const [a, b] of busy) { if (a - p >= (o.gapMin || 15) && p < END) free.push({ t: "free", a: p, b: Math.min(a, END), tasks: [] }); p = Math.max(p, b); } if (END - p >= 15) free.push({ t: "free", a: p, b: END, tasks: [] });
    const Q = o.tasks.slice(); for (const g of free) { let at = g.a, used = 0; for (let i = 0; i < Q.length; ) { const x = Q[i]; if (x.by && x.by <= at) { i++; continue; } if (at + x.min <= g.b && used + x.min <= 100) { g.tasks.push({ ...x, at }); at += x.min + 5; used += x.min; Q.splice(i, 1); } else i++; } if (g.tasks.length) g.b = Math.min(g.b, at - 5); }
    const on = cls.find((c) => c.st === "now") || null, next = cls.find((c) => c.st === "next") || null, done = cls.filter((c) => c.st === "past"), af = done[done.length - 1] || null;
    return { lines: [...cls, ...free.filter((g) => g.tasks.length)].sort((x, y) => x.a - y.a), left: Q, on, next, after: af && now - af.b <= 120 ? af : null };
  }
  // 今天这几门课要学什么：me 是接口 /me 给的，排好先后。我的课「今天」、首页「今天怎么过」、捞小智都用它
  const dname = (k, t) => { const n = P.diff(k, t); return n === 0 ? "今天" : n === 1 ? "明天" : n === 2 ? "后天" : +k.slice(5, 7) + "月" + +k.slice(8) + "日"; };
  function todo(cs, today) {
    const T = []; for (const c of cs) { const p = c.plan, N = (i) => c.names[i] || { t: "", why: "" }, add = (w, kind, x) => T.push({ w, kind, c, min: COST[kind], ...x });
      for (const t of c.tasks || []) if (P.diff(t.due.slice(0, 10), today) <= 2) add(-1, "task", { min: t.n ? Math.min(45, Math.max(5, t.left * 2)) : 10, h: `#/task/${c.id}/${t.id}`, t: t.title, s: t.over ? "过了截止时间，还能补" : dname(t.due.slice(0, 10), today) + " " + t.due.slice(11) + " 截止", k: "布置", due: t.due, by: !t.over && t.due.slice(0, 10) === today ? min(t.due.slice(11)) : 0 });
      if (c.push) add(0, "push", { h: `#/p/${c.id}/${c.push.point}`, t: "老师发来：" + (N(c.push.point).t || "补充讲解"), s: c.push.note, k: "老师" });
      if (c.lost) add(0.5, "lost", { min: Math.min(25, c.lost.n * 4), h: `#/lesson/${c.id}/${c.lost.file}`, t: `课上没听懂的 ${c.lost.n} 处`, s: "回到老师讲那句话的地方", k: "回看" });
      const rv = p.review.length + (c.knDue || 0);   // knDue：课内学习里记的错题，今天排几道（course-wrong.js）
      if (rv) add(1, "review", { min: Math.min(25, Math.max(5, rv * 2)), h: `#/do/${c.id}/today`, t: `复习 ${rv} 道做过的题`, s: "隔几天再做一次，才记得牢", k: "复习" });
      p.hard.forEach((i) => add(2, "hard", { h: `#/p/${c.id}/${i}`, t: N(i).t, s: "你标过「没懂」", k: "没懂" }));
      p.learn.forEach((i) => add(3, "learn", { h: `#/p/${c.id}/${i}`, t: N(i).t, s: N(i).why, k: "新学" }));
    }
    const near = (c) => (c.plan.left == null ? 99 : c.plan.left); return T.sort((a, b) => (a.w < 0 && b.w < 0 ? (a.due < b.due ? -1 : 1) : a.w < 0 ? -1 : b.w < 0 ? 1 : near(a.c) - near(b.c) || a.w - b.w));
  }
  // 作业、考核里今明两天要交的，也占时间
  function soon(items, today) { return items.filter((r) => !/考试/.test(r.type) && /作业|考核|我的/.test(r.type) && P.diff(r.at.slice(0, 10), today) <= 1).slice(0, 3).map((r) => ({ kind: "todo", min: COST.todo, t: r.name, s: "", k: r.type === "我的" ? "要做" : r.type, key: r.k, day: r.at.slice(0, 10), by: P.diff(r.at.slice(0, 10), today) === 0 && r.at.length > 10 ? min(r.at.slice(11)) : 0 })); }
  // 录音几点开始（毫秒）：end 是文件的修改时间，cls 是那天这门课（没课表传 null）。推出来的和上课时间差太远，就用上课时间
  function began(end, secs, cls) {
    const g = end - secs * 1000; if (!cls) return g; const d = new Date(end), at = (n) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), Math.floor(n / 60), n % 60).getTime(), ok = cls.find((c) => g >= at(c.a) - 20 * 60e3 && g <= at(c.b)); if (ok) return g;
    const past = cls.filter((c) => at(c.a) < end); return past.length ? at(past[past.length - 1].a) : 0;   // 那天没有这门课：多半是转发来的，不猜
  }
  return { began, classesOn, weeks, times, same, about, line, todo, soon, norm, min, hm, COST };
});

if (typeof window !== "undefined" && typeof document !== "undefined") window.DaySrc = (function () {
  "use strict";
  const js = (v, d) => { try { const x = JSON.parse(v); return x == null ? d : x; } catch (e) { return d; } }, ls = (k, d) => { try { return js(localStorage.getItem(k), d); } catch (e) { return d; } }, put = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  const K = "personal_course_schedule_", day = () => CoursePlan.key(new Date());
  // 课表放在首页的插件存储里（IndexedDB，打不开时在 localStorage）
  function store() {
    return new Promise((ok) => { const bad = () => { const o = {}; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith("pfs:course-schedule:")) o[k.slice(20)] = localStorage.getItem(k); } } catch (e) {} ok(o); };
      try { const r = indexedDB.open("cc_plugin_fs", 1); r.onupgradeneeded = () => r.result.createObjectStore("kv"); r.onerror = r.onblocked = bad; r.onsuccess = () => { const o = {}, db = r.result; try { const q = db.transaction("kv", "readonly").objectStore("kv").openCursor(IDBKeyRange.bound("course-schedule\u0000", "course-schedule\u0000\uffff")); q.onsuccess = () => { const c = q.result; if (c) { o[String(c.key).slice(16)] = c.value; c.continue(); } else { db.close(); ok(o); } }; q.onerror = () => { db.close(); ok(o); }; } catch (e) { db.close(); ok(o); } }; } catch (e) { bad(); } });
  }
  let TT = null, ttAt = 0;
  async function table(uid) {
    if (TT && TT.uid === uid && Date.now() - ttAt < 60000) return TT.v; const s = await store(), c = js(s[K + "courses_v1"], []), org = ls("org_schedule_cache_v1", null); let v = null;
    if (Array.isArray(c) && c.length) v = { courses: c, week1: js(s["plg_course-schedule_week1"], ""), adj: js(s[K + "adjust_v1"], []), times: CourseDay.times(s[K + "time_mode_v1"] || "", js(s[K + "custom_times_v1"], null), org, new Date()) };
    else if (uid) try { const r = await CCAuth.rpc("courses_get"); if (r && (r.courses || []).length) { const m = r.meta || {}; v = { courses: r.courses, week1: m.week1, adj: m.adj, times: CourseDay.times(m.times && m.times.length >= 4 ? "custom" : "", m.times, org, new Date()) }; } } catch (e) { return null; }   // 这台设备没开过首页：直接拿云端那份
    TT = { uid, v }; ttAt = Date.now(); return v;
  }
  // 班级事项：首页存的那份太旧就自己拿一次，顺便更新首页那份
  let got = 0;
  async function fresh(uid) {
    const c = ls("class_cache_v1", null), cid = ls("current_class_v1", null) || (c && c.classId); if (!uid || !cid || Date.now() - got < 600000) return false; got = Date.now();
    try { const x = await CCAuth.rpc("class_ctx", { cid }); if (!x || !Array.isArray(x.items)) return false; const ch = !c || c.classId !== cid || JSON.stringify(c.records) !== JSON.stringify(x.items); put("class_cache_v1", { classId: cid, records: x.items, at: new Date().toLocaleString("zh-CN", { hour12: false }) }); return ch; } catch (e) { return false; }
  }
  // 还没到期的事：班级通知、作业、我的事项（做完、隐藏的不要）
  function items(all) {
    const c = ls("class_cache_v1", null), mk = ls("personal_marks_v1", {}) || {}, L = [];
    for (const r of (c && c.records) || []) { const k = "c" + r.id, m = mk[k] || {}; if (m.hidden) continue; L.push({ k, type: r.msg_type || "通知", name: r.subject || "", sum: r.summary || "", at: String(r.event_time || "").slice(0, 16), done: !!m.done }); }
    for (const r of ls("personal_events_v1", []) || []) if (r && r.id && !(r.dplan && r.crs /* 期末复习排期按这门课排的，我的课自己会排，不重复列 */)) L.push({ k: String(r.id), mine: 1, rep: r.rep || "", type: r.msg_type || "我的", name: r.subject || "", sum: r.summary || "", at: String(r.event_time || "").slice(0, 16), done: !!r.done });
    return L.filter((r) => r.name && /^\d{4}-\d{2}-\d{2}/.test(r.at) && (all || (!r.done && CoursePlan.diff(r.at.slice(0, 10), day()) >= 0))).sort((a, b) => (a.at.padEnd(16, "~") < b.at.padEnd(16, "~") ? -1 : 1));
  }
  // 勾完成：和首页写在同一个地方，并传到账号里，别的设备也会变
  async function push(L) {
    if (ls("sync_mode_v1", "") === "local") return;
    try { await CCAuth.rpc("udata_push", { p: L }); } catch (e) { const o = ls("sync_outbox_v1", {}) || {}; for (const x of L) o[x.ns + "\u0001" + x.k] = x; put("sync_outbox_v1", o); }   // 没传上去：留给首页下次传
  }
  async function done(it, on) {
    const t = Date.now(), L = [];
    if (it.mine) {
      const a = ls("personal_events_v1", []) || [], x = a.find((r) => String(r.id) === it.k); if (!x) throw new Error("这件事在别的地方删掉了");
      const next = on && window.MemoCore ? MemoCore.complete(x, day()) : null; if (next) Object.assign(x, next); else x.done = !!on; put("personal_events_v1", a); if (!x.local) L.push({ ns: "personal_events_v1", k: it.k, v: x, t }); if (next) it.moved = next.event_time;
    } else {
      if (on && it.type === "作业") { const cid = ls("current_class_v1", null) || (ls("class_cache_v1", null) || {}).classId; let r = null; try { r = await CCAuth.rpc("hw_my", { p_cid: cid }); } catch (e) {} const s = r && (r.subs || {})[it.k.slice(1)]; if (r && r.mode && r.mode !== "off" && !(s && /pending|approved/.test(s.status))) throw new Error("这个班的作业要交了、老师通过才算完成。用微信小程序「捞捞课程表」点开这项作业提交"); }
      const m = ls("personal_marks_v1", {}) || {}; m[it.k] = { ...(m[it.k] || {}), done: !!on }; put("personal_marks_v1", m); L.push({ ns: "personal_marks_v1", k: it.k, v: m[it.k], t });
    }
    if (!it.moved) { const g = ls("done_log_v1", {}) || {}; if (on) g[it.k] = day(); else delete g[it.k]; put("done_log_v1", g); L.push({ ns: "done_log_v1", k: it.k, v: on ? day() : null, t }); }
    await push(L);
  }
  return { table, fresh, items, done, push };
})();
