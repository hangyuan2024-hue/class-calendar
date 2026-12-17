// 插件「讲课视频」（原来的捞捞PPT助手）：给 PPT 选几页，每页写讲解和问答，
//   用捞小智现在的形象（插件「捞小智的形象」里做的 / 导入的 3D 小人）和捞小智现在选的声音，
//   做成会说话的视频嵌进 PPT：放映时进到那一页形象自己讲，点问题按钮形象回答。
//   界面是捞小智自己的；后台还是 PPT助手那一份（主进程 ppthost.js，调用都走 lg.call("ppt", 方法, ...)）
(function () {
  "use strict";
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => [...(r || document).querySelectorAll(s)];
  if (!$("#p-lecvid") || !window.lg) return;
  const call = (...a) => window.lg.call(...a);
  const P = (m, ...a) => window.lg.call("ppt", m, ...a);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const msg = (e) => String((e && e.message) || e).replace(/^Error invoking remote method 'call': (Error: )?/, "");
  function toast(t, bad) { const el = document.createElement("div"); el.className = "toast" + (bad ? " bad" : ""); el.textContent = t; document.body.appendChild(el); setTimeout(() => el.remove(), bad ? 6000 : 3500); }
  const guard = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast(msg(e), true); } };
  function unb64(b64) { const s = atob(b64), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }

  let doc = null, cur = 0, qaSeq = 0, layout = { side: "auto", scale: 0.6 }, glb = null, doll = null, stage = null, busy = false;
  const plan = new Map();
  const PL = (no) => { if (!plan.has(no)) plan.set(no, { on: false, narration: "", qa: [], drafted: false, action: "auto", mode: "talk", pose: "wave", side: null }); return plan.get(no); };
  const ACTS = [["auto", "自动"], ["wave", "挥手"], ["point", "指着讲"], ["gesture", "比划"], ["nod", "点头"], ["think", "想一想"]];
  const POSES = [["wave", "挥手"], ["point", "指着讲"], ["happy", "开心"], ["think", "想一想"], ["gesture", "比划"], ["idle", "站好"], ["figure", "用画好的立绘"]];
  const actSel = (k, v) => `<select class="lv-act" data-act="${k}" title="这一段形象做什么动作">${ACTS.map(([a, t]) => `<option value="${a}"${(v || "auto") === a ? " selected" : ""}>${t}</option>`).join("")}</select>`;

  // ---------- 打开 PPT ----------
  function opened(r) {
    if (!r) return;
    doc = r; plan.clear(); qaSeq = 0;
    cur = (r.info.slides.find((s) => !s.hidden) || r.info.slides[0] || {}).no || 0;
    $("#lvName").textContent = r.file.split(/[\\/]/).pop();
    $("#lvMeta").textContent = `${r.info.slides.length} 页`;
    $("#lvMain").hidden = false; $("#lvEmpty").hidden = true; $("#lvDone").hidden = true;
    if (r.info.slides.some((s) => s.laolao)) toast("这个 PPT 里已经加过讲课视频了：最好用没加过的原文件", true);
    paintSlides(); paintEdit(); paintJobs();
  }
  $("#lvOpen").onclick = guard(async () => opened(await P("openPpt")));
  $("#lvLast").onclick = guard(async () => { const l = await call("showLastPpt"); if (!l) throw new Error("捞小智还没做 / 改过 PPT"); opened(await P("openPptFile", l.file)); });
  async function paintLast() { try { const l = await call("showLastPpt"); $("#lvLast").hidden = !l; if (l) $("#lvLast").title = l.title || l.file; } catch (e) { $("#lvLast").hidden = true; } }

  // ---------- 选页 ----------
  function paintSlides() {
    const on = [...plan.values()].filter((p) => p.on).length;
    $("#lvCount").textContent = on ? `选了 ${on} 页` : "勾上要讲的页";
    $("#lvList").innerHTML = doc.info.slides.map((s) => {
      const p = PL(s.no);
      return `<div class="lv-sl${s.no === cur ? " cur" : ""}${s.hidden ? " off" : ""}" data-no="${s.no}"><input type="checkbox" aria-label="第 ${s.no} 页要讲" ${p.on ? "checked" : ""} ${s.hidden ? "disabled" : ""}><span class="lv-no">${s.no}</span><div class="lv-t"><b>${esc(s.title || "（没有标题）")}</b><small>${esc(s.texts.join(" ") || " ")}</small></div>${s.hidden ? '<span class="lv-tag">隐藏页</span>' : ""}</div>`;
    }).join("");
  }
  async function draftInto(no) {
    const p = PL(no), firstOn = [...plan.entries()].filter(([, x]) => x.on).map(([n]) => n).sort((a, b) => a - b)[0];
    const d = await P("draft", no, { first: firstOn === no });
    p.narration = d.narration; p.qa = d.qa.map((x) => ({ id: ++qaSeq, ...x })); p.drafted = true;
  }
  $("#lvList").addEventListener("click", guard(async (e) => {
    const row = e.target.closest(".lv-sl"); if (!row) return;
    const no = +row.dataset.no;
    if (e.target.matches("input[type=checkbox]")) { const p = PL(no); p.on = e.target.checked; if (p.on && !p.drafted) await draftInto(no); }
    cur = no; paintSlides(); paintEdit(); paintJobs();
  }));
  $("#lvAll").onclick = guard(async () => {
    if (!doc) return;
    const all = doc.info.slides.filter((s) => !s.hidden), allOn = all.every((s) => PL(s.no).on);
    for (const s of all) { const p = PL(s.no); p.on = !allOn; if (p.on && !p.drafted) await draftInto(s.no); }
    paintSlides(); paintEdit(); paintJobs();
  });

  // ---------- 这一页讲什么 ----------
  async function recBadge(key) { return (await P("hasRecording", key)) ? `<span class="lv-rec">用我录的</span><button class="btn small ghost" data-drop="${key}">不用录音了</button>` : `<button class="btn small ghost" data-rec="${key}" title="这一段不用捞小智念，用老师自己录好的音频">用我录的音频</button>`; }
  let paintSeq = 0;
  async function paintEdit() {
    const box = $("#lvEdit"), s = doc && doc.info.slides.find((x) => x.no === cur); if (!s) { box.innerHTML = ""; return; }
    const p = PL(cur), head = `<div class="lv-eh"><span class="lv-no big">${s.no}</span><div><b>${esc(s.title || "（没有标题）")}</b><div class="lv-texts">${esc(s.texts.join("　") || "（这一页没有文字）")}</div></div></div>`;
    if (!p.on) { paintSeq++; box.innerHTML = head + `<p class="muted small">${s.hidden ? "隐藏页不能加。" : "在左边勾上这一页，捞小智先帮你打个讲解的草稿。"}</p>`; return; }
    const nk = "n" + cur, my = ++paintSeq, html = head +
      `<div class="lv-seg lv-mode"><div class="lv-segh"><b>形象在这一页</b><label class="small"><input type="radio" name="lvMode" value="talk"${p.mode !== "still" ? " checked" : ""}> 说话（视频）</label><label class="small"><input type="radio" name="lvMode" value="still"${p.mode === "still" ? " checked" : ""}> 只站着（图片，几秒就好，WPS 也行）</label>${p.mode === "still" ? `<select class="lv-act" data-pose title="摆什么姿势">${POSES.map(([a, t]) => `<option value="${a}"${p.pose === a ? " selected" : ""}>${t}</option>`).join("")}</select>` : ""}</div></div>` +
      (p.mode === "still" ? "" : `<div class="lv-seg"><div class="lv-segh"><b>讲解</b><span class="muted small">进到这一页，形象自动开讲</span><span class="grow"></span>${actSel("n", p.action)}${await recBadge(nk)}<button class="btn small ghost" id="lvRedraft">重新打草稿</button></div>` +
      `<textarea id="lvNarr" rows="5" placeholder="不想讲就空着">${esc(p.narration)}</textarea></div>`) +
      `<div class="lv-seg"><div class="lv-segh"><b>问答</b><span class="muted small">放映时页面上出问题按钮，点了形象回答</span><span class="grow"></span><button class="btn small" id="lvAddQa">加一个问题</button></div>` +
      (await Promise.all(p.qa.map(async (q) => `<div class="lv-qa" data-id="${q.id}"><div class="lv-qrow"><input data-f="q" value="${esc(q.q)}" maxlength="40" placeholder="问题（显示在按钮上，短一点）"><button class="btn small ghost" data-del="${q.id}">删掉</button></div><textarea data-f="a" rows="2" placeholder="回答（形象念出来）">${esc(q.a)}</textarea><div class="lv-qrow">${actSel("q" + q.id, q.action)}${await recBadge("q" + cur + "-" + q.id)}</div></div>`))).join("") +
      (p.qa.length ? "" : `<p class="muted small">还没有问题。</p>`) + `</div>`;
    if (my === paintSeq) { box.innerHTML = html; const n = $("#lvNarr"); if (n && n.value !== p.narration) n.value = p.narration; }   // 等后台的工夫又点了别的页：只认最后一次
  }
  $("#lvEdit").addEventListener("input", (e) => {
    const p = PL(cur);
    if (e.target.id === "lvNarr") p.narration = e.target.value;
    const box = e.target.closest(".lv-qa"); if (box && e.target.dataset.f) { const q = p.qa.find((x) => x.id === +box.dataset.id); if (q) q[e.target.dataset.f] = e.target.value; }
  });
  $("#lvEdit").addEventListener("change", (e) => {
    if (e.target.name === "lvMode") { PL(cur).mode = e.target.value; paintEdit(); paintJobs(); return; }
    if (e.target.matches("[data-pose]")) { PL(cur).pose = e.target.value; return; }
    const a = e.target.dataset.act; if (!a) return;
    const p = PL(cur);
    if (a === "n") p.action = e.target.value; else { const q = p.qa.find((x) => "q" + x.id === a); if (q) q.action = e.target.value; }
  });
  $("#lvEdit").addEventListener("click", guard(async (e) => {
    const p = PL(cur), b = e.target.closest("button"); if (!b) return;
    if (b.id === "lvRedraft") { const d = await P("draft", cur, {}); p.narration = d.narration; return paintEdit(); }
    if (b.id === "lvAddQa") { p.qa.push({ id: ++qaSeq, q: "", a: "" }); await paintEdit(); const inp = $$("#lvEdit .lv-qa input"); if (inp.length) inp[inp.length - 1].focus(); return; }
    if (b.dataset.del) { p.qa = p.qa.filter((x) => x.id !== +b.dataset.del); return paintEdit(); }
    if (b.dataset.rec) { if (await P("pickRecording", b.dataset.rec)) { toast("这一段就用你的录音了"); paintEdit(); } return; }
    if (b.dataset.drop) { await P("dropRecording", b.dataset.drop); return paintEdit(); }
  }));

  // ---------- 选形象、选声音：直接在这里换（和插件「捞小智的形象」是同一个设置：换形象时它配的声音跟着换）----------
  let AV = null;
  async function paintPick() {
    try { AV = await call("showAvatar"); } catch (e) { AV = null; }
    const sa = $("#lvAvatar"), sv = $("#lvVoice");
    if (!sa || !sv) return;
    if (!AV) { $("#lvPick").hidden = true; return; }
    $("#lvPick").hidden = false;
    const cur = AV.use === "3d" ? AV.current : "robot";
    sa.innerHTML = `<option value="robot"${cur === "robot" ? " selected" : ""}>机器人捞小智（默认公仔）</option>` +
      (AV.lib || []).map((x) => `<option value="${esc(x.id)}"${x.id === cur ? " selected" : ""}>${esc(x.name)}</option>`).join("");
    const it = cur === "robot" ? null : (AV.lib || []).find((x) => x.id === cur), vcur = (it && it.voice) || AV.voice || "laolao-voice";
    sv.innerHTML = (AV.voices || []).map((v) => `<option value="${esc(v.key)}"${v.key === vcur ? " selected" : ""}${v.key === "teacher" && !v.ready ? " disabled" : ""}>${esc(v.label)}${v.key === "teacher" && !v.ready ? "（先在「捞小智的形象」里传录音）" : ""}</option>`).join("");
    sa.disabled = sv.disabled = busy;
  }
  if ($("#lvAvatar")) {
    $("#lvAvatar").onchange = guard(async () => {
      await call("showAvatarUse", $("#lvAvatar").value);
      window.dispatchEvent(new CustomEvent("lg-avatar")); window.dispatchEvent(new CustomEvent("lg-voice"));
      toast("换好了：这份 PPT 就用它讲");
    });
    $("#lvVoice").onchange = guard(async () => {
      const id = AV && AV.use === "3d" ? AV.current : "robot";
      await call("showAvatarVoice", id, $("#lvVoice").value);
      window.dispatchEvent(new CustomEvent("lg-voice"));
      await paintPick();
      toast("声音换好了");
    });
  }
  window.addEventListener("lg-voice", () => { if (page === "lecvid") paintPick(); });

  // ---------- 形象：捞小智现在的形象（老师自己的 3D 小人；没有就用公仔）----------
  //   whoKey：右边现在显示的是哪一个。在别的页面换了形象（重做、改名、对话里换），回到这里要对一下，不一样就重新装
  let whoKey = "", whoDirty = false, whoSeq = 0;
  async function checkWho() { let s = null; try { s = await call("showAvatar"); } catch (e) {} if (busy) { whoDirty = true; return; } if (whoDirty || !s || whoKey !== s.use + ":" + s.current) await loadWho(); }
  async function loadWho() {
    if (busy) { whoDirty = true; return; }   // 正在生成：等做完再换，不然前后两段不是同一个人
    const my = ++whoSeq; whoDirty = false; paintPick();
    try { const s = await call("showAvatar"); whoKey = s.use + ":" + s.current; } catch (e) { whoKey = ""; }
    if (my !== whoSeq) return;
    glb = null; doll = null;
    try { const lk = await call("showAvatarLook"); if (lk && lk.kind === "doll") doll = lk.spec; else { const b64 = await call("showAvatarModel"); if (b64) glb = unb64(b64); } } catch (e) {}
    if (my !== whoSeq) return;
    $("#lvWho").innerHTML = glb || doll ? "" : '<span class="muted">还没有老师的 3D 小人：在插件「捞小智的形象」里一键做，或者导入、下载大家分享的，做好了在上面「形象」里选</span>';
    const host = $("#lvStage");
    if (stage) { try { stage.dispose(); } catch (e) {} stage = null; host.innerHTML = ""; }
    if (!window.LaoAvatar || !window.THREE) return;
    try {
      const ai = glb ? await window.LaoAvatar.loadAi(glb.slice().buffer) : null;
      if (my !== whoSeq) return;
      stage = window.LaoAvatar.create(host, window.LaoAvatar.sanitize(ai ? { faceStyle: "ai3d" } : doll || {}), { transparent: true, ai });
      if (stage && page !== "lecvid") stage.setManual(true);
      if (stage) setTimeout(() => { try { stage.mood("wave", 2); } catch (e) {} }, 300);
    } catch (e) { host.innerHTML = '<div class="muted small">这台电脑画不了 3D</div>'; }
  }
  window.addEventListener("lg-avatar", () => { if (page === "lecvid") { loadWho(); introText(); } else whoDirty = true; });
  // ---- 数字人打招呼视频：开学第一课、发班级群。和讲课视频一样画（同一个形象、同一个声音），存到「文档 / 捞小智」，打开所在文件夹
  async function introText(force) {
    const t = $("#lvIntroText"); if (!t || (t.value && !force && t.dataset.auto !== "1")) return;
    let nm = ""; try { const s = await call("showAvatar"); const it = s && s.use === "3d" && (s.lib || []).find((x) => x.id === s.current); nm = it ? String(it.name || "").replace(/的?(3D 小人|Q版公仔|公仔|形象|分身).*$/, "") : ""; } catch (e) {}
    t.value = `同学们好！我是${nm && !/照片|我的/.test(nm) ? nm : "老师"}的数字分身。以后的课上，我会陪着大家一起学习、一起思考。有不懂的地方，随时来问我，我们一起加油吧！`;
    t.dataset.auto = "1";
  }
  if ($("#lvIntroGo")) {
    $("#lvIntroText").addEventListener("input", () => { $("#lvIntroText").dataset.auto = "0"; });
    $("#lvIntroGo").onclick = guard(async () => {
      if (busy) throw new Error("正在生成讲课视频，等它做完再来");
      const text = $("#lvIntroText").value.trim(); if (text.length < 4) throw new Error("先写一句打招呼的话");
      busy = true; $("#lvIntroGo").disabled = true; const m = $("#lvIntroMsg");
      try {
        await loadWho();
        const job = { key: "intro", text, kind: "讲解", action: "intro", bg: "#ffffff" };
        m.textContent = "念稿子…";
        const seg = await voiceFor(job);
        await renderVideo(job, seg, true, (p, eta) => { m.textContent = `画视频 ${Math.round(p * 100)}%${eta ? " · " + eta : ""}`; });
        const r = await P("saveIntro", "intro", ($("#lvAvatar") && $("#lvAvatar").selectedOptions[0] ? $("#lvAvatar").selectedOptions[0].textContent : "") || "数字人");
        m.textContent = "做好了：" + r.file; toast("打招呼视频做好了，已经打开所在的文件夹");
        P("reveal", r.file).catch(() => {});
      } finally { busy = false; $("#lvIntroGo").disabled = false; }
    });
  }

  // ---------- 生成 ----------
  function jobsOf() {
    const out = [];
    for (const [no, p] of [...plan.entries()].sort((a, b) => a[0] - b[0])) {
      if (!p.on) continue;
      const s = doc.info.slides.find((x) => x.no === no); if (!s) continue;
      if (p.mode === "still") out.push({ key: "n" + no, no, kind: "形象图片", text: (POSES.find((x) => x[0] === p.pose) || POSES[0])[1], pose: p.pose, still: true });
      else if (p.narration.trim()) out.push({ key: "n" + no, no, kind: "讲解", text: p.narration.trim(), bg: s.bg || "#ffffff", action: p.action || "auto" });
      for (const q of p.qa) if (q.q.trim() && q.a.trim()) out.push({ key: `q${no}-${q.id}`, no, kind: "回答", q: q.q.trim(), text: q.a.trim(), bg: "#ffffff", action: q.action || "auto" });
    }
    return out;
  }
  function paintJobs() {
    $("#lvSide").value = layout.side || "auto"; $("#lvScale").value = layout.scale || 0.6; $("#lvScaleV").textContent = Math.round($("#lvScale").value * 100) + "%";
    if (busy) return;
    const js = doc ? jobsOf() : [];
    $("#lvJobs").innerHTML = js.length ? js.map((j) => `<div class="lv-job" data-key="${j.key}"><span class="lv-jn">第 ${j.no} 页 · ${j.kind}</span><span class="lv-jt">${esc(j.q ? "问：" + j.q : j.text)}</span><span class="lv-st">等着</span><div class="lv-bar"><i></i></div></div>`).join("") : `<p class="muted small">勾上要讲的页、写好讲解或问答，这里会列出要做的每一段。</p>`;
    $("#lvGo").disabled = !js.length;
  }
  const saveLayout = guard(async () => { layout = { side: $("#lvSide").value, scale: +$("#lvScale").value }; await P("saveLayout", layout); });
  $("#lvSide").onchange = saveLayout;
  $("#lvScale").oninput = () => { $("#lvScaleV").textContent = Math.round($("#lvScale").value * 100) + "%"; };
  $("#lvScale").onchange = saveLayout;
  const row = (key) => $(`.lv-job[data-key="${key}"]`);
  const status = (key, t, cls = "", pct = null) => { const r = row(key); if (!r) return; const st = $(".lv-st", r); st.textContent = t; st.className = "lv-st " + cls; if (pct != null) $(".lv-bar i", r).style.width = Math.round(pct * 100) + "%"; };

  function moodAt(job, first, t, dur) {
    const a = job.action || "auto";
    if (a === "wave") return t < 2 ? "wave" : "gesture";
    if (a === "intro") return t < 2.2 ? "wave" : t > dur - 1.8 ? "happy" : t > dur * 0.45 && t < dur * 0.62 ? "nod" : "gesture";
    if (a === "point") return t > dur * 0.12 && t < dur * 0.75 ? "point" : "gesture";
    if (a === "gesture") return "gesture";
    if (a === "nod") return t < 1.3 || t > dur - 1.4 ? "nod" : "gesture";
    if (a === "think") return t < 1.6 ? "think" : "gesture";
    if (job.kind === "讲解") { if (first && t < 1.6) return "wave"; if (t > dur * 0.3 && t < dur * 0.6) return "point"; return "gesture"; }
    if (t < 1.1) return "think"; if (t > dur - 1.3) return "nod"; return "gesture";
  }
  // 配音：这一段老师传了自己的录音就用录音；不然用捞小智现在选的声音念
  async function voiceFor(job) {
    if (await P("hasRecording", job.key)) return P("synth", job.key, job.text);
    const v = $("#lvVoice") && $("#lvVoice").value, r = await call("showSpeakFor", job.text, v || "");   // 就用「声音」里选的那个，念不了会报错，不会换人
    if (!r || !r.wav) throw new Error((r && r.skip) || "捞小智现在念不出来：在插件「声音」里点「试一下声音」看看原因");
    const seg = await P("segFromWav", job.key, unb64(r.wav)); return { ...seg, who: r.who || "", note: r.note || "" };
  }
  const VW = 720, VH = 1280;
  // 没有显卡、用 CPU 画 3D 的电脑：画小一点、两帧画一次，快三四倍
  let softGpu = null;
  function isSoft() {
    if (softGpu != null) return softGpu;
    try { const c = document.createElement("canvas"), g = c.getContext("webgl"), x = g && g.getExtension("WEBGL_debug_renderer_info"); softGpu = !g || /swiftshader|llvmpipe|software|basic render/i.test(x ? g.getParameter(x.UNMASKED_RENDERER_WEBGL) : ""); const l = g && g.getExtension("WEBGL_lose_context"); if (l) l.loseContext(); } catch (e) { softGpu = false; }
    return softGpu;
  }
  // 把 PPT 那一块原来的样子（背景、图片、色块）画到底布上：bd 来自后台 backdrop()，坐标是整页的 0～1
  const loadImg = (u) => new Promise((r) => { const i = new Image(); i.onload = () => r(i); i.onerror = () => r(null); i.src = u; });
  async function paintBackdrop(bd, w, h) {
    const c = document.createElement("canvas"); c.width = w; c.height = h; const g = c.getContext("2d"); g.imageSmoothingQuality = "high";
    g.fillStyle = "#ffffff"; g.fillRect(0, 0, w, h); if (!bd || !bd.ops) return c;
    const PW = w / bd.rect.w, PH = h / bd.rect.h; g.translate(-bd.rect.x * PW, -bd.rect.y * PH);
    for (const op of bd.ops) {
      const b = op.b, bw = b.w * PW, bh = b.h * PH; if (!(bw > 0 && bh > 0)) continue;
      g.save(); g.translate((b.x + b.w / 2) * PW, (b.y + b.h / 2) * PH); if (b.rot) g.rotate((b.rot * Math.PI) / 180); if (b.fh || b.fv) g.scale(b.fh ? -1 : 1, b.fv ? -1 : 1); g.translate(-bw / 2, -bh / 2);
      g.beginPath();
      if (op.geom === "ellipse") g.ellipse(bw / 2, bh / 2, bw / 2, bh / 2, 0, 0, Math.PI * 2);
      else if (op.geom === "roundRect") g.roundRect(0, 0, bw, bh, Math.min(bw, bh) * 0.16667);
      else if (op.geom === "rect" || op.t === "img") g.rect(0, 0, bw, bh);
      else { g.restore(); continue; }
      if (op.t === "solid") { g.fillStyle = op.color; g.fill(); }
      else if (op.t === "linear" || op.t === "radial") {
        let gr;
        if (op.t === "radial") gr = g.createRadialGradient(bw / 2, bh / 2, 0, bw / 2, bh / 2, Math.hypot(bw, bh) / 2);
        else { let a = (op.angle * Math.PI) / 180; if (op.scaled) a = Math.atan2(Math.sin(a) * bh, Math.cos(a) * bw); const L = Math.abs(bw * Math.cos(a)) + Math.abs(bh * Math.sin(a)), x = (Math.cos(a) * L) / 2, y = (Math.sin(a) * L) / 2; gr = g.createLinearGradient(bw / 2 - x, bh / 2 - y, bw / 2 + x, bh / 2 + y); }
        for (const [p, col] of op.stops) gr.addColorStop(p, col); g.fillStyle = gr; g.fill();
      } else if (op.t === "img") {
        const im = await loadImg(op.url);
        if (im && im.naturalWidth) {
          g.clip(); g.globalAlpha = op.a == null ? 1 : op.a;
          if (op.tile) { const k = PW / (bd.aspect * 720), tw = im.naturalWidth * k, th = im.naturalHeight * k; if (tw > 4 && th > 4) for (let y = 0; y < bh; y += th) for (let x = 0; x < bw; x += tw) g.drawImage(im, x, y, tw, th); }
          else { const [l, t, r, bt] = op.src, [dl, dt, dr, db] = op.dst, sw = im.naturalWidth, sh = im.naturalHeight; g.drawImage(im, l * sw, t * sh, Math.max(1, (1 - l - r) * sw), Math.max(1, (1 - t - bt) * sh), dl * bw, dt * bh, (1 - dl - dr) * bw, (1 - dt - db) * bh); }
        }
      }
      g.restore();
    }
    return c;
  }
  // 透明底的图：裁掉四周空的地方（脚底不留缝，站在页面底边上）
  function trimCanvas(c, pad = 6) {
    const g = c.getContext("2d"), d = g.getImageData(0, 0, c.width, c.height).data; let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4 + 3] > 10) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < 0) return c; x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(c.width - 1, x1 + pad);
    const o = document.createElement("canvas"); o.width = x1 - x0 + 1; o.height = y1 - y0 + 1; o.getContext("2d").drawImage(c, -x0, -y0); return o;
  }
  // 立绘是白底的：从四边往里把连着的白色抠掉（衣服里的白色不动），边上一圈按白的多少变淡
  function cutWhite(im) {
    const c = document.createElement("canvas"), W = (c.width = im.naturalWidth), H = (c.height = im.naturalHeight), g = c.getContext("2d"); g.drawImage(im, 0, 0);
    const D = g.getImageData(0, 0, W, H), d = D.data, bg = new Uint8Array(W * H), st = [], white = (i) => Math.min(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) > 238;
    const add = (i) => { if (!bg[i] && white(i)) { bg[i] = 1; st.push(i); } };
    for (let x = 0; x < W; x++) { add(x); add((H - 1) * W + x); } for (let y = 0; y < H; y++) { add(y * W); add(y * W + W - 1); }
    while (st.length) { const i = st.pop(), x = i % W; if (x) add(i - 1); if (x < W - 1) add(i + 1); if (i >= W) add(i - W); if (i < W * (H - 1)) add(i + W); }
    for (let i = 0; i < W * H; i++) {
      if (bg[i]) { d[i * 4 + 3] = 0; continue; }
      const x = i % W; let n = 0; for (const j of [x ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) if (j >= 0 && j < W * H && bg[j]) n++;
      if (n) { const m = Math.min(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]), a = Math.max(0.15, Math.min(1, (255 - m) / 110)); for (let k = 0; k < 3; k++) d[i * 4 + k] = Math.max(0, Math.min(255, (d[i * 4 + k] - 255 * (1 - a)) / a)); d[i * 4 + 3] = Math.round(255 * a); }
    }
    g.putImageData(D, 0, 0); return c;
  }
  // 图上写明「AI生成」（标识办法要求看得见）：脚边一个小小的角标
  function tagAi(c) { const g = c.getContext("2d"), fs = Math.round(Math.min(c.height * 0.034, c.width * 0.14)), t = "AI生成"; g.font = `600 ${fs}px "Microsoft YaHei","Noto Sans CJK SC",sans-serif`; const w = g.measureText(t).width + fs * 0.9, h = fs * 1.45, x = 2, y = c.height - h - 2; g.fillStyle = "rgba(40,48,64,.62)"; g.beginPath(); g.roundRect(x, y, w, h, h / 2); g.fill(); g.fillStyle = "#fff"; g.textBaseline = "middle"; g.fillText(t, x + fs * 0.45, y + h / 2 + fs * 0.04); return c; }
  async function renderStill(job) {
    let pic;
    if (job.pose === "figure") {
      const u = await call("showAvatarFigure"), im = u ? await loadImg(u) : null; if (!im) throw new Error("还没有画好的立绘：在插件「捞小智的形象」里用照片画一张，或者换个姿势");
      pic = trimCanvas(cutWhite(im));
    } else {
      const host = $("#lvOff"); host.innerHTML = ""; const ai = glb ? await window.LaoAvatar.loadAi(glb.slice().buffer) : null;
      const st = window.LaoAvatar.create(host, window.LaoAvatar.sanitize(ai ? { faceStyle: "ai3d" } : doll || {}), { manual: true, capture: true, pixelRatio: window.__lvRatio || (isSoft() ? 1 : 2), transparent: true, width: 1120, height: VH, ai });   // 图片画宽一点：胳膊伸再长也不会切掉，多的空白后面裁掉
      if (!st) throw new Error("这台电脑画不了 3D（显卡驱动太旧？）");
      try { let cv; for (let i = 0; i < 14; i++) { st.model.state.blink = 9; cv = st.frame(0.1, 0, job.pose); } const c = document.createElement("canvas"); c.width = cv.width; c.height = cv.height; c.getContext("2d").drawImage(cv, 0, 0); pic = trimCanvas(c); }
      finally { st.dispose(); host.innerHTML = ""; }
    }
    tagAi(pic);
    const b = await new Promise((r) => pic.toBlob(r, "image/png"));
    await P("putStill", job.key, new Uint8Array(await b.arrayBuffer()), pic.width, pic.height);
  }
  // 一段视频：一帧帧画好送去合成。看门狗：一帧超过 FRAME_MAX 还没画完 / 显卡丢了画布，就停下说清楚，不让界面一直卡在百分之几
  const FRAME_MAX = 30000;
  const within = (p, ms, what) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error(what)), ms); p.then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); }); });
  const triCount = (ai) => { let n = 0; try { ai.gltf.scene.traverse((o) => { if (o.isMesh && o.geometry) { const g = o.geometry; n += (g.index ? g.index.count : g.attributes.position.count) / 3; } }); } catch (e) {} return n | 0; };
  async function renderVideo(job, seg, first, onP) {
    const id = await P("videoBegin", job.key, { jpeg: true });
    const host = $("#lvOff"); host.innerHTML = "";
    let st = null, lost = false;
    try {
      const ai = glb ? await window.LaoAvatar.loadAi(glb.slice().buffer) : null;
      // 面数很多的形象（云端做的老版本有几十万个面）：按 1 倍画，省一半以上的显卡活；画质靠 720×1280 本身够用
      const tris = ai ? triCount(ai) : 0, heavy = tris > 150000;
      const soft = isSoft();
      // 先画 PPT 那一块原来的背景，再把透明底的人叠上去：放进页面严丝合缝
      let bd = null; if (job.no) { try { bd = await P("backdrop", job.no, job.kind === "回答" ? "q" : "n"); if (job.kind !== "回答") { PL(job.no).side = bd.side; PL(job.no).cover = bd.cover; } } catch (e) { bd = null; } }
      const back = bd ? await paintBackdrop(bd, VW, VH) : null;
      st = window.LaoAvatar.create(host, window.LaoAvatar.sanitize(ai ? { faceStyle: "ai3d" } : doll || {}), { manual: true, capture: true, pixelRatio: window.__lvRatio || (heavy || soft ? 1 : 2), transparent: true, width: VW, height: VH, ai });
      if (!st) throw new Error("这台电脑画不了 3D（显卡驱动太旧？）");
      const cv = host.querySelector("canvas");
      if (cv) cv.addEventListener("webglcontextlost", (e) => { e.preventDefault(); lost = true; });
      const out = document.createElement("canvas"); out.width = VW; out.height = VH;
      const og = out.getContext("2d"); og.imageSmoothingQuality = "high";
      const fps = 25, n = Math.ceil(seg.ms / (1000 / fps)) + 15, dur = n / fps, t0 = performance.now();
      const stuck = (f) => `画到第 ${f + 1} / ${n} 帧卡住了：` + (heavy ? `这个形象有 ${Math.round(tris / 10000)} 万个面，显卡画不动——在「捞小智的形象」里重新做一次（新做的只有 4 万个面），或者先换成机器人捞小智` : "显卡太忙或者驱动出了问题：关掉别的占显卡的程序（游戏、视频剪辑）再试");
      for (let f = 0; f < n; f++) {
        if (lost) throw new Error(stuck(f).replace("卡住了", "显卡把画布丢了"));
        const t = f / fps;
        // 嘴比声音早一点点张开（一帧），看着才对得上；CPU 画的电脑两帧画一次
        const skip = soft && f % 2 === 1;
        if (!skip) {
          const pic = st.frame((soft ? 2 : 1) / fps, seg.levels[f + 1] || 0, t > dur - 0.6 ? "idle" : moodAt(job, first, t, dur), (seg.rounds && seg.rounds[f + 1]) || 0);
          if (back) og.drawImage(back, 0, 0); else { og.fillStyle = job.bg || "#ffffff"; og.fillRect(0, 0, VW, VH); }
          og.drawImage(pic, 0, 0, VW, VH);
        }
        if (f === 0) { const pb = await within(new Promise((r) => out.toBlob(r, "image/png")), FRAME_MAX, stuck(f)); await within(P("videoFrame", id, new Uint8Array(await pb.arrayBuffer()), true), FRAME_MAX, stuck(f)); }
        const blob = await within(new Promise((r) => out.toBlob(r, "image/jpeg", 0.93)), FRAME_MAX, stuck(f));
        if (!blob) throw new Error(stuck(f));
        await within(P("videoFrame", id, new Uint8Array(await blob.arrayBuffer())), FRAME_MAX, stuck(f).replace("显卡太忙或者驱动出了问题", "合成视频的程序没反应"));
        if (f % 5 === 0 || f === n - 1) {
          // 进度带上还要多久：慢但在动 ≠ 卡死
          const per = (performance.now() - t0) / (f + 1), left = Math.round((per * (n - f - 1)) / 1000);
          onP((f + 1) / n, f > 10 ? (left >= 60 ? `还要约 ${Math.ceil(left / 60)} 分钟` : `还要约 ${Math.max(1, left)} 秒`) : "");
        }
      }
      onP(1, "画好了，正在合成 mp4");
      return await within(P("videoEnd", id), 900000, "合成视频太久没好（画面都画好了）：再点一次「开始生成」");
    } catch (e) { P("videoCancel", id).catch(() => {}); throw e; }
    finally { if (st) st.dispose(); host.innerHTML = ""; }
  }
  $("#lvGo").onclick = guard(async () => {
    if (!doc) throw new Error("先打开一个 PPT");
    const js = jobsOf(); if (!js.length) throw new Error("没有要做的：勾上页，写上讲解或问答");
    paintJobs(); busy = true;
    if (stage) stage.setManual(true);   // 生成的时候右边的预览先停下，显卡全给画视频
    const btn = $("#lvGo"); btn.disabled = true; $("#lvDone").hidden = true;
    const firstKey = js.find((j) => j.kind === "讲解");
    let failed = 0;
    try {
      for (const j of js) {
        try {
          if (j.still) {
            status(j.key, "画图片…", "", 0.3);
            try { const bd = await P("backdrop", j.no, "n"); PL(j.no).side = bd.side; PL(j.no).cover = bd.cover; } catch (e) {}
            await renderStill(j); status(j.key, "好了", "ok", 1); continue;
          }
          status(j.key, "配音…", "", 0.05);
          const seg = await voiceFor(j);
          status(j.key, "画视频…", "", 0.15);
          await renderVideo(j, seg, firstKey && firstKey.key === j.key, (p, eta) => status(j.key, `画视频 ${Math.round(p * 100)}%${eta ? " · " + eta : ""}`, "", 0.15 + p * 0.85));
          status(j.key, `好了 · ${(seg.ms / 1000).toFixed(1)} 秒${seg.who ? " · " + seg.who : ""}${seg.note ? "（" + seg.note + "）" : ""}`, "ok", 1);
        } catch (e) { failed++; status(j.key, msg(e), "err"); }
      }
      if (failed) throw new Error(`有 ${failed} 段没做好（看红字），改好再点一次；做好的不会重做`);
      const items = [];
      for (const [no, p] of [...plan.entries()].sort((a, b) => a[0] - b[0])) {
        if (!p.on) continue;
        items.push({ no, side: p.side || null, still: p.mode === "still" ? "n" + no : null, narration: p.mode !== "still" && p.narration.trim() ? "n" + no : null, qa: p.qa.filter((q) => q.q.trim() && q.a.trim()).map((q) => ({ q: q.q.trim(), a: q.a.trim(), key: `q${no}-${q.id}` })) });
      }
      const r = await P("build", items);
      const d = $("#lvDone"); d.hidden = false;
      d.innerHTML = `<b>做好了</b><span class="muted small lv-path">${esc(r.file)}</span><div class="btns"><button class="btn small primary" id="lvOpenOut" title="用 PowerPoint / WPS 打开">打开做好的 PPT</button><button class="btn small" id="lvRevealOut">所在文件夹</button></div>`;
      $("#lvOpenOut").onclick = () => P("openFile", r.file); $("#lvRevealOut").onclick = () => P("reveal", r.file);
      const noAuto = (r.report || []).filter((x) => x.narration && !x.auto).map((x) => x.no);
      const cov = [...plan.entries()].filter(([, p]) => p.on && p.cover > 0.12).map(([n]) => n);
      if (cov.length) toast(`第 ${cov.join("、")} 页两边都有内容，形象会挡住一点：把「大小」调小一点，或者在 PPT 里挪一下`, true);
      toast(noAuto.length ? `第 ${noAuto.join("、")} 页动画太复杂：讲解视频要点一下才播放` : "做好了：放映时进到那一页，形象就开讲");
    } finally { busy = false; btn.disabled = false; if (stage && page === "lecvid") stage.setManual(false); if (whoDirty && page === "lecvid") loadWho(); }
  });

  // ---------- 进来 / 离开 ----------
  let page = "show", inited = false;
  window.addEventListener("lg-page", guard(async (e) => {
    page = e.detail;
    if (page !== "lecvid") { if (stage) stage.setManual(true); return; }
    if (stage) stage.setManual(false);
    introText();
    paintLast();
    paintPick();
    if (!inited) {
      inited = true;
      const S = await P("state");
      if (S && S.profile) layout = { side: S.profile.side || "auto", scale: S.profile.scale || 0.6 };
      paintJobs(); loadWho();
    } else checkWho();
  }));
  // 别的地方（PPT 卡片「做成讲课视频」、对话里）要用某一份 PPT 做讲课视频
  window.addEventListener("lg-lecture", guard(async (e) => {
    window.dispatchEvent(new CustomEvent("lg-go", { detail: "lecvid" }));
    const f = e.detail && e.detail.file;
    opened(f ? await P("openPptFile", f) : await P("openPpt"));
  }));
  $("#lvBack").onclick = () => window.dispatchEvent(new CustomEvent("lg-go", { detail: "plugins" }));
})();
