// 实时模式的界面：⚡ 按钮 / Ctrl+Alt+空格 开关；第一次问同意；麦克风 → 16k 单声道小段 → 主进程（本机流式听写）
//   声音只送到本机的听写小进程，不录、不存、不上传
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);
  if (!$("#shRt")) return;
  const call = (m, ...a) => window.lg.call(m, ...a);
  const msgOf = (e) => String((e && e.message) || e).replace(/^Error invoking remote method '\w+': (Error: )?/, "");
  const toast = (t, err) => { const el = $("#toast"); if (!el) return; el.textContent = t; el.className = "toast" + (err ? " err" : ""); el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (el.hidden = true), err ? 6000 : 3500); };
  const mic = { on: false, stream: null, ctx: null, src: null, node: null };
  let starting = false;
  function paint(on) { $("#shRt").classList.toggle("on", !!on); $("#shRt").setAttribute("aria-pressed", on ? "true" : "false"); }
  async function micOn() {
    mic.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    // 直接按 16k 开：Chromium 自己把麦克风的声音换到 16k
    mic.ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
    mic.src = mic.ctx.createMediaStreamSource(mic.stream);
    mic.node = mic.ctx.createScriptProcessor(1024, 1, 1);   // 64 毫秒一段
    mic.node.onaudioprocess = (e) => { if (!mic.on) return; const x = e.inputBuffer.getChannelData(0); call("rtAudio", new Float32Array(x)).catch(() => {}); };
    mic.src.connect(mic.node); mic.node.connect(mic.ctx.destination);   // 不接到输出 Chromium 不跑它（输出是静音的）
    mic.on = true;
  }
  function micOff() {
    mic.on = false;
    try { mic.node.disconnect(); mic.src.disconnect(); } catch (e) {}
    try { mic.stream.getTracks().forEach((t) => t.stop()); } catch (e) {}
    try { mic.ctx.close(); } catch (e) {}
    mic.stream = mic.ctx = mic.src = mic.node = null;
  }
  async function start(consent) {
    if (starting || mic.on) return;
    const st = await call("rtState").catch(() => ({}));
    const student = !!($("#rtStudent") && $("#rtStudent").checked);
    if (!st.win && !student) return toast("实时模式现在只能在 Windows 电脑上用（要模拟按键）", true);
    if (!st.consent && !consent) { $("#rtOk").hidden = false; return; }
    starting = true; $("#rtOk").hidden = true;
    try {
      try { await micOn(); } catch (e) { throw new Error("用不了麦克风：" + (e.name === "NotAllowedError" ? "没有允许用麦克风" : e.name === "NotFoundError" ? "这台电脑没有麦克风" : msgOf(e))); }
      toast("实时模式准备中…（第一次要下载本机听写模型）");
      await call("rtStart", { consent: !!consent, mode: student ? "student" : "teacher" });
      paint(true); toast(student ? "学生模式开了：直接说哪道题不会，捞小智一步步引着想" : "实时模式开了：说「下一页」「暂停」「回桌面」，或者直接说要做什么");
    } catch (e) { micOff(); paint(false); toast(msgOf(e), true); }
    finally { starting = false; }
  }
  async function stop() { stopPcm(); micOff(); paint(false); try { await call("rtStop"); } catch (e) {} }
  $("#shRt").onclick = () => (mic.on ? stop() : start(false));
  $("#rtOkGo").onclick = () => start(true);
  // 学生模式：这台电脑记住选的是哪个（开着的时候改了，下次开才算）
  if ($("#rtStudent")) {
    try { $("#rtStudent").checked = localStorage.getItem("rtStudent") === "1"; } catch (e) {}
    $("#rtStudent").addEventListener("change", () => { try { localStorage.setItem("rtStudent", $("#rtStudent").checked ? "1" : "0"); } catch (e) {} if (mic.on) toast("关掉再开 ⚡ 就换过去了"); });
  }
  $("#rtOkNo").onclick = () => { $("#rtOk").hidden = true; };
  // 设置里的点名名单：打开设置页时读，改了就存
  if ($("#rtRoster")) {
    let t = 0;
    const load = () => call("rtRoster").then((v) => { if (document.activeElement !== $("#rtRoster")) $("#rtRoster").value = v || ""; }).catch(() => {});
    $("#rtRoster").addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => call("rtRoster", $("#rtRoster").value).catch(() => {}), 500); });
    window.addEventListener("lg-page", (e) => { if (e.detail === "xset") load(); });
    load();
  }
  // 设置里「本机看屏幕」
  if ($("#rtSight")) {
    const load = () => call("rtSight").then((v) => { $("#rtSight").checked = !!v; }).catch(() => {});
    $("#rtSight").addEventListener("change", () => call("rtSight", $("#rtSight").checked).then(() => toast("重开捞小智以后生效")).catch((e) => toast(msgOf(e), true)));
    window.addEventListener("lg-page", (e) => { if (e.detail === "xset") load(); });
    load();
  }
  // 设置里「视频直连」
  if ($("#rtLive")) {
    const load = () => call("rtLive").then((v) => { $("#rtLive").checked = !!v; }).catch(() => {});
    $("#rtLive").addEventListener("change", () => call("rtLive", $("#rtLive").checked).then(() => toast(mic.on ? "关掉再开 ⚡ 就换过去了" : "好了")).catch((e) => toast(msgOf(e), true)));
    window.addEventListener("lg-page", (e) => { if (e.detail === "xset") load(); });
    load();
  }
  // 设置里「哪些话算对我说的」
  if ($("#rtWake")) {
    const load = () => call("rtWake").then((v) => { $("#rtWake").value = v || "smart"; }).catch(() => {});
    $("#rtWake").addEventListener("change", () => call("rtWake", $("#rtWake").value).then(() => toast("好了")).catch((e) => toast(msgOf(e), true)));
    window.addEventListener("lg-page", (e) => { if (e.detail === "xset") load(); });
    load();
  }
  // 设置里「学会的事」：一件一行，后面一个 × 删掉
  if ($("#rtSkills")) {
    const draw = (list) => {
      const box = $("#rtSkills"); box.textContent = "";
      if (!list || !list.length) { box.textContent = "还没有"; return; }
      for (const it of list.slice(0, 50)) {
        const row = document.createElement("div"); row.className = "rt-skill";
        const t = document.createElement("span"); t.textContent = `「${it.say}」 ${it.steps} 步 · 用过 ${it.n} 次${it.taught ? " · 你教的" : ""}`;
        const x = document.createElement("button"); x.type = "button"; x.className = "btn small ghost"; x.textContent = "×"; x.title = "删掉这件（下次重新看着屏幕做）";
        x.onclick = () => call("rtForget", it.say).then(draw).catch((e) => toast(msgOf(e), true));
        row.append(t, x); box.append(row);
      }
    };
    const load = () => call("rtLearned").then(draw).catch(() => {});
    $("#rtSkillsClear").onclick = () => call("rtForget", "").then((l) => { draw(l); toast("学会的事全清掉了"); }).catch((e) => toast(msgOf(e), true));
    window.addEventListener("lg-page", (e) => { if (e.detail === "xset") load(); });
    load();
  }
  // 设置里的口令：改完离开输入框才存（写到一半的行不会被丢掉）；用语音教的也会出现在这里
  if ($("#rtCmds")) {
    const load = () => call("rtCmds").then((v) => { if (document.activeElement !== $("#rtCmds")) $("#rtCmds").value = v || ""; }).catch(() => {});
    $("#rtCmds").addEventListener("change", () => call("rtCmds", $("#rtCmds").value).then((v) => { $("#rtCmds").value = v || ""; toast("口令存好了"); }).catch((e) => toast(msgOf(e), true)));
    window.addEventListener("lg-page", (e) => { if (e.detail === "xset") load(); });
    load();
  }
  let sayQ = Promise.resolve();
  // 视频直连的声音：24k 单声道 16 位，一段一段接着放；老师一开口就全停
  const pl = { ctx: null, t: 0, srcs: [] };
  function playPcm(b64) {
    try {
      const b = atob(b64), n = b.length >> 1, f = new Float32Array(n);
      for (let i = 0; i < n; i++) { let v = b.charCodeAt(2 * i) | (b.charCodeAt(2 * i + 1) << 8); if (v >= 32768) v -= 65536; f[i] = v / 32768; }
      pl.ctx = pl.ctx || new AudioContext({ sampleRate: 24000 });
      const buf = pl.ctx.createBuffer(1, n, 24000); buf.copyToChannel(f, 0);
      const s = pl.ctx.createBufferSource(); s.buffer = buf; s.connect(pl.ctx.destination);
      const at = Math.max(pl.ctx.currentTime + 0.04, pl.t); s.start(at); pl.t = at + buf.duration;
      pl.srcs.push(s); s.onended = () => { pl.srcs = pl.srcs.filter((x) => x !== s); };
    } catch (e) {}
  }
  function stopPcm() { for (const s of pl.srcs) { try { s.stop(); } catch (e) {} } pl.srcs = []; pl.t = 0; }
  window.lg.on("show", (e) => {
    if (!e) return;
    if (e.type === "rt" && e.on === false) { micOff(); paint(false); if (e.why) toast("实时模式关了：" + e.why); }
    else if (e.type === "rt-prep" && e.text) toast(e.text + (e.pct != null && !e.done ? "" : ""));
    else if (e.type === "rt-toggle") (mic.on ? stop() : start(false));
    else if (e.type === "rt-pcm" && e.b64 && mic.on) playPcm(e.b64);
    else if (e.type === "rt-pcm-stop") stopPcm();
    // 大脑做完了：把结果念一句（和麦克风在同一个页面放，回声消除能把它从麦克风里去掉，不会自己听到自己）
    else if (e.type === "rt-say" && e.wav && mic.on) {
      try { const b = atob(e.wav), u8 = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u8[i] = b.charCodeAt(i); const url = URL.createObjectURL(new Blob([u8], { type: "audio/wav" }));
        // 一句一句排着念（第一句还没念完，结果那句就来了：不叠在一起）
        sayQ = sayQ.then(() => new Promise((res) => { const au = new Audio(url); const end = () => { URL.revokeObjectURL(url); res(); }; au.onended = end; au.onerror = end; au.play().catch(end); setTimeout(end, 30000); }));
      } catch (x) {}
    }
  });
})();
