// 「上课」（捞捞PPT助手）：老师上课用的工具。现在：讲课视频；画笔投屏、扫码弹幕、上课听写、思维导图一个个接上
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);
  if (!$("#p-class")) return;
  const go = (p) => window.dispatchEvent(new CustomEvent("lg-go", { detail: p }));
  $("#clGrid").addEventListener("click", (e) => { const t = e.target.closest("[data-go]"); if (t) go(t.dataset.go); });
  // 插件页的「讲课视频」卡片、捞小智做好的 PPT 卡片上的「做成讲课视频」
  const lc = $("#lvCardGo"); if (lc) lc.onclick = () => go("lecvid");
  const mc = $("#mdCardGo"); if (mc) mc.onclick = () => go("mindmap");
  const pl = $("#shPptLec");
  if (pl) pl.onclick = async () => {
    let l = null; try { l = await window.lg.call("showLastPpt"); } catch (e) {}
    window.dispatchEvent(new CustomEvent("lg-lecture", { detail: l ? { file: l.file } : {} }));
  };
})();

// ---------- 画笔和投屏 ----------
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);
  if (!$("#clLive") || !window.lg) return;
  const C = (m, ...a) => window.lg.call("cls", m, ...a);
  const msg = (e) => String((e && e.message) || e).replace(/^Error invoking remote method 'call': (Error: )?/, "");
  function toast(t) { const el = document.createElement("div"); el.className = "toast bad"; el.textContent = t; document.body.appendChild(el); setTimeout(() => el.remove(), 5000); }
  let st = null, pick = null;
  const NAMES = { mouse: "鼠标", trail: "轨迹笔", highlight: "荧光笔", pen: "画笔", eraser: "橡皮" };
  function paint(s) {
    st = s || st; if (!st) return;
    const ds = st.displays || [], proj = st.on ? st.proj : (pick != null ? pick : (ds.find((d) => !d.primary) || {}).id);
    const box = $("#clScreens"), maxW = Math.max(...ds.map((d) => d.w), 1);
    box.innerHTML = ds.length <= 1
      ? `<div class="muted small">只有一块屏（投影是「复制」模式，跟电脑上一模一样）：工具栏贴在屏幕右边，不用时缩成一小条，鼠标碰到再展开。想让工具只在老师电脑上：Win+P 选「扩展」。</div>`
      : ds.map((d) => { const w = Math.round(64 + 90 * d.w / maxW), h = Math.round(w * d.h / d.w); const isP = !d.primary && d.id === proj;
        return `<button class="cl-scr${isP ? " proj" : ""}${d.primary ? " teacher" : ""}" data-id="${d.id}" role="radio" aria-checked="${isP}" style="width:${w}px;height:${h}px" ${d.primary || st.on ? "disabled" : ""}><b>${d.primary ? "老师屏" : isP ? "投影" : "屏幕"}</b><small>${d.w}×${d.h}</small></button>`; }).join("");
    $("#clGo").textContent = st.on ? "下课" : "开始上课";
    $("#clGo").classList.toggle("primary", !st.on);
    $("#clTools").hidden = !st.on;
    $("#clTidy").disabled = st.on || ds.length <= 1;
    for (const b of document.querySelectorAll("#clTools [data-tool]")) b.classList.toggle("on", b.dataset.tool === st.tool);
    $("#clScr").textContent = st.on ? `上课中 · 现在是${NAMES[st.tool] || ""}${st.single ? " · 只有一块屏，工具栏不用时缩在右边" : " · 工具栏在老师屏右边"}` : "盖在 PowerPoint / WPS 放映上面：荧光笔、画笔、显示鼠标轨迹的笔；工具栏在老师屏上";
  }
  $("#clScreens").addEventListener("click", (e) => { const b = e.target.closest(".cl-scr"); if (!b || b.disabled) return; pick = +b.dataset.id; paint(); });
  $("#clGo").onclick = async () => {
    try { paint(st && st.on ? await C("stop") : await C("start", { proj: pick, tidy: $("#clTidy").checked })); } catch (e) { toast(msg(e)); }
  };
  $("#clTools").addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    try { paint(b.dataset.tool ? await C("tool", b.dataset.tool) : await C(b.dataset.act)); } catch (err) { toast(msg(err)); }
  });
  window.lg.on("class", paint);
  window.addEventListener("lg-page", async (e) => { if (e.detail === "class") try { paint(await C("state")); } catch (err) {} });
})();

