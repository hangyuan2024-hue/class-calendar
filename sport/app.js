// 捞捞体育教练 · 界面：选动作 → 摄像头（或录好的视频）→ 实时提示 → 小结
//   放进别的地方用：地址后面加 ?ex=squat&target=15（直接到这个动作）、&voice=0（不出声）。
//   练的过程通知外面：iframe 用 postMessage（{ source:"lao-sport", type:"rep"|"cue"|"result", … }，只有数字和文字，没有画面）；
//   安卓 WebView 注入 window.LaoSport（onEvent(json) 收通知、say(文字) 用系统语音念——很多 WebView 没有网页自带的语音）。
(function () {
  "use strict";
  const $ = (x) => document.getElementById(x), C = window.SportCore, F = window.SportFigure, EX = C.EXERCISES, IDS = Object.keys(EX);
  const Q = new URLSearchParams(location.search), native = window.LaoSport || null;
  const store = { get(k, d) { try { return JSON.parse(localStorage.getItem("lao-sport-" + k)) || d; } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem("lao-sport-" + k, JSON.stringify(v)); } catch (e) {} } };
  const calm = matchMedia("(prefers-reduced-motion:reduce)").matches, phone = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
  let cur = IDS.includes(Q.get("ex")) ? Q.get("ex") : store.get("last", "squat"), target = {}, voice = Q.get("voice") !== "0" && store.get("voice", 1) !== 2;
  if (!EX[cur]) cur = "squat";
  const DEF = { squat: 12, pushup: 10, plank: 30, situp: 15, lunge: 12, jack: 30, highknee: 40, bridge: 12, wallsit: 30, raise: 12 };
  for (const id of IDS) target[id] = store.get("t-" + id, DEF[id]);
  if (+Q.get("target") > 0) target[cur] = Math.min(600, Math.round(+Q.get("target")));
  const hold = (id) => EX[id].kind === "hold", unit = (id) => (hold(id) ? " 秒" : " 个");
  const emit = (type, d) => { const m = Object.assign({ source: "lao-sport", type }, d); if (parent !== window) parent.postMessage(m, "*"); try { if (native && native.onEvent) native.onEvent(JSON.stringify(m)); } catch (e) {} };

  // ---------- 说话 ----------
  let zh = null;
  const pickVoice = () => { try { const v = speechSynthesis.getVoices().filter((x) => /^zh|cmn/i.test(x.lang)); zh = v.find((x) => /zh[-_]CN/i.test(x.lang) && x.localService) || v.find((x) => /zh[-_]CN/i.test(x.lang)) || v[0] || null; } catch (e) {} };
  if (window.speechSynthesis) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
  function say(text) {
    if (!voice || !text) return;
    if (native && native.say) { try { native.say(text); return; } catch (e) {} }
    if (!window.speechSynthesis) return;
    const u = new SpeechSynthesisUtterance(text); u.lang = "zh-CN"; if (zh) u.voice = zh; u.rate = 1.15;
    speechSynthesis.cancel(); speechSynthesis.speak(u);          // 新的提示比没念完的旧提示重要
  }
  const hush = () => { try { speechSynthesis.cancel(); } catch (e) {} };

  // ---------- 选动作 ----------
  const fit = (c) => { const r = Math.min(2, devicePixelRatio || 1), w = Math.round(c.clientWidth * r), h = Math.round(c.clientHeight * r); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } const g = c.getContext("2d"); g.clearRect(0, 0, w, h); return [g, w, h]; };
  const still = (id) => { const k = F.MOVES[id].keys; return hold(id) || id === "highknee" ? 0 : k[0][1] + k[1][0] + 1; };     // 动作到位的那一刻
  function list() {
    $("list").replaceChildren(...IDS.map((id) => { const b = document.createElement("button"); b.className = "mv"; b.dataset.id = id; b.setAttribute("role", "radio"); const c = document.createElement("canvas"), n = document.createElement("span"), s = document.createElement("small"); n.textContent = EX[id].name; s.textContent = EX[id].secs; b.append(c, n, s); b.onclick = () => choose(id); return b; }));
    $("list").onkeydown = (e) => { const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return; e.preventDefault(); choose(IDS[(IDS.indexOf(cur) + d + IDS.length) % IDS.length]); document.querySelector(".mv[aria-checked=true]").focus(); };
  }
  function thumbs() { document.querySelectorAll(".mv").forEach((b) => { const [g, w, h] = fit(b.firstChild); if (w) F.draw(g, b.dataset.id, still(b.dataset.id), w * 0.08, h * 0.04, w * 0.84, h * 0.92, "#16181b", "#c9cdd2"); }); }
  function choose(id) {
    cur = id; store.set("last", id); const x = EX[id];
    document.querySelectorAll(".mv").forEach((b) => { const on = b.dataset.id === id; b.setAttribute("aria-checked", on); b.tabIndex = on ? 0 : -1; if (on && innerWidth <= 820) b.parentNode.scrollTo({ left: b.offsetLeft - (b.parentNode.clientWidth - b.clientWidth) / 2, behavior: calm ? "auto" : "smooth" }); });
    $("dName").textContent = x.name; $("dWhat").textContent = "练：" + x.secs; $("dHow").textContent = "怎么站：" + x.how;
    $("dPts").replaceChildren(...x.points.map((t) => { const li = document.createElement("li"); li.textContent = t; return li; }));
    const l = store.get("r-" + id, null); $("dLast").textContent = l ? (hold(id) ? `上次：标准撑了 ${l.hold} 秒` : `上次：${l.reps} 个，其中 ${l.good} 个标准`) : "";
    tv(0);
  }
  function tv(d) { const s = hold(cur) ? 10 : EX[cur].fast ? 10 : 1; target[cur] = Math.max(s, Math.min(hold(cur) ? 600 : 200, target[cur] + d * s)); store.set("t-" + cur, target[cur]); $("tVal").textContent = target[cur] + unit(cur); }
  $("tDown").onclick = () => tv(-1); $("tUp").onclick = () => tv(1);
  const page = (id) => { for (const k of ["pick", "stage", "done"]) $(k).hidden = k !== id; scrollTo(0, 0); if (id === "pick") { choose(cur); requestAnimationFrame(thumbs); } };
  addEventListener("resize", () => { if (!$("pick").hidden) thumbs(); });
  (function anim(t) { if (!document.hidden) { if (!$("pick").hidden) { const [g, w, h] = fit($("demo")); if (w) F.draw(g, cur, calm ? still(cur) : t, w * 0.06, h * 0.05, w * 0.88, h * 0.9, "#16181b", "#b9bec4"); } else if (!$("stage").hidden && !$("ghost").hidden) { const [g, w, h] = fit($("ghost")); if (w) F.draw(g, cur, calm ? still(cur) : t, w * 0.08, h * 0.06, w * 0.84, h * 0.88, "#fff", "#7d848b"); } } requestAnimationFrame(anim); })(0);

  // ---------- 认身体关键点 ----------
  const BASE = "vendor/pose/"; let pose = null, poseP = null, level = Q.get("q") ? +Q.get("q") : phone ? 0 : 1, got = null;
  function progress(p) { $("loadB").style.width = Math.round(p * 100) + "%"; }
  async function prefetch() {                                  // 网页版第一次要下十几兆：先自己下一遍好显示进度，后面组件从浏览器缓存里拿
    if (!/^http/.test(location.protocol)) return;
    const fs = ["pose_solution_simd_wasm_bin.wasm", "pose_solution_packed_assets.data", level ? "pose_landmark_full.tflite" : "pose_landmark_lite.tflite"], all = [6104372, 2962288, level ? 6440512 : 2819824], sum = all.reduce((a, b) => a + b), have = [0, 0, 0];
    await Promise.all(fs.map(async (f, i) => { const r = await fetch(BASE + f); if (!r.ok) throw new Error("下载识别组件失败，检查网络后再试"); const rd = r.body.getReader(); for (;;) { const { done, value } = await rd.read(); if (done) break; have[i] += value.length; progress(Math.min(0.95, have.reduce((a, b) => a + b) / sum * 0.95)); } }));
  }
  function loadPose() {
    return (poseP = poseP || (async () => {
      $("loadT").textContent = /^http/.test(location.protocol) ? `正在准备识别组件（第一次约 ${level ? 16 : 12} MB）` : "正在准备识别组件…";
      await prefetch();
      if (!window.Pose) throw new Error("识别组件没装好");
      pose = new window.Pose({ locateFile: (f) => BASE + f });
      pose.setOptions({ modelComplexity: level, smoothLandmarks: true, enableSegmentation: false, minDetectionConfidence: 0.5, minTrackingConfidence: 0.5 });
      pose.onResults((r) => { got = r.poseLandmarks || null; });
      await pose.initialize(); progress(1);
    })().catch((e) => { poseP = null; pose = null; throw e; }));
  }

  // ---------- 练 ----------
  let run = 0, stream = null, sess = null, facing = "user", wake = null, fileUrl = "", cueT = 0, ending = false;
  const vid = $("vid");
  const camErr = (e) => e.name === "NotAllowedError" ? "摄像头没有允许。在地址栏旁边（或系统设置的隐私 → 摄像头）允许后再点一次。" : e.name === "NotFoundError" ? "没找到摄像头。插上摄像头，或者点「用视频检查动作」。" : e.name === "NotReadableError" ? "摄像头正被别的软件占用，关掉它再试。" : "打不开：" + (e.message || e);
  async function openCam() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error(/MicroMessenger/i.test(navigator.userAgent) ? "微信里打不开摄像头。点右上角「…」，选「在浏览器打开」" : "这个浏览器不能用摄像头，换最新的 Chrome、Edge 或 Safari（要 https 网址）");
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: facing, width: { ideal: 960 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } });
    const me = stream, tr = me.getVideoTracks()[0]; tr.onended = () => { if (stream === me && sess) { finish(); } };
    const real = tr.getSettings().facingMode; $("stage").classList.toggle("mir", (real || facing) !== "environment");
    vid.srcObject = stream; await vid.play();
    navigator.mediaDevices.enumerateDevices().then((d) => { $("flip").hidden = !(phone && d.filter((x) => x.kind === "videoinput").length > 1); }).catch(() => {});
  }
  function closeCam() { run++; if (stream) stream.getTracks().forEach((t) => t.stop()); stream = null; vid.pause(); vid.srcObject = null; vid.removeAttribute("src"); vid.load(); if (fileUrl) URL.revokeObjectURL(fileUrl); fileUrl = ""; if (wake) { wake.release().catch(() => {}); wake = null; } }
  const keepOn = async () => { try { wake = await navigator.wakeLock.request("screen"); } catch (e) {} };
  document.addEventListener("visibilitychange", () => { if (!document.hidden && sess && !wake) keepOn(); else if (document.hidden) wake = null; });

  async function begin(file) {
    $("pickErr").textContent = ""; hush(); if (voice && window.speechSynthesis && !native) speechSynthesis.speak(new SpeechSynthesisUtterance(" "));   // 手机要在点的这一下先开一次口
    closeCam(); const me = ++run; ending = false; page("stage"); $("load").hidden = false; progress(0); $("cue").textContent = ""; $("num").hidden = $("depth").hidden = true; $("ghost").hidden = true; $("sName").textContent = EX[cur].name; $("flip").hidden = true; paintVoice();
    try {
      const cam = file ? null : openCam(); if (cam) cam.catch(() => {});
      await Promise.all([cam, loadPose()]); if (me !== run) return;
      if (file) { $("stage").classList.remove("mir"); fileUrl = URL.createObjectURL(file); vid.src = fileUrl; await new Promise((y, n) => { vid.onloadeddata = y; vid.onerror = () => n(new Error("这个视频打不开，换成 MP4 再试")); }); }
      pose.reset(); got = null; $("loadT").textContent = "马上好…";
      sess = C.create(cur, { target: file ? 0 : target[cur] });
      if (file) { await pose.send({ image: vid }); await vid.play(); }      // 第一帧最慢，先热身
      $("load").hidden = true; $("num").hidden = false; $("depth").hidden = hold(cur); $("ghost").hidden = !!file; paintNum({ reps: 0, good: 0, holdMs: 0 });
      keepOn(); loop(me, !!file);
    } catch (e) { if (me !== run) return; closeCam(); sess = null; page("pick"); $("pickErr").textContent = e instanceof DOMException ? camErr(e) : String(e.message || e); emit("error", { message: $("pickErr").textContent }); }
  }
  async function loop(me, file) {
    const ms = []; let lastT = -1, slow = false;
    while (me === run && sess) {
      if (file && vid.ended) { finish(); return; }
      if (document.hidden && !file) { await new Promise((r) => setTimeout(r, 300)); continue; }
      if (vid.readyState >= 2 && vid.currentTime !== lastT) {
        lastT = vid.currentTime; const a = performance.now(), t = file ? vid.currentTime * 1000 + 1000 : a;
        try { await pose.send({ image: vid }); } catch (e) { got = null; }
        if (me !== run || !sess) return;
        const w = vid.videoWidth, h = vid.videoHeight, r = sess.push({ t, w, h, pts: C.fromMediaPipe(got, w, h) });
        paint(r, w, h);
        if (r.state === "done") { ending = true; setTimeout(() => { if (me === run) finish(); }, 1600); return; }
        ms.push(performance.now() - a);
        if (ms.length === 40 && !slow) { slow = true; const m = ms.slice(10).sort((x, y) => x - y)[15]; if (m > 95 && level) { level = 0; pose.setOptions({ modelComplexity: 0 }); } }   // 电脑跟不上：换轻一点的模型，提示更及时
      }
      await new Promise((r) => (vid.requestVideoFrameCallback && !vid.paused ? (vid.requestVideoFrameCallback(r), setTimeout(r, 120)) : setTimeout(r, 30)));
    }
  }
  function paintNum(r) { if (hold(cur)) { $("nBig").textContent = Math.floor(r.holdMs / 1000); $("nSub").textContent = fileUrl ? "秒" : `/ ${target[cur]} 秒`; } else { $("nBig").textContent = r.reps; $("nSub").textContent = (fileUrl ? "" : `/ ${target[cur]} · `) + `标准 ${r.good}`; } }
  function paint(r, w, h) {
    const c = $("cv"); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } const g = c.getContext("2d"); g.clearRect(0, 0, w, h);
    const act = r.state === "active" || r.state === "done"; $("ghost").hidden = act || !!fileUrl; $("depth").hidden = hold(cur) || !act;
    if (r.pts) {
      const bad = new Set(r.bad), lw = Math.max(4, h / 130), p = r.pts, see = (n) => p[n].v > 0.4; g.lineCap = "round";
      for (const pass of [0, 1]) for (const [a, b] of C.BONES) { if (!see(a) || !see(b)) continue; const hot = bad.has(a) && bad.has(b); if (hot !== !!pass) continue; g.strokeStyle = hot ? "#ff4d4d" : act ? "rgba(255,255,255,.9)" : "rgba(255,255,255,.5)"; g.lineWidth = hot ? lw * 2 : lw; g.beginPath(); g.moveTo(p[a].x, p[a].y); g.lineTo(p[b].x, p[b].y); g.stroke(); }
      for (const n of bad) if (p[n] && see(n)) { g.fillStyle = "#ff4d4d"; g.beginPath(); g.arc(p[n].x, p[n].y, lw * 1.9, 0, 7); g.fill(); }
    }
    const d = $("depth"); d.firstElementChild.style.height = Math.min(100, r.m / (EX[cur].full || 1) * 100) + "%"; d.classList.toggle("full", r.m >= (EX[cur].full || 1));
    paintNum(r);
    const now = performance.now(), q = $("cue"), bad = r.sev >= 2 || (r.event === "rep" && r.ok === false);
    if (r.text) { if (q.textContent !== r.text) q.textContent = r.text; q.className = bad ? "bad" : ""; cueT = now + (act ? 1000 : 200); }
    else if (r.fixed || r.event === "fixed") { q.textContent = "对，就是这样"; q.className = "ok"; cueT = now + 1200; }
    else if (now > cueT) q.textContent = "";
    if (r.say) { say(r.say); emit("say", { text: r.say }); }
    if (r.event === "rep") emit("rep", { ex: cur, reps: r.reps, good: r.good, ok: r.ok, faults: r.repFaults });
  }
  function finish() {
    if (!sess) return; const r = sess.finish(), file = !!fileUrl; sess = null; closeCam(); if (!ending) hush();
    const none = r.kind === "hold" ? !r.total : !r.reps;
    if (none) { page("pick"); $("pickErr").textContent = file ? `视频里没认出完整的${r.name}：要全身入镜，按「怎么站」的角度拍。` : ""; emit("result", { result: r }); return; }
    if (!file) store.set("r-" + r.ex, { reps: r.reps, good: r.good, hold: r.hold, at: Date.now() });
    page("done");
    $("rTitle").textContent = r.kind === "hold" ? `${r.name}，标准撑了 ${r.hold} 秒` : `${r.name} ${r.reps} 个，${r.good === r.reps ? "个个标准" : r.good + " 个标准"}`;
    $("rLine").textContent = r.kind === "hold" ? `一共 ${r.total} 秒，最长一口气标准 ${r.best} 秒。姿势不对的时间没算进去。` : `用了 ${r.secs} 秒。`;
    $("rDots").replaceChildren(...(r.list || []).slice(0, 120).map((x) => { const i = document.createElement("i"); if (!x.ok) i.className = "x"; return i; }));
    $("rFix").replaceChildren(...(r.faults.length ? r.faults.slice(0, 4).map((x) => { const d = document.createElement("div"), b = document.createElement("b"), s = document.createElement("span"), p = document.createElement("p"); d.className = "fix"; b.textContent = x.name; s.textContent = r.kind === "hold" ? `${Math.max(1, x.secs)} 秒` : `${x.n} 次`; p.textContent = x.tip; d.append(s, b, p); return d; }) : [Object.assign(document.createElement("p"), { textContent: "这一组没发现不规范的地方。" })]));
    $("again").textContent = file ? "打开摄像头练" : "再来一组";
    emit("result", { result: r });
  }
  const paintVoice = () => { $("voice").textContent = voice ? "声音开" : "声音关"; $("voice").setAttribute("aria-pressed", voice); };
  $("start").onclick = () => begin(); $("fromFile").onclick = () => $("file").click(); $("file").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) begin(f); };
  $("end").onclick = () => { if (sess) finish(); else { closeCam(); page("pick"); } };
  $("voice").onclick = () => { voice = !voice; store.set("voice", voice ? 1 : 2); if (!voice) hush(); paintVoice(); };
  $("flip").onclick = async () => { facing = facing === "user" ? "environment" : "user"; try { await openCam(); } catch (e) { facing = facing === "user" ? "environment" : "user"; openCam().catch(() => {}); } };
  $("again").onclick = () => begin(); $("other").onclick = () => page("pick");
  addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("stage").hidden) $("end").click(); });
  addEventListener("pagehide", closeCam);
  addEventListener("message", (e) => { if (e.source === parent && e.data && e.data.type === "sport-stop") { sess = null; hush(); closeCam(); page("pick"); } });
  list(); page("pick");
})();
