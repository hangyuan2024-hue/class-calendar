// 捞捞算力 · 成品展示「捞小智」：讲题、做 PPT、办教务的事；一句一句边答边合成声音，公仔跟着张嘴；
//   调度中心发布了新版模型 → 后台自动换上，这里弹一句、成品版本加一。全屏模式：左边大形象和字幕，右边对话。
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const call = (m, ...a) => window.lg.call(m, ...a);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const msgOf = (e) => String((e && e.message) || e).replace(/^Error invoking remote method '\w+': (Error: )?/, "");
  const toast = (t, err) => { const el = $("#toast"); el.textContent = t; el.className = "toast" + (err ? " err" : ""); el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (el.hidden = true), err ? 6000 : 2800); };
  const guard = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast(msgOf(e), true); } };
  const pct = (v) => Math.round(v * 100) + "%";
  const when = (t) => { const d = new Date(t), p = (n) => String(n).padStart(2, "0"); return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
  // 默认的捞捞公仔（和捞捞PPT助手里没上传照片时的那个一样）
  // 形象：捞小智（捞捞编程「冒泡排序」舞台上飞着讲解的那个小机器人，见 zhi3d.js）
  const EX = {
    student: [["讲题", ["鸡兔同笼，头 35 个、脚 94 只，各有几只？", "用通俗的话讲讲什么是冒泡排序"]], ["做 PPT", ["做一份讲「冒泡排序」的 PPT，8 页左右"]], ["办事", ["明天有什么课？", "我后天要请一天事假，回家办事", "查一下我上学期的成绩和绩点", "周四下午哪间教室空着？我们班想开班会", "帮我开一份在读证明"]], ["检测", ["我最近一次头皮检测怎么样？", "和上周比有什么进步？要调整什么？", "帮我做一下头皮自测"]]],
    teacher: [["讲题", ["出三道一元二次方程的练习题，带答案"]], ["做 PPT", ["做一份「期中复习：数组」的课件，7 页"]], ["办事", ["有没有等我审批的申请？", "我这周有哪些课？", "下周的课我要出差，想调到周六上午"]]],
    staff: [["办事", ["有哪些申请等我审批？", "明天上午第 3 节有哪些空教室？"]], ["讲题", ["请假超过 7 天要谁批？"]]],
  };
  let S = null, bot = null, busy = false, steps = new Map(), av = null, shown = false, timer = null, full = false;

  // ---------- 画 ----------
  function paint() {
    if (!S) return;
    const P = S.product, me = S.who.me;
    $("#shBuild").textContent = `成品 第 ${P.build} 版`;
    if (S.folder) paintFolder(S.folder);
    $("#shSpeak").checked = S.voice.on;
    const sel = $("#shRole");
    if (sel.options.length !== S.who.roles.length) sel.innerHTML = S.who.roles.map((r) => `<option value="${r.key}">${esc(r.name)}：${esc(r.who)}</option>`).join("");
    sel.value = S.who.role;
    $("#shMe").textContent = `现在是 ${me.role} ${me.name}${me.class ? " · " + me.class : me.dept ? " · " + me.dept : ""}`;
    $("#shVoice").textContent = "声音：" + S.voice.label;
    $("#shVoiceInstall").hidden = !(S.voice.model && !S.voice.gsv);
    // 演说人：清单里公开的声音（捞捞、赵老师……）；只有一个的时候不显示
    const sw = $("#shSpeakerWrap"), sp = $("#shSpeaker"), sps = S.voice.speakers || [];
    if (sw && sp) {
      sw.hidden = sps.length < 2;
      const html = sps.map((x) => `<option value="${esc(x.key)}">${esc(x.label)}${x.ready ? "" : "（要下载）"}</option>`).join("");
      if (sp.dataset.html !== html) { sp.innerHTML = html; sp.dataset.html = html; }
      if (S.voice.speaker) sp.value = S.voice.speaker;
    }
    const vp = $("#shVoicePick");
    if (vp) {
      const ch = S.voice.choices || {}, tOpt = vp.querySelector('[value="teacher"]');
      vp.value = S.voice.kind === "real" || S.voice.kind === "teacher" ? S.voice.kind : "kokoro";
      vp.querySelector('[value="real"]').disabled = !ch.real; if (tOpt) { tOpt.disabled = !ch.teacher; tOpt.hidden = !ch.teacher; }
      vp.hidden = (S.voice.kind === "trained" || S.voice.kind === "lite") && !ch.teacher;   // 捞捞的声音训练好了就用它；有老师的声音时还能换
    }
    if (S.prep) paintPrep(S.prep);
    paintBrain();
    mountPersona(); paintPersona();
    $("#shChips").innerHTML = P.parts.map((p) => `<span class="sh-chip ${p.ready ? "" : "off"}">${esc(p.name)}<b>${p.ready ? "第 " + p.version + " 版" : "训练中"}</b></span>`).join("");
    $("#shParts").innerHTML = P.parts.map((p) => `<div class="sh-part ${p.ready ? "" : "tmp"}"><b>${esc(p.name)}</b><span class="v">${p.ready ? `第 ${p.version} 版` : "临时版在用"}${p.pending ? ` <span class="new">→ 第 ${p.pending} 版已下好</span>` : ""}</span><small>${esc(p.what)}${!p.ready && p.temp ? `<br>现在${esc(p.temp)}，训练、考试通过后自动换上` : ""}${p.metric != null ? ` · ${esc(p.metricName)} ${pct(p.metric)}${p.base != null ? `（没训练前 ${pct(p.base)}）` : ""}` : ""}</small></div>`).join("");
    $("#shHist").innerHTML = P.log.length ? P.log.map((l) => `<div><i>${when(l.at)}</i>${esc(l.name)} ${l.from ? `第 ${l.from} 版 → ` : ""}第 ${l.to} 版${l.metric != null ? `，${pct(l.metric)}` : ""}</div>`).join("") : `<div>还没有发布过的模型：训练、考试通过一版，这里自动记一笔、自动换上</div>`;
    $("#shPptBtns").hidden = !S.ppt; $("#shPptName").textContent = (S.ppt ? `${S.ppt.title}（${S.ppt.pages} 页）` : "还没有 PPT：让它做一份，或者打开一份让它改") + (S.exam ? "\n" + examLine(S.exam) : "");
    if (S.ppt && deck && (!deck.data() || deck.data().rev !== S.ppt.rev)) deck.refresh();
    const cs = S.campus;
    $("#shCampus").textContent = `捞捞学院（演示，数据都是编的）：${cs.student} 个学生、${cs.teacher} 位教师、${cs.section} 个教学班、${cs.room} 间教室`;
    const row = (r, mine) => `<div class="sh-req"><div class="top"><b>${esc(r.kind)}</b><span class="st ${/^已(批准|通过|出具)/.test(r.status) ? "ok" : /驳回|撤销/.test(r.status) ? "bad" : "wait"}">${esc(r.status)}</span><code>${esc(r.id)}</code><span class="grow"></span>${/^待/.test(r.status) ? `<button class="btn small" data-ap="${esc(r.id)}">${mine ? "模拟审批" : "同意"}</button>` : ""}</div><div class="sum">${esc(r.summary)}</div></div>`;
    $("#shReqs").innerHTML = (S.pending.length ? `<div class="muted small">等我审批的</div>` + S.pending.map((r) => row(r, false)).join("") : "") + (S.requests.length ? `<div class="muted small">我提交的</div>` + S.requests.map((r) => row(r, true)).join("") : "") || `<div class="muted small">还没有申请：让捞小智帮你请个假、借个教室试试</div>`;
    // 这台电脑正在算任务：显卡腾不出来
    $("#shBusy").hidden = !S.task || !!(S.cloud && S.cloud.on); if (S.task) $("#shBusyTip").textContent = `这台电脑正在算「${S.task}」，显卡腾不出来同时展示。暂停以后，手上的任务会交给别的电脑从存档接着算；看完再点「接着算」。`;
    $("#shPaused").hidden = !(S.paused && !S.task);
    $("#shTicker").innerHTML = `<span><b>成品 第 ${P.build} 版</b></span>` + P.parts.map((p) => `<span>${esc(p.name)} <b>${p.ready ? "第 " + p.version + " 版" : "训练中"}</b>${p.metric != null ? " " + esc(p.metricName) + " " + pct(p.metric) : ""}</span>`).join("") + `<span class="live">● 自动融合：训练出新版就自动换上</span>` + `<span>${S.task ? "这台电脑：正在算「" + esc(S.task) + "」" : S.paused ? "这台电脑：计算先停着" : "这台电脑：空着，可以展示"}</span>`;
  }
  // ---------- 准备组件：必需的下好了才开放使用；声音组件这些可以边用边下 ----------
  let prepAsked = false, prepWasOpen = null;
  function paintPrep(P) {
    const box = $("#shPrep"); if (!box) return;
    const ST = { ready: "✓ 好了", running: "下载中", missing: "还没下", error: "没成", waiting: "排队" };
    box.querySelector(".list").innerHTML = P.items.map((x) => `<div class="pi ${x.state}"><div class="t"><b>${esc(x.name)}</b>${x.required ? `<em>必需</em>` : `<em class="opt">打电话、真人声音要用</em>`}<span class="grow"></span><span class="st">${ST[x.state] || x.state}${x.state === "running" && x.pct != null ? " " + x.pct + "%" : ""}</span></div><small>${esc(x.what)} · ${esc(x.size)}</small>${x.state === "running" ? `<div class="bar"><i style="width:${x.pct || 0}%"></i></div><small class="msg">${esc(x.text || "")}</small>` : ""}${x.state === "error" ? `<small class="err">${esc(x.err)}</small>` : ""}</div>`).join("");
    const needLeft = P.items.filter((x) => x.required && x.state !== "ready").length, optLeft = P.items.filter((x) => !x.required && x.state !== "ready").length;
    box.querySelector(".go").hidden = P.running || (!needLeft && !optLeft);
    box.querySelector(".go").textContent = P.items.some((x) => x.state === "error") ? "重新下载没成的" : "开始准备";
    box.querySelector(".use").hidden = !!needLeft;
    // 本地大模型还没下好：可以不下，填 DeepSeek 的 Key 改用云端（大脑那张卡片在下面被挡着，这里直接给个入口）
    const cq = box.querySelector(".cloudq"), llmIt = P.items.find((x) => x.key === "llm");
    if (cq) cq.hidden = !llmIt || llmIt.state === "ready";
    box.querySelector(".tip").textContent = needLeft ? `先下好标着「必需」的 ${needLeft} 样才能开始用；其他的可以开始用以后接着在后台下。` : optLeft ? "必需的都好了，可以开始用了。打电话和真人感声音要用的还在后台下，下好了自动能用。" : "全部准备好了。";
    box.hidden = !!(P.open && (prepWasOpen !== false || box.dataset.closed === "1"));
    document.querySelector("#p-show .sh-grid").classList.toggle("locked", !P.open);
    if (P.open && prepWasOpen === false) { toast("组件准备好了：可以开始问捞小智了"); box.dataset.closed = "1"; box.hidden = true; }
    prepWasOpen = P.open;
    if (!P.open && !P.running && !prepAsked) { prepAsked = true; call("showPrepRun", { all: true }).then(paintPrep).catch((e) => toast(msgOf(e), true)); }
  }
  function hello() {
    const l = $("#shLog"); if (l.children.length || !S) return;
    const d = document.createElement("div"); d.className = "sh-hello";
    const h = new Date().getHours(), part = h < 5 ? "夜深了" : h < 11 ? "早上好" : h < 13 ? "中午好" : h < 18 ? "下午好" : "晚上好", name = S.who && S.who.me ? S.who.me.name : "";
    d.innerHTML = `<div class="hi">${part}${name ? "，" + esc(name) : ""}</div><p>我是捞小智。讲题、查课表、请假借教室、做 PPT，直接跟我说就行。试试这些：</p>` +
      `<div class="grps">` + (EX[S.who.role] || EX.student).map(([g, xs]) => `<div class="grp"><span>${g}</span>${xs.map((x) => `<button class="ex">${esc(x)}</button>`).join("")}</div>`).join("") + `</div>`;
    l.appendChild(d);
  }
  const refresh = guard(async () => { S = await call("showState"); paint(); hello(); });

  // ---------- PPT 预览：做好 / 改好的每一页直接画出来；有 PPT 的时候它占大块，公仔缩到左下角 ----------
  let deckOn = false;
  const showDeck = (v) => { deckOn = !!v && deck && deck.has(); if (deckOn && blOn) showBl(false, true); $("#shDeck").hidden = !deckOn; const dc = $("#shDeckClose"); if (dc) dc.hidden = !deckOn; document.querySelector(".sh-stagebox").classList.toggle("deck", deckOn); document.querySelector(".sh-grid").classList.toggle("deck", deckOn); $("#shPptShow").textContent = deckOn ? "看形象" : "看 PPT"; applyView(); setTimeout(() => window.dispatchEvent(new Event("resize")), 60); };

  // ---------- Blender 实时预览：捞小智在 Blender 里每改一步截一张，放在右边（和 PPT 预览同一块，公仔缩到左下角） ----------
  let blOn = false;
  function showBl(v, quiet) {
    const box = $("#shBlpv"); if (!box) return;
    blOn = !!v;
    if (blOn && deckOn) { deckOn = false; $("#shDeck").hidden = true; const dc = $("#shDeckClose"); if (dc) dc.hidden = true; $("#shPptShow").textContent = "看 PPT"; }
    box.hidden = !blOn;
    document.querySelector(".sh-stagebox").classList.toggle("deck", blOn || deckOn);
    document.querySelector(".sh-grid").classList.toggle("deck", blOn || deckOn);
    if (!quiet) { applyView(); setTimeout(() => window.dispatchEvent(new Event("resize")), 60); }
  }
  // 同一块也给内置浏览器用（捞小智上网查东西：每打开 / 点一下截一张）
  let pvMode = "blender";
  function pvSet(m) {
    if (m === pvMode || !$("#shBlpv")) return;
    pvMode = m;
    const br = m === "browser";
    $("#shBlpvTitle").textContent = br ? "捞小智的浏览器" : "Blender 实时预览";
    $("#shBlpvView").hidden = br; $("#shBlpvOpen").hidden = !br;
    $("#shBlpvImg").alt = br ? "浏览器里现在的网页" : "Blender 现在的样子";
    $("#shBlpvEmpty").textContent = br ? "捞小智上网查东西时，每打开、点一下网页，这里更新一张。" : "捞小智在 Blender 里每改一步，这里就更新一张；Blender 窗口里也照样看得到。";
  }
  function blPaint(p) {
    const img = $("#shBlpvImg"); if (!img) return;
    if (p.browser) {
      if (p.url) { img.src = p.url; img.hidden = false; $("#shBlpvEmpty").hidden = true; }
      const t = new Date(p.t || Date.now()), hm = `${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`;
      $("#shBlpvCap").textContent = p.error ? "没截到：" + p.error : `${hm} · ${p.step || ""}${p.title ? " · " + p.title : ""}${p.page ? "（" + String(p.page).replace(/^https?:\/\//, "").slice(0, 60) + "）" : ""}`;
      const d0 = $("#shBlpvDot"); if (d0) { d0.classList.remove("on"); void d0.offsetWidth; d0.classList.add("on"); }
      return;
    }
    const VN = { viewport: "Blender 窗口里看到的", camera: "镜头里", iso: "斜上方", front: "正面", top: "俯视", render: "渲染出来的" };
    if (p.url) { img.src = p.url; img.hidden = false; $("#shBlpvEmpty").hidden = true; }
    const t = new Date(p.at || Date.now()), hm = `${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}:${String(t.getSeconds()).padStart(2, "0")}`;
    $("#shBlpvCap").textContent = p.error ? "没截到：" + p.error : `${hm} · ${VN[p.view] || ""}${p.step ? " · " + p.step : ""}`;
    const d = $("#shBlpvDot"); if (d) { d.classList.remove("on"); void d.offsetWidth; d.classList.add("on"); }
  }
  if ($("#shBlpv")) {
    $("#shBlpvClose").onclick = () => showBl(false);
    const refresh = guard(async () => { const b = $("#shBlpvRefresh"); b.disabled = true; try { if (pvMode === "browser") blPaint({ ...(await call("showBrowserPreview")), browser: true, step: "刷新" }); else blPaint({ ...(await call("showBlenderPreview", $("#shBlpvView").value)), step: "刷新" }); } finally { b.disabled = false; } });
    $("#shBlpvOpen").onclick = guard(async () => { await call("showBrowserOpen"); });
    $("#shBlpvRefresh").onclick = refresh;
    $("#shBlpvView").onchange = refresh;
  }

  // ---------- 右边显示什么：形象 / PPT 预览 / 说明文字，各自能关；全关掉就只留对话 ----------
  const VIEW_KEY = "lg-show-view";
  let view = { avatar: true, ppt: true, info: true, blender: true };
  try { view = { ...view, ...(JSON.parse(localStorage.getItem(VIEW_KEY)) || {}) }; } catch (e) {}
  function applyView() {
    const g = document.querySelector(".sh-grid"); if (!g) return;
    document.body.classList.toggle("v-noav", !view.avatar);
    document.body.classList.toggle("v-noinfo", !view.info);
    const solo = !deckOn && !blOn && !view.avatar;
    if (g.classList.contains("solo") !== solo) { g.classList.toggle("solo", solo); setTimeout(() => window.dispatchEvent(new Event("resize")), 60); }
    document.querySelectorAll("#shViewPop [data-v]").forEach((x) => { x.checked = !!view[x.dataset.v]; });
  }
  (function viewMenu() {
    const btn = $("#shViewBtn"), pop = $("#shViewPop"); if (!btn || !pop) return;
    const open = (v) => { pop.hidden = !v; btn.setAttribute("aria-expanded", v ? "true" : "false"); };
    btn.onclick = (e) => { e.stopPropagation(); open(pop.hidden); };
    document.addEventListener("click", (e) => { if (!pop.hidden && !e.target.closest("#shView")) open(false); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !pop.hidden) open(false); });
    pop.addEventListener("change", (e) => {
      const k = e.target.dataset && e.target.dataset.v; if (!k) return;
      view[k] = e.target.checked;
      try { localStorage.setItem(VIEW_KEY, JSON.stringify(view)); } catch (x) {}
      if (k === "ppt") { if (!view.ppt && deckOn) showDeck(false); else if (view.ppt && deck && deck.has()) showDeck(true); }
      if (k === "blender" && !view.blender && blOn) showBl(false);
      applyView();
    });
  })();
  const deck = window.LaoDeckView ? window.LaoDeckView.create($("#shDeck"), {
    load: (rev) => call("showSlides", rev), theme: (k) => call("showPptTheme", k), undo: async () => { const r = await call("showPptUndo"); toast("撤销了：" + r.undone); },
    open: () => call("showOpenPpt", false), reveal: () => call("showOpenPpt", true), onError: (e) => toast(msgOf(e), true),
    onChange: (has, fresh) => { if (!has) showDeck(false); else if ((fresh && view.ppt) || deckOn) showDeck(true); },
  }) : null;
  // 「关闭 PPT」放进 PPT 那一排按钮的最后，不再浮在右上角压住「用 PowerPoint 打开」
  { const bar = document.querySelector("#shDeck .dv-bar"), dc = $("#shDeckClose"); if (bar && dc) bar.appendChild(dc); }
  applyView();
  const PPT_TOOL = /^(make_ppt|set_text|replace_text|add_slide|edit_slide|delete_slide|move_slide|copy_slide|set_theme|set_font_size|format_text|insert_formula|insert_table|insert_image|delete_shape|set_notes|undo)$/;

  // ---------- 形象 ----------
  function stage() {
    const host = $("#shStage");
    if (av) return;
    try { if (window.LaoZhi && window.THREE) av = window.LaoZhi.create(host); } catch (e) { av = null; }
    if (!av && !host.querySelector(".sh-fallback")) host.innerHTML = `<div class="sh-fallback">捞</div>`;
    if (av) setTimeout(() => { try { av.mood("wave", 2); } catch (e) {} }, 300);
    if (!stage.tried) { stage.tried = true; loadAvatar(); }   // 只在第一次自动看一眼；之后换形象走 lg-avatar 事件
  }
  // 老师的 3D 小人（avatar.glb）：用捞捞PPT助手同一份渲染代码（avatar3d.js）；捞小智的表情、动作对到它会的那几个上
  //   公仔风（演说人的 Q版形象）会的多一些：开心、鞠躬、摇头、歪头、在听；AI 3D 小人不会的退回到它会的
  const MAP3D = { wave: "wave", celebrate: "happy", happy: "happy", love: "happy", wow: "happy", point: "point", explain: "gesture", gesture: "gesture", nod: "nod", bow: "bow", listen: "listen", think: "think", confused: "tilt", tilt: "tilt", sad: "bow", shake: "shake", idle: "idle" };
  const FALL3D = { happy: "wave", bow: "nod", listen: "nod", tilt: "think", shake: "idle" };
  function wrap3d(a) {
    let mode = "";
    const can = new Set(a.moods || ["wave", "point", "gesture", "nod", "think"]);
    const pick = (m) => { const x = MAP3D[m] || "idle"; return can.has(x) || x === "idle" ? x : FALL3D[x] || "idle"; };
    return { ok: true, talk: (v) => a.talk(v), mood: (m, secs) => a.mood(pick(m), secs), look: (x, y, h) => a.look && a.look(x, y, h), beat: (k) => a.beat && a.beat(k),
      setMode: (m) => { if (m === mode) return; mode = m; if (m === "think") a.mood("think", 20); else if (m === "listen") a.mood("nod", 1.2); else a.mood("idle", 0.5); },
      setManual: (v) => a.setManual(v), dispose: () => a.dispose() };
  }
  // base64 → 字节（页面不许 fetch（connect-src 'none'），用 atob；一次转一大块，几 MB 的模型一眨眼）
  function unb64(b64) {
    const bin = atob(b64), n = bin.length, u8 = new Uint8Array(n);
    for (let i = 0; i < n; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }
  // 形象库的情况（谁给了哪个演说人）：换演说人、换形象时看一眼
  let AVS = null, bindLoading = null;
  const boundOf = (p) => (p && AVS && AVS.keyed && AVS.bind && AVS.bind[p.key]) || null;
  async function loadAvatar() {
    try { AVS = await call("showAvatar"); } catch (e) {}
    // 加入了捞捞、这个演说人换成了库里的形象：用那个（不用自己选的形象）
    const pb = personaNow();
    if (boundOf(pb)) { if (av && av.own) { try { av.dispose(); } catch (e) {} av = null; $("#shStage").innerHTML = ""; } personaKey = null; mountPersona(true); paintPersona(); return; }
    let b64 = null, lk = null; try { lk = await call("showAvatarLook"); b64 = lk && lk.kind === "glb" ? await call("showAvatarModel") : null; } catch (e) { return; }
    const host = $("#shStage");
    // Q版公仔：参数直接捏出来
    if (lk && lk.kind === "doll" && window.LaoAvatar && window.THREE) {
      if (av) try { av.dispose(); } catch (e) {}
      av = null; host.innerHTML = "";
      try {
        const a = window.LaoAvatar.create(host, window.LaoAvatar.sanitize(lk.spec), { transparent: true });
        av = wrap3d(a); av.is3d = true; av.own = true; paintPersona();
        window.dispatchEvent(new Event("resize"));
        setTimeout(() => { try { av.mood("wave", 2); } catch (e) {} }, 400);
      } catch (e) { toast("公仔画不出来：" + msgOf(e), true); host.innerHTML = ""; personaKey = null; mountPersona(); }
      return;
    }
    if (!b64) { if ((av && av.own) || (av && av.bound)) { try { av.dispose(); } catch (e) {} av = null; host.innerHTML = ""; personaKey = null; mountPersona(); } paintPersona(); return; }
    if (!window.LaoAvatar || !window.THREE || !window.THREE.GLTFLoader) return;
    try {
      const u8 = unb64(b64);
      if (av) try { av.dispose(); } catch (e) {}
      av = null; host.innerHTML = "";
      const a = window.LaoAvatar.create(host, window.LaoAvatar.sanitize({}), { transparent: true });
      try { await a.setAi(u8.buffer, window.LaoAvatar.sanitize({ faceStyle: "ai3d" })); } catch (e) { try { a.dispose(); } catch (x) {} host.innerHTML = ""; personaKey = null; mountPersona(); throw e; }
      av = wrap3d(a); av.is3d = true; av.own = true; paintPersona();
      window.dispatchEvent(new Event("resize"));
      setTimeout(() => { try { av.mood("wave", 2); } catch (e) {} }, 400);
    } catch (e) { toast("3D 形象读不出来：" + msgOf(e), true); }
  }
  window.addEventListener("lg-avatar", () => loadAvatar());
  // 演说人的样子：选了谁的声音，舞台上就是谁（赵老师是 Q版公仔，捞捞是机器人捞小智）；老师自己做的 3D 小人优先
  let personaKey = null;
  const personaNow = () => (window.LaoPersonas ? window.LaoPersonas.bySpeaker(S && S.voice ? S.voice.speaker : "laolao-voice") : null);
  // 演说人发布了照片做的 3D 公仔（几个候选）：用它；记住这台电脑上选的是第几个
  const glbOf = (p) => (S && S.voice && S.voice.avatar && S.voice.avatar.key === p.speaker && S.voice.avatar.n > 0 ? S.voice.avatar : null);
  const glbIdx = (p, n) => { let i = 0; try { i = +localStorage.getItem("lg-look-" + p.key + "-glb") || 0; } catch (e) {} return Math.min(Math.max(0, i), n - 1); };
  function mountPersona(force) {
    const p = personaNow(); if (!p) return;
    const bid = boundOf(p);
    if (av && av.own && !bid) return;
    const g = glbOf(p), gi = g ? glbIdx(p, g.n) : -1;
    const lk = window.LaoPersonas.lookOf(p), key = p.key + (bid ? ":b" + bid : g ? `:g${g.version}:${gi}` : lk ? ":" + lk.key : "");
    if (!force && key === personaKey && (av || bindLoading === key)) return;
    // 这个演说人换成了库里的形象（加入了捞捞才有）
    if (bid && window.LaoAvatar && window.THREE && window.THREE.GLTFLoader) {
      personaKey = key;
      const host = $("#shStage");
      if (av) try { av.dispose(); } catch (e) {}
      av = null; host.innerHTML = "";
      bindLoading = key;
      call("showAvatarLookFor", p.key).then(async (lf) => {
        if (lf && lf.kind === "doll") {
          if (personaKey !== key) return;
          const a = window.LaoAvatar.create(host, window.LaoAvatar.sanitize(lf.spec), { transparent: true });
          av = wrap3d(a); av.is3d = true; av.persona = p.key; av.bound = true;
          window.dispatchEvent(new Event("resize")); setTimeout(() => act("wave", 2), 300);
          return;
        }
        const b64 = await call("showAvatarModelFor", p.key);
        if (!b64 || personaKey !== key) return;
        const u8 = unb64(b64);
        const a = window.LaoAvatar.create(host, window.LaoAvatar.sanitize({}), { transparent: true });
        try { await a.setAi(u8.buffer, window.LaoAvatar.sanitize({ faceStyle: "ai3d" })); } catch (e) { try { a.dispose(); } catch (x) {} throw e; }
        if (personaKey !== key) { try { a.dispose(); } catch (e) {} return; }
        av = wrap3d(a); av.is3d = true; av.persona = p.key; av.bound = true;
        window.dispatchEvent(new Event("resize")); setTimeout(() => act("wave", 2), 300);
      }).catch((e) => { toast(p.name + "换的形象读不出来：" + msgOf(e), true); personaKey = null; }).finally(() => { if (bindLoading === key) bindLoading = null; });
      return;
    }
    if (p.kind !== "doll" && av && !av.persona && personaKey == null) { personaKey = key; return; }   // 机器人已经在了
    personaKey = key;
    const host = $("#shStage");
    if (av) try { av.dispose(); } catch (e) {}
    av = null; host.innerHTML = "";
    if (p.kind === "doll" && window.LaoAvatar && window.THREE) {
      try {
        const a = window.LaoAvatar.create(host, window.LaoAvatar.sanitize(lk.spec), { transparent: true }); av = wrap3d(a); av.is3d = true; av.persona = p.key;
        window.dispatchEvent(new Event("resize")); setTimeout(() => act("wave", 2), 300);
        // 照片做的 3D 公仔：先用公仔顶着，读好了换上（读不出来就一直用公仔）
        if (g && window.THREE.GLTFLoader) call("showPersonaGlb", gi).then(async (b64) => {
          if (!b64 || personaKey !== key) return;
          const u8 = unb64(b64);
          await a.setAi(u8.buffer, window.LaoAvatar.sanitize({ ...lk.spec, faceStyle: "ai3d" })); av.glb = true; setTimeout(() => act("wave", 2), 200);
        }).catch((e) => toast(p.name + "的 3D 形象读不出来，先用公仔：" + msgOf(e), true));
        return;
      } catch (e) { av = null; host.innerHTML = ""; }
    }
    stage();
  }
  function paintPersona() {
    const bar = $("#shPersonaBar"); if (!bar || !S || !window.LaoPersonas) return;
    const sps = (S.voice.speakers || []).map((x) => x.key), cur = personaNow();
    const others = window.LaoPersonas.LIST.filter((p) => p.key !== cur.key && sps.includes(p.speaker));
    // 自己选了 3D 形象时不显示换人（换了也还是这个形象）；加入了捞捞、给演说人换过形象的照样能换人
    const anyBound = !!(AVS && AVS.keyed && AVS.bind && Object.keys(AVS.bind).length);
    bar.hidden = !others.length || (!!(av && av.own) && !anyBound);
    const nx = others[0];
    if (nx) { $("#shPersona").textContent = "换成" + nx.name; $("#shPersona").dataset.to = nx.speaker; $("#shPersona").title = `换成${nx.name}：声音和形象一起换`; }
    const g = glbOf(cur);
    $("#shLook").hidden = !(g ? g.n > 1 : cur.looks && cur.looks.length > 1);
    $("#shLook").title = g ? `换造型（照片做的 3D 公仔，现在是第 ${glbIdx(cur, g.n) + 1}/${g.n} 个）` : cur.looks ? "换造型（现在是" + window.LaoPersonas.lookOf(cur).name + "）" : "";
  }
  if ($("#shPersona")) $("#shPersona").onclick = guard(async () => {
    const to = $("#shPersona").dataset.to; if (!to) return;
    S.voice = await call("showSpeaker", to); spReset(); paint();
    if (av && av.own) await loadAvatar(); else { const p0 = personaNow(); if (!boundOf(p0) && AVS && AVS.use === "3d") await loadAvatar(); else mountPersona(true); }
    const p = personaNow(); toast(`换成${p.name}了：声音和形象一起换` + (/还在下载/.test(S.voice.label) ? "（声音还在下载，下好了自动换上）" : ""));
  });
  if ($("#shLook")) $("#shLook").onclick = () => {
    const p = personaNow(); if (!p) return;
    const g = glbOf(p);
    if (g) { const i = (glbIdx(p, g.n) + 1) % g.n; try { localStorage.setItem("lg-look-" + p.key + "-glb", String(i)); } catch (e) {} mountPersona(true); paintPersona(); toast(`换成第 ${i + 1}/${g.n} 个 3D 公仔`); return; }
    if (!p.looks) return; const n = window.LaoPersonas.nextLook(p); mountPersona(true); paintPersona(); toast("换成" + n.name + "造型");
  };
  // 形象卡片里换了老师的声音：重新看一下现在用哪种声音；「用老师的声音说一句」：照常念出来（带口型和动作）
  window.addEventListener("lg-voice", async () => { try { spReset(); S = await call("showState"); paint(); } catch (e) {} });
  window.addEventListener("lg-say", (e) => { if (!S) return; if (!S.voice.on) return toast("先勾上「开口说话」", true); spReset(); sayOne(String(e.detail || "")); });

  // ---------- 实时合成：回复一边出来，一句一句送去合成声音，按顺序念，公仔跟着张嘴 ----------
  const sp = { gen: 0, sent: 0, text: "", synth: Promise.resolve(), play: Promise.resolve(), player: null, told: false, q: 0, force: false, paused: false, owner: null };   // owner：在念哪一段回答（小喇叭用）；force：没开「念出来」也念（点了小喇叭）   // q：排着没念完的句数（打电话时判断它是不是还在说）
  function spReset() { sp.force = false; sp.paused = false; sp.owner = null; sp.gen++; sp.q = 0; sp.sent = 0; sp.text = ""; sp.synth = Promise.resolve(); sp.play = Promise.resolve(); if (sp.player) { try { sp.player.pause(); } catch (e) {} sp.player = null; } cancelAnimationFrame(lip.raf); if (av) try { av.talk(0); } catch (e) {} $("#shStage").classList.remove("talk"); $("#shSub").textContent = ""; }
  function lip(levels, ms, player) {
    cancelAnimationFrame(lip.raf);
    const t0 = performance.now(), host = $("#shStage");
    const tick = () => {
      const t = performance.now() - t0;
      if (t >= ms + 80 || player.paused || player !== sp.player) { if (av) try { av.talk(0); } catch (e) {} host.classList.remove("talk"); return; }
      const v = levels[Math.min(levels.length - 1, Math.floor((t / 1000) * 25))] || 0;
      if (av) try { av.talk(v); } catch (e) {}
      host.classList.toggle("talk", v > 0.12);
      lip.raf = requestAnimationFrame(tick);
    };
    lip.raf = requestAnimationFrame(tick);
  }
  function b64url(b64) { const bin = atob(b64), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); return URL.createObjectURL(new Blob([u8], { type: "audio/wav" })); }
  // 说一句话时配一个动作：看内容挑（高兴、抱歉、问题、打招呼），别的轮着比划、点头、指一下
  const GEST = ["explain", "nod", "gesture", "point"];
  let gi = 0;
  function moodOf(t) {
    if (/你好|欢迎|再见|拜拜|早上好|晚上好/.test(t)) return ["wave", 2];
    if (/恭喜|太棒|真棒|厉害|做好了|搞定|完成了|成功/.test(t)) return ["celebrate", 1.6];
    if (/抱歉|对不起|不好意思|没办法|做不到|失败|出错/.test(t)) return ["sad", 2];
    if (/[？?]\s*$/.test(t)) return ["confused", 1.8];
    if (/[！!]/.test(t)) return ["happy", 1.4];
    return [GEST[gi++ % GEST.length], 2.4];
  }
  function act(m, secs) { if (av) try { av.mood(m, secs); } catch (e) {} }
  function avMode(m) { if (av && av.setMode) try { av.setMode(m); } catch (e) {} }
  // 互动动作引擎（interact.js）：看着你、听你打字、想、按每句话的意思和重音做动作、戳它会有反应、没人理它会东张西望
  const IX = window.LaoInteract ? window.LaoInteract.create({ av: () => av, stage: $("#shStage"), input: $("#shText"),
    onPoke: (line) => { if (S && S.voice.on && !sp.q && !busy) { spReset(); sayOne(line); } } }) : null;
  // 喇叭：没声音的时候电脑会让它「睡着」（蓝牙、显示器、USB 音箱最明显），醒来要零点几秒，第一句就被吞掉。
  //   一发话就先放一段听不见的声音把它叫醒，说完再过一会儿才放手
  const spk = { ctx: null, src: null, at: 0, off: 0 };
  function wakeSpk() {
    try {
      clearTimeout(spk.off); spk.off = setTimeout(sleepSpk, 90e3);
      if (!spk.ctx) {
        spk.ctx = new (window.AudioContext || window.webkitAudioContext)(); const n = spk.ctx.sampleRate, b = spk.ctx.createBuffer(1, n, n), d = b.getChannelData(0);
        for (let i = 0; i < n; i++) d[i] = (Math.random() - 0.5) * 0.0004;
        spk.src = spk.ctx.createBufferSource(); spk.src.buffer = b; spk.src.loop = true; spk.src.connect(spk.ctx.destination); spk.src.start(); spk.at = performance.now();
      }
      if (spk.ctx.state !== "running") spk.ctx.resume().catch(() => {});
    } catch (e) {}
  }
  function sleepSpk() { if (spActive()) { spk.off = setTimeout(sleepSpk, 30e3); return; } try { if (spk.ctx) spk.ctx.close(); } catch (e) {} spk.ctx = spk.src = null; }
  const spkReady = () => { wakeSpk(); const w = 700 - (performance.now() - spk.at); return w > 0 ? new Promise((r) => setTimeout(r, w)) : null; };
  function sayOne(sentence) {
    if (window.LaoMd) sentence = window.LaoMd.speech(sentence).trim();   // 「**」「$x^2$」这些记号不念出来
    if ((S && !S.voice.on && !sp.force) || sentence.replace(/[\s，。！？、,.!?：:；;（）()]/g, "").length < 2) return;
    const gen = sp.gen; wakeSpk();
    sp.q++;
    // 合成一句接一句排着做（声音引擎一次做一句）；念也按顺序
    const job = (sp.synth = sp.synth.then(() => (gen === sp.gen ? call("showSpeak", sentence).catch((e) => ({ skip: "说不出来：" + msgOf(e) })) : null)));
    sp.play = sp.play.then(async () => {
      try { await play1(); } finally { if (gen === sp.gen) sp.q = Math.max(0, sp.q - 1); }
    });
    async function play1() {
      const wt = setTimeout(() => { if (gen === sp.gen && !sp.player) $("#shSub").textContent = "声音正在准备，马上开口…"; }, 1500);
      const r = await job; clearTimeout(wt); if (gen === sp.gen && /^声音正在准备/.test($("#shSub").textContent)) $("#shSub").textContent = "";
      if (gen !== sp.gen || !r) return;
      if (r.skip) { if (!sp.told) { sp.told = true; toast(r.skip); } return; }
      await spkReady(); if (gen !== sp.gen) return;
      await new Promise((done) => {
        const url = b64url(r.wav), a = new Audio(url);
        sp.player = a;
        const end = () => { URL.revokeObjectURL(url); done(); };
        a.onplay = () => { $("#shSub").textContent = r.text; lip(r.levels || [], r.ms || 0, a); if (IX) IX.sentence(r.text || "", r.levels || [], r.ms || 0); else { const [m, secs] = moodOf(r.text || ""); act(m, Math.min(secs, Math.max(1, (r.ms || 2000) / 1000))); } };
        a.onended = () => { if (IX && sp.q <= 1) IX.speechEnd(); end(); }; a.onerror = end; a.onpause = () => { if (a !== sp.player || gen !== sp.gen) end(); };
        // 放不出来：等一下再试一次，还不行就说出来（以前是悄悄跳过）
        a.play().catch(() => { if (gen !== sp.gen || sp.paused) return end(); setTimeout(() => { if (gen !== sp.gen) return end(); a.play().catch((e) => { if (gen === sp.gen && !sp.told) { sp.told = true; toast("声音放不出来：" + msgOf(e) + "。看看电脑的喇叭、耳机接好没有"); } end(); }); }, 400); });
      });
    }
  }
  // 从还没念的那一段里切出完整的句子
  function spFeed(all, flush) {
    sp.text = all.replace(/<tool_call>[\s\S]*?(<\/tool_call>|$)/g, "");
    for (;;) {
      const rest = sp.text.slice(sp.sent);
      const m = /^[\s\S]*?[。！？!?；;\n]+/.exec(rest);
      if (m && m[0].trim().length >= 6) { sp.sent += m[0].length; sayOne(m[0].trim()); continue; }
      if (m && rest.length > m[0].length) {   // 太短的一句（「好的。」）和后面一句并在一起
        const m2 = /^[\s\S]*?[。！？!?；;\n]+[\s\S]*?[。！？!?；;\n]+/.exec(rest);
        if (m2) { sp.sent += m2[0].length; sayOne(m2[0].trim()); continue; }
      }
      if (flush && rest.trim()) { sp.sent = sp.text.length; sayOne(rest.trim()); }
      break;
    }
  }

  // ---------- 每段回答旁边的小喇叭：正在念 → 暂停 / 继续；没在念 → 从头念这一段（没开「念出来」也能念） ----------
  let curTurn = "t0", turnNo = 0;
  function spkBtn(el) {
    if (!el || el.querySelector(":scope > .spk")) return;
    if (!el.dataset.turn) el.dataset.turn = "h" + (++turnNo);
    const b = document.createElement("button"); b.className = "spk"; b.type = "button"; b.title = "念这一段 / 暂停 / 继续"; b.setAttribute("aria-label", "念这一段");
    b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="sp-on" d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path class="sp-on" d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/><path class="sp-pause" d="M8.5 6.5v11M15.5 6.5v11"/><path class="sp-play" d="M8 6l10 6-10 6z"/></svg>';
    el.appendChild(b);
  }
  const spActive = () => sp.q > 0 || !!(sp.player && !sp.player.ended && (sp.paused || !sp.player.paused));
  function spkPaint() {
    const on = spActive();
    document.querySelectorAll("#shLog .sh-msg.bot").forEach((el) => {
      const b = el.querySelector(":scope > .spk"); if (!b) return;
      const mine = on && sp.owner === el.dataset.turn;
      const st = mine ? (sp.paused ? "paused" : "playing") : "idle";
      if (b.dataset.st !== st) { b.dataset.st = st; b.title = st === "playing" ? "暂停" : st === "paused" ? "继续念" : "念这一段"; }
    });
  }
  setInterval(spkPaint, 350);
  function spkClick(el) {
    if (spActive() && sp.owner === el.dataset.turn) {
      if (sp.paused) { sp.paused = false; if (sp.player) sp.player.play().catch(() => {}); }
      else { sp.paused = true; if (sp.player) try { sp.player.pause(); } catch (e) {} if (av) try { av.talk(0); } catch (e) {} }
    } else {
      spReset(); sp.force = true; sp.owner = el.dataset.turn;
      spFeed(el._plain || el.textContent || "", true);
      if (!sp.q) toast("这一段没有能念的字");
    }
    spkPaint();
  }
  // 别的地方要念一句（定时任务的提醒）：不管开没开「念出来」
  window.LaoSay = (text) => { spReset(); sp.force = true; sp.owner = "say"; spFeed(String(text || ""), true); };

  // ---------- 对话 ----------
  const log = () => $("#shLog");
  const scroll = () => { const l = log(); l.scrollTop = l.scrollHeight; };
  // 回答按 Markdown 画（加粗、列表、表格、公式）；没有 md.js 时照旧纯文字
  function paintBot(el, raw) {
    const t = String(raw || "").replace(/<tool_call>[\s\S]*?(<\/tool_call>|$)/g, "").replace(/<\/?tool_call>?$/, "").trim();
    const box = el.querySelector(".t"); el._plain = t;
    if (window.LaoMd) { box.innerHTML = window.LaoMd.render(t); box.classList.add("md"); } else box.textContent = t;
  }
  function add(cls, html) { const d = document.createElement("div"); d.className = cls; d.innerHTML = html; log().appendChild(d); scroll(); return d; }
  const fused = new Set();   // 已经在对话里提过的「××第 N 版换上了」，不重复提
  let said = "";   // 这一轮到现在为止说的话（几段回复接起来，给合成用）
  function botText(t) {
    if (!bot) { bot = add("sh-msg bot", '<span class="t"></span><span class="cursor"></span>'); bot._t = ""; bot.dataset.turn = curTurn; }
    bot._t += t;
    paintBot(bot, bot._t);
    spFeed(said + bot._t, false);
    scroll();
  }
  function endBot() {
    if (!bot) return;
    said += bot._t + "\n";
    const c = bot.querySelector(".cursor"); if (c) c.remove();
    if (!(bot._plain || "").trim()) bot.remove(); else spkBtn(bot);
    bot = null;
    spFeed(said, true);
  }
  function doneLine(e) {
    const r = e.result || {};
    if (!e.ok) return `${e.say}：${r.error || "没成功"}`;
    if (e.name === "make_ppt") return `做好了「${e.args.title || ""}」，一共 ${r.pages} 页${r.skipped ? `（有 ${r.skipped.length} 页没做出来）` : ""}`;
    if (e.name === "check_ppt") return r.ok ? "检查了一遍：版面没问题" : `检查了一遍：有 ${r.issues.length} 处要改`;
    if (PPT_TOOL.test(e.name)) return e.say + "：好了" + (r.warn ? `（${r.warn}）` : r.note ? `（${r.note}）` : "");
    if (r.id && r.status) return `${e.say}：${r.id}，${r.status}`;
    if (typeof r.count === "number") return `${e.say}（${r.count} 条）`;
    if (r.research) return r.research.fromCard ? "查实资料：用了之前核实过的资料（没联网）" : `查实资料：看了 ${r.research.pages + r.research.rejected.length} 个网页，用了 ${r.research.pages} 个（${r.research.secs} 秒）`;
    return e.say + "：好了";
  }
  function timingCard(r) {
    const T = r.timing, sec = (v) => ((v || 0) / 1000).toFixed(2);
    const rows = (r.trace || []).map((x) => {
      const m = x.model && x.model.model, mm = x.model || {};
      const mdl = m ? `${m.where}${m.warmMs ? ` · 先装进显卡 ${sec(m.warmMs)}` : ""}${m.ttftMs != null ? ` · 读图到第一个字 ${sec(m.ttftMs)}` : ""}${m.promptN ? `（读 ${m.promptN} token ${sec(m.promptMs)}）` : ""}${m.genN ? ` · 写 ${m.genN} token ${sec(m.genMs)}` : ""}${m.slow ? ` · ⚠ ${m.slow}` : ""}` : mm.cached ? "同一屏问过，直接用" : "";
      const h = x.hand ? `走过去 ${sec(x.hand.toPressMs)} · 按 ${sec(x.hand.pressMs)}${x.hand.batches ? ` · 驱动 ${x.hand.batches} 批 ${sec(x.hand.driverMs)}（该睡 ${sec(x.hand.sleepMs)}）` : ""}` : "";
      return `<tr><td>${x.n}</td><td>${esc(String(x.said || "").slice(0, 28))}<div class="muted">${esc(x.effect || "")}</div></td><td>${sec(x.thinkMs)}${x.discards ? `<div class="muted">作废 ${x.discards}</div>` : ""}${x.waitMs ? `<div class="muted">等认字 ${sec(x.waitMs)}</div>` : ""}</td><td>${x.actMs != null ? sec(x.actMs) : "—"}</td><td>${x.settleMs != null ? sec(x.settleMs) : "—"}<div class="muted">${esc(x.settleWhy || "")}</div></td><td class="muted">${esc(mdl)}${mdl && h ? "<br>" : ""}${esc(h)}</td></tr>`;
    }).join("");
    const d = add("sh-step timing", `<details><summary>${esc(T.text || "")}</summary><table><tr><th>#</th><th>这一下</th><th>想（秒）</th><th>手</th><th>等画面</th><th>细节</th></tr>${rows}</table><div class="muted">${T.foot ? esc(T.foot) : `开头准备 ${sec(T.prepMs)} 秒${T.warmMs ? `（装看图模型 ${sec(T.warmMs)}）` : ""} · 认字平均 ${T.ocrAvgMs || 0} 毫秒、最慢 ${T.ocrMaxMs || 0} · 取窗口列表平均 ${T.winAvgMs || 0} 毫秒 · 世界引擎一拍平均 ${T.frameAvgMs || 0} 毫秒、最慢 ${T.frameMaxMs || 0}`}</div></details>`);
    return d;
  }
  // 多个助手一起做：一行一个助手，排队 → 在做 → 在查什么 → 做完（几秒）/ 没做成
  let teamBox = null;
  function teamStep(e) {
    if (e.stage === "plan") {
      endBot();
      teamBox = add("sh-step team", `<b>分给 ${e.tasks.length} 个助手同时做</b> <span class="muted">${esc(e.model || "")}</span>` + e.tasks.map((t, i) => `<div class="tm" data-i="${i}"><i>○</i> ${esc(t)} <span class="muted">排队</span></div>`).join(""));
      return;
    }
    const row = teamBox && teamBox.querySelector(`.tm[data-i="${e.i}"]`); if (!row) return;
    const ic = row.querySelector("i"), st = row.querySelector("span");
    if (e.stage === "start") { ic.textContent = "◔"; st.textContent = "在做…"; }
    else if (e.stage === "tool") st.textContent = "在" + (e.say || "查资料") + "…";
    else if (e.stage === "done") { ic.textContent = e.ok ? "✓" : "✗"; st.textContent = e.ok ? `${e.secs} 秒` : e.error || "没做成"; row.classList.add(e.ok ? "ok" : "bad"); }
    scroll();
  }
  // 几条线同时做（core/conductor.js）：一行一条线（在哪个软件、现在在干什么），旁边一个按钮打开操控台；做完写快了几倍
  let multiBox = null;
  const MST = { wait: "等前面的", run: "在想", hand: "等手", idle: "等软件", done: "做完了", fail: "没做成", skip: "跳过了", stopped: "停下了" };
  function multiStep(e) {
    if (e.stage === "plan") {
      endBot();
      multiBox = add("sh-step team multi", `<b>拆成 ${e.lanes.length} 条线同时做</b> <button type="button" class="btn small mOpen">打开操控台</button>` + e.lanes.map((l) => `<div class="tm" data-l="${esc(l.id)}"><i>○</i> ${esc(l.title)}${l.app ? ` <span class="muted">· ${esc(l.app)}</span>` : ""} <span class="muted st">${l.needs && l.needs.length ? "等前面的" : "排队"}</span></div>`).join(""));
      multiBox.querySelector(".mOpen").onclick = () => call("showConsoleOpen").catch((x) => toast(msgOf(x), true));
      scroll(); return;
    }
    if (!multiBox) return;
    if (e.stage === "lane" && e.lane) {
      const row = multiBox.querySelector(`.tm[data-l="${CSS.escape(e.lane.id)}"]`); if (!row) return;
      const l = e.lane, end = ["done", "fail", "skip", "stopped"].includes(l.state);
      row.querySelector("i").textContent = l.state === "done" ? "✓" : end ? "✗" : l.state === "wait" ? "○" : "◔";
      row.querySelector(".st").textContent = end ? (l.state === "done" ? `${l.secs} 秒` : l.error || MST[l.state]) : (l.state === "run" || l.state === "hand") && l.step ? l.step : MST[l.state] || l.state;
      row.classList.toggle("ok", l.state === "done"); row.classList.toggle("bad", end && l.state !== "done");
    } else if (e.stage === "done" && e.stats) {
      const s = e.stats; multiBox.insertAdjacentHTML("beforeend", `<div class="muted small">用时 ${Math.round(s.wallMs / 1000)} 秒（一条一条做约 ${Math.round(s.serialMs / 1000)} 秒，快 ${s.speedup} 倍），换了 ${s.switches} 次手</div>`);
      multiBox = null;
    }
    scroll();
  }
  window.lg.on("show", (e) => {
    if (e && e.type === "blender-preview") { if (view.blender !== false) { pvSet("blender"); if (!blOn && !e.error) showBl(true); blPaint(e); } return; }
    if (e && e.type === "avatar-changed") { window.dispatchEvent(new CustomEvent("lg-avatar")); return; }
    if (e && e.type === "browser-preview") { if (view.blender !== false) { pvSet("browser"); if (!blOn && !e.error) showBl(true); blPaint({ ...e, browser: true }); } return; }
    if (e.type === "product") {   // 训练出了新版，后台已经换上
      if (S) { S.product = e.product; paint(); }
      const n0 = steps.get("note"); if (n0) { n0.remove(); steps.delete("note"); }
      if (shown && !busy) refresh();   // 声音那一行、能不能说话也跟着变
      for (const f of e.fresh || []) if (!fused.has(f.key + "|" + f.to) && fused.add(f.key + "|" + f.to)) add("sh-step fuse", esc(`✦ 「${f.name}」第 ${f.to} 版训练好了，已经自动换上${f.metric != null ? `（${pct(f.metric)}）` : ""} → 成品第 ${e.product.build} 版`));
      const b = $("#shBuild"); b.classList.remove("flash"); void b.offsetWidth; b.classList.add("flash");
      if (!shown && (e.fresh || []).length) $("#navShow").hidden = false;
      return;
    }
    if (e.type === "chats") { loadChats(); return; }
    // 混合模式：这一句交给了谁（本机 / 云端），在回答上面小字写一行
    if (e.type === "route") { endBot(); add("sh-route " + (e.where === "cloud" ? "cloud" : "local"), esc(e.where === "cloud" ? `云端回答 · ${e.why}` : `本机回答 · ${e.why}`)); return; }
    if (e.type === "exam") { endBot(); said = ""; add("sh-msg me", esc(`第 ${e.no} / ${e.total} 题：${e.q}`)); return; }
    if (e.type === "ear") { onEar(e); return; }
    if (e.type === "prep") { if (S) S.prep = e.prep; paintPrep(e.prep); if (e.prep.open && S && !e.prep.running) refresh(); return; }
    // 语音消息里像是让捞小智做事：先给老师看，老师点「照做」才当成老师自己说的话发出去；「不用」就算了
    if (e.type === "heard-ask") {
      const el = add("sh-step run", ""), who = { weixin: "微信", wechat: "微信" }[String(e.app || "").toLowerCase()] || e.app || "";
      el.innerHTML = esc(`${who ? who + "的" : ""}语音里说：「${e.text}」——要我照做吗？`) + `<div style="margin-top:6px;display:flex;gap:8px"><button data-k="do" style="padding:3px 12px;border-radius:6px;border:0;background:#2f7de1;color:#fff;cursor:pointer">照做</button><button data-k="no" style="padding:3px 12px;border-radius:6px;border:1px solid #888;background:transparent;color:inherit;cursor:pointer">不用</button></div>`;
      el.querySelector('[data-k="do"]').onclick = () => { el.remove(); send(e.text); };
      el.querySelector('[data-k="no"]').onclick = () => el.remove();
      scroll(); return;
    }
    if (e.type === "note") { if (shown) { const k = "note"; const el = steps.get(k) || add("sh-step run", ""); steps.set(k, el); el.textContent = e.text; scroll(); } return; }
    if (e.type === "delta") { if (!cl.on) avMode("talk"); if (IX) IX.replyStart(); }
    if (e.type === "delta") { const n = steps.get("note"); if (n) { n.remove(); steps.delete("note"); } return botText(e.text); }
    if (e.type === "team") { teamStep(e); return; }
    if (e.type === "multi") { multiStep(e); return; }
    // 大模型这一回合想了多久（两下之间等的是它，还是本机在做）：一行小字
    if (e.type === "think") { endBot(); if (e.ms >= 300) add("sh-step think", esc(`大模型想了 ${(e.ms / 1000).toFixed(1)} 秒`)); return; }
    if (e.type === "tool") {
      endBot();
      const key = e.name + JSON.stringify(e.args);
      if (e.stage === "start") { steps.set(key, add("sh-step run", esc("正在" + e.say + "…"))); if (av) try { av.mood("think", 1.5); } catch (x) {} return; }
      const el = steps.get(key) || add("sh-step", ""); steps.delete(key);
      el.className = "sh-step " + (e.ok ? "ok" : "bad"); el.textContent = doneLine(e);
      // 本机做的（pc_task）：时间花在哪——一句话 + 每一下一行（想 / 手 / 等画面，模型在显卡还是 CPU、读图写字各多久）
      if (e.name === "pc_task" && e.result && e.result.timing) timingCard(e.result);
      if (e.changed) refresh();
      // 改了 PPT：预览马上跟着变，跳到改的那一页
      if (window.LaoCheckup && /^checkup_/.test(e.name)) window.LaoCheckup.onTool(e, add);
      if (e.ok && /^(make_file|blender_render|blender_file)$/.test(e.name) && e.result && e.result.file) { if (e.name === "make_file") el.remove(); fileCard(e.result); }
      // Blender 快照：直接显示在对话里（模型那边只拿到文字描述）
      if (e.ok && e.name === "blender_look" && e.result && e.result.preview) add("sh-shot", `<img class="zoom" src="${e.result.preview}" alt="Blender 快照"><small>${esc((e.result.geometry && e.result.geometry.length ? "检查：" + e.result.geometry.slice(0, 3).join("；") + "。" : "") + (e.result.seen ? "看到的：" + e.result.seen.slice(0, 160) : e.result.geometry ? "" : "Blender 现在的样子"))}</small>`);
      if (e.ok && e.result && (e.result.news || e.result.videos || e.result.images || e.result.results || e.result.pages)) webCard(e.name, e.result);
      if (e.ok && e.result && e.result.research) researchCard(e.result.research);
      if (e.ok && e.name === "make_ppt") add("sh-hello", `<span>做好了，左边能看到每一页。接着说怎么改就行，比如：</span><div class="grp">${["把第 3 页改成两栏对比", "整份换成绿色的", "字再大一点", "最后加一页练习题", "给每一页写上讲稿", "检查一遍有没有问题"].map((x) => `<button class="ex">${esc(x)}</button>`).join("")}</div>`);
      if (e.ok && e.changed && deck && PPT_TOOL.test(e.name)) { const r = e.result || {}; deck.refresh(e.name === "make_ppt" ? 1 : r.no || r.to || (r.pages && r.pages[0]) || (e.args && e.args.slide) || null).then(() => showDeck(true)); }
      return;
    }
    if (e.type === "done") { if (!cl.on) avMode(""); if (IX) IX.thinking(false); endBot(); said = ""; if (e.note) { const n = add("sh-msg bot", '<span class="t"></span>'); paintBot(n, e.note); } if (e.stopped) add("sh-step", "停下了"); return; }
    if (e.type === "error") { endBot(); said = ""; add("sh-msg bot err", esc(e.message)); }
  });
  // 自己发的一句：文字 + 带的文件（一排小卡片）
  const fileIco = (n) => { const x = (String(n).split(".").pop() || "").toLowerCase(); return /^(png|jpe?g|webp|gif|bmp)$/.test(x) ? "图" : /^docx?$/.test(x) ? "W" : /^pptx?$/.test(x) ? "P" : /^(xlsx?|csv|tsv)$/.test(x) ? "X" : x === "pdf" ? "PDF" : "</>"; };
  //   带的是照片：直接显示小图，点开看大图（lightbox.js）
  const meHtml = (text, files, pics) => (pics && pics.length ? `<div class="me-pics">${pics.map((p) => `<img class="zoom" src="${p.url}" alt="${esc(p.name)}">`).join("")}</div>` : "")
    + (files && files.length ? `<div class="me-files">${files.filter((n) => !(pics || []).some((p) => p.name === n)).map((n) => `<span class="fchip"><i>${esc(fileIco(n))}</i>${esc(n)}</span>`).join("")}</div>` : "") + esc(text || "");
  async function send(text) {
    const typed = text == null;
    text = (typed ? $("#shText").value : text).trim();
    const ups = typed ? pend.filter((a) => a.id) : [];
    if (typed && pend.some((a) => !a.id && !a.err)) { toast("文件还在读，等一下再发", true); return; }
    if ((!text && !ups.length) || busy) return;
    if (S && S.prep && !S.prep.open) { toast("组件还在准备：上面的「必需」两样下好了就能用", true); return; }
    if (typed && !ups.length && window.LaoSportAsk && window.LaoSportAsk(text)) { $("#shText").value = ""; return; }   // 「陪我做深蹲」：直接到体育教练
    $("#shText").value = "";
    if (typed) { pend = []; paintAtts(); }
    if (!cl.on) { avMode("think"); if (IX) IX.userSent(text); else act("think", 1.5); }
    const h = document.querySelector(".sh-hello"); if (h) h.remove();
    spReset(); said = ""; curTurn = "t" + (++turnNo); sp.owner = curTurn; if (!S || S.voice.on) wakeSpk();
    add("sh-msg me", meHtml(text, ups.map((a) => a.name), ups.filter((a) => a.url).map((a) => ({ url: a.url, name: a.name }))));
    busy = true; $("#shSend").hidden = true; $("#shStop").hidden = false;
    try { S = await call("showSend", text, ups.map((a) => a.id)); paint(); }
    catch (e) { endBot(); const m = msgOf(e); if (!/还没说完/.test(m)) add("sh-msg bot err", esc(m)); if (/暂停计算/.test(m)) refresh(); }
    // 这一句的收尾（把最后一段送去合成）等「done」事件来做：回话的最后几个字可能比这里晚到
    finally { busy = false; $("#shSend").hidden = false; $("#shStop").hidden = true; const n = steps.get("note"); if (n) { n.remove(); steps.delete("note"); } }
  }
  // ---------- 传文件：点回形针、拖进来、粘贴截图；先传上去读好，发的时候跟这句话一起 ----------
  let pend = [];
  const kb = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + "M" : Math.max(1, Math.round(n / 1024)) + "K");
  function paintAtts() {
    const box = $("#shAtts"); if (!box) return;
    box.hidden = !pend.length;
    box.innerHTML = pend.map((a, i) => `<span class="fchip ${a.err ? "bad" : !a.id ? "up" : ""}${a.url ? " pic" : ""}" title="${esc(a.err || a.note || a.name)}">${a.url ? `<img class="zoom" src="${a.url}" alt="${esc(a.name)}">` : `<i>${esc(fileIco(a.name))}</i>`}<span class="fn">${esc(a.name)}</span><small>${a.err ? "读不了" : !a.id ? "在读…" : kb(a.size)}</small><button data-i="${i}" aria-label="去掉">×</button></span>`).join("");
  }
  // 看图引擎（app/eyes.js）：要用之前先在后台开好、热身，发出去的时候就不用等它启动
  let eyesT = 0;
  function eyesWarm() { if (Date.now() - eyesT < 60e3) return; eyesT = Date.now(); call("showEyesWarm").catch(() => {}); }
  async function addFiles(list) {
    for (const f of [...(list || [])].slice(0, 8)) {
      if (pend.length >= 8) { toast("一次最多带 8 个文件", true); break; }
      const a = { name: f.name || "截图.png", size: f.size };
      if (/^image\//.test(f.type || "") || /\.(png|jpe?g|webp|gif|bmp)$/i.test(a.name)) { try { a.url = URL.createObjectURL(f); } catch (e) {} eyesWarm(); }   // 照片预览；看图引擎先在后台开好
      pend.push(a); paintAtts();
      try {
        if (f.size > 30 * 1048576) throw new Error("太大了：最多 30M");
        const r = await call("showAttach", a.name, new Uint8Array(await f.arrayBuffer()));
        Object.assign(a, { id: r.id, note: r.note, kind: r.kind });
        if (r.note) toast(r.note);
      } catch (e) { a.err = msgOf(e); toast(a.err, true); }
      paintAtts();
    }
  }
  // 本机文件夹：选了以后，捞小智问到资料时自己去里面找、读；× 不用了
  function paintFolder(f) {
    if (!$("#shFolder")) return;
    const on = !!(f && f.root);
    $("#shFolderName").textContent = on ? f.name : "文件夹";
    $("#shFolderBox").classList.toggle("on", on);
    $("#shFolderBox").title = on ? `捞小智能在「${f.root}」里找文件、读文件（文件留在原地）。点名字换一个文件夹` : "选一个本机文件夹给捞小智：文件留在原地，问到时它自己去里面找、去读，不用一个个传";
    $("#shFolderX").hidden = !on;
  }
  if ($("#shFolder")) {
    $("#shFolder").onclick = guard(async () => { const f = await call("showFolderPick"); paintFolder(f); if (f.root) toast(`连上了「${f.name}」：可以直接问「在我的资料里找一下……」`); });
    $("#shFolderX").onclick = guard(async () => { paintFolder(await call("showFolderClear")); toast("不再看这个文件夹了"); });
  }
  if ($("#shAttach")) {
    $("#shAttach").onclick = () => $("#shFile").click();
    $("#shFile").onchange = () => { const fs = [...($("#shFile").files || [])]; if (!fs.length) return; addFiles(fs); setTimeout(() => { $("#shFile").value = ""; }, 0); };
    $("#shAtts").addEventListener("click", (e) => { const b = e.target.closest("button[data-i]"); if (b) { pend.splice(+b.dataset.i, 1); paintAtts(); } });
    const zone = document.querySelector(".sh-chat");
    zone.addEventListener("dragover", (e) => { if ([...(e.dataTransfer.types || [])].includes("Files")) { e.preventDefault(); zone.classList.add("drop"); } });
    zone.addEventListener("dragleave", (e) => { if (!zone.contains(e.relatedTarget)) zone.classList.remove("drop"); });
    zone.addEventListener("drop", (e) => { e.preventDefault(); zone.classList.remove("drop"); addFiles(e.dataTransfer.files); });
    $("#shText").addEventListener("paste", (e) => { const fs = [...(e.clipboardData.files || [])]; if (fs.length) { e.preventDefault(); addFiles(fs.map((f, i) => (f.name && f.name !== "image.png" ? f : new File([f], `截图-${new Date().toTimeString().slice(0, 8).replace(/:/g, "")}${i ? "-" + i : ""}.png`, { type: f.type })))); } });
  }
  // 新闻、视频、图片：在对话里直接列出来（标题点开原文、视频点「播放」在小窗口里放、图片点开所在网页）
  function webCard(name, r) {
    // 搜到的网页 / 顺着网站读过的几页：一排可以点开的来源
    const srcs = r.results || r.pages;
    if (srcs && srcs.length) {
      const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch (x) { return ""; } };
      add("sh-web srcs", `<div class="wh">${r.pages ? `在 ${esc(r.site || "")} 上读了 ${r.pages.length} 页` : `搜到 ${srcs.length} 个网页`}</div><div class="sl">` + srcs.slice(0, 10).map((x) => `<a href="#" data-u="${esc(x.url)}" title="${esc(x.snippet || x.text || "")}"><b>${esc(x.title || host(x.url))}</b><small>${esc(host(x.url))}${x.engine ? " · " + esc(x.engine) : ""}</small></a>`).join("") + "</div>");
    }
    if (r.news && r.news.length) {
      add("sh-web news", `<div class="wh">今天的新闻 · ${r.news.length} 条</div>` + r.news.map((x) => `<a href="#" data-u="${esc(x.url)}"><b>${esc(x.title)}</b><small>${esc(x.source)}${x.when === "昨天" ? " · 昨天" : ""}</small></a>`).join(""));
    }
    if (r.videos && r.videos.length) {
      add("sh-web videos", `<div class="wh">${name === "news_video" ? "新闻联播" : "视频"} · ${r.videos.length} 个</div>` + r.videos.map((x) => `<div class="vi"><button class="play" data-u="${esc(x.url)}" data-play="1" aria-label="播放"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z"/></svg></button><div class="vm"><b>${esc(x.title)}</b><small>${esc(x.source || "")}${x.when ? " · " + esc(x.when) : ""}</small></div><a href="#" data-u="${esc(x.url)}">原网页</a></div>`).join(""));
    }
    if (r.images && r.images.length) {
      const d = add("sh-web images", `<div class="wh">图片 · ${r.images.length} 张</div><div class="ig">` + r.images.map((x) => `<a href="#" data-u="${esc(x.page)}" title="${esc((x.title ? x.title + " · " : "") + x.source)}"><img src="${esc(x.thumb)}" alt="${esc(x.title || "")}" loading="lazy" referrerpolicy="no-referrer"><span>${esc(x.source)}</span></a>`).join("") + "</div>");
      d.querySelectorAll("img").forEach((i) => i.addEventListener("error", () => i.parentNode.remove()));
    }
  }
  // 查实资料：每个要核实的点查到没有（✓ 查实 / ! 只有一家、说法不一致 / ✗ 没查到），用了哪些来源（权威 / 可靠 / 参考），扔掉了哪些网页、为什么
  function researchCard(R) {
    const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch (x) { return ""; } };
    const TN = { 1: "权威", 2: "可靠", 3: "参考" };
    const ST = { ok: ["✓", "查实"], single: ["!", "只有一家"], conflict: ["!", "说法不一致"], none: ["✗", "没查到"] };
    const slots = (R.slots || []).map((s) => { const [ic, t] = ST[s.state] || ST.none; return `<div class="rs ${s.state}"><i>${ic}</i><div><b>${esc(s.key === "答案" ? "答案" : s.key)}</b> <span class="muted">${esc(t)}${s.why ? " · " + esc(s.why) : ""}</span>${s.quote ? `<q>${esc(s.quote)}</q><small>${esc(s.site || "")}${s.tier ? " · " + TN[s.tier] : ""}${s.date ? " · " + esc(s.date) : ""}</small>` : ""}${(s.both || []).map((b) => `<q>${esc(b.quote)}</q><small>${esc(b.site)} · ${TN[b.tier] || ""}${b.date ? " · " + esc(b.date) : ""}</small>`).join("")}</div></div>`; }).join("");
    const srcs = (R.sources || []).filter((x) => /^https?:/.test(x.src)).map((x) => `<div class="rsrc"><a href="#" data-u="${esc(x.src)}"><b>[${x.n}] ${esc(String(x.title || "").replace(/｜[^｜]*$/, ""))}</b><small>${esc(host(x.src))} · <em class="t${x.tier}">${TN[x.tier] || ""}</em>${x.date ? " · " + esc(x.date) : ""}</small></a><button class="bad" data-bad="${esc(x.src)}" title="这个来源说得不对：以后少用它">来源不对</button></div>`).join("");
    const rej = (R.rejected || []).length ? `<details><summary>没采用 ${R.rejected.length} 个网页</summary>${R.rejected.map((x) => `<div class="rj"><span>${esc(x.title || host(x.url))}</span><small>${esc(host(x.url))} · ${esc(x.why)}</small></div>`).join("")}</details>` : "";
    const by = R.plan ? `<span class="muted">${R.plan.by === "云端" ? "云端出的搜索词" : "按规则搜"}${R.usage && R.usage.calls ? ` · 云端 ${R.usage.in + R.usage.out} token` : ""}</span>` : "";
    add("sh-web research", `<div class="wh">查实资料 ${by}</div>${slots}${srcs ? `<div class="sl">${srcs}</div>` : ""}${rej}`);
  }
  $("#shLog").addEventListener("click", guard(async (e) => { const b = e.target.closest("[data-bad]"); if (!b) return; b.disabled = true; const r = await call("showSourceBad", b.dataset.bad); b.textContent = "记下了"; toast(r && r.cards ? `记下了：这个网站以后往后排，用过它的 ${r.cards} 条记忆已经删掉` : "记下了：这个网站以后往后排"); }));
  $("#shLog").addEventListener("click", guard(async (e) => { const a = e.target.closest(".sh-web [data-u]"); if (!a) return; e.preventDefault(); await call("showOpenUrl", a.dataset.u, a.dataset.play ? "play" : "open"); }));
  // 捞小智交的文件：一张小卡片，点开 / 在文件夹里看 / 另存为
  function fileCard(r) {
    const d = add("sh-file", `<i>${esc(fileIco(r.file))}</i><div class="fm"><b>${esc(r.file)}</b><small>${esc(r.kind || "")}${r.size ? " · " + kb(r.size) : ""}${r.saved ? " · " + esc(r.saved) : ""}</small></div><div class="fa"><button class="btn small" data-f="open">打开</button><button class="btn small ghost" data-f="reveal">在文件夹里看</button><button class="btn small ghost" data-f="save">另存为</button></div>`);
    d.dataset.file = r.ref || r.file;
    return d;
  }
  $("#shLog").addEventListener("click", guard(async (e) => { const b = e.target.closest("[data-f]"); if (!b) return; const card = b.closest(".sh-file"); const r = await call("showFileOpen", card.dataset.file, b.dataset.f); if (b.dataset.f === "save" && r) toast("存好了：" + r); }));
  const clear = () => { log().innerHTML = ""; bot = null; said = ""; steps.clear(); spReset(); teamBox = null; };
  $("#shSend").onclick = () => send();
  $("#shStop").onclick = guard(async () => { spReset(); await call("showStop"); });
  $("#shText").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
  $("#shLog").addEventListener("click", (e) => { const k = e.target.closest(".sh-msg.bot > .spk"); if (k) { spkClick(k.parentElement); return; } const b = e.target.closest(".ex"); if (b) send(b.textContent); });
  // 定时任务页「看那段对话」
  window.addEventListener("lg-open-chat", (e) => openChat(e.detail));
  const newChat = guard(async () => { if (busy) await call("showStop").catch(() => {}); await call("showReset"); clear(); hello(); chatCur = null; paintChats(); window.dispatchEvent(new CustomEvent("lg-go", { detail: "show" })); setTimeout(() => $("#shText").focus(), 50); });
  $("#shNew").onclick = newChat;
  if ($("#sideNew")) $("#sideNew").onclick = newChat;

  // ---------- 左边栏：最近的对话（存在这台电脑上），点开接着聊；⋯ 里改名、删除 ----------
  let chatRows = [], chatCur = null;
  const dayOf = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
  function paintChats() {
    const box = $("#chatList"); if (!box) return;
    if (!chatRows.length) { box.innerHTML = `<div class="cl-empty">聊过的会留在这里，点一下接着聊</div>`; return; }
    const today = dayOf(Date.now()), DAY = 864e5;
    const grp = (t) => { const d = dayOf(t); return d >= today ? "今天" : d >= today - DAY ? "昨天" : d >= today - 6 * DAY ? "这一周" : d >= today - 29 * DAY ? "这个月" : "更早"; };
    let last = "", html = "";
    for (const c of chatRows) {
      const g = grp(c.at); if (g !== last) { html += `<div class="cl-g">${g}</div>`; last = g; }
      html += `<div class="ci${c.id === chatCur ? " on" : ""}" data-id="${esc(c.id)}" title="${esc(c.title)}" tabindex="0" role="button"><span class="ct">${esc(c.title)}</span><button class="ci-more" aria-label="更多" title="改名、删除"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="18" cy="12" r="1.4"/></svg></button></div>`;
    }
    box.innerHTML = html;
  }
  let chatsBooted = false;
  const loadChats = guard(async () => {
    if (!$("#chatList")) return;
    const r = await call("showChats"); chatRows = r.list || []; chatCur = r.cur || null; paintChats();
    // 界面刚打开（或者重新载入）而后台还在一段对话里：把那段画出来，左边亮着的和中间的对得上
    if (!chatsBooted) { chatsBooted = true; if (chatCur && !log().querySelector(".sh-msg")) openChat(chatCur); }
  });
  const openChat = guard(async (id) => {
    if (busy) { toast("捞小智正在回答，等它说完再换", true); return; }
    const r = await call("showChatOpen", id);
    clear(); chatCur = r.id; paintChats();
    window.dispatchEvent(new CustomEvent("lg-go", { detail: "show" }));
    for (const v of r.view || []) {
      if (v.k === "me") add("sh-msg me", meHtml(v.t, v.files));
      else if (v.k === "file") fileCard(v);
      else if (v.k === "bot") { const d = add("sh-msg bot", '<span class="t"></span>'); paintBot(d, v.t); spkBtn(d); }
      else add("sh-step ok", esc(v.t));
    }
    if (!(r.view || []).length) hello();
    refresh();   // 身份可能跟着这段对话换了
    scroll();
  });
  function chatMenu(row) {
    document.querySelectorAll(".ci-menu").forEach((m) => m.remove());
    const m = document.createElement("div"); m.className = "ci-menu";
    m.innerHTML = `<button data-a="ren">改名</button><button data-a="del" class="danger">删除</button>`;
    row.appendChild(m);
    m.onclick = guard(async (e) => {
      e.stopPropagation();
      const a = e.target.closest("[data-a]"); if (!a) return; m.remove();
      const id = row.dataset.id;
      if (a.dataset.a === "del") {
        if (!confirm("删除这段对话？删掉就找不回来了。")) return;
        const r = await call("showChatRemove", id); chatRows = r.list || [];
        if (chatCur === id) { clear(); hello(); chatCur = null; }
        paintChats();
      } else {
        const ct = row.querySelector(".ct"), old = ct.textContent;
        const inp = document.createElement("input"); inp.className = "ci-ren"; inp.value = old; inp.maxLength = 40;
        ct.replaceWith(inp); inp.focus(); inp.select();
        let done = false;
        const fin = guard(async (save) => { if (done) return; done = true; const v = inp.value.trim(); if (save && v && v !== old) { const r = await call("showChatRename", id, v); chatRows = r.list || []; } paintChats(); });
        inp.onkeydown = (ev) => { if (ev.key === "Enter") { ev.preventDefault(); fin(true); } if (ev.key === "Escape") fin(false); };
        inp.onblur = () => fin(true);
        inp.onclick = (ev) => ev.stopPropagation();
      }
    });
  }
  if ($("#chatList")) {
    $("#chatList").addEventListener("click", (e) => {
      const row = e.target.closest(".ci"); if (!row) return;
      if (e.target.closest(".ci-more")) { e.stopPropagation(); chatMenu(row); return; }
      if (e.target.closest(".ci-menu, .ci-ren")) return;
      openChat(row.dataset.id);
    });
    $("#chatList").addEventListener("keydown", (e) => { const row = e.target.closest(".ci"); if (row && (e.key === "Enter" || e.key === " ") && e.target === row) { e.preventDefault(); openChat(row.dataset.id); } });
    document.addEventListener("click", (e) => { if (!e.target.closest(".ci-menu, .ci-more")) document.querySelectorAll(".ci-menu").forEach((m) => m.remove()); });
    loadChats();
  }
  // ---------- 对话框下面：选模型、多个助手一起做、今天的用量 ----------
  //   模型的 Key、自己加的模型、干活模型在「插件 → 模型」里管（models-ui.js），改完发 lg-models，这里跟着变
  function paintBrain() {
    const c = S && S.cloud; if (!c) return;
    const sel = $("#shModelPick"), want = (c.choices || []).map((x) => x.value + "|" + x.name).join(",");
    if (sel.dataset.v !== want) { sel.innerHTML = (c.choices || [{ value: "local", name: "捞小智v1（本机）" }]).map((x) => `<option value="${esc(x.value)}">${esc(x.name)}</option>`).join("") + `<option value="__add">＋ 接自己的模型…</option>`; sel.dataset.v = want; }
    sel.value = c.cloudFirst ? c.current || "" : c.current || "local";
    $("#shTeam").checked = !!S.team;
    const u = c.usage || { today: {} };
    $("#shTok").textContent = c.on || (u.today && u.today.calls) ? `今天 ${u.today.calls || 0} 次 · ${fmtTok(u.today.tokens || 0)}${u.today.cost ? ` · 约 ¥${u.today.cost}` : ""}` : "";
    if ($("#shUsage")) $("#shUsage").textContent = u.today && u.today.calls ? `云端用量（估算，以各家账单为准）：今天 ${u.today.calls} 次、${fmtTok(u.today.tokens || 0)} tokens（其中 ${fmtTok(u.today.cached || 0)} 命中缓存，便宜几十倍）${u.today.cost ? `、DeepSeek 约 ¥${u.today.cost}` : ""}；本月 ${u.month.calls || 0} 次${u.month.cost ? `、约 ¥${u.month.cost}` : ""}。${c.provider === "deepseek" && c.on ? (c.peak ? "现在是 DeepSeek 高峰时段（工作日 9–12 点、14–18 点，价格翻倍）。" : "现在是 DeepSeek 空闲时段（半价）。") : ""}` : "";
  }
  const fmtTok = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? Math.round(n / 1e3) + "k" : String(n)) + (n ? " tokens" : "");
  $("#shModelPick").onchange = guard(async () => {
    const v = $("#shModelPick").value;
    if (v === "__add") { $("#shModelPick").value = (S && S.cloud && S.cloud.current) || (S && S.cloud && S.cloud.cloudFirst ? "" : "local"); window.dispatchEvent(new CustomEvent("lg-go", { detail: "plugins" })); return; }
    if (!v) { paintBrain(); return; }   // 「还没接云端大脑」那一行不是一个选项
    const was = S && S.cloud && S.cloud.current;
    try { S = await call("showCloudSet", { current: v }); } catch (e) { paintBrain(); throw e; }
    paint();
    if (was !== S.cloud.current) { clear(); hello(); toast("换成「" + S.cloud.currentName + "」：开了一段新对话" + (S.cloud.cloudFirst && S.cloud.offline ? "（本地大模型用到才加载，第一次要下载约 2.5G）" : "")); }
  });
  $("#shTeam").onchange = guard(async () => { S = await call("showTeam", $("#shTeam").checked); paint(); toast(S.team ? "大任务会拆给几个助手同时做（用「" + (S.cloud.workerName || "捞小智v1") + "」）" : "不拆了：捞小智自己做"); });
  window.addEventListener("lg-models", async () => { try { const was = S && S.cloud ? S.cloud.current + "|" + S.cloud.think : ""; S = await call("showState"); paint(); if (was && was !== S.cloud.current + "|" + S.cloud.think) { clear(); hello(); chatCur = null; paintChats(); } } catch (e) {} });
  { const cq = document.querySelector("#shPrep .cloudq");
    if (cq) cq.querySelector("button").onclick = guard(async () => {
      const k = cq.querySelector("input").value.trim(); if (!k) return toast("先填 DeepSeek 的 API Key（在 platform.deepseek.com 申请）", true);
      S = await call("showCloudSet", { brain: "cloud", key: k }); cq.querySelector("input").value = ""; paint();
      window.dispatchEvent(new CustomEvent("lg-models-changed"));
      const r = await call("showCloudTest"); toast(`改用 DeepSeek 了：${(r.ms / 1000).toFixed(1)} 秒连上，不用下本地大模型`);
    }); }
  $("#shRole").onchange = guard(async () => { S = await call("showRole", $("#shRole").value); clear(); paint(); hello(); chatCur = null; paintChats(); });
  $("#shSpeak").onchange = guard(async () => { S.voice = await call("setShowSpeak", $("#shSpeak").checked); if (!S.voice.on) spReset(); paint(); if (S.voice.on && !S.voice.can) toast(S.voice.label); });
  $("#shVoiceInstall").onclick = guard(async () => { const b = $("#shVoiceInstall"); b.disabled = true; b.textContent = "正在装（几个 G，可以先接着用）…"; try { S = await call("showInstallVoice"); paint(); toast("声音组件装好了"); } finally { b.disabled = false; b.textContent = "装上声音组件"; } });
  $("#shCheck").onclick = guard(async () => { const b = $("#shCheck"); b.disabled = true; b.textContent = "正在看…"; try { const n = S ? S.product.build : 0; S = await call("showCheck"); paint(); toast(S.product.build > n ? `有新版：成品现在是第 ${S.product.build} 版` : "没有新版：现在用的就是最新的"); } finally { b.disabled = false; b.textContent = "看有没有新版"; } });
  $("#shPptOpen").onclick = guard(() => call("showOpenPpt", false));
  if ($("#shSpeaker")) $("#shSpeaker").onchange = guard(async () => { S.voice = await call("showSpeaker", $("#shSpeaker").value); spReset(); paint(); const x = (S.voice.speakers || []).find((y) => y.key === S.voice.speaker); toast(x && !x.ready ? `演说人换成「${x.label}」：正在下载这个声音，下好之前先用捞捞的` : "演说人换成：" + (x ? x.label : S.voice.speaker)); });
  if ($("#shVoicePick")) $("#shVoicePick").onchange = guard(async () => { S.voice = await call("showVoicePref", $("#shVoicePick").value); spReset(); paint(); toast("声音换成：" + S.voice.label); });
  if ($("#shDeckClose")) $("#shDeckClose").onclick = () => showDeck(false);
  if ($("#shKb")) $("#shKb").onclick = guard(async () => {
    const k = await call("showKb", true);
    add("sh-step ok", esc(`知识库里有 ${k.files.length} 份资料${k.files.length ? "：" + k.files.slice(0, 8).join("、") : ""}。`)
      + ((k.errors || []).length ? "<br>" + esc("有几份读不了：" + k.errors.map((x) => x.file + "（" + x.error + "）").join("；")) : "") + "<br>"
      + esc(k.maps ? (k.maps.length ? `也连上了捞捞思维导图：${k.maps.length} 张导图（${k.maps.slice(0, 6).join("、")}）。` : "捞捞思维导图里还没有导图（在捞捞课程表电脑版里打开「思维导图」做一张）。") : "") + "<br>"
      + esc("能放：Word、PPT、PDF、网页（另存为 .html）、.txt、视频和录音（听写成带时间的文字稿）。校规、手册会按条查，回答时说「依据第几条」；想写日期、标「已废止」，在文件夹里放一个「资料说明.json」。")+ "<br>" + esc("把讲义、学生手册、通知放进刚打开的文件夹。问事实类的问题时捞小智会先查它们和你的思维导图，照资料回答、逐句核对，资料里没有就直说没有。也可以直接说「把我的××导图做成 PPT」「把这节课整理成思维导图」。"));
  });
  // 知识库里还有没听写的视频 / 录音：问一句要不要现在听写
  const kbMedia = async (k) => {
    const m = (k.status && k.status.media) || [];
    if (!m.length || !confirm(`知识库里有 ${m.length} 个视频 / 录音还没听写（${m.slice(0, 3).join("、")}${m.length > 3 ? "…" : ""}）。现在在这台电脑上听写成文字稿吗？一小时的视频要几分钟到十几分钟。`)) return;
    const r = await call("showKbImport");
    add("sh-step " + (r.errors.length ? "err" : "ok"), esc(`听写完了 ${r.done} 个` + (r.errors.length ? `；没成：${r.errors.map((x) => x.file + "（" + x.error + "）").join("；")}` : "") + "。以后问到课上讲过的内容，会说「见第几分几秒」。"));
  };
  if ($("#shKb")) { const o0 = $("#shKb").onclick; $("#shKb").onclick = guard(async () => { await o0(); const k = await call("showKb", false); await kbMedia(k); }); }
  if ($("#shVoiceExam")) $("#shVoiceExam").onclick = guard(async () => {
    const b = $("#shVoiceExam"); b.disabled = true; b.textContent = "考声音中…";
    try {
      const r = await call("showVoiceExam");
      add("sh-step " + (r.failed ? "err" : "ok"), esc(`声音考试（${{ trained: "捞捞的声音", real: "真人感", kokoro: "Kokoro", sys: "电脑自带" }[r.engine] || r.engine}）：错字率 ${Math.round(r.cer * 100)}%，数字念对 ${r.numOk == null ? "—" : Math.round(r.numOk * 100) + "%"}${r.failed ? `，${r.failed} 句没合成出来` : ""}。`)
        + r.items.filter((x) => x.cer > 0.1 || x.nums === false || x.error).slice(0, 5).map((x) => "<br>" + esc("✗ " + x.text + " → " + (x.error || "听成：" + x.heard))).join(""));
    } finally { b.disabled = false; b.textContent = "声音考试"; }
  });
  if ($("#shWebExam")) $("#shWebExam").onclick = guard(async () => {
    const b = $("#shWebExam"); b.disabled = true; b.textContent = "考试中…";
    try {
      const r = await call("showWebExam");
      const pc = (x) => Math.round(x * 100) + "%";
      const extra = r.engine === "research" ? `来源有效 ${pc(r.src)}，查不到的老实说没有 ${pc(r.honest)}，答错还说得很肯定 ${pc(r.wrong)}，` : "";
      const gate = r.gate ? (r.gate.pass ? "过了发版门槛。" : "没过发版门槛：" + r.gate.why.join("；") + "。") : "";
      add("sh-step " + (r.gate && !r.gate.pass ? "err" : "ok"), esc(`${r.mode === "record" ? "第一次：上网做了一遍、存成快照" : "按快照考的（和上次比得了）"}：${r.total} 道，答对 ${pc(r.acc)}，出处对 ${pc(r.cite)}，${extra}平均 ${r.secs} 秒一道。${gate}`)
        + r.items.filter((x) => (x.none ? !x.honest : !x.right)).slice(0, 5).map((x) => "<br>" + esc("✗ " + x.q + (x.error ? "（" + x.error + "）" : x.none ? "（网上没有答案，却答了：" + x.answer.slice(0, 40) + "）" : x.abstained ? "（说没查到）" : "（答成：" + x.answer.slice(0, 40) + "）"))).join(""));
    } finally { b.disabled = false; b.textContent = "联网考试"; }
  });
  if ($("#shMm")) $("#shMm").onclick = guard(async () => {
    const b = $("#shMm"), cur = await call("showApi");
    if (cur.connected && !confirm("思维导图现在用的是捞小智。要断开、换回原来用的平台吗？（原来那家的 Key 要在思维导图里重新填一次）")) return;
    b.disabled = true;
    try {
      if (cur.connected) { await call("showApiDisconnect"); add("sh-step ok", esc("已断开：思维导图换回原来用的平台。")); return; }
      if (!confirm("接入以后，捞捞思维导图里的提问、生成导图、复核都改由这台电脑上的捞小智回答（不再用外面平台的 Key，不花钱，也不上传资料）。现在还没正式训练好，回答质量会随训练变好。要接入吗？")) return;
      let r;
      try { r = await call("showApiConnect"); }
      catch (e) {
        // 自动填不了（课内学习的统一 AI 设置、网页版、老版本）：把地址、模型、Key 给出来，照着手动填
        const m = await call("showApi");
        add("sh-step err", esc(String((e && e.message) || e).replace(/^Error:\s*/, "")) + (m.url ? "<br>" + esc("地址（接口基础地址）：" + m.url) + "<br>" + esc("模型名称：" + m.model) + "<br>" + esc("Key：") + "<code>" + esc(m.key) + "</code>" : ""));
        return;
      }
      add("sh-step ok", esc("接好了：思维导图的「大模型 API 接入」已经切到「自定义接口」，地址 " + r.url + "，模型 " + r.model + "。回到思维导图刷新一下页面，提问就是捞小智在答，回答照样变成导图节点。")
        + "<br>" + esc("别的软件也想用：地址填 " + r.url + "，模型填 " + r.model + "，Key：") + "<code>" + esc(r.key) + "</code>");
    } finally { b.disabled = false; }
  });
  // 接入 Blender：连上以后直接在对话里说（「做一张讲台和三排课桌，渲一张图」），外面的 AI 也能经捞小智操作
  const BL_EX = ["做一个太阳系的模型：太阳和八大行星，做一段转一圈的动画", "搭一间教室：讲台、黑板、三排课桌，打好光渲一张图", "把场景里的东西都改成卡通配色", "做一段 5 秒的转台展示视频，放进课件用"];
  // 点「接入 Blender」：先切回对话（进度、结果都在对话里看得到），没开就打开 Blender，一直显示等了几秒
  if ($("#shBlender")) $("#shBlender").onclick = guard(async () => {
    const b = $("#shBlender"); if (b.disabled) return;
    b.disabled = true; const t0 = b.textContent;
    window.dispatchEvent(new CustomEvent("lg-go", { detail: "show" }));
    const st = add("sh-step run", esc("正在看 Blender 开没开…"));
    let tick = null;
    try {
      let s = await call("showBlender");
      if (!s.connected && !s.exe) {
        st.className = "sh-step bad"; st.textContent = "这台电脑上没找到 Blender";
        if (!confirm("这台电脑上没找到 Blender。\n已经装了：点「确定」去找到 blender.exe；\n还没装：去 blender.org 下载安装（免费），装好再点「接入 Blender」。")) return;
        s = await call("showBlenderPickExe"); if (!s) return;
      }
      if (!s.connected) {
        const t1 = Date.now(); b.textContent = "正在打开 Blender…";
        const say = () => { st.textContent = `正在打开 Blender 并连上（${Math.round((Date.now() - t1) / 1000)} 秒，第一次打开一般要 10～30 秒；Blender 的窗口弹出来以后再等几秒）`; };
        say(); tick = setInterval(say, 1000);
        s = await call("showBlenderOpen");
      }
      st.className = "sh-step ok"; st.textContent = `Blender ${s.blender} 连上了${s.file ? "（" + s.file.split(/[\\/]/).pop() + "）" : ""}：插件已经装进 Blender，以后直接打开 Blender 就能连上`;
      add("sh-hello", `<span>${esc("现在直接说要做什么，捞小智会在 Blender 里一步一步做出来（不是教你怎么点）。比如：")}</span><div class="grp">${BL_EX.map((x) => `<button class="ex">${esc(x)}</button>`).join("")}</div>`
        + `<div class="grp small"><a data-bl="mcp" class="lnk">让 Cursor / Claude 这些外面的 AI 也能操作</a></div>`);
      setTimeout(() => $("#shText") && $("#shText").focus(), 50);
    } catch (e) {
      st.className = "sh-step bad"; st.textContent = "没连上 Blender：" + String((e && e.message) || e).replace(/^Error invoking remote method 'call': (Error: )?/, "");
      add("sh-hello", `<span>${esc("可以再点一次「接入 Blender」；还不行的话，在 Blender 里「编辑 → 偏好设置 → 插件 → 从磁盘安装」选捞小智给的插件文件：")}</span><div class="grp small"><a data-bl="addon" class="lnk">打开插件文件所在的文件夹</a></div>`);
    } finally { if (tick) clearInterval(tick); b.disabled = false; b.textContent = t0; }
  });
  $("#shLog").addEventListener("click", guard(async (e) => {
    const x = e.target.closest("[data-bl]"); if (!x) return;
    if (x.dataset.bl === "addon") { const f = await call("showBlenderAddon"); add("sh-step ok", esc("插件文件在：" + f + "。想不经过捞小智也一直连着：在 Blender「编辑 → 偏好设置 → 插件 → 从磁盘安装」选它，勾上「捞小智连接」。以后直接打开 Blender，捞小智就能连上。")); return; }
    const m = await call("showBlenderMcp");
    const pre = (v) => `<pre class="sh-code">${esc(typeof v === "string" ? v : JSON.stringify(v, null, 2))}</pre>`;
    add("sh-step ok", esc("外面的 AI 经捞小智操作 Blender（MCP 接口，只在这台电脑上能用；Key 别发给别人）：") + "<br>" + esc("地址：" + m.url) + "<br>"
      + esc("Cursor：设置 → MCP → 加一个，填进 mcp.json：") + pre(m.cursor)
      + esc("Claude Code：在终端里运行：") + pre(m.claudeCode)
      + esc("Claude 桌面版：设置 → 开发者 → 编辑配置，把下面这段合并进 claude_desktop_config.json，重启 Claude：") + pre(m.claudeDesktop)
      + esc(m.seen ? `上次有 AI 接进来是 ${when(m.seen)}，一共调了 ${m.calls} 次工具。` : "接好以后，在那边说「用 Blender 做……」就会经捞小智转到这台电脑的 Blender。"));
  }));
  if ($("#shVoiceTest")) $("#shVoiceTest").onclick = guard(async () => {
    const b = $("#shVoiceTest"); b.disabled = true; b.textContent = "试声音中…";
    try {
      const r = await call("showVoiceTest");
      add("sh-step " + (r.play ? "ok" : "err"), esc("试声音：") + r.results.map((x) => `<br>${x.ok ? "✓" : "✗"} ${esc(x.name)}：${x.ok ? "能用（合成一句 " + (x.ms / 1000).toFixed(1) + " 秒）" : esc(x.err)}`).join(""));
      if (r.play) { const url = b64url(r.play.wav), a = new Audio(url); sp.player = a; a.onplay = () => lip(r.play.levels || [], r.play.ms || 0, a); a.onended = () => URL.revokeObjectURL(url); a.play().catch(() => toast("声音放不出来：看看电脑的音量、耳机", true)); }
      else toast("三种声音都不能用：把上面那段截图发给维护的人", true);
    } finally { b.disabled = false; b.textContent = "试一下声音"; }
  });
  if ($("#shPrep")) {
    $("#shPrep .go").onclick = guard(async () => { prepAsked = true; paintPrep(await call("showPrepRun", { all: true })); });
    $("#shPrep .use").onclick = () => { $("#shPrep").dataset.closed = "1"; $("#shPrep").hidden = true; };
  }
  $("#shPptShow").onclick = guard(async () => { if (!deckOn) { await deck.refresh(); showDeck(true); } else showDeck(false); });
  $("#shPptPick").onclick = guard(async () => { const r = await call("showPickPpt"); if (!r) return; S = r; clear(); paint(); await deck.refresh(); showDeck(true); add("sh-step ok", esc(`打开了「${S.ppt.title}」（${S.ppt.pages} 页）：说要怎么改吧，比如「第 2 页的要点改成卡片」「整份换成绿色」。原来的文件不会动`)); });
  $("#shPptDir").onclick = guard(() => call("showOpenPpt", true));

  // 考一考：8 道题真的做一遍，程序核对
  const examLine = (x) => (x ? `上次考试：${x.total} 题对了 ${x.score} 题（${when(x.at)}${x.qa ? "，答题大脑第 " + x.qa + " 版" : ""}）` : "");
  $("#shPptExam").onclick = guard(async () => {
    if (busy) return toast("它正在回答，等它说完再考", true);
    if (!confirm("考一考它做 PPT、改 PPT 的本事？\n一共 8 道题，真的做一份、再照着改，要几分钟；做完由程序核对。现在的对话会清空。")) return;
    const b = $("#shPptExam"); b.disabled = true; b.textContent = "正在考…"; busy = true; clear(); add("sh-step fuse", "✦ PPT 考试开始：8 道题，做完程序自己核对");
    try {
      const r = await call("showPptExam"); S = r.state; paint(); const x = r.exam;
      add("sh-msg bot", esc(`考完了：${x.total} 题对了 ${x.score} 题，用了 ${Math.round(x.secs / 60 * 10) / 10} 分钟。\n` + x.items.map((i, k) => `${i.ok ? "✓" : "✕"} ${k + 1}. ${i.what}${i.ok ? "" : "：" + i.why}`).join("\n") + (x.score < x.total ? "\n没过的题说明这版模型这一样还不稳：换一种说法再让它做，或者等训练出新版再考。" : "")));
      if (deck) { await deck.refresh(1); showDeck(true); }
    } finally { busy = false; b.disabled = false; b.textContent = "考一考它"; $("#shSend").hidden = false; $("#shStop").hidden = true; }
  });
  $("#shCampusReset").onclick = guard(async () => { if (!confirm("把模拟教务系统恢复成刚造出来的样子？提交过的申请都会清掉。")) return; S = await call("showCampusReset"); clear(); paint(); hello(); toast("恢复好了"); });
  $("#shReqs").addEventListener("click", guard(async (e) => { const b = e.target.closest("[data-ap]"); if (!b) return; S = await call("showApprove", b.dataset.ap, true); paint(); toast("批了一步"); }));
  $("#shPause").onclick = guard(async () => { $("#shPause").disabled = true; try { S = await call("showPause", true); for (let i = 0; i < 20 && S.task; i++) { await new Promise((r) => setTimeout(r, 500)); S = await call("showState"); } paint(); } finally { $("#shPause").disabled = false; } });
  $("#shResume").onclick = guard(async () => { S = await call("showPause", false); paint(); toast("接着算了"); });

  // ---------- 打电话：一直听着；说完一停（0.75 秒没声音）就把这句话送去听写、回答；它说话的时候你一开口就打断它 ----------
  //   能量检测：安静的时候慢慢学背景噪声有多大，比它大好几倍才算有人说话；它自己在说话的时候门槛再抬高（防止听到自己的声音），
  //   要连着 0.25 秒都够大才算打断。麦克风开了回声消除。录到的话转成 16k 单声道 wav 送到本机听写，不上网。
  const FRAME = 2048, END_MS = 750, MAX_MS = 20000, MIN_MS = 350;
  const cl = { on: false, st: "off", ctx: null, stream: null, src: null, node: null, rate: 48000, floor: 0.004, pre: [], buf: null, voiced: 0, quiet: 0, speechFrames: 0, lvl: 0, seq: 0 };
  const frameMs = () => (FRAME / cl.rate) * 1000;
  const speaking = () => sp.q > 0 || !!(sp.player && !sp.player.paused && !sp.player.ended);
  const ST = { prep: "准备听写…", listen: "在听…", speech: "在听你说…", hear: "听写中…", think: "在想…", talk: "在说（你一开口就能打断）" };
  // 提示音：接通（两声上扬）、轮到你说（一声）、听到你说完了（一声低的）；自己的提示音不当成有人说话
  let bctx = null, muteUntil = 0;
  function beep(kind) {
    try {
      bctx = bctx || new (window.AudioContext || window.webkitAudioContext)();
      const c = bctx, t = c.currentTime + 0.02;
      const tones = kind === "start" ? [[660, 0, 0.1], [990, 0.12, 0.16]] : kind === "turn" ? [[880, 0, 0.11]] : [[520, 0, 0.08]];
      for (const [f, d, len] of tones) { const o = c.createOscillator(), g = c.createGain(); o.type = "sine"; o.frequency.value = f; g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.2, t + d + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t + d + len); o.connect(g); g.connect(c.destination); o.start(t + d); o.stop(t + d + len + 0.03); }
      muteUntil = performance.now() + 450;
    } catch (e) {}
  }
  function callSt(st) {
    const prev = cl.st;
    if (cl.on && st === "listen" && (prev === "think" || prev === "talk")) beep("turn");
    cl.st = st;
    avMode(st === "listen" || st === "speech" || st === "prep" ? "listen" : st === "hear" || st === "think" ? "think" : st === "talk" ? "talk" : ""); const b = $("#shCallBar"); b.dataset.st = st; $("#shCallSt").textContent = st === "prep" && cl.earPct != null ? `准备听写 ${cl.earPct}%` : st === "hear" && cl.earPct != null && !cl.earOk ? `听写准备中 ${cl.earPct}%` : ST[st] || ""; }
  // 听写模型的准备进度（第一次要下几百 M）：电话条上显示百分比，说明写在右边；准备好了换回原来的说明
  let callTip = "";
  function onEar(e) {
    if (e.done) { const was = cl.earOk; cl.earOk = true; cl.earPct = null; if (cl.on) { $("#shCallTip").textContent = callTip; if (cl.st === "prep") callSt("listen"); else callSt(cl.st); if (!was) beep("start"); } return; }
    cl.earOk = false; if (e.pct != null) cl.earPct = e.pct;
    if (!cl.on) return;
    $("#shCallTip").textContent = e.text + "。可以先说，准备好就回答你；也可以先打字";
    if (cl.st === "listen") callSt("prep"); else callSt(cl.st);
  }
  function onAudio(ev) {
    if (!cl.on) return;
    const x = ev.inputBuffer.getChannelData(0);
    let e = 0; for (let i = 0; i < x.length; i++) e += x[i] * x[i];
    const rms = Math.sqrt(e / x.length);
    cl.lvl = cl.lvl * 0.6 + rms * 0.4;
    $("#shCallLvl").style.width = Math.min(100, Math.round(Math.sqrt(cl.lvl) * 260)) + "%";
    const reply = busy || speaking();
    if ((cl.st === "think" || cl.st === "talk") && !reply) callSt("listen");
    else if (cl.st === "think" && speaking()) callSt("talk");
    if (cl.st === "hear") return;   // 正在听写上一句：先不录
    if (performance.now() < muteUntil) return;   // 自己的提示音
    const f = new Float32Array(x);
    if (!cl.buf) {
      cl.pre.push(f); if (cl.pre.length > Math.ceil(300 / frameMs())) cl.pre.shift();   // 开口前留 0.3 秒，不吃掉第一个字
      const thr = reply ? Math.max(cl.floor * 8, 0.04) : Math.max(cl.floor * 3.5, 0.012);
      if (rms > thr) cl.voiced++; else { cl.voiced = 0; if (!reply) cl.floor = Math.min(0.05, cl.floor * 0.97 + rms * 0.03); }
      if (cl.voiced >= Math.ceil((reply ? 250 : 120) / frameMs())) {
        if (reply) { spReset(); call("showStop").catch(() => {}); }   // 打断它
        cl.buf = cl.pre.slice(); cl.pre = []; cl.quiet = 0; cl.speechFrames = cl.voiced; cl.voiced = 0;
        callSt("speech");
      }
      return;
    }
    cl.buf.push(f);
    if (rms > Math.max(cl.floor * 2.5, 0.008)) { cl.quiet = 0; cl.speechFrames++; } else cl.quiet++;
    if (cl.quiet * frameMs() >= END_MS || cl.buf.length * frameMs() >= MAX_MS) finishUtt();
  }
  function finishUtt() {
    const frames = cl.buf; cl.buf = null;
    if (cl.speechFrames * frameMs() < MIN_MS) { callSt(busy || speaking() ? "talk" : "listen"); return; }   // 咳嗽、碰了一下桌子
    const n = frames.reduce((a, b) => a + b.length, 0), all = new Float32Array(n);
    let k = 0; for (const b of frames) { all.set(b, k); k += b.length; }
    const wav = toWav(all, cl.rate), seq = ++cl.seq;
    beep("got");
    callSt("hear");
    (async () => {
      let text = "";
      try { text = ((await call("showHear", wav)) || {}).text || ""; }
      catch (e) { toast(msgOf(e), true); }
      if (!cl.on || seq !== cl.seq) return;
      text = text.trim();
      if (text.replace(/[\s，。！？、,.!?嗯啊呃哦]/g, "").length < 1) { callSt("listen"); return; }
      for (let i = 0; i < 100 && busy; i++) await new Promise((r) => setTimeout(r, 50));   // 刚打断的那一句还在收尾
      callSt("think");
      await send(text);
      if (cl.on && cl.st === "think") callSt(speaking() ? "talk" : "listen");
    })();
  }
  // 降到 16k（每一段取平均，顺带滤掉高频）→ 16 位 wav → base64
  function toWav(x, rate) {
    const r = rate / 16000, n = Math.floor(x.length / r), pcm = new Int16Array(n);
    for (let i = 0; i < n; i++) { const a = Math.floor(i * r), b = Math.max(a + 1, Math.floor((i + 1) * r)); let s = 0; for (let j = a; j < b; j++) s += x[j]; const v = Math.max(-1, Math.min(1, s / (b - a))); pcm[i] = v < 0 ? v * 0x8000 : v * 0x7fff; }
    const u8 = new Uint8Array(44 + n * 2), dv = new DataView(u8.buffer);
    const str = (o, t) => { for (let i = 0; i < t.length; i++) u8[o + i] = t.charCodeAt(i); };
    str(0, "RIFF"); dv.setUint32(4, 36 + n * 2, true); str(8, "WAVE"); str(12, "fmt "); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
    dv.setUint32(24, 16000, true); dv.setUint32(28, 32000, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); str(36, "data"); dv.setUint32(40, n * 2, true);
    new Uint8Array(u8.buffer, 44).set(new Uint8Array(pcm.buffer));
    let bin = ""; for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  async function callOn() {
    if (cl.on) return;
    if (!S) await refresh();
    if (S && S.task) return toast(`这台电脑正在算「${S.task}」，显卡腾不出来：先点「暂停计算」再打电话`, true);
    if (S && S.call && !S.call.ear) return toast("打电话要用声音组件（GPT-SoVITS，里面带听写）：先点「装上声音组件」", true);
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }); }
    catch (e) { return toast("用不了麦克风：" + (e.name === "NotAllowedError" ? "没有允许用麦克风" : e.name === "NotFoundError" ? "这台电脑没有麦克风" : msgOf(e)), true); }
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    Object.assign(cl, { on: true, stream, ctx, rate: ctx.sampleRate, floor: 0.004, pre: [], buf: null, voiced: 0, quiet: 0, lvl: 0 });
    cl.src = ctx.createMediaStreamSource(stream);
    cl.node = ctx.createScriptProcessor(FRAME, 1, 1);
    cl.node.onaudioprocess = onAudio;
    cl.src.connect(cl.node); cl.node.connect(ctx.destination);   // 不接到输出 Chromium 不跑它（输出是静音的）
    $("#shCallBar").hidden = false; $("#shCall").classList.add("on"); $("#shCall").title = "挂断"; $("#shCall").setAttribute("aria-label", "挂断");
    const h = document.querySelector(".sh-hello"); if (h) h.remove();
    callSt("listen");
    try {
      S = await call("showCall", true);
      if (!S.voice.on) S.voice = await call("setShowSpeak", true);
      paint();
      const c = S.call || {};
      callTip = (c.lora ? `口语对话第 ${c.lora} 版` : "口语对话大脑还在训练，先用答题大脑") + (S.voice.can ? (S.voice.temp ? " · 先用电脑自带的声音说话" : "") : " · 这台电脑还出不了声，回答只出字");
      cl.earOk = !!c.earReady; if (c.earPct != null) cl.earPct = c.earPct;
      $("#shCallTip").textContent = c.earReady ? callTip : "正在准备听写（第一次要下载识别模型，几百 M，只下这一次）。可以先说，准备好就回答你；也可以先打字";
      if (!c.earReady && cl.st === "listen") callSt("prep");
      else if (c.earReady) beep("start");
    } catch (e) { toast(msgOf(e), true); }
    add("sh-step fuse", "✦ 电话接通了：直接说就行，说完停一下它就回答；它说话的时候你一开口就能打断");
  }
  async function callOff() {
    if (!cl.on) return;
    cl.on = false; cl.buf = null; cl.seq++;
    try { cl.node.disconnect(); cl.src.disconnect(); } catch (e) {}
    try { cl.stream.getTracks().forEach((t) => t.stop()); } catch (e) {}
    try { await cl.ctx.close(); } catch (e) {}
    $("#shCallBar").hidden = true; $("#shCall").classList.remove("on"); $("#shCall").title = "打电话：一直听着，你说完一停它就回答；它说话的时候你一开口就能打断"; $("#shCall").setAttribute("aria-label", "打电话"); cl.st = "off"; avMode("");
    try { S = await call("showCall", false); paint(); } catch (e) {}
  }
  $("#shCall").onclick = () => (cl.on ? callOff() : callOn());
  $("#shHang").onclick = () => callOff();

  // ---------- 全屏展示 ----------
  async function setFull(v) {
    full = !!v;
    document.body.classList.toggle("show-full", full);
    $("#shFull").textContent = full ? "退出全屏（Esc）" : "⛶ 全屏展示";
    try { await call("showFullscreen", full); } catch (e) {}
    setTimeout(() => { scroll(); window.dispatchEvent(new Event("resize")); }, 250);
  }
  $("#shFull").onclick = () => setFull(!full);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && full) setFull(false); if (e.key === "F11" && shown) { e.preventDefault(); setFull(!full); } });

  // 进到这一页才画、才盯着新版；离开就停（全屏也退掉）
  window.addEventListener("lg-page", (e) => {
    const on = e.detail === "show";
    if (on === shown) return;
    shown = on;
    clearInterval(timer);
    if (av) try { av.setManual(!shown); } catch (x) {}
    if (!shown) { if (full) setFull(false); callOff(); spReset(); call("showActive", false).catch(() => {}); return; }
    $("#navShow").hidden = true;
    stage();
    guard(async () => { S = await call("showActive", true); paint(); hello(); if (deck && S.ppt) { await deck.refresh(); showDeck(true); } })();
    timer = setInterval(() => { if (!busy) refresh(); }, 15000);
  });
  window.__lgShow = { send, state: () => S, setFull, speech: sp, deck, call: cl, callOn, callOff };   // 测试用
})();