// ---------- 扫码弹幕 ----------
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);
  if (!$("#dmCard") || !window.lg) return;
  const C = (m, ...a) => window.lg.call("cls", m, ...a);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const msg = (e) => String((e && e.message) || e).replace(/^Error invoking remote method 'call': (Error: )?/, "");
  function toast(t) { const el = document.createElement("div"); el.className = "toast bad"; el.textContent = t; document.body.appendChild(el); setTimeout(() => el.remove(), 6000); }
  const run = (f) => async (...a) => { try { const s = await f(...a); if (s) paint(s); } catch (e) { toast(msg(e)); } };
  const STATE = { shown: "上屏了", held: "等你看", filtered: "有不合适的词，挡了", blocked: "拉黑的人", dropped: "挡掉了" };
  let lastUrl = "", busy = false;
  function paint(s) {
    const d = s && s.dm; if (!d) return;
    $("#dmGo").textContent = d.on ? "结束弹幕" : busy ? "正在开…" : "开始弹幕";
    $("#dmGo").classList.toggle("primary", !d.on);
    $("#dmBody").hidden = !d.on;
    if (!d.on) { $("#dmSt").textContent = "学生扫码打开网页发弹幕，飘在投影上；老师能暂停、先审后发、挡掉"; lastUrl = ""; return; }
    if (d.url !== lastUrl) { lastUrl = d.url; try { $("#dmQr").innerHTML = window.LaoQR.svg(d.url, { margin: 2, label: "扫码发弹幕" }); } catch (e) { $("#dmQr").textContent = ""; } $("#dmUrl").textContent = d.url; }
    $("#dmVia").textContent = d.mode === "relay" ? "经捞捞服务器：学生用流量、连别的 Wi‑Fi 都能发" : "局域网直连：学生要连这台电脑同一个 Wi‑Fi（不经过外面）";
    const other = d.mode === "relay" ? (d.can.lan ? "lan" : null) : d.can.relay ? "relay" : null;
    $("#dmSwap").hidden = !other; $("#dmSwap").dataset.mode = other || "";
    $("#dmSwap").textContent = other === "lan" ? "学生都连这个 Wi‑Fi？换成局域网直连" : "有人连不上？换成经服务器";
    $("#dmQrShow").textContent = d.qr ? "收起投影上的二维码" : "二维码投到投影上";
    $("#dmPause").textContent = d.open ? "暂停弹幕" : "继续弹幕";
    $("#dmReview").checked = !!d.review;
    if (document.activeElement !== $("#dmWords")) $("#dmWords").value = (d.words || []).join(" ");
    $("#dmSt").textContent = `${d.open ? "弹幕开着" : "暂停了（学生发不了）"} · 教室号 ${String(d.room || "").toUpperCase()}${d.held ? ` · ${d.held} 条等你看` : ""}`;
    $("#dmList").innerHTML = d.list.length ? d.list.map((m) => `<div class="dm-it ${m.state}" data-id="${m.id}"><span class="tx">${m.nick ? `<small>${esc(m.nick)}</small>` : ""}${esc(m.text)}</span><span class="s">${STATE[m.state] || ""}</span><span class="acts">${m.state !== "shown" && m.state !== "blocked" ? '<button class="btn small" data-a="pass">上屏</button>' : ""}${m.state === "held" ? '<button class="btn small ghost" data-a="drop">挡掉</button>' : ""}${m.state !== "blocked" ? '<button class="btn small ghost" data-a="block" title="这个人以后发的都不上屏">拉黑</button>' : ""}</span></div>`).join("") : '<div class="muted small">还没有人发。把二维码投到投影上，学生用手机（微信、浏览器都行）扫一下。</div>';
  }
  $("#dmGo").onclick = run(async () => {
    const st = await C("state");
    if (st.dm && st.dm.on) return C("dmStop");
    busy = true; paint(st);
    try { return await C("dmStart", {}); } finally { busy = false; }
  });
  $("#dmSwap").onclick = run(() => C("dmSet", { mode: $("#dmSwap").dataset.mode }));
  $("#dmQrShow").onclick = run(async () => { const st = await C("state"); return C("dmSet", { qr: !st.dm.qr }); });
  $("#dmPause").onclick = run(async () => { const st = await C("state"); return C("dmSet", { open: !st.dm.open }); });
  $("#dmClear").onclick = run(() => C("dmSet", { clear: true }));
  $("#dmReview").onchange = run(() => C("dmSet", { review: $("#dmReview").checked }));
  $("#dmWords").onchange = run(() => C("dmSet", { words: $("#dmWords").value }));
  $("#dmList").addEventListener("click", run(async (e) => { const b = e.target.closest("button[data-a]"); if (!b) return null; return C("dmAct", +b.closest(".dm-it").dataset.id, b.dataset.a); }));
  window.lg.on("class", paint);
  window.addEventListener("lg-page", async (e) => { if (e.detail === "class") try { paint(await C("state")); } catch (err) {} });
})();

