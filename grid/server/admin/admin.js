// 捞捞算力 · 控制中心
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const hhmm = (t) => new Date(t).toTimeString().slice(0, 8);
  const ago = (t) => { const s = (Date.now() - t) / 1000; return s < 60 ? "刚刚" : s < 3600 ? Math.round(s / 60) + " 分钟前" : s < 86400 ? Math.round(s / 3600) + " 小时前" : Math.round(s / 86400) + " 天前"; };
  const dur = (s) => (s == null ? "—" : s < 90 ? Math.round(s) + " 秒" : s < 5400 ? Math.round(s / 60) + " 分钟" : (s / 3600).toFixed(1) + " 小时");
  const toast = (t, err) => { const el = $("#toast"); el.textContent = t; el.className = "toast" + (err ? " err" : ""); el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (el.hidden = true), 3000); };
  const cmpVer = (a, b) => { const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); return 0; };
  const fnName = (f) => (!f ? "" : f === "<module>" ? "主程序" : esc(f) + "()");
  const KIND = { map: "生成 / 评测", relay: "接力训练", diloco: "一起训", record: "录表情" };
  const STATE = { active: "进行中", paused: "暂停", done: "完成", failed: "失败" };

  // 口令：#t=…（从捞捞算力客户端打开）或者自己输入；只存在这个浏览器里
  let token = "";
  try { token = decodeURIComponent((location.hash.match(/t=([^&]+)/) || [])[1] || "") || localStorage.getItem("lgAdmin") || ""; } catch (e) {}
  if (location.hash) history.replaceState(null, "", location.pathname);
  async function api(p, body) {
    const r = await fetch(p, { method: body ? "POST" : "GET", headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) { showLogin("口令不对"); throw new Error("口令不对"); }
    if (!r.ok) throw new Error(j.error || "出错 " + r.status);
    return j;
  }
  const guard = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message, true); } };
  function showLogin(err) { $("#login").hidden = false; $("#app").hidden = true; $("#loginErr").textContent = err || ""; }
  $("#loginGo").onclick = async () => { token = $("#tok").value.trim(); try { await api("/api/admin/overview"); try { localStorage.setItem("lgAdmin", token); } catch (e) {} start(); } catch (e) {} };
  $("#tok").onkeydown = (e) => e.key === "Enter" && $("#loginGo").click();

  let ov = null, open = null;
  // 大家分享的形象：列表、下架
  async function loadAvatars() {
    const C = await api("/api/admin/avatar/cloud").catch(() => null);
    if (C) $("#avCloud").textContent = !C.on ? "云端做形象：还没开通（在服务器的 /etc/laolao-grid.env 里配 TC_SECRET_ID、TC_SECRET_KEY，重启调度中心）"
      : `云端做形象（腾讯混元）：今天画立绘 ${C.today.draw} 次、做 3D ${C.today.make} 次；最近 300 个任务一共扣了 ${C.credits} 积分（约 ¥${(C.credits * 0.1).toFixed(1)}）；每台电脑每天最多画 ${C.limit.draw} 次、做 ${C.limit.make} 次` +
        (C.recent && C.recent.some((x) => x.status === "fail") ? `；最近失败：${(C.recent.find((x) => x.status === "fail") || {}).error || ""}` : "");
    const U = await api("/api/admin/cal-users").catch(() => null);
    if (U) $("#calUsers").innerHTML = U.length ? "<tr><th>用课程表账号登录的人</th><th>账号</th><th>身份</th><th>最近认证</th><th></th></tr>" + U.map((x) => `<tr><td>${esc(x.name)}</td><td>${esc(x.account)}</td><td>${({ admin: "管理员", tester: "测试员" })[x.role] || "老师"}</td><td>${x.verified ? new Date(x.verified).toLocaleString() : ""}</td><td><button class="btn small" data-cal="${x.id}" data-off="${x.disabled ? 0 : 1}">${x.disabled ? "恢复" : "停用"}</button></td></tr>`).join("") : '<tr><td class="muted">还没有老师用课程表账号登录过</td></tr>';
    const L = await api("/api/admin/avatars").catch(() => null); if (!L) return;
    const fmt = (t) => (t ? new Date(t).toLocaleString() : "");
    $("#avatars").innerHTML = L.length ? "<tr><th>名字</th><th>谁分享的</th><th>配的声音</th><th>大小</th><th>授权时间</th><th>状态</th><th></th></tr>" + L.map((x) => `<tr><td>${esc(x.name)}</td><td>${esc(x.by)}</td><td>${esc(x.voice === "laolao-voice" ? "捞小智" : x.voice.replace(/^speaker-/, ""))}</td><td>${Math.max(1, Math.round(x.size / 1e6))}M</td><td>${fmt(x.consentAt)}</td><td>${esc(x.state)}</td><td>${x.state === "已分享" ? `<button class="btn small" data-av="${esc(x.id)}">下架</button>` : ""}</td></tr>`).join("") : '<tr><td class="muted">还没有人分享形象</td></tr>';
  }
  $("#calUsers").onclick = guard(async (e) => { const b = e.target.closest("button[data-cal]"); if (!b) return; await api("/api/admin/cal-user", { id: +b.dataset.cal, disabled: b.dataset.off === "1" }); toast(b.dataset.off === "1" ? "停用了：这位老师用不了云端做形象" : "恢复了"); loadAvatars(); });
  $("#avatars").onclick = guard(async (e) => { const b = e.target.closest("button[data-av]"); if (!b) return; if (!confirm("下架这个形象？已经下载的电脑上还在，列表里不再出现")) return; await api("/api/admin/avatar/remove", { id: b.dataset.av }); toast("下架了"); loadAvatars(); });
  async function refresh() {
    try { ov = await api("/api/admin/overview"); } catch (e) { return; }
    const pct = Math.round(ov.total * 100);
    $("#kTotal").textContent = pct + "%"; $("#totalBar").style.width = pct + "%";
    $("#kOnline").textContent = ov.online; $("#kBusy").textContent = ov.busy; $("#kReview").textContent = ov.reviewsOpen || 0;
    $("#kMembers").textContent = ov.board.length; $("#kHours").textContent = (ov.board.reduce((a, b) => a + b.secs, 0) / 3600).toFixed(1);
    $("#stages").innerHTML = ov.stages.map((s, i) => `<div class="stage" data-n="${i + 1}"><b>${esc(s.name)}</b><small>${s.jobs} 个任务 · ${Math.round(s.pct * 100)}%</small><div class="bar ${s.pct >= 1 ? "done" : ""}"><i style="width:${s.pct * 100}%"></i></div></div>`).join("") || `<div class="stage"><b>还没有任务</b><small>点右上角「新任务」，或者用 node tools/grid.js job 计划.json</small></div>`;
    $("#stageList").innerHTML = ov.stages.map((s) => `<option value="${esc(s.name)}">`).join("");
    $("#jobCount").textContent = `${ov.jobs.filter((j) => j.state === "active").length} 个进行中 / 共 ${ov.jobs.length} 个`;
    $("#jobs").innerHTML = `<tr><th>任务</th><th>进度</th><th></th><th>状态</th><th></th></tr>` + ov.jobs.map((j) => `
      <tr class="click" data-job="${j.id}"><td><b>${esc(j.name)}</b><small>${KIND[j.kind] || j.kind}${j.stage ? " · " + esc(j.stage) : ""}${j.reviews.total ? ` · 审核 ${j.reviews.done}/${j.reviews.total}` : ""}${j.tasks.failed ? ` · <span style="color:var(--rd)">${j.tasks.failed} 个失败</span>` : ""}</small></td>
      <td><div class="bar ${j.state === "done" ? "done" : ""}"><i style="width:${j.pct * 100}%"></i></div></td>
      <td class="num">${j.kind === "relay" ? `${j.done}/${j.total} 步` : j.kind === "diloco" ? `${j.done}/${j.total} 轮` : `${j.done}/${j.total}`}<small>${j.state === "active" && j.eta ? "还要 " + dur(j.eta) : j.tasks.leased ? j.tasks.leased + (j.kind === "record" ? " 人在录" : " 台在算") : ""}</small></td>
      <td><span class="st ${j.state}">${STATE[j.state] || j.state}</span></td>
      <td>${j.state === "active" ? `<button class="btn sm" data-act="pause" data-id="${j.id}">暂停</button>` : j.state === "paused" ? `<button class="btn sm" data-act="resume" data-id="${j.id}">继续</button>` : ""}</td></tr>`).join("");
    $$("#jobs [data-act]").forEach((b) => (b.onclick = guard(async (e) => { e.stopPropagation(); await api("/api/admin/job/set", { id: +b.dataset.id, state: b.dataset.act === "pause" ? "paused" : "active" }); refresh(); })));
    $$("#jobs tr[data-job]").forEach((tr) => (tr.onclick = () => openJob(+tr.dataset.job)));
    $("#devCount").textContent = `${ov.online} 台在线 / 共 ${ov.devices.length} 台`;
    // 移出的电脑：点错了可以加回来（它的口令照旧能用，不用重新邀请）
    const rm = ov.removed || [];
    $("#removedDevs").hidden = !rm.length;
    if (rm.length) {
      const key = JSON.stringify(rm.map((d) => d.id));
      if ($("#removedDevs").dataset.k !== key) {
        $("#removedDevs").dataset.k = key;
        $("#removedDevs").innerHTML = "移出的电脑：" + rm.map((d) => `<span class="rm-dev">${esc(d.member)} · ${esc(d.name)}${d.last_seen ? `（${ago(d.last_seen)}在线）` : ""} <button class="btn sm" data-back="${d.id}">加回来</button></span>`).join(" ");
        $$("#removedDevs [data-back]").forEach((b) => (b.onclick = guard(async () => { await api("/api/admin/device/set", { id: +b.dataset.back, disabled: false }); toast("加回来了：那台电脑一会儿就会重新连上"); $("#removedDevs").dataset.k = ""; refresh(); })));
      }
    }
    const newest = ov.devices.map((d) => d.version).filter(Boolean).sort(cmpVer).pop() || "";
    $("#devs").innerHTML = ov.devices.map((d) => `<div class="dev ${d.state}" data-dev="${d.id}"><i class="dot"></i><b>${esc(d.member)} · ${esc(d.name)}</b>${d.version ? ` <span class="ver ${cmpVer(d.version, newest) < 0 ? "old" : ""}" title="${cmpVer(d.version, newest) < 0 ? "不是最新版：空闲时会自动更新" : "最新版"}">v${esc(d.version)}</span>` : ""}
      <small>${esc(d.gpu || "没有显卡信息")}${d.vram ? " · " + d.vram + "G" : ""}${d.ram ? " · 内存 " + d.ram + "G" : ""}</small>
      <small>${d.online ? (d.task ? "在算「" + esc(d.task.name) + "」" : d.state === "waiting" ? "等空闲" : "在线，等任务") : "离线 · " + (d.lastSeen ? ago(d.lastSeen) : "")} · 累计 ${dur(d.secs)}</small>
      ${d.live && d.task ? `<div class="line">${fnName(d.live.fn)} 第 ${d.live.line || "—"} 行${d.live.gpu ? ` · ${d.live.gpu.temp}℃ ${d.live.gpu.util}%` : ""}${d.live.quiet ? " · 睡眠模式" : ""}${d.live.pace != null && d.live.pace < 1 ? ` · 密度 ${Math.round(d.live.pace * 100)}%` : ""}</div><div class="bar"><i style="width:${(d.task.progress || 0) * 100}%"></i></div>` : ""}</div>`).join("") || `<p class="muted">还没有电脑加入：点「发邀请」</p>`;
    $$("#devs [data-dev]").forEach((el) => (el.onclick = () => openDev(+el.dataset.dev)));
    $("#feed").innerHTML = ov.events.map((e) => `<div class="${e.type}"><time>${hhmm(e.ts)}</time><span>${esc(e.msg)}</span></div>`).join("");
    $("#board").innerHTML = `<tr><th>#</th><th>名字</th><th>积分</th><th>算力</th><th>审核</th><th>录表情</th></tr>` + ov.board.map((m, i) => `<tr><td>${i + 1}</td><td>${esc(m.name)}</td><td class="num">${Math.round(m.points)}</td><td>${dur(m.secs)}</td><td>${m.reviews}</td><td>${m.records}</td></tr>`).join("");
    if (open) (open.kind === "job" ? openJob : openDev)(open.id, true);
  }
  // ---- 每日一轮、模型版本 ----
  async function loadCycle() {
    const c = await api("/api/admin/cycle").catch(() => null);
    if (!c) return;
    const RS = { done: "完成", running: "进行中", failed: "失败" };
    $("#pipes").innerHTML = c.pipelines.map((p) => `<div class="pipe"><b>${esc(p.name)}</b><small>${p.mode === "continuous" ? `不定时间：大家开着就算${p.when && p.when.manual ? " · 点「现在训练一次」才训练" : ""}${p.when && !p.when.manual ? ` · ${p.when.outputsOf || p.when.outputsLike ? "新数据" : "新审核"} <b>${p.when.fresh}</b>/${p.when.need} ${p.when.outputsOf || p.when.outputsLike ? "份" : "条"}就训练一次` : ""}${p.standing.length ? ` · ${p.standing.map((j) => `${esc(j.name)} 已做 ${j.done} 个${j.state === "paused" ? "（停下了）" : ""}`).join("，")}` : ""}` : `每天 ${esc(p.at)}`} · ${p.stages.map(esc).join(" → ")}${p.enabled ? "" : " · 已停用"}</small>
      <div class="runs">${p.runs.map((r) => `<span class="run ${r.state}${r.job ? " click" : ""}"${r.job ? ` data-rj="${r.job}"` : ""} title="第 ${r.id} 轮${r.job ? "：点开看进度和出错信息" : ""}">${esc(r.day.slice(5))} ${RS[r.state] || r.state}</span>`).join("") || `<span class="muted small">还没跑过</span>`}
      <button class="btn sm" data-run="${p.id}">${p.mode === "continuous" ? "现在训练一次" : "现在跑一轮"}</button><button class="btn sm" data-en="${p.id}" data-v="${p.enabled ? 0 : 1}">${p.enabled ? "停用" : "启用"}</button></div></div>`).join("") || `<p class="muted">还没设每日一轮：node tools/grid.js cycle 每日一轮.json</p>`;
    $$("#pipes [data-run]").forEach((b) => (b.onclick = guard(async () => { const r = await api("/api/admin/pipeline/run", { id: +b.dataset.run }); toast(`第 ${r.run} 轮开始了`); refresh(); loadCycle(); })));
    $$("#pipes [data-rj]").forEach((el) => (el.onclick = () => openJob(+el.dataset.rj)));
    $$("#pipes [data-en]").forEach((b) => (b.onclick = guard(async () => { await api("/api/admin/pipeline/enable", { id: +b.dataset.en, enabled: b.dataset.v === "1" }); loadCycle(); })));
    const MS = { released: "已发布", candidate: "等你确认", rejected: "没发布" };
    const active = new Set(); const seen = new Set();
    for (const m of c.models) if (m.state === "released" && !seen.has(m.name)) { seen.add(m.name); active.add(m.id); }
    $("#models").innerHTML = `<tr><th>模型</th><th>版本</th><th>评测</th><th>状态</th><th></th></tr>` + c.models.map((m) => `<tr><td><a href="#" data-mh="${esc(m.name)}" title="看每一版的评测曲线">${esc(m.name)}</a></td><td class="num">第 ${m.version} 版</td><td>${Object.entries(m.metrics).map(([k, v]) => `${esc(k)} ${typeof v === "number" ? +v.toFixed(4) : esc(v)}`).join("，")}<small>${esc(m.note || "")} · ${ago(m.created)}</small></td><td><span class="st ${m.state}">${active.has(m.id) ? "老师端在用" : m.state === "released" ? "以前发布的" : MS[m.state] || m.state}</span></td>
      <td>${m.state === "released" ? `<button class="btn sm" data-m="${m.id}" data-s="rejected">撤回</button>` : `<button class="btn sm" data-m="${m.id}" data-s="released">发布</button>`}</td></tr>`).join("");
    $$("#models [data-mh]").forEach((el) => (el.onclick = () => openModel(el.dataset.mh)));
    $$("#models [data-m]").forEach((b) => (b.onclick = guard(async () => { if (b.dataset.s === "rejected" && !confirm("撤回这一版？老师端会退回上一版。")) return; await api("/api/admin/model/set", { id: +b.dataset.m, state: b.dataset.s }); loadCycle(); })));
  }
  // ---- 老师的声音：传讲课视频 / 录音、训练、声音码 ----
  const mb = (b) => (b >= 1073741824 ? (b / 1073741824).toFixed(2) + " GB" : (b / 1048576).toFixed(1) + " MB");
  let vList = [];
  async function loadVoices() {
    vList = await api("/api/admin/voices").catch(() => vList);
    const sel = $("#vWho"), cur = sel.value;
    sel.innerHTML = vList.map((v) => `<option>${esc(v.member)}</option>`).join("");
    if (cur && vList.some((v) => v.member === cur)) sel.value = cur;
    const RS = { done: "训完了", running: "训练中…", failed: "失败了" };
    $("#voices").innerHTML = `<tr><th>老师</th><th>录的句子</th><th>导入的视频 / 录音</th><th>声音模型</th><th></th></tr>` + vList.map((v) => `<tr>
      <td>${esc(v.member)}</td><td class="num">${v.recs}</td>
      <td>${v.imports.map((i) => `${esc(i.name)} <span class="muted">${mb(i.size)}</span>`).join("<br>") || `<span class="muted">还没有</span>`}</td>
      <td>${v.model ? `第 ${v.model} 版` : `<span class="muted">还没有</span>`}${v.run ? `<small>${RS[v.run.state] || v.run.state} · ${ago(v.run.created)}</small>` : ""}</td>
      <td>${v.recs || v.imports.length ? `<button class="btn sm" data-vt="${esc(v.member)}">${v.model ? "重新训练" : "训练声音"}</button>` : ""}${v.model ? ` <button class="btn sm" data-vc="${esc(v.member)}">声音码</button>` : ""}</td></tr>`).join("");
    $$("#voices [data-vt]").forEach((b) => (b.onclick = guard(async () => {
      const who = b.dataset.vt;
      const r = await api("/api/admin/pipeline/run", { name: "声音训练", extra: { member: who, voiceOf: who } });
      toast(`开始训练${who}的声音（第 ${r.run} 轮）：等有空的电脑（6G 显存以上）来领`); loadVoices(); loadCycle();
    })));
    $$("#voices [data-vc]").forEach((b) => (b.onclick = guard(async () => {
      const who = b.dataset.vc;
      const r = await api("/api/admin/model/code", { name: "voice-" + who });
      drawer(`<h2>${esc(who)}的声音码</h2><p><code style="font-size:20px">${esc(r.code)}</code> <button class="btn sm" id="vcCopy">复制</button></p>
        <p class="muted">只发给${esc(who)}本人：在「捞捞PPT助手 → 我的声音」里填上，就用训练好的声音。没有这个码谁都下载不了。</p>
        <p><button class="btn sm" id="vcNew">泄露了：换一个（旧的作废）</button></p>`);
      $("#vcCopy").onclick = () => navigator.clipboard.writeText(r.code).then(() => toast("复制好了"));
      $("#vcNew").onclick = guard(async () => { if (!confirm("换一个新码？旧的马上作废，要把新码重新发给老师。")) return; await api("/api/admin/model/code", { name: "voice-" + who, rotate: true }); b.click(); });
    })));
  }
  $("#vAdd").onclick = guard(async () => {
    const n = (prompt("老师的名字（以后她装捞捞算力时填同一个名字）") || "").trim(); if (!n) return;
    await api("/api/admin/member/add", { name: n }); await loadVoices(); $("#vWho").value = n; toast(`登记好了：${n}`);
  });
  $("#vFiles").onchange = () => { $("#vGo").disabled = !$("#vFiles").files.length; };
  function putFile(f, who, onProg) {
    return new Promise((ok, bad) => {
      const x = new XMLHttpRequest();
      x.open("PUT", `/api/admin/upload?member=${encodeURIComponent(who)}&name=${encodeURIComponent(f.name)}`);
      x.setRequestHeader("authorization", "Bearer " + token);
      x.upload.onprogress = (e) => e.lengthComputable && onProg(e.loaded, e.total);
      x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText); } catch (e) {} x.status === 200 ? ok(j) : bad(new Error(j.error || "上传失败 " + x.status)); };
      x.onerror = () => bad(new Error("网络断了，重新传这个文件"));
      x.send(f);
    });
  }
  $("#lvGo").onclick = () => $("#lvFile").click();
  $("#lvFile").onchange = guard(async () => {
    const f = $("#lvFile").files[0]; $("#lvFile").value = ""; if (!f) return;
    if (!/\.lvoice$/i.test(f.name)) throw new Error("要选 .lvoice 结尾的文件");
    const P = $("#lvProg"); $("#lvGo").disabled = true;
    try {
      const r = await new Promise((ok, bad) => {
        const x = new XMLHttpRequest(); x.open("PUT", "/api/admin/model/import"); x.setRequestHeader("authorization", "Bearer " + token);
        x.upload.onprogress = (e) => { if (e.lengthComputable) P.textContent = e.loaded < e.total ? `正在上传 ${mb(e.loaded)} / ${mb(e.total)}` : "传完了，正在检查"; };
        x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText); } catch (e) {} x.status === 200 ? ok(j) : bad(new Error(j.error || (x.status === 404 ? "服务器还是旧版本，先跑 update.sh" : "没导入成 " + x.status))); };
        x.onerror = () => bad(new Error("网络断了，重新传一次")); x.send(f);
      });
      P.textContent = `发布好了：${r.label || r.name} 第 ${r.version} 版`; toast("声音发布好了"); loadCycle();
    } catch (e) { P.textContent = "没导入成：" + e.message; throw e; } finally { $("#lvGo").disabled = false; }
  });
  $("#vGo").onclick = guard(async () => {
    const who = $("#vWho").value, files = [...$("#vFiles").files];
    if (!who) throw new Error("先选老师（没有就「登记新老师」）");
    $("#vGo").disabled = true; $("#vBar").hidden = false;
    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i], t0 = Date.now();
        await putFile(f, who, (a, b) => {
          const sp = a / Math.max(1, (Date.now() - t0) / 1000);
          $("#vBar i").style.width = Math.round((a / b) * 100) + "%";
          $("#vProg").textContent = `第 ${i + 1}/${files.length} 个「${f.name}」：${mb(a)} / ${mb(b)}，${(sp / 1048576).toFixed(1)} MB/秒`;
        });
      }
      toast(`传好了 ${files.length} 个：点「训练声音」开始训练`); $("#vFiles").value = "";
    } finally { $("#vBar").hidden = true; $("#vProg").textContent = ""; $("#vGo").disabled = !$("#vFiles").files.length; loadVoices(); }
  });
  async function loadInvites() {
    const list = await api("/api/admin/invites").catch(() => []);
    $("#invites").innerHTML = list.slice(0, 8).map((i) => `<div><span><code>${esc(i.code)}</code> ${esc(i.note || "")} ${i.role === "admin" ? "（管理员）" : ""}</span><span class="muted">${i.uses}/${i.max_uses} · ${i.expires < Date.now() ? "过期" : ago(i.created)}</span></div>`).join("") || `<p class="muted">还没发过邀请</p>`;
  }

  // ---- 抽屉：任务详情 ----
  async function openJob(id, quiet) {
    const d = await api("/api/admin/job?id=" + id).catch((e) => (quiet ? null : toast(e.message, true)));
    if (!d) return;
    open = { kind: "job", id };
    const keys = Object.keys(d.curves).sort((a, b) => (a === "loss" ? -1 : b === "loss" ? 1 : a.localeCompare(b)));
    const body = `<h1>${esc(d.name)}</h1><div class="sub">${KIND[d.kind]}${d.stage ? " · " + esc(d.stage) : ""} · <span class="st ${d.state}">${STATE[d.state]}</span> · ${d.kind === "relay" ? `第 ${d.done}/${d.total} 步` : d.kind === "diloco" ? `第 ${d.done}/${d.total} 轮` : `${d.done}/${d.total}`}${d.eta ? " · 预计还要 " + dur(d.eta) : ""}</div>
      <div class="acts2">${d.state === "active" ? `<button class="btn sm" data-a="pause">暂停</button>` : d.state === "paused" ? `<button class="btn sm" data-a="resume">继续</button>` : ""}
      <button class="btn sm" data-a="up">优先级 +1（现在 ${d.priority}）</button><button class="btn sm" data-a="down">优先级 −1</button>
      ${d.tasks.some((t) => t.state === "failed") ? `<button class="btn sm" data-a="retry">失败的重新排队</button>` : ""}
      ${d.reviews.length || d.outputs.length ? `<button class="btn sm" data-a="export">导出结果和审核（JSON）</button>` : ""}</div>
      ${keys.length ? `<div class="sec"><h2>曲线 <small>${keys.map((k, i) => `<a href="#" data-k="${esc(k)}" style="color:${i ? "var(--mut)" : "var(--cy)"}">${esc(k)}</a>`).join(" · ")} · <label style="cursor:pointer"><input type="checkbox" id="dSmooth"> 平滑</label></small></h2><canvas id="dChart"></canvas></div>` : ""}
      ${d.audios && d.audios.length ? `<div class="sec"><h2>试听 <small>${d.audios.length} 段（sample = 新声音念的试听句，ref = 它以后说话照着的参考声音）</small></h2>${d.audios.map((a) => `<div class="aud"><span>${esc(a.name)}</span><audio controls preload="none" src="${esc(a.url)}"></audio></div>`).join("")}</div>` : ""}
      ${d.thumbs && d.thumbs.length ? `<div class="sec"><h2>生成的图 <small>最近 ${d.thumbs.length} 张</small></h2><div class="thumbs">${d.thumbs.map((t) => `<img src="${esc(t.url)}" title="${esc(t.name)}">`).join("")}</div></div>` : ""}
      ${d.reviews.length ? `<div class="sec"><h2>人工审核 <small>${d.reviews.filter((r) => r.state === "done").length}/${d.reviews.length} 定了</small></h2>${d.reviews.slice(0, 12).map((r) => r.payload && r.payload.aUrl ? `<div class="rv">${r.payload.refUrl ? `<img src="${esc(r.payload.refUrl)}" class="ref" title="照片">` : ""}<img src="${esc(r.payload.aUrl)}" class="${r.result && r.result.choice === "a" ? "win" : ""}"><img src="${esc(r.payload.bUrl)}" class="${r.result && r.result.choice === "b" ? "win" : ""}"><span>${r.state === "done" ? "选了 " + esc(r.result.choice) : r.votes + " 票"}</span></div>` : "").join("")}</div>` : ""}
      ${(() => { const es = [...new Set(d.tasks.filter((t) => t.error).map((t) => String(t.error).slice(-700)))].slice(0, 3); return es.length ? `<div class="sec"><h2>出错信息 <small>最近 ${es.length} 种（截图发给维护的人）</small></h2>${es.map((e) => `<pre class="errbox">${esc(e)}</pre>`).join("")}</div>` : ""; })()}
      ${d.ckpts.length ? `<div class="sec"><h2>存档</h2><table class="tbl">${d.ckpts.map((c) => `<tr><td>${c.kind === "global" ? "第 " + c.round + " 轮合并后" : "第 " + c.step + " 步"}</td><td class="muted">${ago(c.created)}</td></tr>`).join("")}</table></div>` : ""}
      <div class="sec"><h2>小任务 <small>最近 60 个</small></h2><table class="tbl"><tr><th>#</th><th>状态</th><th>谁在算</th><th>换过电脑</th><th>出错</th></tr>${d.tasks.map((t) => `<tr><td>${t.kind === "merge" ? "合并 " + (t.round + 1) : t.round != null ? `${t.round + 1}-${t.seq + 1}` : t.seq + 1}</td><td><span class="st ${t.state === "done" ? "done" : t.state === "failed" ? "failed" : t.state === "leased" ? "active" : ""}">${{ queued: "排队", leased: "在算 " + Math.round((t.progress || 0) * 100) + "%", done: "完成", failed: "失败", dropped: "作废" }[t.state] || t.state}</span></td><td>${esc(t.member ? t.member + " · " + t.device : "")}</td><td>${t.lost || 0}</td><td title="${esc(t.error || "")}">${t.errors ? `<span style="color:var(--rd)">${t.errors} 次</span>` : ""}</td></tr>`).join("")}</table></div>`;
    drawer(body);
    const act = { pause: { state: "paused" }, resume: { state: "active" }, up: { priority: d.priority + 1 }, down: { priority: d.priority - 1 } };
    $$("#drawerBody [data-a]").forEach((b) => (b.onclick = guard(async () => {
      const a = b.dataset.a;
      if (a === "retry") await api("/api/admin/job/retry", { id });
      else if (a === "export") { const r = await api("/api/admin/export?job=" + id); const u = URL.createObjectURL(new Blob([JSON.stringify(r, null, 1)], { type: "application/json" })); const x = document.createElement("a"); x.href = u; x.download = `job-${id}.json`; x.click(); return; }
      else await api("/api/admin/job/set", { id, ...act[a] });
      refresh();
    })));
    let k = open.k && keys.includes(open.k) ? open.k : keys[0];
    const sm = () => { try { return localStorage.getItem("lg-smooth") !== "0"; } catch (e) { return true; } };
    // 原始的（淡）+ 平滑后的（亮）一起画：抖得厉害也看得出往哪走
    const paint = () => { if (!k) return; const raw = d.curves[k] || []; if (sm() && raw.length > 10) window.LaoChart.multi($("#dChart"), [{ name: k + "（原始）", color: "#36e2ff44", pts: raw }, { name: k + "（平滑）", color: "#36e2ff", pts: window.LaoChart.smooth(raw, raw.length > 200 ? 0.95 : 0.85) }]); else window.LaoChart($("#dChart"), raw, { color: "#36e2ff" }); };
    paint();
    if ($("#dSmooth")) { $("#dSmooth").checked = sm(); $("#dSmooth").onchange = () => { try { localStorage.setItem("lg-smooth", $("#dSmooth").checked ? "1" : "0"); } catch (e) {} paint(); }; }
    $$("#drawerBody [data-k]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); k = open.k = a.dataset.k; $$("#drawerBody [data-k]").forEach((x) => (x.style.color = x === a ? "var(--cy)" : "var(--mut)")); paint(); }));
  }
  // ---- 抽屉：模型每一版的评测（越训越好？）----
  async function openModel(name) {
    const h = ((await api("/api/admin/model/history?name=" + encodeURIComponent(name))) || [])[0];
    if (!h) return;
    open = { kind: "model", name };
    const keys = [...new Set(h.versions.flatMap((v) => Object.keys(v.metrics || {})))].filter((k) => h.versions.some((v) => typeof (v.metrics || {})[k] === "number"));
    const MS = { released: "发布了", rejected: "没过", candidate: "等发布", retired: "撤回了" };
    drawer(`<h1>${esc(name)}</h1><div class="sub">一共训了 ${h.versions.length} 版，发布了 ${h.versions.filter((v) => v.state === "released").length} 版 · 空心红圈是没过评测的</div>
      <div class="sec"><h2>每一版的评测</h2><canvas id="mChart" style="height:240px"></canvas></div>
      <div class="sec"><table class="tbl"><tr><th>版本</th><th>评测</th><th>结果</th><th></th></tr>${h.versions.slice().reverse().map((v) => `<tr><td>第 ${v.version} 版</td><td class="small">${Object.entries(v.metrics || {}).map(([k, x]) => `${esc(k)} ${typeof x === "number" ? +x.toFixed(4) : esc(x)}`).join("，")}</td><td>${MS[v.state] || esc(v.state)}<small>${esc(v.note || "")}</small></td><td class="muted">${ago(v.created)}</td></tr>`).join("")}</table></div>`);
    window.LaoChart.multi($("#mChart"), keys.map((k, i) => ({ name: k, color: window.LaoChart.COLORS[i % 10], dash: /^base_/.test(k), pts: h.versions.filter((v) => typeof (v.metrics || {})[k] === "number").map((v) => [v.version, v.metrics[k], v.state === "rejected" ? "bad" : ""]) })), { xLabel: (x) => "v" + x });
  }

  const hm = (v) => (v < 1 ? Math.round(v * 60) + "分" : v.toFixed(1) + "时");
  // ---- 贡献统计：每天每台电脑算了多久、做了几个 ----
  async function loadStats() {
    const days = +($("#stDays") && $("#stDays").value) || 14;
    const st = await api("/api/admin/stats?days=" + days).catch(() => null);
    if (!st || !$("#stBars")) return;
    const dayList = []; for (let i = days - 1; i >= 0; i--) { const t = new Date(Date.now() - i * 86400e3); dayList.push(`${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`); }
    const devs = [...new Map(st.rows.map((r) => [r.deviceId, r])).values()];
    const stacks = devs.map((d, i) => ({ name: `${d.member}·${d.device}`, color: window.LaoChart.COLORS[i % 10], vals: dayList.map((k) => ((st.rows.find((r) => r.deviceId === d.deviceId && r.day === k) || {}).busySecs || 0) / 3600) }));
    window.LaoChart.bars($("#stBars"), dayList.map((k) => k.slice(5)), stacks, { fmt: hm });
    const sum = devs.map((d) => { const rs = st.rows.filter((r) => r.deviceId === d.deviceId); return { ...d, busy: rs.reduce((s, r) => s + r.busySecs, 0), online: rs.reduce((s, r) => s + r.onlineSecs, 0), tasks: rs.reduce((s, r) => s + r.tasks, 0), today: (rs.find((r) => r.day === st.today) || {}).busySecs || 0 }; }).sort((a, b) => b.busy - a.busy);
    $("#stTbl").innerHTML = `<tr><th>#</th><th>谁 · 哪台</th><th>今天在算</th><th>${days} 天在算</th><th>在线</th><th>利用率</th><th>做完任务</th></tr>` + sum.map((d, i) => `<tr><td>${i + 1}</td><td>${esc(d.member)} · ${esc(d.device)}</td><td>${dur(d.today)}</td><td>${dur(d.busy)}</td><td>${dur(d.online)}</td><td>${d.online ? Math.round(d.busy / d.online * 100) + "%" : "—"}</td><td class="num">${d.tasks}</td></tr>`).join("");
  }
  if ($("#stDays")) $("#stDays").onchange = loadStats;

  // ---- 下载流量（下载门口记的账） ----
  async function loadDl() {
    const d = await api("/api/admin/dl?days=14").catch(() => null);
    if (!d || !$("#dlBars")) return;
    const L = d.limits, days = d.days.slice().reverse(), t = d.days[0] || {};
    $("#dlLimits").textContent = !d.ready ? "还没配好：在 /etc/laolao-grid.env 填 DL_COS_*（见说明）" : `上限：全站每天 ${L.dailyGB}G · 每个网络每天 ${L.ipGB}G · 同一文件每天 ${L.repeat} 遍 · 放行 ${L.allow.join("、")}`;
    window.LaoChart.bars($("#dlBars"), days.map((x) => x.day.slice(5)), [{ name: "GB", color: window.LaoChart.COLORS[0], vals: days.map((x) => x.gb) }], { fmt: (v) => v.toFixed(1) + "G" });
    const RG = { CN: "国内", XX: "海外", LAN: "内网" };
    $("#dlIps").innerHTML = "<tr><th>IP</th><th>地区</th><th>今天</th></tr>" + (t.ips || []).map((x) => `<tr><td>${esc(x.ip)}</td><td>${RG[x.region] || x.region}</td><td>${x.gb}G</td></tr>`).join("") || "";
    $("#dlFiles").innerHTML = "<tr><th>文件</th><th>次数</th><th>几个网络</th><th>今天</th></tr>" + (t.files || []).map((x) => `<tr><td title="${esc(x.key)}">${esc(x.key.split("/").pop())}</td><td>${x.n}</td><td>${x.ips}</td><td>${x.gb}G</td></tr>`).join("");
    const r = t.refused || {}, w = d.days.reduce((s, x) => s + (x.yuan || 0), 0);
    $("#dlRefused").textContent = `今天发出 ${t.gb || 0}G（约 ${t.yuan || 0} 元），14 天约 ${w.toFixed(1)} 元。拦下：海外 ${r.foreign || 0} 次、反复下同一个文件 ${r.repeat || 0} 次、单个网络超量 ${r.ip || 0} 次、全站到上限 ${r.budget || 0} 次` + ((t.foreign || []).length ? `；海外来的 IP：${t.foreign.slice(0, 5).map((x) => x.ip).join("、")}` : "");
    const rl = d.relay || {}, T = { ok: "已在国内存储", missing: "存储里没有", copying: "正在搬", failed: "没搬成", "?": "不知道" };
    const sd = d.store || {};
    $("#dlStore").textContent = sd.kind === "hybrid" ? `训练文件：新的放广州存储（各台电脑直接传、直接下）、旧的在香港。广州存储今天发出的下载约 ${sd.gb}G / 上限 ${sd.dailyGB}G${sd.over ? "（到上限了：新上传的先存香港，明天恢复）" : ""}；今天新文件 ${sd.put} 个放广州${sd.putLocal ? "、" + sd.putLocal + " 个放香港" : ""}`
      : sd.kind === "cos" ? "训练文件：全部放腾讯云存储" : "训练文件：都在香港这台服务器上（内地电脑晚上下载慢）。要放广州存储：sudo bash /opt/laolao/grid/server/grid-cos.sh";
    $("#dlRelay").textContent = !rl.canWrite ? "安装包中转：还没配写入密钥（sudo bash /opt/laolao/grid/server/dl-relay.sh）" : "安装包中转：" + ((rl.files || []).map((f) => `${f.key.split("/").pop()} ${T[f.state] || f.state}${f.state === "copying" ? ` ${f.phase || ""} ${f.pct || 0}%（${((f.speed || 0) / 1048576).toFixed(1)}MB/s）` : ""}${f.why ? "（" + f.why + "）" : ""}`).join("；") || "还没看过");
    clearTimeout(loadDl.t); if (rl.running || (rl.files || []).some((f) => f.state === "copying")) loadDl.t = setTimeout(loadDl, 5000);   // 搬的时候 5 秒刷新一次进度
  }

  // ---- 抽屉：电脑实时 ----
  const srcCache = {};
  async function openDev(id, quiet) {
    const d = ov && ov.devices.find((x) => x.id === id);
    if (!d) return;
    const was = open;
    open = { kind: "dev", id };
    const L = d.live || {};
    let src = null;
    if (L.recipeId) { src = srcCache[L.recipeId] || (srcCache[L.recipeId] = await api("/api/admin/recipe?id=" + L.recipeId).then((r) => r.source).catch(() => null)); }
    const info = d.info || {};
    // 每几秒刷新一次：你正在看的位置不能动（以前一刷新就跳回最上面，根本没法往下看）
    //   同一台电脑刷新时：下半部分（统计、遥控记录）先留着旧的，等新的到了再换；代码和日志滚到哪儿也记着
    const same = !!(was && was.kind === "dev" && was.id === id && !$("#drawer").hidden);
    const keepMore = same && $("#devMore") && !/读取遥控记录/.test($("#devMore").innerHTML) ? $("#devMore").innerHTML : "";
    const keep = same ? { top: $("#drawer").scrollTop, code: $("#dCode") ? $("#dCode").scrollTop : null, line: openDev.line, logs: $("#drawerBody .logs") ? $("#drawerBody .logs").scrollTop : null } : null;
    const body = `<h1>${esc(d.member)} · ${esc(d.name)}</h1><div class="sub">${d.online ? "在线" : "离线（" + (d.lastSeen ? ago(d.lastSeen) : "") + "）"} · ${esc(d.gpu || "")} ${d.vram ? d.vram + "G" : ""} · 内存 ${d.ram || "—"}G · 驱动 ${esc(info.driver || "—")} · 累计算了 ${dur(d.secs)}、${d.tasks} 个任务</div>
      ${info.why && !d.task ? `<p class="muted">现在：${esc(info.why)}</p>` : ""}
      <div class="acts2 remote">${[["start", "▶ 开始"], ["stop", "■ 停止"], ["auto", "⟳ 按设置自动"], ["update", "立刻更新"], ["restart", "重启软件"], ["logs", "取日志"], ["clean", "清理缓存"], ["probe", "重新体检"]].map(([c, t]) => `<button class="btn sm" data-cmd="${c}">${t}</button>`).join("")}
        <button class="btn sm" data-a="assist" data-m="control">🖥 远程协助</button><button class="btn sm" data-a="assist" data-m="view">👁 只看屏幕</button>
        <button class="btn sm" data-a="kick">移出训练网</button></div>
      <div id="devMore">${keepMore || `<p class="muted small">读取遥控记录、日志、统计…</p>`}</div>
      ${d.task ? `<div class="sec"><h2>正在算「${esc(d.task.name)}」 <small>${Math.round((d.task.progress || 0) * 100)}% · ${fnName(L.fn)} 第 ${L.line || "—"} 行${L.gpu ? ` · ${L.gpu.temp}℃ · 占用 ${L.gpu.util}% · 显存 ${(+L.gpu.used || 0).toFixed(1)}/${L.gpu.vram}G · ${Math.round(L.gpu.power || 0)}W` : ""}${L.quiet ? " · 睡眠模式（安静慢算）" : ""}${L.pace != null && L.pace < 1 ? ` · ${L.quiet ? "" : "太热，"}训练密度 ${Math.round(L.pace * 100)}%` : ""}</small></h2>
        ${src ? `<div class="code" id="dCode">${src.split("\n").map((l, i) => `<div class="${i + 1 === L.line ? "hit" : ""}"><span>${i + 1}</span>${esc(l)}</div>`).join("")}</div>` : ""}
        <div class="sec"><h2>日志</h2><div class="logs">${(L.logs || []).map((l) => `<div>${esc(l.msg)}</div>`).join("")}</div></div></div>` : `<p class="muted">现在没在算。</p>`}`;
    drawer(body);
    const hit = $("#dCode .hit");
    // 代码：执行到的行没变就不动（你可能正在翻别处）；行变了才跟过去
    if ($("#dCode")) { if (keep && keep.code != null && keep.line === L.line) $("#dCode").scrollTop = keep.code; else if (hit) $("#dCode").scrollTop = hit.offsetTop - 150; }
    openDev.line = L.line;
    if (keep && keep.logs != null && $("#drawerBody .logs")) $("#drawerBody .logs").scrollTop = keep.logs;
    if (keep) $("#drawer").scrollTop = keep.top;
    $$("#drawerBody [data-cmd]").forEach((b) => (b.onclick = guard(async () => {
      const c = b.dataset.cmd;
      if (["stop", "restart", "update"].includes(c) && d.task && !confirm(`「${d.name}」正在算「${d.task.name}」：${c === "stop" ? "停止" : c === "restart" ? "重启" : "更新"}会把它交给别的电脑从存档接着算。继续？`)) return;
      await api("/api/admin/device/cmd", { id, cmd: c }); toast(d.online ? "发过去了：十几秒内执行" : "这台现在离线：下次上线时执行"); setTimeout(() => openDev(id, true), 1500);
    })));
    api("/api/admin/device?id=" + id).then((x) => {
      if (!open || open.kind !== "dev" || open.id !== id || !$("#devMore")) return;
      const CN = { start: "开始", stop: "停止", auto: "自动", update: "立刻更新", restart: "重启软件", logs: "取日志", clean: "清理缓存", probe: "重新体检", settings: "改设置" };
      const CS = { queued: "等它上线", sent: "发过去了", done: "", dropped: "被新的替换了" };
      const days = [], busy = [], online = [];
      for (let i = 13; i >= 0; i--) { const t = new Date(Date.now() - i * 86400e3); const k = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`; const r = x.stats.rows.find((y) => y.day === k) || {}; days.push(k.slice(5)); busy.push((r.busySecs || 0) / 3600); online.push(Math.max(0, ((r.onlineSecs || 0) - (r.busySecs || 0)) / 3600)); }
      const set = info.set || {};
      $("#devMore").innerHTML = `<div class="sec"><h2>最近 14 天 <small>在算 / 在线没活（小时）</small></h2><canvas id="devBars" style="height:170px"></canvas></div>
        <div class="sec"><h2>遥控记录</h2>${x.commands.length ? `<table class="tbl">${x.commands.map((c) => `<tr><td>${CN[c.cmd] || esc(c.cmd)}</td><td>${c.state === "done" ? (c.ok ? "✓ 做好了" : "✗ 没做成") : CS[c.state] || c.state}</td><td class="muted small">${esc(typeof c.result === "string" ? c.result : c.result && c.result.key ? "日志已交" : "")}</td><td class="muted">${ago(c.created)}</td></tr>`).join("")}</table>` : `<p class="muted">还没遥控过</p>`}</div>
        <div class="sec"><h2>交上来的日志 <small>点「取日志」，十几秒后这里出现</small></h2>${x.logs.length ? x.logs.map((l) => `<div><a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.name)}</a> <span class="muted">${ago(l.created)}</span></div>`).join("") : `<p class="muted">还没有</p>`}</div>
        <div class="sec"><h2>这台的设置</h2><p class="muted small">开机自启 ${info.autostart ? "开" : "关"} · 防休眠 ${set.keepAwake === false ? "关" : "开"}${info.awake ? "（现在不让睡）" : ""} · 合盖继续 ${set.lid ? "开" : "关"} · 拔电暂停 ${set.pauseOnBattery === false ? "关" : "开"} · 下载源 ${info.region === "cn" ? "国内" : info.region === "global" ? "国外" : "—"}${set.vramCap ? " · 显存上限 " + set.vramCap + "G" : ""}${set.netLimit ? " · 网速上限 " + set.netLimit + "MB/s" : ""}${set.maxPower ? " · 功耗上限 " + set.maxPower + "W" : ""}${info.pro ? " · 专业模式" : ""}${set.quiet === false ? " · 睡眠模式 关" : ` · 睡眠模式 ${set.quietFrom || "23:00"}～${set.quietTo || "07:00"}`}${set.perfBoost === false ? "" : " · 训练时最佳性能"}${set.assist === false ? " · 不接受远程协助" : ""}</p>${(info.avoid || []).length ? `<p class="muted small">这台做这些任务太慢，暂时不派给它：${info.avoid.map(esc).join("、")}</p>` : ""}</div>`;
      const top = $("#drawer").scrollTop;
      window.LaoChart.bars($("#devBars"), days, [{ name: "在算", color: "#36e2ff", vals: busy }, { name: "在线没活", color: "#a78bfa66", vals: online }], { fmt: hm });
      $("#drawer").scrollTop = top;
    }).catch(() => {});
    // 远程协助：对方电脑会弹窗问，同意了才开始；新窗口里看画面、操控
    $$("#drawerBody [data-a=assist]").forEach((b) => (b.onclick = guard(async () => {
      const mode = b.dataset.m;
      if (!confirm(`向「${d.member} · ${d.name}」发远程协助请求（${mode === "view" ? "只看屏幕" : "查看和操控"}）？\n对方电脑会弹窗问，对方同意了才开始；对方屏幕上一直显示「正在被远程协助」，随时能结束。`)) return;
      const w = window.open("about:blank", "_blank", "width=1280,height=820");
      const r = await api("/api/admin/device/assist", { id, mode });
      const u = `/admin/assist.html#s=${encodeURIComponent(r.s)}&t=${encodeURIComponent(token)}&name=${encodeURIComponent(d.member + " · " + d.name)}`;
      if (w) w.location = u; else location.href = u;
      if (!r.online) toast("这台现在离线：上线后才会收到请求（90 秒内没回应会自动取消）");
    })));
    $$("#drawerBody [data-a=kick]").forEach((b) => (b.onclick = guard(async () => { if (!confirm(`把「${d.name}」移出训练网？它正在算的任务会交给别人。`)) return; await api("/api/admin/device/set", { id, disabled: true }); closeDrawer(); refresh(); })));
  }
  function drawer(html) { $("#drawer").hidden = false; const sc = $("#drawer").scrollTop; $("#drawerBody").innerHTML = html; $("#drawer").scrollTop = sc; }
  function closeDrawer() { $("#drawer").hidden = true; open = null; }
  $("#drawerX").onclick = closeDrawer;
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { closeDrawer(); $$(".modal").forEach((m) => (m.hidden = true)); } });

  // ---- 发邀请 ----
  $("#inviteBtn").onclick = () => { $("#mInvite").hidden = false; $("#iOut").hidden = true; };
  // 经验地图：各台电脑在各个软件里学到了什么、合起来对不对（新开一页，管理员口令放在 # 后面，不会发给服务器的日志）
  $("#expBtn").onclick = () => window.open("/admin/exp.html#t=" + encodeURIComponent(token), "_blank", "noopener");
  $("#iGo").onclick = guard(async () => {
    const r = await api("/api/admin/invite", { note: $("#iNote").value, role: $("#iRole").value, maxUses: +$("#iUses").value, hours: +$("#iHours").value, server: location.origin });
    $("#iOut").hidden = false;
    $("#iOut").innerHTML = `<div>邀请码 <b>${esc(r.code)}</b>，${new Date(r.expires).toLocaleString()} 前有效。把下面这一串发给他，在「捞捞算力」里粘贴：</div><code id="iLink">${esc(r.link)}</code><button class="btn sm" id="iCopy">复制</button>`;
    $("#iCopy").onclick = () => navigator.clipboard.writeText(r.link).then(() => toast("复制好了"));
    loadInvites();
  });
  // ---- 新任务 ----
  const TPL = {
    map: { count: 100, reviewNeed: 2 },
    relay: { totalSteps: 3000, segSteps: 500, ckptEvery: 100 },
    diloco: { rounds: 30, width: 3, innerSteps: 200, minDone: 2, roundSecs: 3600, outerLr: 0.7, outerMomentum: 0.9 },
    record: { items: [{ lines: ["同学们好，今天我们来学习冒泡排序。", "大家看黑板，这是一个还没排好的数列。"] }] },
  };
  $("#nKind").onchange = () => { $("#nParams").value = JSON.stringify(TPL[$("#nKind").value], null, 1); $("#nRecipe").disabled = $("#nKind").value === "record"; };
  $("#jobBtn").onclick = guard(async () => {
    const rs = await api("/api/admin/recipes");
    $("#nRecipe").innerHTML = rs.map((r) => `<option value="${r.id}">${esc(r.name)}（${r.id.slice(0, 8)}）</option>`).join("") || `<option value="">还没有配方：先用 tools/grid.js publish 上传</option>`;
    $("#nKind").onchange(); $("#mJob").hidden = false; $("#nErr").textContent = "";
  });
  $("#nGo").onclick = async () => {
    try {
      const params = JSON.parse($("#nParams").value || "{}"), req = JSON.parse($("#nReq").value || "{}");
      await api("/api/admin/job", { name: $("#nName").value || "新任务", stage: $("#nStage").value || null, kind: $("#nKind").value, recipe: $("#nRecipe").value || null, params, req, priority: +$("#nPri").value || 0 });
      $("#mJob").hidden = true; toast("任务建好了"); refresh();
    } catch (e) { $("#nErr").textContent = /JSON/.test(e.message) ? "参数不是正确的 JSON" : e.message; }
  };
  $$("[data-close]").forEach((b) => (b.onclick = () => (b.closest(".modal").hidden = true)));

  // 客户端新版本分批推到哪一档；停推的看过了可以接着推（推给所有电脑）
  const RO = { canary: "先一台试", half: "推给一半", all: "推给所有电脑", paused: "停推了" };
  async function loadRollouts() {
    let rs = []; try { rs = await api("/api/admin/rollouts"); } catch (e) { return; }
    $("#rollouts").innerHTML = `<tr><th>版本</th><th>推到哪</th><th>说明</th><th></th></tr>` + (rs.length ? rs.map((r) => `<tr><td class="num">${esc(r.version)}</td><td><span class="st ${r.stage === "paused" ? "rejected" : r.stage === "all" ? "released" : "testing"}">${RO[r.stage] || esc(r.stage)}</span></td><td>${esc(r.note || "")}<small>开始 ${ago(r.started)} · 这一档 ${ago(r.stage_at)}</small></td>` +
      `<td>${r.stage === "paused" ? `<button class="btn small" data-rv="${esc(r.version)}" data-rs="all">接着推（给所有电脑）</button>` : r.stage !== "all" ? `<button class="btn small" data-rv="${esc(r.version)}" data-rs="all">直接推给所有电脑</button> <button class="btn small" data-rv="${esc(r.version)}" data-rs="paused">停推</button>` : ""}</td></tr>`).join("") : `<tr><td colspan="4" class="muted">还没有推过新版</td></tr>`);
    $$("#rollouts [data-rv]").forEach((b) => (b.onclick = guard(async () => {
      if (b.dataset.rs === "paused" && !confirm(`停推 ${b.dataset.rv}？已经装上的电脑会自动退回上一版。`)) return;
      await api("/api/admin/rollout", { version: b.dataset.rv, stage: b.dataset.rs }); toast(b.dataset.rs === "all" ? "推给所有电脑了（退回过的电脑也会再装）" : "停推了"); loadRollouts();
    })));
  }
  function start() { $("#login").hidden = true; $("#app").hidden = false; refresh(); loadInvites(); loadCycle(); loadVoices(); loadStats(); loadDl(); loadRollouts(); loadAvatars(); clearInterval(loadStats.t); loadStats.t = setInterval(() => { loadStats(); loadDl(); }, 60000); clearInterval(loadCycle.t); loadCycle.t = setInterval(() => { loadCycle(); loadVoices(); loadRollouts(); }, 10000); clearInterval(start.t); start.t = setInterval(refresh, 2500); }
  if (token) api("/api/admin/overview").then(start, () => {}); else showLogin();
  window.__ready = true;
})();
