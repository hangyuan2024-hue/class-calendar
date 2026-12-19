/* 我的课 · 界面。地址：#/ 今天 · #/c/<课> 这门课 · #/p/<课>/<知识点> · #/do/<课>/<today|wrong|mock|loose> 做题 · #/ask/<课> · #/up/<课> 丢资料 · #/class/<课> 全班 · #/set/<课> · #/join/<邀请码> */
(function () {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s), main = $("#main"), side = $("#side"), sheet = $("#sheet"), esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const mmss = (t) => { t = Math.max(0, Math.floor(t || 0)); const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60; return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(t % 60).padStart(2, "0"); };
  const day = () => CoursePlan.key(new Date()), WK = "日一二三四五六", dname = (k) => { const n = CoursePlan.diff(k, day()), [y, m, d] = k.split("-"); return n === 0 ? "今天" : n === 1 ? "明天" : n === 2 ? "后天" : `${+m}月${+d}日 周${WK[new Date(+y, m - 1, +d).getDay()]}`; };
  // 文字：公式用 KaTeX，代码保留换行
  function rich(s) { const M = []; s = String(s || "").replace(/\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g, (m, a, b) => { let h; try { h = katex.renderToString(a || b, { displayMode: !!a, throwOnError: true, strict: "ignore" }); } catch (e) { return m; } M.push(h); return `\u0001${M.length - 1}\u0002`; }); return esc(s).replace(/```\w*\n?([\s\S]*?)```/g, (m, c) => `<pre>${c}</pre>`).replace(/`([^`\n]+)`/g, "<code>$1</code>").replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>").replace(/\u0001(\d+)\u0002/g, (m, i) => M[i]); }
  const codey = (s) => /#include|printf|scanf|;\s*\n|\{\s*\n|int \w+\(|def \w+\(|for\s*\(/.test(s);
  const body = (s) => `<div class="txt${codey(s) ? " mono" : ""}">${rich(s)}</div>`;
  let toastT; const toast = (m, bad) => { const t = $("#toast"); t.textContent = m; t.className = "on" + (bad ? " bad" : ""); clearTimeout(toastT); toastT = setTimeout(() => (t.className = ""), bad ? 5200 : 2800); };
  const V = new Map(); let ME = null, seq = 0, poll = 0, cur = { r: "", id: "" };   // V：每门课上次拿到的全部
  const go = (h) => { if (location.hash === h) route(); else location.hash = h; };
  const icon = { today: '<path d="M4 6.5h16v13H4zM4 10.5h16M8 4v4M16 4v4"/>', ask: '<path d="M4 5h16v11H10l-5 4v-4H4z"/>', up: '<path d="M12 16V4m0 0L7 9m5-5 5 5M4 15v5h16v-5"/>', book: '<path d="M5 4h9a4 4 0 0 1 4 4v12H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h10"/>', play: '<path d="M8 5v14l11-7z" fill="currentColor"/>', pause: '<path d="M7 5h4v14H7zM13 5h4v14h-4z" fill="currentColor"/>', gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/>', back: '<path d="M14 5l-7 7 7 7"/>', class: '<path d="M4 19V9M10 19V5M16 19v-7M21 19H3"/>' };
  const ic = (n) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${icon[n]}</svg>`;
  const busy = (b, on, t) => { if (!b) return; if (on) { b.dataset.t = b.innerHTML; b.disabled = true; b.innerHTML = t || "稍等…"; } else { b.disabled = false; if (b.dataset.t) b.innerHTML = b.dataset.t; } };
  const wait = (t) => `<p class="wait">${t || "正在打开…"}</p>`, oops = (e) => `<section class="empty"><h1>${e.status === 401 ? "先登录，再打开你的课" : "没打开"}</h1><p>${esc(e.message)}</p><p class="acts">${e.status === 401 ? loginBtn() + '<button data-a="demo">先看示例课程</button>' : '<button data-a="retry">再试一次</button><a class="btn" href="#/">回到今天</a>'}</p></section>`;
  const loginBtn = () => `<a class="btn pri" href="../login.html?next=${encodeURIComponent("course/" + (location.hash || ""))}">登录捞捞账号</a>`;
  async function course(id, fresh) { if (!fresh && V.has(id)) return V.get(id); const v = await API.call("GET", "/c/" + id); V.set(id, v); const c = ME && ME.courses.find((x) => x.id === id); if (c) c.plan = v.plan; return v; }

  // ---------- 左边栏 / 底部 ----------
  function nav() {
    const id = cur.id || (ME && ME.courses[0] && ME.courses[0].id) || "", v = V.get(id), cs = (ME && ME.courses) || [];
    side.innerHTML = `<a class="logo" href="../app.html"><img src="../brand/laolao-mark.svg" alt="" width="26" height="26"><span>捞捞 · 我的课</span></a>
      <div class="tabs"><a href="#/" ${cur.r === "" ? 'aria-current="page"' : ""}>${ic("today")}<span>今天</span></a>
      ${id ? `<a href="#/c/${id}" ${["c", "p", "do", "up", "class", "set"].includes(cur.r) ? 'aria-current="page"' : ""} class="only-s">${ic("book")}<span>课</span></a>
      <a href="#/ask/${id}" ${cur.r === "ask" ? 'aria-current="page"' : ""}>${ic("ask")}<span>问捞捞</span></a>` : ""}</div>
      <div class="list"><p>我的课</p>${cs.map((c) => `<a href="#/c/${c.id}" ${c.id === cur.id && cur.r !== "ask" ? 'aria-current="true"' : ""}><b>${esc(c.name)}</b>${c.exam_at && CoursePlan.diff(c.exam_at, day()) >= 0 ? `<small>还有 ${CoursePlan.diff(c.exam_at, day())} 天考试</small>` : ""}</a>`).join("") || "<span>还没有课</span>"}
      ${API.mode !== "demo" && ME ? '<button data-a="new">建一门课</button><button data-a="join">我有邀请码</button>' : ""}</div>
      <div class="foot">${API.mode === "demo" ? `<p>正在看示例课程，做题记录只在这台设备上。</p>${loginBtn()}` : ""}<a href="../index.html">课表和作业</a><a href="../code/run/">在线写代码</a></div>`;
    void v;
  }

  // ---------- 今天 ----------
  // 从课程表那边（同一个网站，本机缓存）拿还没到期的作业、考试，不多发请求
  function calendar() { try { const c = JSON.parse(localStorage.getItem("class_cache_v1") || "null"); return ((c && c.records) || []).map((r) => ({ type: r.msg_type, name: r.subject || "", sum: r.summary || "", at: String(r.event_time || "").slice(0, 16), id: r.id })).filter((r) => r.at && CoursePlan.diff(r.at.slice(0, 10), day()) >= 0); } catch (e) { return []; } }
  const examOf = (c) => { const k = calendar().filter((r) => /考试|期末|期中|测验|考查/.test(r.name + r.sum) && (CCNext.match(r.name + " " + r.sum, [c.name]) || (r.name + r.sum).replace(/\s/g, "").includes(c.name.replace(/[\s（(].*$/, "").replace(/\s/g, "")))); return k.sort((a, b) => (a.at < b.at ? -1 : 1))[0]; };
  const scopeOf = (s) => { const m = /(?:考试?范围|范围|考)[是为：:\s]*((?:第[^，。；\n]{1,14}?章?(?:到|至|-|~|—|、|和)?){1,5}第?[一二三四五六七八九十\d]*章?)/.exec(s || ""); return m && /章|讲|单元/.test(m[1]) ? m[1].slice(0, 40) : ""; };
  async function today() {
    ME = await API.call("GET", "/me"); const cs = ME.courses; if (!cs.length) return first();
    const T = []; for (const c of cs) { const p = c.plan, N = (i) => c.names[i] || { t: "", why: "" };
      if (c.push) T.push({ w: 0, c, h: `#/p/${c.id}/${c.push.point}`, t: "老师发来：" + (N(c.push.point).t || "补充讲解"), s: c.push.note, k: "老师" });
      if (p.review.length) T.push({ w: 1, c, h: `#/do/${c.id}/today`, t: `复习 ${p.review.length} 道做过的题`, s: "隔几天再做一次，才记得牢", k: "复习" });
      p.hard.forEach((i) => T.push({ w: 2, c, h: `#/p/${c.id}/${i}`, t: N(i).t, s: "你标过「没懂」", k: "没懂" }));
      p.learn.forEach((i) => T.push({ w: 3, c, h: `#/p/${c.id}/${i}`, t: N(i).t, s: N(i).why, k: "新学" }));
    }
    const near = (c) => (c.plan.left == null ? 99 : c.plan.left); T.sort((a, b) => near(a.c) - near(b.c) || a.w - b.w); const [one, ...rest] = T, hw = calendar().filter((r) => !/考试/.test(r.type)).sort((a, b) => (a.at < b.at ? -1 : 1)).slice(0, 4), d = new Date();
    return `<header class="top"><h1>${d.getMonth() + 1}月${d.getDate()}日 周${WK[d.getDay()]}</h1><p>${T.length ? `今天还有 ${T.length} 件` : "今天的都做完了"}${cs.filter((c) => c.plan.left != null).sort((a, b) => a.plan.left - b.plan.left).slice(0, 2).map((c) => `，${esc(c.name)}${c.plan.left ? `还有 ${c.plan.left} 天考试` : "今天考试"}`).join("")}</p></header>
      ${one ? `<a class="now" href="${one.h}"><span>现在先做这个</span><b>${esc(one.t)}</b><em>${esc(one.c.name)}${one.s ? "：" + esc(one.s) : ""}</em><i>开始</i></a>` : `<section class="done"><b>今天的学完了</b><p>想多练一会儿，可以来一套模拟。</p><p class="acts">${cs.slice(0, 3).map((c) => `<a class="btn" href="#/do/${c.id}/mock">${esc(c.name)} 模拟 15 题</a>`).join("")}</p></section>`}
      ${rest.length ? `<h2>接下来</h2><ul class="rows">${rest.slice(0, 12).map((x) => `<li><a href="${x.h}"><mark class="k k${x.w}">${x.k}</mark><span><b>${esc(x.t)}</b><small>${esc(x.c.name)}${x.s ? "：" + esc(x.s) : ""}</small></span></a></li>`).join("")}</ul>` : ""}
      ${hw.length ? `<h2>要交的、要去的</h2><ul class="rows">${hw.map((r) => `<li><a href="../index.html"><mark class="k">${esc(r.type || "通知")}</mark><span><b>${esc(r.name)}</b><small>${dname(r.at.slice(0, 10))}${r.at.length > 10 ? " " + r.at.slice(11) : ""}</small></span></a></li>`).join("")}</ul>` : ""}
      <section class="mob"><h2>我的课</h2><ul class="rows">${cs.map((c) => `<li><a href="#/c/${c.id}"><span><b>${esc(c.name)}</b><small>${c.points ? `${c.points} 个知识点，懂了 ${c.plan.done} 个` : "还没有资料"}</small></span></a></li>`).join("")}</ul>${API.mode === "demo" ? `<p class="acts">${loginBtn()}</p>` : '<p class="acts"><button data-a="new">再建一门</button><button data-a="join">我有邀请码</button></p>'}</section>
      ${cs.some((c) => c.working) ? '<p class="note">有资料正在整理，录音转文字要几分钟，关掉页面也会继续。</p>' : ""}`;
  }
  const first = () => `<section class="empty"><h1>把一门课的资料丢进来，剩下的捞捞安排</h1><ol class="how"><li><b>丢进来</b>课件、上课录音、老师发的复习题、群里的通知，什么都行</li><li><b>自动对好</b>每个知识点对上课件第几页、老师在录音哪一段讲的、考过哪几道题</li><li><b>每天照着做</b>告诉它哪天考试，它排好今天学什么、练什么、复习什么</li></ol><p class="acts"><button class="pri" data-a="new">建第一门课</button><button data-a="join">我有邀请码</button><button data-a="demo">先看示例课程</button></p></section>`;

  // ---------- 一门课 ----------
  async function home(id) {
    const v = await course(id, true), c = v.course, p = v.plan, act = v.files.filter((f) => ["queued", "working"].includes(f.state)), bad = v.files.filter((f) => f.state === "error"), ex = !c.exam_at && c.boss && !v.demo && examOf(c);
    if (act.length) later(id);
    const st = (x) => (v.state[x.id] === "ok" ? "ok" : v.state[x.id] === "hard" ? "hard" : p.learn.includes(x.id) ? "now" : ""), G = []; for (const x of v.points) { const g = G[G.length - 1]; if (g && g.n === x.chapter) g.l.push(x); else G.push({ n: x.chapter, l: [x] }); } const draft = c.boss && c.need_ok && v.points.some((x) => !x.ok);
    return `<header class="top"><h1>${esc(c.name)}</h1><p>${[c.teacher ? esc(c.teacher) : "", c.members > 1 ? c.members + " 人在学" : ""].filter(Boolean).join("，")}</p>
      <div class="tools"><a href="#/up/${id}">${ic("up")}丢资料进来</a>${c.boss ? `<a href="#/class/${id}">${ic("class")}全班卡在哪</a>` : ""}${v.demo ? "" : `<a href="#/set/${id}">${ic("gear")}设置</a>`}</div></header>
      ${ex ? `<div class="tip"><p>群通知里有这门课的考试：<b>${esc(ex.name)}</b>，${dname(ex.at.slice(0, 10))}</p><button data-a="exam" data-d="${ex.at.slice(0, 10)}" data-s="${esc(scopeOf(ex.name + "，" + ex.sum))}" data-n="${esc((ex.name + " " + ex.sum).slice(0, 200))}">按这天排计划</button></div>` : ""}
      ${act.length ? `<div class="work">${act.map((f) => `<p><span>${esc(f.name)}</span><span>${esc(f.msg || "正在整理")}</span><progress max="1" value="${f.progress || 0}"></progress></p>`).join("")}</div>` : ""}
      ${bad.length ? `<div class="tip bad"><p>${bad.length} 份资料没整理成：${esc(bad[0].name)}，${esc(bad[0].msg)}</p><a class="btn" href="#/up/${id}">去看看</a></div>` : ""}
      ${!v.points.length ? `<section class="empty small"><h2>${c.need_ok && !c.boss ? "老师还在整理，发布后这里会出现" : act.length ? "正在整理，好了会自动出现在这里" : "先丢一份资料进来"}</h2>${c.need_ok && !c.boss ? "" : `<p>课件最有用：有了它，录音和题目才知道往哪个知识点上对。</p><p class="acts"><a class="btn pri" href="#/up/${id}">丢资料进来</a></p>`}</section>` : `
      ${draft ? `<div class="tip"><p>AI 整理好了 ${v.points.filter((x) => !x.ok).length} 个知识点，<b>同学还看不到</b>。翻一翻，没问题就发布；也可以点进去一个个改。</p><button class="pri" data-a="okall">发布给同学</button></div>` : ""}
      <section class="plan"><div class="exam">${c.exam_at ? (p.left != null ? `<b>${p.left}</b><span>天后考试${c.exam_scope ? "，考" + esc(c.exam_scope) : ""}</span>` : "<span>考完了</span>") : c.boss && !v.demo ? `<label>哪天考试？<input type="date" id="exam" min="${day()}"></label>` : "<span>还没定考试日期</span>"}</div>
        <div class="bar" role="img" aria-label="${v.points.length} 个知识点，懂了 ${p.done} 个">${v.points.map((x) => `<i class="${st(x)}"></i>`).join("")}</div>
        <p>${v.points.length} 个知识点，懂了 ${p.done} 个${p.hard.length ? `，${Object.values(v.state).filter((s) => s === "hard").length} 个没懂` : ""}。${p.learn.length ? `今天学 ${p.learn.length} 个` : p.did ? "今天的学完了" : ""}${p.reviewAll ? `，复习 ${p.reviewAll} 道题` : ""}</p>
        ${p.tight && p.cut.length ? `<p class="warn">时间不够全学，先挑了题多、老师强调过的。有 ${p.cut.length} 个排到最后，有空再看。</p>` : ""}
        <p class="acts"><a class="btn pri" href="#/do/${id}/today">开始今天的练习</a>${v.wrong ? `<a class="btn" href="#/do/${id}/wrong">错题 ${v.wrong}</a>` : ""}${v.questions >= 5 ? `<a class="btn" href="#/do/${id}/mock">模拟 15 题</a>` : ""}<button data-a="days">看每天的安排</button></p></section>
      ${G.map((g) => `<h2>${esc(g.n || (G.length > 1 ? "其他" : "知识点"))}</h2><ul class="pts">${g.l.map((x) => `<li class="${st(x)}${x.hidden ? " hid" : ""}"><a href="#/p/${id}/${x.id}"><b>${esc(x.title)}</b><small>${x.pushed ? '<mark class="hl">老师发来的</mark>' : x.emph >= 2.5 ? '<mark class="hl">老师强调过</mark>' : ""}${[x.pages ? "课件 " + x.pages + " 页" : "", x.clips ? "有录音" : "", x.n ? x.n + " 道题" : ""].filter(Boolean).join("，")}${c.boss && c.need_ok && !x.ok ? "，未发布" : ""}</small></a></li>`).join("")}</ul>`).join("")}
      ${v.loose ? `<p class="note">还有 ${v.loose} 道题没对上知识点。<a href="#/do/${id}/loose">直接做这些题</a></p>` : ""}`}`;
  }
  function later(id) { clearTimeout(poll); poll = setTimeout(async () => { if (cur.id !== id || !["c", "up"].includes(cur.r) || document.hidden) { if (cur.id === id) later(id); return; } try { const r = await API.call("GET", `/c/${id}/files`), o = V.get(id), sig = (l) => l.map((f) => f.id + f.state).join(); if (o && sig(r.files) === sig(o.files)) { o.files = r.files; if (cur.r === "up") paintFiles(o); else document.querySelectorAll(".work progress").forEach((b, i) => { const f = r.files.filter((x) => ["queued", "working"].includes(x.state))[i]; if (f) b.value = f.progress; }); later(id); } else route(true); } catch (e) { later(id); } }, 4000); }

  // ---------- 一个知识点 ----------
  let PT = null;
  async function point(id, pid) {
    const [v, p] = await Promise.all([course(id), API.call("GET", "/p/" + pid)]); PT = p; const b = v.course.boss && !v.demo, i = v.points.findIndex((x) => x.id === p.id), nx = v.points[i + 1];
    return `<header class="top pt"><a class="back" href="#/c/${id}">${ic("back")}${esc(v.course.name)}</a><h1>${esc(p.title)}</h1>${p.chapter ? `<p>${esc(p.chapter)}</p>` : ""}</header>
      ${p.note ? `<div class="tip"><p>老师说：${esc(p.note)}</p></div>` : ""}
      ${p.summary ? `<div class="sum">${body(p.summary)}<small>${p.by === "ai" ? (p.ok ? "AI 整理，老师看过" : "AI 整理的，以课件为准") : "摘自课件"}</small></div>` : ""}
      ${p.clips.length ? `<section class="src au"><h2>老师怎么讲的</h2>${p.clips.slice(0, 4).map((c, k) => clip(c, k)).join("")}${p.clips.length > 4 ? `<details><summary>还有 ${p.clips.length - 4} 段</summary>${p.clips.slice(4).map((c, k) => clip(c, k + 4)).join("")}</details>` : ""}</section>` : ""}
      ${p.pages.length ? `<section class="src sl"><h2>课件</h2>${p.pages.map((g) => `<figure>${g.img ? `<button class="pg" data-a="zoom" data-src="${esc(g.img)}"><img loading="lazy" src="${esc(API.media(g.img))}" alt="课件第 ${g.page} 页"></button>` : `<div class="pgt">${body(g.text)}</div>`}<figcaption>${esc(g.name)}，第 ${g.page} ${/\.docx$|\.txt$|\.md$/i.test(g.name) ? "段" : "页"}</figcaption></figure>`).join("")}</section>` : ""}
      ${p.questions.length ? `<section class="src qu"><h2>考过、练过的题</h2><ol class="qs">${p.questions.map((q) => `<li class="${q.last === 1 ? "ok" : q.last === 0 ? "hard" : ""}"><button data-a="q1" data-q="${q.id}"><span>${esc(q.stem.split("\n")[0].slice(0, 60))}</span><small>${esc(q.by === "ai" ? "AI 出的题" : q.from)}${q.hidden ? "，未发布" : ""}</small></button></li>`).join("")}</ol><p class="acts"><button class="pri" data-a="qall">从第一道开始做</button></p></section>` : ""}
      <section class="got"><h2>这个懂了吗？</h2><p class="acts"><button data-a="st" data-s="ok" class="${p.state === "ok" ? "on ok" : ""}">懂了</button><button data-a="st" data-s="hard" class="${p.state === "hard" ? "on hard" : ""}">没懂</button><a class="btn" href="#/ask/${id}/${p.id}">问一问</a></p><p class="note" id="stn">${p.state === "hard" ? "记下了，明天还会提醒你。老师只会看到全班有多少人没懂，看不到是谁。" : "点「没懂」不丢人：老师只看得到人数，看不到是谁。"}</p></section>
      ${nx ? `<a class="next" href="#/p/${id}/${nx.id}"><small>下一个</small><b>${esc(nx.title)}</b></a>` : ""}
      ${b ? `<section class="boss"><h2>管理这个知识点</h2><p class="acts"><button data-a="edit">改名字和说明</button>${p.ok ? "" : '<button data-a="ok1">确认没问题</button>'}<button data-a="hide">${p.hidden ? "重新显示" : "不让同学看到"}</button><button data-a="more">出几道补充题</button></p><div id="more"></div></section>` : ""}`;
  }
  const clip = (c, k) => `<article class="clip"><p class="ch">${c.src ? `<button class="play" data-a="play" data-src="${esc(c.src)}" data-t0="${c.t0}" data-t1="${c.t1}" data-n="${esc(c.name)}" aria-label="播放 ${mmss(c.t0)} 到 ${mmss(c.t1)}">${ic("play")}</button>` : ""}<span><b>${mmss(c.t0)} – ${mmss(c.t1)}</b><small>${esc(c.name)}</small></span></p><div class="say${c.text.length > 6 && k ? " fold" : ""}">${c.text.map((s) => `<span data-t="${s.t}">${s.e ? `<mark class="hl" title="${esc(s.e)}">${esc(s.s)}</mark>` : esc(s.s)}</span>`).join(" ")}</div>${c.text.length > 6 && k ? '<button class="lnk" data-a="unfold">展开</button>' : ""}</article>`;

  // ---------- 做题 ----------
  let DO = null;
  async function practice(id, mode, list) {
    const v = await course(id); const qs = list || (await API.call("GET", `/c/${id}/practice?m=${mode}`)).questions; DO = { id, mode, qs, i: 0, r: [], v };
    if (!qs.length) return `<header class="top"><a class="back" href="#/c/${id}">${ic("back")}${esc(v.course.name)}</a></header><section class="empty small"><h1>${mode === "wrong" ? "没有错题" : "今天没有要练的题"}</h1><p>${mode === "wrong" ? "做错的题会自动来这里，做对了就走。" : v.questions ? "学完新的知识点，相关的题会排进来。" : "把老师发的复习题丢进来，就有得练了。"}</p><p class="acts"><a class="btn pri" href="#/c/${id}">回到这门课</a></p></section>`;
    return one();
  }
  function one() {
    const q = DO.qs[DO.i], T = { choice: "单选", multi: "多选", judge: "判断", blank: "填空", code: "程序题", solve: "计算题", short: "简答" }, pt = DO.v.points.find((p) => p.id === q.point);
    return `<header class="top do"><a class="back" href="#/c/${DO.id}">${ic("back")}退出</a><p class="n">${DO.i + 1} / ${DO.qs.length}</p><progress max="${DO.qs.length}" value="${DO.i}"></progress></header>
      <article class="q" data-q="${q.id}"><p class="meta">${T[q.kind] || "题"}${q.by === "ai" ? "，AI 出的" : q.from ? "，" + esc(q.from) : ""}${q.last === 0 ? "，上次做错了" : ""}</p>${body(q.stem)}
      ${q.options.length ? `<div class="opts ${q.kind}" role="group" aria-label="选项">${q.options.map((o) => `<button data-a="pick" data-k="${o.k}"><i>${o.k}</i><span class="${codey(o.t) || /[;{}]/.test(o.t) ? "mono" : ""}">${rich(o.t)}</span></button>`).join("")}</div>${q.kind === "multi" ? '<p class="acts"><button class="pri" data-a="multi">就选这些</button></p>' : ""}` : q.kind === "judge" ? '<div class="opts judge"><button data-a="pick" data-k="对"><span>对</span></button><button data-a="pick" data-k="错"><span>错</span></button></div>' : `<label class="mine">先自己写写，写完再对答案（只留在这一页，不会上传）<textarea rows="${q.kind === "code" || q.kind === "solve" ? 7 : 3}" spellcheck="false" class="${q.kind === "code" ? "mono" : ""}"></textarea></label><p class="acts"><button class="pri" data-a="show">对答案</button>${q.kind === "code" ? '<a class="btn" href="../code/run/" target="_blank" rel="noopener">去写代码、运行</a>' : ""}</p>`}
      <div id="help"><p class="acts"><button class="lnk" data-a="hint">没思路，给个提示</button></p></div><div id="res" aria-live="polite"></div></article>${pt ? `<p class="note">考的是 <a href="#/p/${DO.id}/${pt.id}">${esc(pt.title)}</a></p>` : ""}`;
  }
  const srcs = (l) => (l && l.length ? `<div class="from"><p>在哪讲过</p>${l.map((s) => `<div>${s.page ? `${s.src ? `<button class="lnk" data-a="zoom" data-src="${esc(s.src)}">` : "<b>"}${esc(s.name)} 第 ${s.page} 页${s.src ? "</button>" : "</b>"}` : `${s.src ? `<button class="lnk" data-a="play" data-src="${esc(s.src)}" data-t0="${s.t0}" data-t1="${s.t1 + 12}" data-n="${esc(s.name)}">${ic("play")}` : "<b>"}录音 ${mmss(s.t0)}${s.src ? "</button>" : "</b>"}`}<q>${esc(s.text)}</q></div>`).join("")}</div>` : "");
  const ans = (r) => `${r.answer ? `<div class="ans"><small>答案${r.mine ? "，" + esc(r.mine) : ""}</small>${body(r.answer)}</div>` : '<p class="note">资料里没给答案。点下面让 AI 讲一遍。</p>'}${r.explain ? `<div class="why">${body(r.explain)}</div>` : ""}${r.steps && r.steps.length ? steps(r.steps) : `<p class="acts"><button class="lnk" data-a="steps">一步步讲给我听</button></p>`}${srcs(r.src)}`;
  const steps = (l) => `<ol class="steps">${l.map((s) => `<li>${rich(s)}</li>`).join("")}</ol>`;
  async function verdict(o, btn) {
    const q = DO.qs[DO.i], box = $("#res"); busy(btn, true); let r; try { r = await API.call("POST", `/q/${q.id}/answer`, o); } catch (e) { busy(btn, false); return toast(e.message, true); } busy(btn, false); $("#help").innerHTML = "";
    if (r.graded || o.ok != null) { DO.r[DO.i] = r.ok; document.querySelectorAll(".opts button").forEach((b) => { b.disabled = true; const k = b.dataset.k; if (r.answer && r.answer.includes(k) && r.graded) b.classList.add("right"); else if (o.choice && o.choice.includes(k) && r.graded) b.classList.add("wrong"); }); const last = DO.i + 1 >= DO.qs.length, m = { 1: "明天", 3: "三天后", 7: "一周后" }[CoursePlan.diff(r.due, day())] || dname(r.due);
      box.innerHTML = `<p class="v ${r.ok ? "ok" : "no"}">${r.ok ? "对了" : "没做对"}<small>${m}再考你一次</small></p>${ans(r)}<p class="acts stick"><button class="pri" data-a="nq">${last ? "看结果" : "下一题"}</button><a class="btn" href="#/ask/${DO.id}/${q.point || 0}/${q.id}">还是不懂，问一问</a></p>`; }
    else box.innerHTML = `${ans(r)}<p class="acts stick"><button class="pri" data-a="self" data-ok="1">我做对了</button><button data-a="self" data-ok="0">没做对</button></p>`;
    box.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }
  function result() { const ok = DO.r.filter(Boolean).length, bad = DO.qs.filter((q, i) => DO.r[i] === false), P = [...new Set(bad.map((q) => q.point))].map((i) => DO.v.points.find((p) => p.id === i)).filter(Boolean); V.delete(DO.id); return `<section class="empty small"><h1>做完 ${DO.qs.length} 道，对了 ${ok} 道</h1>${bad.length ? `<p>${P.length ? "错的集中在：" + P.map((p) => `<a href="#/p/${DO.id}/${p.id}">${esc(p.title)}</a>`).join("、") : "错的已经记进错题"}。之后几天会再考你。</p>` : "<p>全对。过几天会再出现一次，免得忘了。</p>"}<p class="acts">${bad.length ? '<button class="pri" data-a="redo">把错的再做一遍</button>' : ""}<a class="btn" href="#/c/${DO.id}">回到这门课</a><a class="btn" href="#/">看今天还剩什么</a></p></section>`; }

  // ---------- 问捞捞 ----------
  let ASK = null;
  async function askView(id, pid, qid) {
    const v = await course(id), p = v.points.find((x) => x.id === +pid), old = (await API.call("GET", `/c/${id}/asks`)).asks.slice(0, 12).reverse(); let q = null; if (+qid) q = await API.call("GET", "/q/" + qid).catch(() => null); ASK = { id, point: p ? p.id : 0, q }; const ex = v.demo ? ["swap 为什么要传地址？", "野指针是什么？", "*p++ 和 (*p)++ 有什么区别？"] : p ? [`${p.title}，老师是怎么讲的？`, "举个简单的例子", "最容易错在哪？"] : v.points.filter((x) => x.emph >= 2.5).slice(0, 3).map((x) => `${x.title}讲的是什么？`);
    return `<header class="top"><h1>问捞捞</h1><p>${(ME ? ME.courses : [v.course]).length > 1 ? `<select id="which" aria-label="问哪门课">${ME.courses.map((c) => `<option value="${c.id}" ${c.id === id ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select>` : esc(v.course.name)}${p ? `，正在看「${esc(p.title)}」` : ""}。只按这门课的资料回答，每句标出处。${v.demo || v.course.boss ? "" : "老师能看到大家问了什么，看不到是谁问的。"}</p></header>
      <div id="talk" aria-live="polite">${old.map((x) => `<div class="me">${esc(x.q)}</div>${reply(x)}`).join("")}${q ? `<div class="tip"><p>关于这道题：${esc(q.stem.split("\n")[0].slice(0, 80))}</p></div>` : ""}</div>
      ${!old.length || p ? `<p class="sug">${ex.map((t) => `<button data-a="sug">${esc(t)}</button>`).join("")}</p>` : ""}
      <form id="askf"><textarea id="aq" rows="1" maxlength="800" placeholder="${q ? "这道题哪里不懂？" : "哪里不懂？"}" aria-label="你的问题"></textarea><button class="pri" type="submit">问</button></form>${v.ai || v.demo ? "" : '<p class="note">AI 讲解暂时用不了，会把资料里最相关的几处找给你。</p>'}`;
  }
  function reply(x) { const C = x.cites || []; return `<div class="ai">${body(x.a || x.text || "").replace(/\[(\d{1,2})\]/g, (m, n) => (C.some((c) => c.n === +n) ? `<sup>${n}</sup>` : ""))}${x.free ? '<small class="free">这段没有按课堂资料答，考试以老师讲的为准</small>' : ""}${C.length ? `<div class="from">${C.map((c) => `<div>${x.plain ? "" : `<sup>${c.n}</sup>`}${c.page ? (c.src ? `<button class="lnk" data-a="zoom" data-src="${esc(c.src)}">课件第 ${c.page} 页</button>` : `<b>${esc(c.name)} 第 ${c.page} 页</b>`) : c.src ? `<button class="lnk" data-a="play" data-src="${esc(c.src)}" data-t0="${c.t0}" data-t1="${c.t1 + 12}" data-n="${esc(c.name)}">${ic("play")}录音 ${mmss(c.t0)}</button>` : `<b>录音 ${mmss(c.t0)}</b>`}<q>${esc(c.text)}</q></div>`).join("")}</div>` : ""}${x.none && API.mode !== "demo" ? '<p class="acts"><button class="lnk" data-a="free">不限资料，再问一次</button></p>' : ""}</div>`; }
  async function doAsk(q, free) {
    const A = ASK, t = $("#talk"); if (!A || !t || A.on) return; A.on = true; A.last = q; const me = document.createElement("div"); me.className = "me"; me.textContent = q; if (!free) t.append(me); const ai = document.createElement("div"); ai.className = "ai wait"; ai.textContent = "正在翻资料…"; t.append(ai); ai.scrollIntoView({ block: "end" }); const s = $(".sug"); if (s) s.remove(); let all = "";
    try { const r = await API.ask(A.id, { q: A.q ? `题目：${A.q.stem.slice(0, 500)}\n我的问题：${q}` : q, point: A.point, free: !!free }, (x) => { all += x; if (!ai.isConnected) return; ai.className = "ai"; ai.innerHTML = body(all.replace(/\[\d*\]?$/, "")); }); if (!ai.isConnected) return; const w = document.createElement("div"); w.innerHTML = reply(r); ai.replaceWith(w.firstChild); } catch (e) { ai.className = "ai bad"; ai.textContent = e.message; } finally { A.on = false; }
    t.lastElementChild && t.lastElementChild.scrollIntoView({ block: "nearest" });
  }

  // ---------- 丢资料进来 ----------
  const UP = [];   // 正在传的（换页也不断）
  async function upView(id) {
    const v = await course(id, true); if (v.files.some((f) => ["queued", "working"].includes(f.state))) later(id); const can = !v.demo && (v.course.boss || v.course.open_upload); setTimeout(() => paintFiles(v), 0);
    return `<header class="top"><a class="back" href="#/c/${id}">${ic("back")}${esc(v.course.name)}</a><h1>丢资料进来</h1><p>课件、录音、复习题、群通知都行，是什么由捞捞来认。</p></header>
      ${can ? `<div class="drop" id="drop"><input type="file" id="file" multiple hidden accept=".pdf,.pptx,.docx,.txt,.md,.srt,.vtt,audio/*,.mp3,.m4a,.wav,.amr,.aac,.mp4"><button class="pri" data-a="choose">选文件</button><p>也可以把文件拖到这里</p></div>
      <label class="paste">或者粘贴文字：老师发的题、群通知、录音软件导出的文字稿<textarea id="ptext" rows="4"></textarea></label><p class="acts"><button data-a="ptext">认一认</button></p>
      <label class="check"><input type="checkbox" id="agree" ${API.load("cc_course_agree", 0) ? "checked" : ""}><span>这些资料可以给这门课的同学用：老师知道并同意，录音里没有不该公开的内容</span></label>
      <p class="note">PDF、PPT、Word 在你的设备上读，只传文字和页面小图。录音会传到捞捞的服务器转成文字${v.asr ? "" : "（服务器还没装转文字的组件，现在只能听）"}，压小以后只给这门课的同学听。整理和答疑时，文字会发给 DeepSeek 处理。捞捞存这些资料的服务器在中国香港，<a href="../privacy.html">隐私说明</a>。</p>` : `<p class="tip">${v.demo ? "示例课程不能传资料。登录后建自己的课就可以。" : "这门课只有建课的人和老师能传资料。想传的话请他们在设置里打开。"}</p>`}
      <div id="ups"></div><h2>已经有的</h2><ul class="files" id="files"></ul>`;
  }
  function paintFiles(v) {
    const u = $("#ups"), f = $("#files"); if (!f) return; const mine = UP.filter((x) => x.course === v.course.id && x.st !== "gone");
    u.innerHTML = mine.length ? `<ul class="files">${mine.map((x) => `<li class="${x.st}"><span><b>${esc(x.name)}</b><small>${esc(x.msg)}</small></span>${x.p != null ? `<progress max="1" value="${x.p}"></progress>` : ""}${x.st === "bad" ? `<button class="lnk" data-a="updrop" data-i="${UP.indexOf(x)}">知道了</button>` : ""}</li>`).join("")}</ul>` : "";
    const size = (x) => (x.kind === "audio" ? (x.secs ? mmss(x.secs) : "") : x.kind === "questions" ? (x.pages ? x.pages + " 道题" : "") : x.pages ? x.pages + " 页" : "");
    f.innerHTML = v.files.map((x) => `<li class="${x.state}"><span><b>${esc(x.name)}</b><small>${esc([x.label, size(x), x.state === "ready" ? x.msg : x.msg || "正在整理"].filter(Boolean).join("，"))}</small></span>${["queued", "working"].includes(x.state) ? `<progress max="1" value="${x.progress || 0}"></progress>` : ""}${!v.demo && (v.course.boss || x.mine) ? `${x.state === "error" ? `<button class="lnk" data-a="fagain" data-f="${x.id}">再试一次</button>` : ""}<button class="lnk" data-a="fdel" data-f="${x.id}">删掉</button>` : ""}</li>`).join("") || '<li class="none">还没有资料</li>';
  }
  const agreed = () => { const c = $("#agree"); if (c && !c.checked) { toast("先勾上「可以给这门课的同学用」", true); c.focus(); return false; } API.save("cc_course_agree", 1); return true; };
  const repaint = (id) => { const v = V.get(id); if (cur.r === "up" && cur.id === id && v) paintFiles(v); };
  async function take(id, files) {
    if (!agreed()) return; for (const file of files) {
      const x = { course: id, name: file.name, st: "on", msg: "正在读", p: 0 }; UP.push(x); repaint(id);
      try {
        const r = await Extract.read(file, (a, b) => { x.msg = `正在读第 ${a} / ${b} 页`; x.p = (a / b) * 0.5; repaint(id); });
        if (r.raw) { x.msg = "正在上传"; await API.upload(id, file, { consent: 1 }, (p, again) => { x.p = p; x.msg = again ? "网断了，正在接着传" : `正在上传 ${Math.round(p * 100)}%`; repaint(id); }); }
        else if (r.segs) await API.call("POST", `/c/${id}/files`, { kind: "audio", name: file.name, segs: r.segs, consent: 1 });
        else { if (!(await which(file.name, r))) { x.st = "gone"; repaint(id); continue; } await send(id, file.name, r, x); }
        x.st = "gone"; if (cur.r === "up" && cur.id === id) { V.set(id, await API.call("GET", "/c/" + id)); repaint(id); later(id); }
      } catch (e) { x.st = "bad"; x.msg = e.message || "没传成"; x.p = null; repaint(id); }
    }
  }
  async function send(id, name, r, x) {
    const { id: f } = await API.call("POST", `/c/${id}/files`, { kind: r.kind, name, pages: r.pages, images: !!r.image, consent: 1 }, { ms: 120000 });
    if (r.image && r.kind === "slides") { const L = r.pages.slice(0, 300).map((p) => p.page); let i = 0, bad = 0; const run = async () => { while (i < L.length) { const n = L[i++]; try { await API.call("PUT", `/f/${f}/page/${n}`, await r.image(n), { ms: 60000 }); } catch (e) { if (e.status === 413) i = L.length; bad++; } x.p = 0.5 + (0.5 * i) / L.length; x.msg = `正在传页面小图 ${i} / ${L.length}`; repaint(id); } }; await Promise.all([run(), run()]); if (bad) toast(`${bad} 页的小图没传上，文字都在，不影响学`); } if (r.close) r.close();
  }
  // 认出来是课件还是题，让人确认一眼（认错了一点就改）
  function which(name, r) { return new Promise((ok) => { const n = r.pages.length; open(`<h2>${esc(name)}</h2><p>${r.kind === "questions" ? "看起来是一份题。" : `看起来是课件或讲义，读到 ${n} ${r.unit || "页"}。`}</p><blockquote>${esc((r.pages.find((p) => p.text.length > 12) || r.pages[0]).text.slice(0, 160))}</blockquote><p class="acts"><button class="pri" data-w="${r.kind}">${r.kind === "questions" ? "对，是题" : "对，是课件"}</button><button data-w="${r.kind === "questions" ? "slides" : "questions"}">${r.kind === "questions" ? "其实是课件" : "其实是题"}</button><button data-w="">不传了</button></p>`); let done = false; sheet.onclick = (e) => { const b = e.target.closest("[data-w]"); if (!b) return; done = true; if (b.dataset.w) r.kind = b.dataset.w; sheet.close(); ok(!!b.dataset.w); }; sheet.onclose = () => { sheet.onclick = sheet.onclose = null; if (!done) ok(false); }; }); }
  async function pasted(id, btn) {
    const t = $("#ptext").value.trim(); if (t.length < 4) return toast("先粘贴内容", true); const v = V.get(id);
    const r = Extract.text(t); if (r.kind === "slides" && t.length < 1500) {   // 短的多半是通知
      const items = LaoParse.parse(t, day()).items || [], ex = items.find((x) => /考试|期末|期中|测验|考查/.test(x.subject + x.summary) && x.event_time);
      if (ex) { const d = ex.event_time.slice(0, 10), sc = scopeOf(ex.original || t); open(`<h2>认出来一场考试</h2><p><b>${esc(ex.subject)}</b>，${dname(d)}${ex.event_time.length > 10 ? " " + ex.event_time.slice(11) : ""}${ex.location ? "，" + esc(ex.location) : ""}${sc ? "，考" + esc(sc) : ""}</p><p class="acts">${v.course.boss ? `<button class="pri" data-a="exam" data-d="${d}" data-s="${esc(sc)}" data-n="${esc(t.slice(0, 200))}">按这天排「${esc(v.course.name)}」的计划</button>` : ""}<button data-a="tocal">去课程表记下来</button><button data-a="close">算了</button></p>`); return; }
      if (items.length) { open(`<h2>这是通知</h2>${items.slice(0, 4).map((x) => `<p><b>${esc(x.subject)}</b>${x.event_time ? "，" + dname(x.event_time.slice(0, 10)) + (x.event_time.length > 10 ? " " + x.event_time.slice(11) : "") : ""}</p>`).join("")}<p class="note">作业和通知记在课程表里，到时间会提醒。点下面会先帮你复制好，到「整理群消息」里粘贴。</p><p class="acts"><button class="pri" data-a="tocal">去课程表记下来</button><button data-a="asfile">不是通知，当资料收下</button></p>`); return; }
    }
    await keepText(id, t, r, btn);
  }
  async function keepText(id, t, r, btn) { if (!agreed()) return; const name = (t.split("\n")[0].replace(/[\\/:*?"<>|#]/g, "").trim().slice(0, 24) || "粘贴的文字") + ".txt"; busy(btn, true); try { if (r.segs) await API.call("POST", `/c/${id}/files`, { kind: "audio", name, segs: r.segs, consent: 1 }); else { if (!(await which(name, r))) return; await send(id, name, r, {}); } if ($("#ptext")) $("#ptext").value = ""; toast("收下了，正在整理"); route(true); } catch (e) { toast(e.message, true); } finally { busy(btn, false); } }

  // ---------- 全班卡在哪 ----------
  async function classV(id) {
    const v = await course(id), k = await API.call("GET", `/c/${id}/class`), show = k.rows.filter((r) => r.did || r.hard || r.asked);
    return `<header class="top"><a class="back" href="#/c/${id}">${ic("back")}${esc(v.course.name)}</a><h1>全班卡在哪</h1><p>${k.students} 个同学${k.active == null ? "，这周来过的不到 " + k.few + " 个" : `，这周来过 ${k.active} 个`}。${v.demo ? "（示例数据）" : ""}这里只有合计，看不到是谁；不到 ${k.few} 个人的不显示。</p></header>
      ${k.top.length ? `<section class="now flat"><span>下节课可以花几分钟讲这个</span><b>${esc(k.top[0].title)}</b><em>${[k.top[0].wrong ? `做过的 ${k.top[0].did} 人里 ${k.top[0].wrong} 人错过` : "", k.top[0].hard ? `${k.top[0].hard} 人点了没懂` : "", k.top[0].asked ? `这周 ${k.top[0].asked} 人问过` : ""].filter(Boolean).join("，")}</em>${v.demo ? "" : `<p class="acts"><a class="btn" href="#/p/${id}/${k.top[0].id}">出几道补充题发给大家</a></p>`}</section>` : `<section class="empty small"><h2>还看不出来</h2><p>至少 ${k.few} 个同学做过题、点过「没懂」或提过问，这里才会有东西。把邀请链接发到班群里试试。</p><p class="acts"><button class="pri" data-a="invite">复制邀请链接</button></p></section>`}
      ${show.length ? `<h2>每个知识点</h2><table><thead><tr><th>知识点</th><th>做错率</th><th>没懂</th><th>问过</th></tr></thead><tbody>${show.map((r) => `<tr><td><a href="#/p/${id}/${r.id}">${esc(r.title)}</a></td><td>${r.rate == null ? "" : `<span class="meter"><i style="width:${r.rate}%"></i></span>${r.rate}%`}</td><td>${r.hard || ""}</td><td>${r.asked || ""}</td></tr>`).join("")}</tbody></table>` : ""}
      ${k.asks.length ? `<h2>大家最近在问</h2>${k.holes ? `<p class="note">有 ${k.holes} 个问题资料里没讲到，可以补一份资料。</p>` : ""}<ul class="rows plain">${k.asks.map((a) => `<li><span><b>${esc(a.q)}</b><small>${esc(a.title)}${a.found ? "" : (a.title ? "，" : "") + "资料里没找到"}</small></span></li>`).join("")}</ul>` : ""}`;
  }

  // ---------- 设置 ----------
  async function setV(id) {
    const v = await course(id, true), c = v.course; let ms = null; if (c.boss) ms = (await API.call("GET", `/c/${id}/members`)).members;
    return `<header class="top"><a class="back" href="#/c/${id}">${ic("back")}${esc(c.name)}</a><h1>设置</h1></header>
      ${c.invite ? `<section class="set"><h2>请同学进来</h2><p>把链接发到班群，登录捞捞账号就能加入。</p><p class="acts"><button class="pri" data-a="invite">复制邀请链接</button>${c.boss ? '<button data-a="reinvite">换一个链接（旧的失效）</button>' : ""}</p></section>` : ""}
      ${c.boss ? `<form class="set" id="setf"><h2>这门课</h2><label>课名<input name="name" maxlength="30" value="${esc(c.name)}" required></label><label>老师<input name="teacher" maxlength="20" value="${esc(c.teacher)}"></label><label>考试日期<input name="exam_at" type="date" value="${esc(c.exam_at || "")}"></label><label>考试范围<input name="exam_scope" maxlength="60" value="${esc(c.exam_scope || "")}" placeholder="比如 第 3～8 章"></label>
        <label class="check"><input type="checkbox" name="open_upload" ${c.open_upload ? "checked" : ""}><span>同学也能传资料</span></label><label class="check"><input type="checkbox" name="need_ok" ${c.need_ok ? "checked" : ""}><span>AI 整理的内容，我确认后同学才看得到</span></label><p class="acts"><button class="pri">保存</button></p></form>
      <section class="set"><h2>成员（${ms.length}）</h2><ul class="rows plain">${ms.map((m) => `<li><span><b>${esc(m.name)}</b><small>${m.owner ? "建课的人" : m.role === "teacher" ? "老师" : "同学"}</small></span>${m.owner || m.me ? "" : `<button class="lnk" data-a="mrole" data-u="${m.id}" data-r="${m.role === "teacher" ? "student" : "teacher"}">${m.role === "teacher" ? "改回同学" : "设为老师"}</button><button class="lnk" data-a="mdel" data-u="${m.id}" data-n="${esc(m.name)}">移出</button>`}</li>`).join("")}</ul></section>` : ""}
      <section class="set"><h2>离开</h2><p class="acts">${ms && ms.some((m) => m.owner && m.me) ? '<button class="danger" data-a="cdel">删掉这门课</button>' : '<button class="danger" data-a="leave">退出这门课</button>'}</p></section>`;
  }
  async function joinV(code) { if (API.mode === "demo") { API.mode = "real"; } const j = await API.call("GET", "/join/" + encodeURIComponent(code)); return `<section class="empty"><h1>加入「${esc(j.name)}」</h1><p>${j.teacher ? esc(j.teacher) + "，" : ""}已经有 ${j.members} 人。</p><p>你做题、点「没懂」的记录只有自己看得到，老师只看全班的合计。学习记录存在中国香港的服务器上，退出这门课就会删掉，<a href="../privacy.html">隐私说明</a>。</p><p class="acts"><button class="pri" data-a="dojoin" data-c="${esc(code)}">加入</button><a class="btn" href="#/">先不</a></p></section>`; }

  // ---------- 弹窗、放录音 ----------
  function open(h) { sheet.innerHTML = `<div class="in">${h}</div>`; if (!sheet.open) sheet.showModal(); }
  sheet.addEventListener("click", (e) => { if (e.target === sheet) sheet.close(); });
  const A = new Audio(); A.preload = "metadata"; let PL = null; const pl = $("#player");
  function play(d) { const src = API.media(d.src); if (PL && PL.src === src && PL.t0 === +d.t0) { A.paused ? A.play() : A.pause(); return; } PL = { src, t0: +d.t0, t1: +d.t1, n: d.n }; if (A.src !== src) A.src = src; const start = () => { A.currentTime = Math.max(0, PL.t0 - 1); A.play().catch((e) => { if (e.name !== "AbortError") toast("录音没放出来，刷新再试", true); }); }; A.readyState >= 1 ? start() : A.addEventListener("loadedmetadata", start, { once: true }); pl.hidden = false; document.body.classList.add("pl"); paintPl(); }
  function paintPl() { if (!PL) return; pl.innerHTML = `<button data-a="pp" aria-label="${A.paused ? "播放" : "暂停"}">${ic(A.paused ? "play" : "pause")}</button><button class="lnk" data-a="sk" data-s="-10">−10 秒</button><span><b>${mmss(A.currentTime || PL.t0)}</b><small>${esc(PL.n)}</small></span><button class="lnk" data-a="sk" data-s="10">＋10 秒</button><button class="lnk" data-a="sp">${A.playbackRate} 倍</button><button class="lnk" data-a="px" aria-label="关掉">✕</button>`; }
  A.ontimeupdate = () => { if (!PL) return; const b = $("#player b"); if (b) b.textContent = mmss(A.currentTime); if (PL.t1 && A.currentTime > PL.t1 + 0.5 && !PL.past) { PL.past = true; A.pause(); } document.querySelectorAll(".say span.on").forEach((s) => s.classList.remove("on")); const L = [...document.querySelectorAll(".say span")].filter((s) => +s.dataset.t <= A.currentTime + 0.3 && s.closest(".clip").querySelector(`[data-src]`) && API.media(s.closest(".clip").querySelector("[data-src]").dataset.src) === PL.src); const s = L.sort((x, y) => y.dataset.t - x.dataset.t)[0]; if (s && A.currentTime - s.dataset.t < 20) s.classList.add("on"); };
  A.onplay = A.onpause = paintPl; A.onerror = () => { if (PL) toast("录音没放出来，刷新再试", true); };

  // ---------- 点击 ----------
  const id = () => cur.id, act = {
    retry: () => route(), demo: () => { API.mode = "demo"; API.save("cc_course_mode", "demo"); V.clear(); ME = null; go("#/"); },
    new: () => { const nm = [...new Set(calendar().map((x) => x.name.split(/[ ·]/)[0]))]; void nm; open('<form id="newf"><h2>建一门课</h2><label>课名<input name="name" maxlength="30" required placeholder="比如 C 语言程序设计"></label><label>老师（可以不填）<input name="teacher" maxlength="20"></label><p class="acts"><button class="pri">建好了</button><button type="button" data-a="close">取消</button></p></form>'); },
    join: () => open('<form id="joinf"><h2>加入一门课</h2><label>邀请码，或者整条邀请链接<input name="code" required></label><p class="acts"><button class="pri">看看是哪门课</button></p></form>'), close: () => sheet.close(),
    async dojoin(b) { busy(b, true); const r = await API.call("POST", "/join/" + encodeURIComponent(b.dataset.c)); ME = null; go("#/c/" + r.id); },
    async exam(b) { busy(b, true); await API.call("PATCH", "/c/" + id(), { exam_at: b.dataset.d, exam_scope: b.dataset.s, exam_src: b.dataset.n }); if (sheet.open) sheet.close(); toast("好了，按这天排了每天学什么"); go("#/c/" + id()); },
    days: () => { const v = V.get(id()), N = new Map(v.points.map((p) => [p.id, p.title])); open(`<h2>每天的安排</h2><p>你懂了哪些、错了哪些，会自动往后调。</p><ol class="days">${v.plan.days.map((d) => `<li><b>${dname(d.day)}</b><span>${d.learn.map((i) => esc(N.get(i))).join("、") || (d.review ? "复习：错题、到时间的题、模拟" : "今天的学完了")}</span></li>`).join("")}${v.plan.exam ? `<li class="ex"><b>${dname(v.plan.exam)}</b><span>考试</span></li>` : ""}</ol><p class="acts"><button class="pri" data-a="close">知道了</button></p>`); },
    async okall(b) { busy(b, true); await API.call("POST", `/c/${id()}/okall`); toast("发布了，同学现在能看到"); route(true); },
    async st(b) { const s = b.classList.contains("on") ? "" : b.dataset.s; busy(b, true); await API.call("POST", `/p/${PT.id}/state`, { state: s }); PT.state = s; V.delete(id()); busy(b, false); document.querySelectorAll('[data-a="st"]').forEach((x) => (x.className = x.dataset.s === s ? "on " + s : "")); $("#stn").textContent = s === "ok" ? "好，划掉一个。它的题过几天会再考你。" : s === "hard" ? "记下了，明天还会提醒你。先看看老师怎么讲的，或者问一问。" : ""; course(id(), true).then(nav).catch(() => {}); },
    play: (b) => play(b.dataset), unfold: (b) => { b.previousElementSibling.classList.remove("fold"); b.remove(); }, pp: () => { if (A.paused) { PL.past = true; A.play(); } else A.pause(); }, sk: (b) => { PL.past = true; A.currentTime = Math.max(0, A.currentTime + +b.dataset.s); }, sp: () => { A.playbackRate = { 1: 1.25, 1.25: 1.5, 1.5: 2, 2: 1 }[A.playbackRate] || 1; paintPl(); }, px: () => { A.pause(); PL = null; pl.hidden = true; document.body.classList.remove("pl"); },
    zoom: (b) => open(`<img class="big" src="${esc(API.media(b.dataset.src))}" alt="课件页"><p class="acts"><button data-a="close">关掉</button></p>`),
    q1: async (b) => { const i = PT.questions.findIndex((q) => q.id === +b.dataset.q); await start(PT.questions.slice(i, i + 1)); }, qall: () => start(PT.questions), redo: () => start(DO.qs.filter((q, i) => DO.r[i] === false)),
    pick: (b) => { const q = DO.qs[DO.i]; if (q.kind === "multi") { b.classList.toggle("sel"); b.setAttribute("aria-pressed", b.classList.contains("sel")); return; } if (!q.graded) { document.querySelectorAll(".opts button").forEach((x) => x.classList.toggle("sel", x === b)); } return verdict({ choice: b.dataset.k }, q.graded ? null : null); },
    multi: (b) => { const k = [...document.querySelectorAll(".opts .sel")].map((x) => x.dataset.k).join(""); if (!k) return toast("先选几个", true); return verdict({ choice: k }, b); },
    show: (b) => verdict({ choice: "" }, b), self: (b) => verdict({ ok: b.dataset.ok === "1" }, b),
    async hint(b) { busy(b, true, "在想…"); const r = await API.call("POST", `/q/${DO.qs[DO.i].id}/hint`); $("#help").innerHTML = (r.hint ? `<p class="hint">${rich(r.hint)}</p>` : '<p class="note">AI 提示暂时没有，先看看资料里哪里讲过：</p>') + srcs(r.src); },
    async steps(b) { busy(b, true, "在想…"); const r = await API.call("POST", `/q/${DO.qs[DO.i].id}/steps`, null, { ms: 120000 }); const p = b.closest("p"); if (r.steps.length) p.outerHTML = steps(r.steps) + (r.mine && !$(".ans") ? `<div class="ans"><small>${esc(r.mine)}</small>${body(r.answer)}</div>` : ""); else { p.outerHTML = '<p class="note">AI 讲解暂时用不了，过一会儿再点。</p>'; } },
    nq: () => { DO.i++; main.innerHTML = DO.i < DO.qs.length ? one() : result(); window.scrollTo(0, 0); main.focus({ preventScroll: true }); },
    sug: (b) => doAsk(b.textContent), free: (b) => { b.remove(); return doAsk(ASK.last, true); },
    choose: () => $("#file").click(), ptext: (b) => pasted(id(), b), async asfile() { sheet.close(); const t = $("#ptext").value.trim(); await keepText(id(), t, Extract.text(t)); }, async tocal() { try { await navigator.clipboard.writeText($("#ptext").value); } catch (e) {} location.href = "../index.html"; }, updrop: (b) => { UP[+b.dataset.i].st = "gone"; repaint(id()); },
    async fagain(b) { busy(b, true); await API.call("POST", `/f/${b.dataset.f}/again`); route(true); }, async fdel(b) { if (!(await sure("删掉这份资料？", "它整理出来的知识点和题也会一起删掉，删了找不回来。", "删掉"))) return; await API.call("DELETE", "/f/" + b.dataset.f); route(true); },
    async invite() { const v = await course(id()), u = location.origin + location.pathname + "#/join/" + v.course.invite; try { await navigator.clipboard.writeText(`「${v.course.name}」的资料、重点和练习都整理好了，点开加入：${u}`); toast("复制好了，发到班群里"); } catch (e) { open(`<h2>邀请链接</h2><p><input readonly value="${esc(u)}" aria-label="邀请链接"></p>`); } },
    async reinvite() { await API.call("POST", `/c/${id()}/invite`); V.delete(id()); toast("换好了，旧链接不能用了"); route(true); },
    async mrole(b) { await API.call("POST", `/c/${id()}/members`, { id: +b.dataset.u, role: b.dataset.r }); route(true); }, async mdel(b) { if (!(await sure(`移出「${b.dataset.n}」？`, "他之后用邀请链接还能再进来；不想让他进来，记得换一个链接。", "移出"))) return; await API.call("POST", `/c/${id()}/members`, { id: +b.dataset.u, remove: 1 }); route(true); },
    async cdel() { if (!(await sure("删掉这门课？", "录音、课件、题目和所有同学的学习记录都会删掉，找不回来。", "删掉这门课"))) return; await API.call("DELETE", "/c/" + id()); V.delete(id()); ME = null; go("#/"); }, async leave() { if (!(await sure("退出这门课？", "你在这门课里的做题记录会一起删掉。", "退出"))) return; await API.call("POST", `/c/${id()}/leave`); V.delete(id()); ME = null; go("#/"); },
    edit: () => open(`<form id="editf"><h2>改这个知识点</h2><label>名字<input name="title" maxlength="60" value="${esc(PT.title)}" required></label><label>章节<input name="chapter" maxlength="60" value="${esc(PT.chapter)}"></label><label>说明<textarea name="summary" rows="5" maxlength="1500">${esc(PT.summary)}</textarea></label><p class="acts"><button class="pri">保存</button><button type="button" data-a="close">取消</button></p></form>`),
    async ok1(b) { busy(b, true); await API.call("PATCH", "/p/" + PT.id, { ok: 1 }); V.delete(id()); route(true); }, async hide(b) { busy(b, true); await API.call("PATCH", "/p/" + PT.id, { hidden: PT.hidden ? 0 : 1 }); V.delete(id()); route(true); },
    async more(b) { busy(b, true, "正在出题…"); try { const r = await API.call("POST", `/p/${PT.id}/more`, null, { ms: 120000 }); $("#more").innerHTML = `<p>先看一遍，去掉不要的，再发给大家：</p>${r.questions.map((q) => `<label class="check nq"><input type="checkbox" checked value="${q.id}"><span>${rich(q.stem)}<small>${q.options.map((o) => o.k + ". " + esc(o.t)).join("　")}</small><small>答案 ${esc(q.answer)}，${esc(q.explain)}</small></span></label>`).join("")}<label>附一句话（可以不写）<input id="pnote" maxlength="200" placeholder="这里错的人多，再看一遍"></label><p class="acts"><button class="pri" data-a="push">发给大家</button></p>`; } finally { busy(b, false); } },
    async push(b) { busy(b, true); await API.call("POST", `/c/${id()}/push`, { point: PT.id, note: $("#pnote").value, questions: [...document.querySelectorAll(".nq input:checked")].map((x) => +x.value) }); V.delete(id()); toast("发了，同学今天就会看到"); route(true); },
  };
  async function start(list) { const c = id(); await course(c); if (location.hash !== `#/do/${c}/these`) { THESE = list; location.hash = `#/do/${c}/these`; } else { THESE = list; route(); } } let THESE = null;
  const sure = (t, s, y) => new Promise((ok) => { open(`<h2>${esc(t)}</h2><p>${esc(s)}</p><p class="acts"><button class="danger" data-y="1">${esc(y)}</button><button data-y="">取消</button></p>`); let r = false; const f = (e) => { const b = e.target.closest("[data-y]"); if (!b) return; r = !!b.dataset.y; sheet.close(); }; sheet.addEventListener("click", f); sheet.addEventListener("close", () => { sheet.removeEventListener("click", f); ok(r); }, { once: true }); });
  document.addEventListener("click", async (e) => { const b = e.target.closest("[data-a]"); if (!b || b.disabled) return; const f = act[b.dataset.a]; if (!f) return; try { await f(b); } catch (x) { busy(b, false); toast(x.message || "没做成", true); } });
  document.addEventListener("submit", async (e) => {
    const f = e.target; e.preventDefault(); const d = Object.fromEntries(new FormData(f)), b = f.querySelector(".pri");
    if (f.id === "askf") { const t = $("#aq"), q = t.value.trim(); if (q.length < 2) return; t.value = ""; t.style.height = ""; return doAsk(q); } busy(b, true);
    try { if (f.id === "newf") { const r = await API.call("POST", "/courses", d); ME = null; sheet.close(); go("#/up/" + r.id); } else if (f.id === "joinf") { const m = /([a-z0-9]{8})\s*$/.exec(d.code.trim()); if (!m) throw new Error("邀请码不对，是 8 位字母和数字"); sheet.close(); go("#/join/" + m[1]); } else if (f.id === "setf") { await API.call("PATCH", "/c/" + id(), { ...d, open_upload: !!d.open_upload, need_ok: !!d.need_ok }); ME = null; toast("保存了"); go("#/c/" + id()); } else if (f.id === "editf") { await API.call("PATCH", "/p/" + PT.id, d); sheet.close(); V.delete(id()); route(true); } } catch (x) { toast(x.message, true); } finally { busy(b, false); }
  });
  document.addEventListener("change", async (e) => { const t = e.target; try { if (t.id === "file") { const l = [...t.files]; t.value = ""; take(id(), l); } else if (t.id === "exam" && t.value) { await API.call("PATCH", "/c/" + id(), { exam_at: t.value }); toast("好了，按这天排了每天学什么"); route(true); } else if (t.id === "which") go("#/ask/" + t.value); } catch (x) { toast(x.message, true); } });
  document.addEventListener("input", (e) => { if (e.target.id === "aq") { e.target.style.height = "auto"; e.target.style.height = Math.min(160, e.target.scrollHeight) + "px"; } });
  document.addEventListener("keydown", (e) => { if (e.target.id === "aq" && e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("#askf").requestSubmit(); } else if (DO && cur.r === "do" && !/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) && !e.ctrlKey && !e.metaKey) { const k = e.key.toUpperCase(), b = document.querySelector(`.opts [data-k="${k}"]:not(:disabled)`) || (e.key === "Enter" && e.target.tagName !== "BUTTON" && $('[data-a="nq"]')); if (b) b.click(); } });
  for (const ev of ["dragover", "drop"]) document.addEventListener(ev, (e) => { if (!$("#drop")) return; e.preventDefault(); $("#drop").classList.toggle("over", ev === "dragover"); if (ev === "drop" && e.dataTransfer.files.length) take(id(), [...e.dataTransfer.files]); });
  addEventListener("beforeunload", (e) => { if (UP.some((x) => x.st === "on")) e.preventDefault(); });

  // ---------- 翻页 ----------
  async function route(quiet) {
    const n = ++seq, [r = "", a = "", b = "", c = ""] = location.hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent); clearTimeout(poll); cur = { r, id: r === "join" ? "" : a }; if (!quiet) { main.innerHTML = wait(); window.scrollTo(0, 0); } if (r !== "do") DO = null;
    document.body.dataset.r = r || "today"; let h;
    try { if (!ME && r && r !== "join") ME = await API.call("GET", "/me"); h = r === "" ? await today() : r === "c" ? await home(a) : r === "p" ? await point(a, b) : r === "do" ? await practice(a, b, b === "these" ? THESE || [] : null) : r === "ask" ? await askView(a, b, c) : r === "up" ? await upView(a) : r === "class" ? await classV(a) : r === "set" ? await setV(a) : r === "join" ? await joinV(a) : (go("#/"), null); } catch (e) { h = oops(e); if (!e.status && e.status !== 0) console.error(e); }
    if (n !== seq || h == null) return; main.innerHTML = h; nav(); const t = $("h1", main); document.title = (t ? t.textContent + " · " : "") + "我的课"; if (!quiet) main.focus({ preventScroll: true }); if (r === "ask") { const l = $("#talk"); if (l.lastElementChild) l.lastElementChild.scrollIntoView({ block: "end" }); $("#aq").focus({ preventScroll: true }); }
  }
  window.CourseUI = { clear() { V.clear(); ME = null; }, refresh() { V.clear(); ME = null; return route(true); } };   // 捞小智改完东西以后刷新用
  addEventListener("hashchange", () => { if (sheet.open) sheet.close(); route(); });
  (async () => { let s = null; try { s = await CCAuth.session(); } catch (e) {} const d = /[?&]demo=1/.test(location.search) || (!s && API.load("cc_course_mode", "") === "demo"); API.mode = d ? "demo" : "real"; if (s && !d) API.save("cc_course_mode", null); if (!s && !d && !location.hash.startsWith("#/join")) { main.innerHTML = first().replace('<button class="pri" data-a="new">建第一门课</button><button data-a="join">我有邀请码</button>', loginBtn()); nav(); return; } route(); })();
})();
