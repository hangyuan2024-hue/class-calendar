/* home-course.js —— 首页这一侧把「课」接进来：今天怎么过、作业对到知识点、考试和练习进日历、成长按课看、老师看全班卡在哪
 * 数据都问 course-hub.js 要；服务器没开「我的课」时，首页和以前一样 */
(function () {
  "use strict";
  const H = window.Hub; if (!H || typeof CourseDay === "undefined" || !CourseDay.todo || !CourseDay.soon) return;   // 文件没传全时，首页照旧
  const $h = (id) => document.getElementById(id), E = H.esc, hm = CourseDay.hm, day = H.day, SK = "day_box_v1";
  let tab = null, tabUid = null, open = false;
  const stu = () => !teacherMode() && !workMode(), on = () => !!currentUser && H.courses().length > 0;
  const ago = (k) => CoursePlan.diff(k, day());

  // ---------- 考试、老师布置的练习：进首页、作业、日历、提醒、四象限 ----------
  window.courseItems = () => {
    if (!on()) return []; const L = [], has = (s) => classRecords.some((r) => String(r.summary || "").includes(s) || String(r.original || "").includes(s));
    for (const c of H.courses()) {
      if (c.exam_at && ago(c.exam_at) >= 0 && !classRecords.concat(mine).some((r) => /考试|期末|期中|测验|考查/.test((r.subject || "") + (r.summary || "")) && String(r.event_time || "").slice(0, 10) === c.exam_at && CourseDay.about((r.subject || "") + (r.summary || ""), [c]))) L.push({ _key: "kx_e_" + c.id, id: "kx_e_" + c.id, _study: "crs:#/c/" + c.id, _course: c.id, msg_type: "考试", subject: c.name + " 考试", summary: (c.exam_scope ? "范围：" + c.exam_scope + "。" : "") + `${c.points} 个知识点，懂了 ${c.plan.done} 个`, event_time: c.exam_at, location: "" });
      if (!c.boss) for (const t of c.tasks || []) if (!has(`#/task/${c.id}/${t.id}`)) L.push({ _key: "kx_t_" + c.id + "_" + t.id, id: "kx_t_" + c.id + "_" + t.id, _study: `crs:#/task/${c.id}/${t.id}`, _course: c.id, _task: 1, msg_type: "作业", subject: c.name + " · " + t.title, summary: t.n ? `还有 ${t.left} 道，做完自动打勾` : "看完就行", event_time: t.due, location: "" });
    }
    return L;
  };
  const go0 = window.openStudyItem; window.openStudyItem = (ref) => { if (/^crs:/.test(ref)) location.href = H.url(ref.slice(4)); else if (go0) go0(ref); };
  // 一件事下面的按钮：去做、对到知识点、要思路、写代码、专注
  window.courseOps = (r) => {
    if (!currentUser) return ""; const k = E(r._key), text = [r.subject, r.summary, r._note].filter(Boolean).join(" ");
    if (r._course) return `<button class="link" data-act="study" data-k="${k}">${r._task ? "📚 去做" : "📚 打开这门课"}</button>`;
    if (r.crs && H.byId(r.crs)) return `<a class="link" href="${E(H.url(r.crp ? `#/p/${r.crs}/${r.crp}` : `#/c/${r.crs}`))}">📚 回到知识点</a>`;
    if (r._study || !(r.msg_type === "作业" || /作业|实验|上机|习题|报告/.test(text))) return ""; const tk = /#\/task\/([a-z0-9]{12})\/(\d+)/.exec(text); if (tk) return `<a class="link" href="${E(H.url(tk[0]))}">📚 去做</a>`;
    const c = H.of(text); if (!c) return ""; const P = H.points(text, c.id).slice(0, 2);
    return `${P.map((p) => `<a class="link" href="${E(H.url(`#/p/${c.id}/${p.id}`))}">📖 ${E(p.t)}</a>`).join("")}<a class="link" href="${E(H.url(`#/think/${c.id}/${encodeURIComponent(text.slice(0, 300))}`))}">💡 要点思路</a>${/程序|代码|编程|上机|C ?语言|Python|C\+\+|数据结构|算法/i.test(text + c.name) ? `<button class="link" data-hc="code" data-k="${k}">⌨ 去写代码</button>` : ""}<button class="link" data-hc="split" data-k="${k}">🪜 拆成几步</button><button class="link" data-hc="focus" data-k="${k}">🍅 专注做</button>`;
  };

  // ---------- 今天怎么过 ----------
  const COLOR = { task: "task", push: "task", lost: "hard", review: "rev", hard: "hard", learn: "new", todo: "todo" };
  async function table() { const u = (currentUser || {}).id || ""; if (tabUid !== u) { tab = null; tabUid = u; } const t = await DaySrc.table(u).catch(() => null); if (JSON.stringify(t) !== JSON.stringify(tab)) { tab = t; draw(); } }
  function plan() {
    const d = ccDate(), now = d.getHours() * 60 + d.getMinutes(), cls = CourseDay.classesOn(day(), tab), T = H.todo();
    const soon = CourseDay.soon(allItems().filter((r) => !r._done && !r._course && !(r.dplan && r.crs) && !r._plugin && r._p && ago(r._p.day) >= 0).map((r) => ({ k: r._key, type: r._mine && r.msg_type === "个人" ? "我的" : r.msg_type, name: r.subject || r.summary || "", at: r._p.day + (r._p.time ? " " + r._p.time : "") })).sort((a, b) => (a.at.padEnd(16, "~") < b.at.padEnd(16, "~") ? -1 : 1)), day());
    return { now, cls, T, soon, L: CourseDay.line({ now, classes: cls, tasks: [...soon, ...T] }) };
  }
  const task = (x) => { const h = x.c ? `href="${E(H.url(x.h))}"` : `href="#" data-hc="open" data-k="${E(x.key)}"`; return `<div class="dy-t"><a ${h}><i class="${COLOR[x.kind] || "new"}">${E(x.k)}</i><span><b>${E(x.t)}</b><small>${E([x.c ? x.c.name : "", x.s, `约 ${x.min} 分钟`].filter(Boolean).join("，"))}</small></span></a>${x.c ? `<button type="button" data-hc="foc" data-c="${E(x.c.id)}" data-n="${E(x.c.name)}" data-t="${E(x.t)}" data-h="${E(x.h)}" aria-label="专注学「${E(x.t)}」" title="开一个番茄钟专注学">🍅</button>` : ""}</div>`; };
  function draw() {
    const box = $h("dayBox"); if (!box) return; if (!currentUser || !stu()) { box.hidden = true; return; }
    const P = plan(), cs = H.courses(), any = cs.some((c) => c.points); if (!P.cls.length && !cs.length) { box.hidden = true; return; } box.hidden = false;
    const rows = P.L.lines.filter((x) => !(x.t === "class" && x.st === "past")), n = open ? 99 : 5; let used = 0; const out = [];
    for (const x of rows) { if (used >= n) break; if (x.t === "class") { used++; const m = H.same(x.name); out.push(`<li class="cl ${x.st}"><time>${hm(x.a)}</time><div><span><b>${E(x.name)}</b><small>${E([x.where, x.st === "now" ? `正在上，到 ${hm(x.b)} 下课` : "到 " + hm(x.b)].filter(Boolean).join("，"))}</small></span><a href="${E(H.url(m ? (x.st === "now" || x.a - P.now <= 15 ? `#/live/${m.id}` : `#/c/${m.id}`) : "#/from/" + encodeURIComponent(x.name)))}">${m ? (x.st === "now" || x.a - P.now <= 15 ? "进课堂" : "翻开") : "学这门课"}</a></div></li>`); } else { const tt = x.tasks.slice(0, n - used); used += tt.length; out.push(`<li><time>${hm(x.a)}</time><div class="ts">${tt.map(task).join("")}</div></li>`); } }
    const all = rows.reduce((a, x) => a + (x.t === "class" ? 1 : x.tasks.length), 0), left = all - used + P.L.left.length, dn = H.did(), f = P.L.after && H.same(P.L.after.name), min = cs.reduce((a, c) => a + H.minutes(c.id, 1), 0);
    const head = [P.cls.length ? `${P.cls.length} 节课` : tab ? "今天没有课" : "", P.T.length ? `${P.T.length} 件要学` : any ? "该学的都学完了" : "", P.soon.length ? `${P.soon.length} 件要交` : ""].filter(Boolean).join("，"), got = [dn.p ? `学懂 ${dn.p} 个知识点` : "", dn.d + dn.t ? `做完 ${dn.d + dn.t} 组题` : "", min ? `专注 ${min} 分钟` : ""].filter(Boolean).join("，");
    box.innerHTML = `<div class="dy-h"><h3>今天怎么过</h3><span>${E(head)}</span><a href="${E(H.url(""))}">我的课</a></div>
      ${f && !P.L.on && (f.boss || f.open_upload) && !f.working ? `<p class="dy-tip">刚上完 ${E(P.L.after.name)}，把今天的课件、录音丢进来，晚上照着复习。<a href="${E(H.url("#/up/" + f.id))}">丢进来</a></p>` : ""}
      ${out.length ? `<ol>${out.join("")}</ol>` : `<p class="dy-no">${any ? "今天没有别的安排了，早点休息。" : ""}</p>`}
      ${left > 0 || open ? `<button type="button" class="dy-more" data-hc="more">${open ? "收起" : `还有 ${left} 件`}</button>` : ""}
      ${!any ? `<p class="dy-tip">${cs.length ? "给你的课丢一份课件进来" : "挑一门课，把课件、复习题丢进来"}，这里就会按你的空档排好每天学什么。<a href="${E(H.url(cs.length ? "#/up/" + cs[0].id : ""))}">${cs.length ? "去丢资料" : "去建课"}</a></p>` : ""}
      ${any ? `<div class="dy-c">${cs.filter((c) => c.points).map((c) => `<a href="${E(H.url("#/c/" + c.id))}"><b>${E(c.name)}</b><span class="bar"><i style="width:${Math.round((100 * c.plan.done) / c.points)}%"></i></span><small>${[`${c.plan.done} / ${c.points}`, c.wrong ? `错题 ${c.wrong}` : "", c.plan.left != null ? (c.plan.left ? `${c.plan.left} 天后考` : "今天考") : ""].filter(Boolean).join("，")}</small></a>`).join("")}</div>` : ""}
      ${got ? `<p class="dy-got">今天已经${E(got)}</p>` : ""}`;
  }
  // 首页最上面那张「接下来」：没有马上要赶的事，就是该学的第一件
  window.courseHero = () => { if (!on() || !stu()) return null; const x = H.todo()[0]; return x ? { id: "crs:" + x.h, label: x.k === "布置" ? "老师布置" : "该学了", cls: "", title: x.t, sub: [x.c.name, x.s].filter(Boolean).join(" · "), cd: `约 ${x.min} 分钟`, open: "", key: "", href: H.url(x.h) } : null; };

  // ---------- 成长：按课看 ----------
  function growth() {
    const v = document.querySelector('.view[data-view="growth"]'); if (!v || !v.classList.contains("on")) return; let b = $h("gCourse"); const cs = H.courses().filter((c) => c.points && !(c.boss && teacherMode())); if (!cs.length || !currentUser) { if (b) b.remove(); return; }
    if (!b) { b = document.createElement("div"); b.id = "gCourse"; b.className = "g-course surface"; v.querySelector(".sec-h").before(b); }
    b.innerHTML = `<h3>这些课学到哪了</h3>${cs.map((c) => { const m = H.minutes(c.id); return `<a href="${E(H.url("#/c/" + c.id))}"><b>${E(c.name)}</b><span class="bar"><i style="width:${Math.round((100 * c.plan.done) / c.points)}%"></i></span><small>${[`懂了 ${c.plan.done} / ${c.points}`, m ? `这周专注 ${m} 分钟` : "", c.wrong ? `还有 ${c.wrong} 道错题` : ""].filter(Boolean).join("，")}</small></a>`; }).join("")}<p>学懂一个知识点、做完一组题，都算进上面的成长曲线，也会变成云宠的养料。</p>`;
  }
  // ---------- 老师：教学工作台里直接看到全班卡在哪 ----------
  let TC = null, tcAt = 0;
  async function teach() {
    const home = $h("teachHome"), cs = H.courses().filter((c) => c.boss && c.points); if (!home || !teacherMode() || !cs.length) { const o = $h("teachCourse"); if (o) o.remove(); return; }
    let b = $h("teachCourse"); if (!b) { b = document.createElement("section"); b.id = "teachCourse"; b.className = "g-course surface"; home.after(b); }
    const paint = () => { b.innerHTML = `<h3>全班卡在哪</h3>${cs.map((c) => { const x = TC && TC[c.id]; return `<div class="tc"><a href="${E(H.url("#/class/" + c.id))}"><b>${E(c.name)}</b><small>${!x ? "正在看…" : x.err ? "没拿到" : x.top.length ? x.top.map((t) => E(t.title)).join("、") : x.students ? "还看不出来，做题的人不到 3 个" : "还没有同学加入"}</small></a><a class="btn sm" href="${E(H.url(`#/give/${c.id}` + (x && x.top && x.top[0] ? "/" + x.top[0].id : "")))}">布置练习</a></div>`; }).join("")}<p>只看得到有多少人，看不到是谁。</p>`; }; paint();
    if (Date.now() - tcAt > 3e5) { tcAt = Date.now(); const R = {}; await Promise.all(cs.map((c) => H.call("GET", `/c/${c.id}/class`).then((x) => (R[c.id] = { top: x.top, students: x.students }), () => (R[c.id] = { err: 1 })))); TC = R; paint(); }
  }

  // ---------- 点击 ----------
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-hc]"); if (!b) return; e.preventDefault(); const a = b.dataset.hc, r = b.dataset.k && allItems().find((x) => x._key === b.dataset.k);
    if (a === "more") { open = !open; draw(); }
    else if (a === "foc") { focusOn({ cid: b.dataset.c, name: b.dataset.n, title: b.dataset.t, h: b.dataset.h }); location.href = H.url(b.dataset.h); }
    else if (a === "open" && r) { showView(r.msg_type === "作业" ? "homework" : "calendar"); if (r._p && r.msg_type !== "作业") $("jumpDate").onchange({ target: { value: r._p.day } }); else setTimeout(() => { const row = document.querySelector(`.view.on [data-row="${CSS.escape(r._key)}"]`); if (row) { if (!row.classList.contains("open")) { agendaOpen.add(r._key); row.classList.add("open"); } row.scrollIntoView({ block: "center" }); } }, 60); }
    else if (a === "focus" && r) { const c = H.of([r.subject, r.summary].join(" ")); focusOn({ cid: c ? c.id : "", title: r.subject || r.summary || "" }); showView("plan"); setTimeout(() => $("pomoSec").scrollIntoView({ block: "start" }), 120); }
    else if (a === "code" && r) { const c = H.of([r.subject, r.summary].join(" ")); location.href = H.code({ id: r._key, title: r.subject || "作业", stem: [r.subject, r.summary].filter(Boolean).join("\n"), course: c ? c.name : "", back: "index.html" }); }
    else if (a === "split" && r) { const c = H.of([r.subject, r.summary].join(" ")); showView("project"); setTimeout(() => { const set = (i, v) => { const el = $h(i); if (el && v) el.value = v; }; set("dpTitle", r.subject || r.summary); set("dpCourse", c && c.name); set("dpDue", r._p && r._p.day >= day() ? r._p.day : ""); set("dpDueT", r._p && r._p.time); set("dpReq", r.summary || r.subject); }, 60); }
  });
  function focusOn(o) { const p = H.ls(H.K.pomo, {}) || {}; H.focus.start({ ...o, len: +p.len || 25 }); pomoAdopt(); }

  // ---------- 别的页面改了记录，回到首页时接上 ----------
  let seen = Date.now();
  window.courseAdopt = () => { if ((+H.ls("cc_touched_v1", 0) || 0) <= seen) return; seen = Date.now(); doneLog = load(LS_DONE_LOG, {}); pomoLog = load(LS_POMO_LOG, {}); mine = load(LS_MINE, []); marks = load(LS_MARK, {}); pomoAdopt(); H.refresh(true); renderAll(); };
  addEventListener("pageshow", courseAdopt); document.addEventListener("visibilitychange", () => { if (!document.hidden) { courseAdopt(); table(); } }); addEventListener("storage", (e) => { if (e.key === "cc_touched_v1") courseAdopt(); });

  let last = "", t0 = 0; const paint = () => { draw(); growth(); teach(); };
  window.renderCourse = () => { clearTimeout(t0); t0 = setTimeout(paint, 30); };
  H.on(() => { const s = JSON.stringify(H.courses().map((c) => [c.id, c.stamp, c.plan.done, c.exam_at, (c.tasks || []).map((t) => [t.id, t.left])])); if (s !== last) { last = s; renderAll(); H.trees().then(() => { if (currentView() === "homework") renderAll(); }); } renderCourse(); });
  let was; setInterval(() => { const u = currentUser ? currentUser.id : null; if (u !== was) { was = u; tab = null; if (u) { H.refresh(); table(); } renderCourse(); } }, 1200);
  setInterval(() => { if (!document.hidden && currentView() === "home") draw(); }, 60000);
})();
