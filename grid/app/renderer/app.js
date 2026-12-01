// 捞捞算力 · 界面
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];
  const call = (m, ...a) => window.lg.call(m, ...a);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const toast = (t, err) => { const el = $("#toast"); el.textContent = t; el.className = "toast" + (err ? " err" : ""); el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (el.hidden = true), err ? 5000 : 2500); };
  const guard = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast(String(e.message || e).replace(/^Error invoking remote method '\w+': (Error: )?/, ""), true); } };
  const hhmm = (t) => new Date(t).toTimeString().slice(0, 8);
  const pts = (p) => (p < 10 ? Math.round(p * 10) / 10 : Math.round(p));
  const dur = (s) => (s == null ? "—" : s < 90 ? Math.round(s) + " 秒" : s < 5400 ? Math.round(s / 60) + " 分钟" : (s / 3600).toFixed(1) + " 小时");

  let S = null, page = "show", ov = null, curTask = null, metricKey = null;
  const curve = [];
  document.body.classList.add("clean");   // 捞小智版：简洁风格（通用版在 edition() 里去掉）
  window.LaoBg($("#bg"));
  const star = window.LaoStar($("#star"));

  // ---------- 页面切换 ----------
  // 左上角「对话 / 捞捞算力」切换：对话那边左栏是历史对话，算力那边是星图、我的电脑这些（要用密钥登录过才有）
  let lastGrid = "home", isOpen = false;
  const CHAT_PAGES = ["show", "plugins", "class", "lecvid", "mindmap", "tasks", "xset"];   // 捞小智这边：对话、插件、上课（捞捞PPT助手）、讲课视频（插件里进）、定时任务、左下角设置
  function paintMode(p) {
    const joined = !!(S && S.joined), grid = isOpen || !CHAT_PAGES.includes(p);
    if (!CHAT_PAGES.includes(p)) lastGrid = p;
    document.body.classList.toggle("m-grid", grid);
    const sw = $("#modeSw"); if (sw) { sw.hidden = isOpen || !joined; sw.querySelectorAll("[data-m]").forEach((b) => { const on = (b.dataset.m === "grid") === grid; b.classList.toggle("on", on); b.setAttribute("aria-selected", on ? "true" : "false"); }); }
    const nc = $("#navChat"); if (nc) nc.hidden = grid;
    $("#navGrid").hidden = !joined || !grid;
    $("#gridFoot").hidden = !joined || !grid;
  }
  function go(p) {
    page = p;
    paintMode(p);
    window.dispatchEvent(new CustomEvent("lg-page", { detail: p }));   // 成品展示（show.js）靠它知道进来 / 离开了
    document.querySelector("main").scrollTop = 0;
    if (p !== "record") Promise.resolve(call("recording", false)).catch(() => {});
    $$(".side a").forEach((a) => a.classList.toggle("on", a.dataset.p === p || (p === "record" && a.dataset.p === "guide") || (p === "lecvid" && a.dataset.p === "plugins") || (p === "mindmap" && a.dataset.p === "class")));
    $$(".page").forEach((x) => x.classList.toggle("on", x.id === "p-" + p));
    if (p === "home") { star.resize(); refreshOverview(); }
    if (p === "review") loadReview();
    if (p === "board") loadBoard();
    if (p === "guide") paintGuide();
    if (p === "live") drawChart();
    if (p === "logs") loadLogs(true);
    if (p === "settings") loadSettings();
  }
  $$(".side a").forEach((a) => (a.onclick = () => go(a.dataset.p)));
  $$("#modeSw [data-m]").forEach((b) => (b.onclick = () => go(b.dataset.m === "grid" ? lastGrid : "show")));
  window.addEventListener("lg-go", (e) => go(e.detail));   // 对话框下面「接自己的模型…」→ 插件页
  // 捞捞算力要用密钥（管理员发的邀请链接）登录才出现；没登录时一打开就是捞小智
  $("#navJoin").onclick = () => { $("#joinPage").hidden = false; $("#appShell").hidden = true; $("#jBack").hidden = false; };
  $("#jBack").onclick = () => { $("#joinPage").hidden = true; $("#appShell").hidden = false; };

  // ---------- 加入 ----------
  $("#jGo").onclick = async () => {
    $("#jErr").textContent = "";
    if (!$("#jConsent").checked) return ($("#jErr").textContent = "先勾上同意");
    $("#jGo").disabled = true; $("#jGo").textContent = "正在加入…";
    try {
      await call("consent", true);
      S = await call("join", $("#jInvite").value, $("#jName").value, $("#jDev").value);
      boot.went = true; page = "guide";   // 刚登录：先去任务向导（体检、装环境）
      await boot();
    } catch (e) { $("#jErr").textContent = String(e.message || e).replace(/^Error invoking remote method '\w+': (Error: )?/, ""); }
    $("#jGo").disabled = false; $("#jGo").textContent = "登录捞捞算力";
  };

  // ---------- 状态 ----------
  const STATE = { busy: "正在算", idle: "在线 · 等任务", waiting: "等空闲", paused: "已暂停", offline: "连不上", starting: "启动中" };
  function paintState(st) {
    if (!st) return;
    const p = $("#statePill");
    p.className = "pill " + st.state;
    p.innerHTML = `<b>${STATE[st.state] || st.state}</b>${esc(st.why || "")}`;
    const running = st.state === "busy" || (st.state === "offline" && st.running);   // 断网了但手上的还在算
    $("#navBusy").hidden = !running; $("#navBusy").className = "dot";
    if (running && st.state === "offline") { $("#lvWhy").textContent = st.why || ""; return; }
    if (st.state !== "busy") {
      $("#lvJob").textContent = st.state === "paused" ? "已暂停" : "等下一个任务"; $("#lvWhy").textContent = st.why || ""; $("#lvBar").style.width = "0%"; $("#lvPct").textContent = "";
      // 上一个任务已经结束：代码和日志还留着给你看，但标清楚「已结束」，别看着像还在算
      if (curTask) { curTask = null; $("#codeFn").textContent = ""; $$("#code .ln.hit").forEach((el) => el.classList.remove("hit")); const n = $("#codeName"); if (n && !/已结束/.test(n.textContent)) n.textContent += "（上一个任务，已结束）"; }
      paintLanes();
    }
  }
  // 主工位没活，但别的显卡 / CPU 工位在算：也写出来（以前只显示主工位，「现在没有要算的」看着像整台电脑都闲着）
  async function paintLanes() {
    try {
      const s = await call("status"); if (!s || !s.lanes) return;
      const b = s.lanes.map((l, i) => ({ l, i })).filter((x) => x.l.state === "busy" && x.l.task);
      if (b.length && !(s.agent && s.agent.state === "busy")) $("#lvWhy").textContent = b.map((x) => `另一个工位在算「${x.l.task.job.name}」${Math.round((x.l.task.progress || 0) * 100)}%`).join("；");
    } catch (e) {}
  }
  // 手动开关：开始（一直算到点停止）/ 自动（按挂机设置）/ 停止（正在算的交给别人从存档接着算）
  const MANUAL = { on: "一直算，直到你点「停止」（还是会让着游戏、怕过热）", auto: "按挂机设置（默认：点「开始」才算）", off: "不算了；正在算的交给别的电脑接着算，不丢" };
  function paintCtl(m) {
    $$("[data-ctl]").forEach((el) => {
      el.innerHTML = `<div class="seg"><button data-m="on">▶ 开始</button><button data-m="auto">⟳ 自动</button><button data-m="off">■ 停止</button></div><small>${MANUAL[m]}</small>`;
      el.querySelectorAll("button").forEach((b) => { b.classList.toggle("on", b.dataset.m === m); b.onclick = () => setManual(b.dataset.m); });
    });
  }
  const setManual = guard(async (m) => {
    const v = await call("setManual", m);
    if (S) { S.manual = v; S.paused = v === "off"; }
    paintCtl(v);
    toast(v === "on" ? "开始了：现在就领任务算" : v === "off" ? "停了：正在算的交给别的电脑从存档接着算" : "交给挂机设置");
  });

  // ---------- 星图 ----------
  async function refreshOverview() {
    try { ov = await call("overview"); } catch (e) { return; }
    const pct = Math.round((ov.total || 0) * 100);
    $("#totalPct").textContent = pct + "%";
    $("#ringBar").style.strokeDashoffset = 327 * (1 - (ov.total || 0));
    $("#kOnline").textContent = ov.online; $("#kBusy").textContent = ov.busy; $("#kReview").textContent = ov.reviewsOpen || 0;
    $("#navReview").hidden = !ov.reviewsOpen; $("#navReview").textContent = ov.reviewsOpen > 99 ? "99+" : ov.reviewsOpen;
    star.set(ov.devices, S && S.deviceId);
    $("#stages").innerHTML = ov.stages.map((s, i) => `<div class="stage glass"><b>${esc(s.name)}</b><small>${s.jobs} 个任务 · ${Math.round(s.pct * 100)}%</small><div class="bar"><i style="width:${s.pct * 100}%"></i></div></div>`).join("") || `<div class="stage glass"><b>还没有任务</b><small>管理员在控制中心发任务后，这里显示各个阶段的进度</small></div>`;
    const KIND = { map: "生成 / 评测", relay: "接力训练", diloco: "多台一起训", record: "录表情" };
    $("#jobList").innerHTML = ov.jobs.filter((j) => j.state !== "done").concat(ov.jobs.filter((j) => j.state === "done").slice(-3)).map((j) => `
      <div class="job ${j.state}"><div><b>${esc(j.name)}</b><small>${KIND[j.kind] || j.kind}${j.stage ? " · " + esc(j.stage) : ""} · ${j.kind === "relay" ? `第 ${j.done}/${j.total} 步` : j.kind === "diloco" ? `第 ${j.done}/${j.total} 轮` : `${j.done}/${j.total}`}${j.state === "paused" ? " · 暂停中" : j.eta ? " · 预计还要 " + dur(j.eta) : ""}</small></div>
      <div class="bar"><i style="width:${j.pct * 100}%"></i></div><div class="pct">${j.state === "done" ? "完成" : Math.round(j.pct * 100) + "%"}</div></div>`).join("") || `<div class="empty">现在没有任务</div>`;
    $("#feed").innerHTML = ov.events.map((e) => `<div class="${e.type}"><time>${hhmm(e.ts)}</time><span>${esc(e.msg)}</span></div>`).join("");
  }

  // ---------- 我的电脑：实时 ----------
  // 先按原文切成一段段（注释、字符串、关键字、数字、函数名），每段单独转义再上色
  const TOK = /(#.*$)|([rbfu]{0,2}(?:"""|'''|"(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?))|\b(import|from|def|return|for|in|if|elif|else|while|with|as|try|except|finally|raise|class|lambda|not|and|or|is|None|True|False|pass|break|continue|global|yield)\b|\b(\d+\.?\d*(?:e-?\d+)?)\b|\b([A-Za-z_]\w*)(?=\s*\()/g;
  function hl(line) {
    let out = "", last = 0, m;
    TOK.lastIndex = 0;
    while ((m = TOK.exec(line))) {
      if (!m[0]) { TOK.lastIndex++; continue; }
      out += esc(line.slice(last, m.index));
      out += `<span class="${m[1] ? "c" : m[2] ? "s" : m[3] ? "k" : m[4] ? "n" : "f"}">${esc(m[0])}</span>`;
      last = m.index + m[0].length;
    }
    return out + esc(line.slice(last));
  }
  function showSource(src) {
    if (!src) return;
    $("#codeName").textContent = src.name || "";
    $("#code").innerHTML = src.source.split("\n").map((l, i) => `<div class="ln" data-l="${i + 1}"><span>${i + 1}</span><span>${hl(l) || " "}</span></div>`).join("");
  }
  function hitLine(n, fn) {
    const old = $("#code .ln.hit"); if (old) old.classList.remove("hit");
    const el = $(`#code .ln[data-l="${n}"]`);
    if (el) { el.classList.add("hit"); const box = $("#code"); const top = el.offsetTop - box.clientHeight / 2; if (Math.abs(box.scrollTop - top) > 40) box.scrollTo({ top, behavior: "smooth" }); }
    $("#codeFn").textContent = fn && fn !== "<module>" ? `${fn}() · 第 ${n} 行` : `主程序 · 第 ${n} 行`;
  }
  function addLog(l) {
    const box = $("#logs");
    const d = document.createElement("div"); d.className = l.level || ""; d.innerHTML = `<time>${hhmm(l.t || Date.now())}</time>${esc(l.msg)}`;
    box.appendChild(d); while (box.children.length > 300) box.firstChild.remove();
    box.scrollTop = box.scrollHeight;
  }
  function drawChart() { if (page === "live") window.LaoChart($("#chart"), curve, { empty: "训练任务会在这里画误差曲线" }); }
  function gauge(id, v, max, text, warm, hot) {
    const el = $(id); const k = v == null ? 0 : Math.max(0, Math.min(1, v / max));
    el.querySelector(".v").style.strokeDashoffset = 163 * (1 - k);
    el.querySelector("b").textContent = v == null ? "—" : text;
    el.classList.toggle("warm", v != null && warm != null && v >= warm && !(hot != null && v >= hot)); el.classList.toggle("hot", v != null && hot != null && v >= hot);
  }
  function paintGpu(g) {
    if (!g) return;
    gauge("#gTemp", g.temp, 100, g.temp + "℃", 75, 84);
    gauge("#gUtil", g.util, 100, g.util + "%");
    gauge("#gVram", g.used, g.vram || 8, `${(+g.used || 0).toFixed(1)}G`, (g.vram || 8) * 0.85, (g.vram || 8) * 0.97);
    gauge("#gPow", g.power, 200, Math.round(g.power || 0) + "W");
  }
  const thumbs = new Set();
  async function addImage(v) {
    const url = v.url || await call("thumb", v.path).catch(() => null);
    if (!url) return;
    const box = $("#gallery"); const e = box.querySelector(".empty"); if (e) e.remove();
    const f = document.createElement("figure"); f.innerHTML = `<img src="${url}"><figcaption>${esc(v.caption || v.job || "")}</figcaption>`;
    box.prepend(f); while (box.children.length > 24) box.lastChild.remove();
  }
  window.lg.on("agent", ({ k, v }) => {
    if (k === "state") paintState(v);
    if (k === "task") {
      // 同一个任务的下一段：曲线接着画；换了任务才清空
      if (!curTask || curTask.job.id !== v.job.id) { curve.length = 0; metricKey = null; drawChart(); }
      curTask = v;
      $("#lvJob").textContent = v.job.name; $("#lvWhy").textContent = v.recipe ? "配方：" + v.recipe.name : "";
      $("#lvBar").style.width = "0%"; $("#lvPct").textContent = "0%";
    }
    if (k === "source") showSource(v);
    if (k === "line") hitLine(v.line, v.fn);
    if (k === "log") addLog(v);
    if (k === "progress") { $("#lvBar").style.width = v.p * 100 + "%"; $("#lvPct").textContent = Math.round(v.p * 100) + "%"; }
    if (k === "metric") {
      const keys = Object.keys(v).filter((x) => x !== "id" && x !== "step");
      if (!metricKey || !keys.includes(metricKey)) metricKey = keys.find((x) => x === "loss") || keys.find((x) => /loss/.test(x)) || keys[0];
      if (metricKey && v[metricKey] != null) { curve.push([v.step, v[metricKey]]); if (curve.length > 600) curve.splice(0, curve.length - 600); $("#chartKey").textContent = metricKey; drawChart(); }
    }
    if (k === "gpu") paintGpu(v);
    if (k === "image") addImage(v);
    if (k === "done") { if (v.ok && v.secs > 60) toast(`算完一个任务（${dur(v.secs)}）`); else if (!v.ok && v.error) toast("这个任务没算完：" + String(v.error).split("\n")[0].slice(0, 80), true); }
  });
  // 被移出训练网：每 2 秒领一次任务都会被拒——提示 10 分钟说一次就够了，说清楚怎么办（加回来以后自己就连上了）
  let kickedAt = 0;
  window.lg.on("kicked", (m) => {
    if (Date.now() - kickedAt < 10 * 60e3) return;
    kickedAt = Date.now();
    toast("调度中心说：" + m + "。这时候捞捞内置 DeepSeek、训练都用不了；管理员在控制中心「移出的电脑」里点「加回来」，这台电脑一会儿就自己连上了（不用重新邀请）", true);
  });
  window.lg.on("agent", ({ k, v }) => { if (k === "manual") { if (S) S.manual = v; paintCtl(v); } });

  // ---------- 任务向导 ----------
  function paintGuide() {
    if (!S) return;
    const order = ["probe", "env", "test", "ai", "record", "policy"];
    const first = order.find((k) => !S.steps[k]);
    $$(".step").forEach((el) => { const k = el.dataset.s; el.classList.toggle("done", !!S.steps[k]); el.classList.toggle("cur", k === first); });
    const n = order.filter((k) => !S.steps[k]).length;
    $("#navGuide").hidden = !n; $("#navGuide").textContent = n;
    if (S.probe) paintProbe(S.probe);
    $("#dataDir").textContent = S.dataDir || "—";
    if (S.env) $("#envState").textContent = S.env.ok ? `已装好：Python ${S.env.python}，PyTorch ${S.env.torch}（CUDA ${S.env.cudaVer}）` : S.env.python ? `有 Python ${S.env.python}，${S.env.torch ? "PyTorch 看不到显卡" : "还没装 PyTorch"}` : "";
    if (S.testResult) paintTest(S.testResult);
    paintAi(S.ai || {});
    $("#recSkip").hidden = !!S.steps.record;
    $("#recState").textContent = S.recorded ? `已经录了 ${S.recorded} 段，谢谢！还可以接着录` : S.steps.record ? "跳过了：以后想录随时点「开始录」" : "";
    const p = S.policy || {};
    const m = $$("input[name=mode]").find((x) => x.value === (p.mode || "off")); if (m) m.checked = true;
    if (p.idleMin) $("#pIdle").value = p.idleMin; if (p.from) $("#pFrom").value = p.from; if (p.to) $("#pTo").value = p.to; if (p.maxTemp) $("#pTemp").value = p.maxTemp;
    $("#pGames").checked = p.yieldGames !== false; $("#pAuto").checked = !!S.autostart;
  }
  function paintProbe(r) {
    $("#probeOut").innerHTML = r.items.map((i) => `<div class="${i.state}"><small>${esc(i.name)}</small><b>${esc(i.value)}</b>${i.tip ? `<p>${esc(i.tip)}</p>` : ""}</div>`).join("");
  }
  $("#dataDirBtn").onclick = guard(async () => { const r = await call("pickDataDir"); if (!r) return; paintProbe(r); S = await call("status"); paintGuide(); toast("换好了（已经装好的一起搬过去了）：以后训练环境和数据都放在 " + S.dataDir); });
  $("#probeGo").onclick = guard(async () => { $("#probeGo").disabled = true; $("#probeGo").textContent = "体检中…"; try { const r = await call("probe"); paintProbe(r); S = await call("status"); paintGuide(); toast(r.ok ? "体检通过" : "有几项要处理，看红色的提示"); } finally { $("#probeGo").disabled = false; $("#probeGo").textContent = "重新体检"; } });
  const term = (box, e) => {
    box.hidden = false;
    if (e.msg == null && e.progress != null) { let pg = box.querySelector(".pg:last-child"); if (!pg) { pg = document.createElement("div"); pg.className = "pg"; box.appendChild(pg); } pg.textContent = "下载 " + Math.round(e.progress * 100) + "%"; return; }
    const d = document.createElement("div"); d.className = e.cmd ? "cmd" : e.done ? "hd" : ""; d.textContent = (e.done ? "✓ " : "") + e.msg;
    box.appendChild(d); while (box.children.length > 400) box.firstChild.remove(); box.scrollTop = box.scrollHeight;
  };
  window.lg.on("env", (e) => term($("#envTerm"), e));
  $("#envGo").onclick = guard(async () => {
    $("#envGo").disabled = true; $("#envCancel").hidden = false; $("#envTerm").innerHTML = "";
    try { const r = await call("envInstall"); S = await call("status"); paintGuide(); toast(r.ok ? "环境装好了" : "装完了，但 PyTorch 看不到显卡：更新显卡驱动后点「检查」", !r.ok); }
    finally { $("#envGo").disabled = false; $("#envCancel").hidden = true; }
  });
  $("#envCheck").onclick = guard(async () => { const r = await call("envCheck"); S = await call("status"); paintGuide(); toast(r.ok ? "环境没问题" : r.python ? "有 Python，PyTorch 还不行" : "还没装"); });
  $("#envCancel").onclick = () => call("envCancel");
  function paintTest(r) { $("#testOut").innerHTML = r.ok ? `✓ ${esc(r.gpu)}：半精度算力 <b>${r.tflops}</b> TFLOPS，显存 <b>${r.vram}G</b>（空闲 ${r.free_vram}G）` : `✗ ${esc(r.why || "没通过")}`; }
  window.lg.on("test", ({ k, v }) => {
    if (k === "source") { showSource(v); }
    if (k === "line") hitLine(v.line, v.fn);
    if (k === "log") term($("#testTerm"), { msg: v.msg });
    if (k === "progress") term($("#testTerm"), { msg: `[${Math.round(v.p * 100)}%] ${v.note || ""}` });
  });
  $("#testGo").onclick = guard(async () => { $("#testGo").disabled = true; $("#testTerm").innerHTML = ""; try { const r = await call("test"); paintTest(r); S = await call("status"); paintGuide(); } finally { $("#testGo").disabled = false; } });
  $("#policyGo").onclick = guard(async () => {
    const mode = ($$("input[name=mode]").find((x) => x.checked) || {}).value || "off";
    await call("setPolicy", { mode, idleMin: +$("#pIdle").value, from: $("#pFrom").value, to: $("#pTo").value, maxTemp: +$("#pTemp").value, yieldGames: $("#pGames").checked, autostart: $("#pAuto").checked });
    S = await call("status"); paintGuide(); $("#policyState").textContent = "保存好了"; toast("保存好了");
  });

  // ---------- 装 AI 引擎 ----------
  function paintAi(a) {
    $("#aiSkip").hidden = !!S.steps.ai;
    $("#aiTag").textContent = a.smallGpu ? "这台不用装" : "显卡 8G 以上";
    $("#aiState").textContent = a.ready ? `✓ 装好了：${a.dir}` + (a.ram && a.ram < 24 ? `（内存 ${a.ram}G：画图会比较慢，32G 更好）` : "")
      : a.smallGpu ? "这台电脑的显卡不到 8G，不用装：它会做训练、评测这些，画图交给显存大的电脑"
      : a.skipped ? "跳过了：这台电脑不画图，只做别的任务。以后想装随时点「一键安装」" : a.dir ? "装了一半：点「一键安装」接着装" : "";
  }
  const aiTerm = (e) => {
    const box = $("#aiTerm");
    const bar = (text) => { box.hidden = false; let pg = box.lastElementChild; if (!pg || !pg.classList.contains("pg")) { pg = document.createElement("div"); pg.className = "pg"; box.appendChild(pg); } pg.textContent = text; };
    if (e.stage === "download") {
      const pct = e.total ? Math.floor(e.got / e.total * 100) : null;
      return bar(`下载 ${e.name || ""}${e.n > 1 ? `（${e.i + 1}/${e.n}）` : ""}：${pct == null ? Math.round((e.got || 0) / 1e6) + "M" : pct + "%"}${e.speed ? `，${(e.speed / 1e6).toFixed(1)}M/秒` : ""}`);
    }
    if (e.stage === "check" && e.name) return bar(`核对 ${e.name}…`);
    if (e.stage === "extract") return bar(`解压 ${Math.round((e.p || 0) * 100)}%`);
    if (e.msg) term(box, { msg: e.msg, done: e.done });
  };
  window.lg.on("ai", aiTerm);
  const aiDone = async (r) => { S = await call("status"); paintGuide(); if (r) toast(r.ready ? "AI 引擎装好了：这台电脑可以画 Q版了" : r.missing && r.missing.length ? "还有模型没下完：再点一次接着下" : "装完了，但还不能用：看上面的提示", !r.ready); };
  $("#aiGo").onclick = guard(async () => {
    $("#aiGo").disabled = true; $("#aiCancel").hidden = false; $("#aiTerm").innerHTML = "";
    try { await aiDone(await call("aiInstall")); } finally { $("#aiGo").disabled = false; $("#aiCancel").hidden = true; }
  });
  $("#aiDir").onclick = guard(async () => { const r = await call("aiUseDir"); if (r) await aiDone(r); });
  $("#aiCheck").onclick = guard(async () => { await aiDone(await call("aiCheck")); });
  $("#aiCancel").onclick = () => call("aiCancel");
  $("#aiSkip").onclick = guard(async () => { S = await call("skipAi", true); paintGuide(); toast("跳过了：这台电脑不画图，训练、评测、审核照常"); });

  // ---------- 录表情（小页面 record.html 里认脸；录好的交给后台存、上传） ----------
  $("#recSkip").onclick = guard(async () => { S = await call("skipRecord", true); paintGuide(); toast("跳过了：不影响帮忙算。以后想录，随时回来点「开始录」"); });
  $("#recGo").onclick = guard(async () => {
    const r = await call("recordNext", null);
    if (!r.item) return toast("管理员还没发「录表情」的任务，或者已经录完了");
    go("record");
    call("recording", true);
    const f = $("#recFrame");
    f.src = "record.html";
    f.onload = () => f.contentWindow.postMessage({ type: "start", item: r.item }, "*");
  });
  window.addEventListener("message", async (e) => {
    if (e.source !== $("#recFrame").contentWindow) return;
    const m = e.data || {};
    const reply = (x) => e.source.postMessage({ type: "reply", id: m.id, ...x }, "*");
    try {
      if (m.type === "save") reply({ ok: true, r: await call("recordSave", m.task, m.idx, new Uint8Array(m.audio), m.params) });
      if (m.type === "submit") { const r = await call("recordSubmit", m.task, m.job, m.secs); reply({ ok: true, r }); S = await call("status"); toast("交上去了，谢谢！+" + Math.round(m.secs / 60 * 3) + " 分"); }
      if (m.type === "close") { go("guide"); $("#recFrame").src = "about:blank"; call("recording", false); }
    } catch (x) { reply({ ok: false, e: String(x.message || x) }); }
  });

  // ---------- 人工审核 ----------
  let rv = null;
  async function loadReview() {
    const box = $("#rvBox");
    const r = await call("reviewNext").catch(() => ({ item: null }));
    rv = r.item;
    if (!rv) { box.innerHTML = `<div class="rv-done"><b>✓</b>现在没有要审核的了，谢谢！</div>`; return; }
    const p = rv.payload;
    if (rv.kind === "ab") box.innerHTML = `<div class="q">${esc(p.question || "哪个更好？")}<small>${esc(rv.job)} · 已有 ${rv.votes} 票，要 ${rv.need} 票</small></div>
      <div class="ab${p.refUrl ? " ref3" : ""}">${p.refUrl ? `<figure class="ref"><img src="${esc(p.refUrl)}"><figcaption>照片（参考）</figcaption></figure>` : ""}<button data-c="a"><img src="${esc(p.aUrl)}"><span><kbd>1</kbd>${p.refUrl ? "中间" : "左边"}这个</span></button><button data-c="b"><img src="${esc(p.bUrl)}"><span><kbd>2</kbd>右边这个</span></button></div>
      <div class="rv-more"><button class="btn ghost" data-c="same"><kbd>3</kbd>差不多</button><button class="btn ghost" data-c="bad"><kbd>0</kbd>两个都不行</button></div>`;
    else box.innerHTML = `<div class="q">${esc(p.question || "这个合格吗？")}<small>${esc(rv.job)}</small></div>
      <div class="ab" style="grid-template-columns:1fr;max-width:460px">${p.imgUrl ? `<img src="${esc(p.imgUrl)}" style="border-radius:16px">` : ""}${p.text ? `<p>${esc(p.text)}</p>` : ""}</div>
      <div class="rv-more"><button class="btn primary" data-c="pass"><kbd>1</kbd>合格</button><button class="btn ghost" data-c="fail"><kbd>2</kbd>不合格</button><button class="btn ghost" data-c="skip"><kbd>0</kbd>看不出来</button></div>`;
    box.querySelectorAll("[data-c]").forEach((b) => (b.onclick = () => vote(b.dataset.c)));
  }
  const vote = guard(async (c) => { if (!rv) return; const id = rv.id; rv = null; await call("vote", id, c); loadReview(); refreshOverview(); });
  document.addEventListener("keydown", (e) => {
    if (page !== "review" || !rv || /INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
    const map = rv.kind === "ab" ? { 1: "a", 2: "b", 3: "same", 0: "bad" } : { 1: "pass", 2: "fail", 0: "skip" };
    if (map[e.key]) vote(map[e.key]);
  });

  // ---------- 贡献榜 ----------
  async function loadBoard() {
    const b = await call("board").catch(() => []);
    const top = b.slice(0, 3), order = [top[1], top[0], top[2]], medal = ["🥈", "🥇", "🥉"];
    $("#podium").innerHTML = order.map((m, i) => (m ? `<div><span class="medal">${medal[i]}</span><b>${esc(m.name)}</b><small>${pts(m.points)} 分</small></div>` : "<span></span>")).join("");
    $("#boardTbl").innerHTML = `<tr><th>#</th><th>名字</th><th>积分</th><th>算力</th><th>录表情</th><th>审核</th><th>电脑</th></tr>` + b.map((m, i) => `<tr class="${S && S.me && S.me.id === m.id ? "me" : ""}"><td>${i + 1}</td><td>${esc(m.name)}</td><td class="num">${pts(m.points)}</td><td>${dur(m.secs)}</td><td>${m.records} 段</td><td>${m.reviews} 票</td><td>${m.devices} 台</td></tr>`).join("");
  }

  // ---------- 自动更新 ----------
  function paintUpdate(u) {
    const el = $("#updPill");
    if (!u || !["downloading", "ready", "installing", "held"].includes(u.state)) { el.hidden = true; return; }
    el.hidden = false;
    if (u.state === "downloading") el.innerHTML = `<b>正在下载新版 ${esc(u.latest)}</b>后台下载，不影响干活<div class="bar"><i style="width:${(u.progress || 0) * 100}%"></i></div>`;
    if (u.state === "ready") el.innerHTML = `<b>新版 ${esc(u.latest)} 已下载</b>${esc(u.waiting || "等你不用电脑时自动更新（手上的任务先算完）")}<button class="btn ghost small" id="updNow">现在就更新</button>`;
    if (u.state === "held") el.innerHTML = `<b>有新版 ${esc(u.latest)}</b>${esc(u.waiting || "新版先在别的电脑上试，没问题再推给你")}<button class="btn ghost small" id="updNow">现在就更新</button>`;
    if (u.state === "installing") el.innerHTML = `<b>正在更新到 ${esc(u.latest)}…</b>一会儿自己重新打开`;
    const b = $("#updNow"); if (b) b.onclick = guard(async () => { b.disabled = true; b.textContent = "正在更新…"; const ok = await call("updateNow"); if (!ok) { b.disabled = false; b.textContent = "现在就更新"; toast("这个版本不能自动更新：去官网下载新版安装包", true); } });
  }
  window.lg.on("update", paintUpdate);

  // ---------- 日志 ----------
  const lgFmt = (l, q) => { const cls = / 错误 /.test(l) ? "e" : / 注意 /.test(l) ? "w" : ""; let h = esc(l); if (q) h = h.split(esc(q)).join(`<mark>${esc(q)}</mark>`); return `<div class="${cls}">${h}</div>`; };
  async function loadLogs(days) {
    if (days) { const ds = await call("logDays"); const cur = $("#lgDay").value; $("#lgDay").innerHTML = ds.length ? ds.map((d) => `<option value="${d.day}">${d.day}（${(d.size / 1024).toFixed(0)}K）</option>`).join("") : `<option value="">今天</option>`; if (cur && ds.some((d) => d.day === cur)) $("#lgDay").value = cur; }
    const q = $("#lgQ").value.trim();
    const r = await call("logRead", { day: $("#lgDay").value, q, level: $("#lgLevel").value, limit: 2000 });
    $("#lgView").innerHTML = r.lines.map((l) => lgFmt(l, q)).join("") || `<div class="muted">没有</div>`;
    $("#lgInfo").textContent = `${r.day}：${r.total} 行${r.total > r.lines.length ? "（只显示最后 " + r.lines.length + " 行）" : ""}`;
    if ($("#lgFollow").checked) $("#lgView").scrollTop = $("#lgView").scrollHeight;
  }
  ["#lgDay", "#lgLevel"].forEach((k) => ($(k).onchange = () => loadLogs()));
  $("#lgQ").oninput = () => { clearTimeout(loadLogs.t); loadLogs.t = setTimeout(() => loadLogs(), 250); };
  $("#lgExport").onclick = guard(async () => { const f = await call("logExport"); toast("导出好了：" + f); });
  $("#lgDir").onclick = () => call("logOpenDir");
  window.lg.on("log", (l) => {
    if (page !== "logs" || $("#lgQ").value || $("#lgLevel").value) return;
    const today = new Date(); const k = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    if ($("#lgDay").value && $("#lgDay").value !== k) return;
    const t = new Date(l.t), hh = (n) => String(n).padStart(2, "0");
    $("#lgView").insertAdjacentHTML("beforeend", lgFmt(`${hh(t.getHours())}:${hh(t.getMinutes())}:${hh(t.getSeconds())} ${l.level === "error" ? "错误" : l.level === "warn" ? "注意" : "    "} [${l.src || "软件"}] ${l.msg}`));
    while ($("#lgView").children.length > 3000) $("#lgView").firstChild.remove();
    if ($("#lgFollow").checked) $("#lgView").scrollTop = $("#lgView").scrollHeight;
  });

  // ---------- 设置 ----------
  const GB = (b) => (b == null ? "—" : b >= 1e9 ? (b / 1e9).toFixed(1) + "G" : (b / 1e6).toFixed(0) + "M");
  async function loadSettings() {
    const st = await call("settings");
    $$("[data-set]").forEach((el) => { const v = st[el.dataset.set]; if (el.type === "checkbox") el.checked = !!v; else el.value = v == null ? "" : v; });
    $$("[data-no]").forEach((el) => (el.checked = !st["no_" + el.dataset.no]));
    $$("input[name=region]").forEach((el) => (el.checked = el.value === (st.region || "auto")));
    const ri = st.regionInfo || {};
    $("#regionInfo").textContent = `现在用：${ri.current === "cn" ? "国内（腾讯云存储）" : "国外（GitHub）"}${ri.cnMs != null || ri.ghMs != null ? `；上次测：国内存储 ${ri.cnMs == null ? "连不上" : ri.cnMs + "ms"}，GitHub ${ri.ghMs == null ? "连不上" : ri.ghMs + "ms"}` : ""}`;
    $("#powerInfo").textContent = `${st.power && st.power.awake ? "现在：不让电脑睡（" + (st.power.why || "要算") + "）" : "现在：电脑可以照常睡"}${st.onBattery ? " · 正在用电池" : ""}`;
    $("#proBox").hidden = !st.pro;
    if (st.pro) $("#proDiag").textContent = await call("diag");
    loadDisk(); loadMem();
  }
  async function saveSet(p) { try { await call("setSettings", p); $("#setState").textContent = "保存好了 " + new Date().toLocaleTimeString(); await loadSettings(); } catch (e) { toast(e.message, true); loadSettings(); } }
  $$("[data-set]").forEach((el) => (el.onchange = () => saveSet({ [el.dataset.set]: el.type === "checkbox" ? el.checked : el.type === "time" ? el.value : +el.value })));
  $$("[data-no]").forEach((el) => (el.onchange = () => saveSet({ ["no_" + el.dataset.no]: !el.checked })));
  $$("input[name=region]").forEach((el) => (el.onchange = () => saveSet({ region: el.value })));
  // 同局域网远程协助：搜人 → 点「远程协助 / 只看」→ 对方同意后自动弹出看画面的窗口
  let lanPeers = [];
  $("#lanScan").onclick = guard(async () => {
    $("#lanScan").disabled = true; $("#lanTbl").innerHTML = `<tr><td class="muted">搜索中…</td></tr>`;
    try { lanPeers = await call("lanScan"); }
    finally { $("#lanScan").disabled = false; }
    const e = (x) => String(x == null ? "" : x).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
    $("#lanTbl").innerHTML = lanPeers.length ? lanPeers.map((p, i) => `<tr><td>${e(p.member ? p.member + " · " : "")}${e(p.name)}<div class="muted small">${e(p.ip)}</div></td><td>${p.accepts ? `<button class="btn small" data-lan="${i}" data-m="control">远程协助</button> <button class="btn small" data-lan="${i}" data-m="view">只看屏幕</button>` : `<span class="muted small">对方关了远程协助</span>`}</td></tr>`).join("")
      : `<tr><td class="muted">没找到：对方要开着捞捞算力、和你在同一个网络里；有的校园网不让电脑之间直接连，那就用控制中心里的远程协助</td></tr>`;
    $$("#lanTbl [data-lan]").forEach((b) => (b.onclick = guard(async () => {
      const p = lanPeers[+b.dataset.lan];
      await call("lanAssist", p, b.dataset.m);
      toast(`请求发过去了：等「${p.name}」点同意，画面会在新窗口里出来`);
    })));
  });
  $("#regionGo").onclick = guard(async () => { $("#regionGo").disabled = true; try { await call("redetectRegion"); await loadSettings(); toast("测好了"); } finally { $("#regionGo").disabled = false; } });
  async function loadDisk() {
    $("#diskTbl").innerHTML = `<tr><td class="muted">统计中…（大文件夹要几秒）</td></tr>`;
    const r = await call("diskReport");
    $("#diskFree").textContent = `数据文件夹 ${r.base}，这个盘还剩 ${GB(r.free)}${r.low ? "（快满了！）" : ""}`;
    // 数据文件夹在 C 盘：AI 引擎和画图模型就有几十 G，C 盘很容易满。建议整个搬到空间大的盘（装好的一起搬，不用重新下）
    const ai = r.parts.find((p) => p.id === "ai");
    $("#diskMoveBox").hidden = !r.onSys;
    if (r.onSys) {
      $("#diskMoveTip").textContent = `数据文件夹在系统盘（C 盘）上${ai && ai.bytes ? `，光 AI 引擎和画图模型就占了 ${GB(ai.bytes)}` : ""}；C 盘满了 Windows 会变卡、出错。建议整个搬到别的盘：已经装好的训练环境、模型一起搬，不用重新下（搬的时候会先停下手上的任务，几十 G 要十几分钟）。`;
      $("#diskMoveAlt").hidden = !r.alt;
      if (r.alt) { $("#diskMoveAlt").textContent = `搬到 ${r.alt.drive} 盘（还剩 ${GB(r.alt.free)}）`; $("#diskMoveAlt").dataset.root = r.alt.root; }
    }
    $("#diskTbl").innerHTML = `<tr><th>哪一部分</th><th>占用</th><th></th><th></th></tr>` + r.parts.map((p) => `<tr><td>${esc(p.name)}</td><td class="num">${GB(p.bytes)}</td><td class="muted small">${esc(p.note || "")}</td><td>${p.cleanable && p.bytes ? `<button class="btn small" data-clean="${p.id}">清理</button>` : ""}</td></tr>`).join("");
    $$("[data-clean]").forEach((b) => (b.onclick = guard(async () => { if (!confirm("清理「" + b.closest("tr").firstChild.textContent + "」？")) return; b.disabled = true; const x = await call("diskClean", b.dataset.clean); toast(`腾出 ${GB(x.freed)}`); loadDisk(); })));
  }
  $("#diskGo").onclick = () => loadDisk();
  const doMove = async (root) => {
    if (!confirm("把数据文件夹整个搬过去？会先停下手上的任务，搬完自动接着算。")) return;
    $$("#diskMoveBox button").forEach((b) => (b.disabled = true));
    try { const r = await call("moveDataDir", root); if (r) { toast(`搬好了：${r.to}`); S = await call("status"); } loadDisk(); }
    finally { $$("#diskMoveBox button").forEach((b) => (b.disabled = false)); }
  };
  $("#diskMoveAlt").onclick = guard(() => doMove($("#diskMoveAlt").dataset.root));
  $("#diskMovePick").onclick = guard(() => doMove(null));
  $("#diskMoveAny").onclick = guard(async () => { $("#diskMoveAny").disabled = true; try { await doMove(null); } finally { $("#diskMoveAny").disabled = false; } });
  window.lg.on("move", (m) => { $("#diskMoveLog").textContent = m.msg; });
  $("#diskAll").onclick = guard(async () => {
    if (!confirm("一键清理：算完的任务文件、临时文件、旧日志、旧安装包、配方（用到时重新下），以及换盘前留在原来位置的数据。模型和训练环境不动。清理？")) return;
    $("#diskAll").disabled = true;
    try { const x = await call("diskCleanAll"); toast(`腾出 ${GB(x.freed)}`); loadDisk(); } finally { $("#diskAll").disabled = false; }
  });
  async function loadMem() {
    try {
      const m = await call("memStatus");
      const h = m.aiSince ? `，已经开了 ${((Date.now() - m.aiSince) / 3600e3).toFixed(1)} 小时` : "";
      $("#memNow").textContent = `可用内存 ${GB(m.free)} / ${GB(m.total)}；画图引擎${m.ai ? "开着" + h : "没开"}；本地大模型${m.llm ? "开着" : "没开"}` + (m.lastSweep ? `；上次检查后台残留：${new Date(m.lastSweep.at).toLocaleTimeString()}，收掉 ${m.lastSweep.n} 个` : "");
    } catch (e) {}
  }
  $("#memGo").onclick = guard(async () => {
    $("#memGo").disabled = true;
    try {
      const r = await call("memFree");
      toast(`${r.stopped.length ? "关掉了" + r.stopped.join("、") + "；" : ""}收掉 ${r.swept} 个后台残留；内存多了 ${GB(r.freed)}`);
      loadMem();
    } finally { $("#memGo").disabled = false; }
  });
  $("#proDir").onclick = guard(async () => { if (!(await call("taskDir"))) toast("现在没在算"); });
  $("#proKill").onclick = guard(async () => { if (!confirm("结束当前任务？会交给别的电脑从存档接着算。")) return; toast((await call("killTask")) ? "结束了" : "现在没在算"); });
  $("#proWork").onclick = () => call("openWork");
  $("#proUpload").onclick = guard(async () => { await call("uploadLogs"); toast("交上去了：控制中心这台电脑的详情里能看到"); });
  $("#proCheck").onclick = guard(async () => { const u = await call("updateCheck"); toast(u.state === "ready" || u.state === "downloading" ? `有新版 ${u.latest}` : u.state === "held" ? u.waiting || `有新版 ${u.latest}，先在别的电脑上试` : u.error || "已经是最新版"); });

  $("#adminGo").onclick = guard(async () => { if (!(await call("openAdmin"))) toast("只有管理员能打开", true); });

  // ---------- 启动 ----------
  // 通用版（自己搭调度中心的训练网用）：没有成品展示，加入页的说明不提捞捞的模型
  function edition() {
    document.title = "捞捞算力 通用版"; document.body.classList.remove("clean");
    isOpen = true;
    document.querySelectorAll('#p-show, #p-plugins, #p-xset, #p-ppt, #p-tasks, .side-bottom, #navJoin, #modeSw, #navChat').forEach((el) => el.remove());
    document.title = "捞捞算力 通用版";
    const sub = $("#joinPage .sub"); if (sub) sub.textContent = "几台电脑一起训练模型：一台停了，下一台接着算。（通用版：加入你们自己搭的训练网）";
    const c = $("#jConsent"); if (c && c.parentNode) c.parentNode.lastChild.textContent = " 我同意：用这台电脑的空闲算力帮这个训练网训练模型；录表情时只上传表情参数和录音，不上传视频；随时可以暂停或退出。";
    const b = $(".brand b"); if (b) b.textContent = "捞捞算力 通用版";
  }
  async function boot() {
    S = await call("status");
    if (S.edition === "open") edition();
    const open = S.edition === "open";
    // 通用版（只是训练网）：没登录就是登录页；捞小智版：没登录也直接进捞小智，捞捞算力那几页藏着
    if (open && !S.joined) { $("#joinPage").hidden = false; $("#appShell").hidden = true; return; }
    $("#joinPage").hidden = true; $("#appShell").hidden = false;
    $("#verLabel").textContent = "v" + (S.version || "");
    paintMode(page); if ($("#navJoin")) $("#navJoin").hidden = !!S.joined;
    if (!S.joined) { $("#meName").textContent = "校园智能体"; go("show"); return; }
    $("#meName").textContent = `${S.me ? S.me.name : ""} · ${S.deviceName}`;
    $("#navAdmin").hidden = !(S.me && S.me.role === "admin");
    $("#verLabel").textContent = "v" + (S.version || "");
    paintCtl(S.manual || "auto");
    paintUpdate(await call("updateStatus").catch(() => null));
    if (S.agent) { paintState(S.agent); if (S.agent.task) { curTask = S.agent.task; $("#lvJob").textContent = S.agent.task.job.name; const src = await call("source", S.agent.task.id); showSource(src); } S.agent.logs.slice(-80).forEach(addLog); paintGpu(S.agent.gpu); }
    paintGuide();
    const first = ["probe", "env", "test", "ai", "record", "policy"].find((k) => !S.steps[k]);
    // 打开默认进捞小智；通用版没有捞小智，照旧进星图 / 任务向导
    go(!open ? (boot.went ? page : "show") : first && !S.steps.probe ? "guide" : "home"); boot.went = true;
    clearInterval(boot.t); boot.t = setInterval(() => { if (page === "home") refreshOverview(); else if (page === "review" && !rv) loadReview(); }, 3000);
    refreshOverview();
  }
  // 等后面的脚本（show.js 这些）都加载完再开始：一打开就进捞小智，它得先在听「进到这一页了」
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => boot()); else boot();
  window.__ready = true;
})();