// ---------- 上课听写：麦克风一直听着，老师说完一句（停顿一下）就送去变文字 ----------
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);
  if (!$("#dtCard") || !window.lg) return;
  const C = (m, ...a) => window.lg.call("cls", m, ...a);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const msg = (e) => String((e && e.message) || e).replace(/^Error invoking remote method 'call': (Error: )?/, "");
  function toast(t, good) { const el = document.createElement("div"); el.className = "toast" + (good ? "" : " bad"); el.textContent = t; document.body.appendChild(el); setTimeout(() => el.remove(), 6000); }
  const FRAME = 2048, END_MS = 700, MAX_MS = 12000, MIN_MS = 350;
  const mic = { on: false, buf: null, pre: [], voiced: 0, quiet: 0, speech: 0, floor: 0.004, lvl: 0, q: [], working: false, rate: 48000 };
  const frameMs = () => (FRAME / mic.rate) * 1000;
  let last = null, status = "";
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
  function onAudio(ev) {
    if (!mic.on) return;
    const x = ev.inputBuffer.getChannelData(0);
    let e = 0; for (let i = 0; i < x.length; i++) e += x[i] * x[i];
    const rms = Math.sqrt(e / x.length);
    mic.lvl = mic.lvl * 0.6 + rms * 0.4;
    const bar = $("#dtLvl"); if (bar) bar.style.width = Math.min(100, Math.round(Math.sqrt(mic.lvl) * 260)) + "%";
    const f = new Float32Array(x);
    if (!mic.buf) {
      mic.pre.push(f); if (mic.pre.length > Math.ceil(300 / frameMs())) mic.pre.shift();
      if (rms > Math.max(mic.floor * 3.5, 0.012)) mic.voiced++; else { mic.voiced = 0; mic.floor = Math.min(0.05, mic.floor * 0.97 + rms * 0.03); }
      if (mic.voiced >= Math.ceil(120 / frameMs())) { mic.buf = mic.pre.slice(); mic.pre = []; mic.quiet = 0; mic.speech = mic.voiced; mic.voiced = 0; }
      return;
    }
    mic.buf.push(f);
    if (rms > Math.max(mic.floor * 2.5, 0.008)) { mic.quiet = 0; mic.speech++; } else mic.quiet++;
    if (mic.quiet * frameMs() >= END_MS || mic.buf.length * frameMs() >= MAX_MS) cut();
  }
  function cut() {
    const frames = mic.buf; mic.buf = null;
    if (mic.speech * frameMs() < MIN_MS) return;   // 咳嗽、碰了一下桌子
    const n = frames.reduce((a, b) => a + b.length, 0), all = new Float32Array(n);
    let k = 0; for (const b of frames) { all.set(b, k); k += b.length; }
    mic.q.push(toWav(all, mic.rate));
    if (mic.q.length > 6) mic.q.splice(0, mic.q.length - 6);   // 识别跟不上（第一次加载模型）：只留最近的几句
    work();
  }
  // 一句一句按顺序变文字
  async function work() {
    if (mic.working) return;
    mic.working = true;
    try {
      while (mic.on && mic.q.length) {
        const wav = mic.q.shift();
        setStatus("正在变文字…");
        let text = "";
        try { text = ((await window.lg.call("showHear", wav)) || {}).text || ""; }
        catch (e) {
          const m = msg(e);
          if (/声音组件/.test(m)) { toast("上课听写要用声音组件（里面带听写）：到插件「声音」里点「装上声音组件」"); await stop(); return; }
          toast("这一句没听清：" + m);
        }
        text = text.trim();
        if (mic.on && text.replace(/[\s，。！？、,.!?嗯啊呃哦]/g, "").length >= 1) paint(await C("dictAdd", text));
      }
    } finally { mic.working = false; if (mic.on) setStatus(""); }
  }
  async function start() {
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }); }
    catch (e) { return toast("用不了麦克风：" + (e.name === "NotAllowedError" ? "没有允许用麦克风" : e.name === "NotFoundError" ? "这台电脑没有麦克风（插上麦克风或者用耳麦）" : msg(e))); }
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    Object.assign(mic, { on: true, stream, ctx, rate: ctx.sampleRate, buf: null, pre: [], voiced: 0, quiet: 0, floor: 0.004, lvl: 0, q: [] });
    mic.src = ctx.createMediaStreamSource(stream);
    mic.node = ctx.createScriptProcessor(FRAME, 1, 1);
    mic.node.onaudioprocess = onAudio;
    mic.src.connect(mic.node); mic.node.connect(ctx.destination);   // 不接到输出 Chromium 不跑它（输出是静音的）
    try {
      const st = await C("dictStart", { captions: $("#dtCap").checked });
      paint(st);
      if (st.dict && st.dict.warn) toast("听写照样能用，但学生手机上看不到：" + st.dict.warn);
    } catch (e) { toast(msg(e)); await stop(); }
  }
  async function stop() {
    if (mic.on) {
      mic.on = false; mic.buf = null; mic.q = [];
      try { mic.node.disconnect(); mic.src.disconnect(); } catch (e) {}
      try { mic.stream.getTracks().forEach((t) => t.stop()); } catch (e) {}
      try { await mic.ctx.close(); } catch (e) {}
    }
    try { paint(await C("dictStop")); } catch (e) {}
  }
  function setStatus(t) { status = t; paint(); }
  function paint(s) {
    if (s) last = s; s = last; if (!s) return;
    const d = s.dm && s.dm.dict, on = s.dict && s.dict.on && mic.on;
    if (s.dict && s.dict.on && !mic.on && !mic.starting) C("dictStop").catch(() => {});   // 界面刷新过（麦克风没在听）：后台也停
    $("#dtGo").textContent = on ? "停止听写" : "开始听写"; $("#dtGo").classList.toggle("primary", !on);
    $("#dtBody").hidden = !(on || (d && d.count));
    $("#dtCap").checked = !!(s.dict && s.dict.captions);
    const share = s.dm && s.dm.on ? `学生扫上面「扫码弹幕」的二维码，在「听写」里看文字、画重点` : "学生要看的话，在上面点「开始弹幕」出二维码";
    $("#dtSt").textContent = on ? `在听 · ${d ? d.count : 0} 句${status ? " · " + status : ""} · ${share}` : d && d.count ? `停了 · 记下了 ${d.count} 句` : "打开后把老师讲的话实时变成文字；学生扫上面弹幕的同一个二维码，在手机上看文字、画重点";
    if (!d) return;
    const hotN = new Set(d.hot.map((x) => x.n));
    const box = $("#dtText"), follow = box.scrollTop + box.clientHeight >= box.scrollHeight - 30;
    box.innerHTML = d.lines.length ? d.lines.map((l) => `<p class="${hotN.has(l.n) ? "hot" : ""}">${esc(l.text)}</p>`).join("") + (on && status ? `<p class="dt-now">${esc(status)}</p>` : "") : `<p class="muted small">${on ? "说吧，说完一句停一下，文字就出来了" : ""}</p>`;
    if (follow) box.scrollTop = box.scrollHeight;
    $("#dtHot").innerHTML = d.hot.length ? `<ol>${d.hot.map((x) => `<li>${esc(x.text)}<em>${x.count} 人</em></li>`).join("")}</ol>` : '<span class="muted">还没有学生画</span>';
  }
  $("#dtGo").onclick = async () => {
    if (mic.on) return stop();
    mic.starting = true; try { await start(); } finally { mic.starting = false; }
  };
  $("#dtCap").onchange = async () => { try { paint(await C("dictSet", { captions: $("#dtCap").checked })); } catch (e) { toast(msg(e)); } };
  $("#dtSave").onclick = async () => { try { const r = await C("dictSave"); toast("存好了：" + r.file, true); } catch (e) { toast(msg(e)); } };
  $("#dtClear").onclick = async () => { if (!confirmClear()) return; try { paint(await C("dictClear")); } catch (e) { toast(msg(e)); } };
  let clearArm = 0;
  function confirmClear() { if (Date.now() - clearArm < 3000) { clearArm = 0; $("#dtClear").textContent = "清空"; return true; } clearArm = Date.now(); $("#dtClear").textContent = "再点一下清空"; setTimeout(() => { $("#dtClear").textContent = "清空"; }, 3000); return false; }
  window.lg.on("class", paint);
  window.addEventListener("lg-page", async (e) => { if (e.detail === "class") try { paint(await C("state")); } catch (err) {} });
  window.__dict = { mic, cut, onAudio };   // 测试用
  // 思维导图页「跟着听写实时画」：听写没开就帮老师开
  window.LaoDict = { on: () => mic.on, start: async () => { if (mic.on) return; mic.starting = true; try { await start(); } finally { mic.starting = false; } } };
})();
