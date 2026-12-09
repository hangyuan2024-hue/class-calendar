// 控制大屏：捞小智操作电脑的时候，盖在整个屏幕上的一页（科幻风的大屏）。AI 在它底下干活，你在上面看、看视频、听歌，互不影响
//   · 你看得见：CPU / 显卡 / 显存 / 内存的曲线和谁占了内存（本机的进程账本）、AI 现在在哪一段（看 → 想 → 做 → 等画面，每一下花了多久）、
//     世界引擎眼里的画面（在哪个软件、要点哪里的红圈、它的鼠标走过的路）、你自己的小窗（本机的视频 / 音乐、网页）
//   · AI 看不见它：Windows 10 2004（19041）以后设「截屏看不见」，世界引擎截到的是底下软件的干净画面；
//     鼠标点穿过去（点到底下的软件）、不抢焦点（键盘打到底下的软件）、不在任务栏和 Alt+Tab 里；
//     不是完全不透明（97%）：底下的软件不会以为自己被整个盖住了就不画了（有的软件被盖住就停画，世界引擎就看不到变化）
//   · 借鼠标：AI 在做的时候你一动鼠标键盘，它就停在原地（不是接手、不记你做了什么），大屏变成能点的——放首歌、开个视频；
//     要用别的软件（回个微信）点「收起」变成右下角一小块；用完点「还给它」，大屏回来、AI 接着做。连按两下 Esc 整个停下
//   · AI 做完：几秒后自己关掉、放掉内存；你在大屏里看着视频就不关，换成「做完了」，你自己点关
//   · 老 Windows（截屏会把大屏截进去）不开大屏，还是右下角的小窗
"use strict";
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");

const winBuild = () => { try { const m = String(os.release()).match(/^10\.0\.(\d+)/); return m ? +m[1] : 0; } catch (e) { return 0; } };

// 进程账本：一个进程叫什么（只给你看名字，命令行不出这台电脑、不进界面）
function labelOf(p, met) {
  if (met) {
    const t = String(met.type || "");
    if (t === "Browser") return "捞小智主程序";
    if (t === "GPU") return "界面的显卡进程";
    if (t === "Tab") return "界面（窗口）";
    if (t === "Utility") return /audio/i.test(met.serviceName || met.name || "") ? "界面的声音进程" : /network/i.test(met.serviceName || met.name || "") ? "界面的网络进程" : "界面的辅助进程";
    return "界面的" + (t || "其他") + "进程";
  }
  const n = String(p.name || "").toLowerCase(), c = String(p.cmd || "").toLowerCase();
  if (/llama-server/.test(n)) return /--port\s+18300\b|qwen3vl-2b/i.test(c) ? "看图引擎（Qwen3-VL-2B）" : /--device\s+none|-ngl\s+0\b/.test(c) ? "本地大模型（放在 CPU 上）" : "本地大模型";
  if (/python/.test(n)) {
    if (/comfyui/.test(c)) return "AI 画图引擎（ComfyUI）";
    if (/gpt-sovits|gpt_sovits|api_v2|gsv/.test(c)) return "真人感声音（GPT-SoVITS）";
    if (/funasr|sensevoice|paraformer|\basr\b|hear/.test(c)) return "听写";
    if (/kokoro/.test(c)) return "Kokoro 声音";
    if (/recipes|lg\.py|worker/.test(c)) return "捞捞算力的任务";
    return "Python";
  }
  if (/powershell|pwsh/.test(n)) return "电脑驱动（PowerShell）";
  if (/ffmpeg/.test(n)) return "视频处理（ffmpeg）";
  if (/conhost/.test(n)) return "命令行窗口";
  return String(p.name || "其他").replace(/\.exe$/i, "");
}
// 一个进程（ws：字节）+ Electron 自己报的 → 按名字合起来，大的在前
function ledger(kids, mets) {
  const byPid = new Map((mets || []).map((m) => [m.pid, m])), sum = new Map();
  const add = (label, bytes) => { const x = sum.get(label) || { label, mb: 0, n: 0 }; x.mb += bytes / 2 ** 20; x.n++; sum.set(label, x); };
  for (const m of mets || []) add(labelOf(null, m), ((m.memory && (m.memory.workingSetSize || 0)) || 0) * 1024);
  for (const p of kids || []) { if (byPid.has(p.pid)) continue; add(labelOf(p, null), +p.ws || 0); }
  return [...sum.values()].map((x) => ({ ...x, mb: Math.round(x.mb) })).filter((x) => x.mb > 0).sort((a, b) => b.mb - a.mb);
}
// 这台电脑上捞小智开出来的进程（一层层往下找）：Windows 上问一次系统（单独一个 PowerShell，不和驱动挤在一条队里），8 秒一次、只在大屏开着时问
const PS_KIDS = (root) => `$ErrorActionPreference='SilentlyContinue'
$all=Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,WorkingSetSize,CommandLine
$kids=@{}; foreach($p in $all){ $pp=[int]$p.ParentProcessId; if(-not $kids.ContainsKey($pp)){ $kids[$pp]=New-Object System.Collections.ArrayList }; [void]$kids[$pp].Add($p) }
$out=New-Object System.Collections.ArrayList; $q=New-Object System.Collections.Queue; $q.Enqueue(${root | 0}); $seen=@{}
while($q.Count -gt 0){ $id=$q.Dequeue(); if($seen.ContainsKey($id)){ continue }; $seen[$id]=1
  if($kids.ContainsKey($id)){ foreach($c in $kids[$id]){ $cl=[string]$c.CommandLine; if($cl.Length -gt 240){ $cl=$cl.Substring(0,240) }
    [void]$out.Add(@{pid=[int]$c.ProcessId;name=[string]$c.Name;ws=[int64]$c.WorkingSetSize;cmd=$cl}); $q.Enqueue([int]$c.ProcessId) } } }
ConvertTo-Json -InputObject @($out) -Compress -Depth 3`;
function kidsWin(root) {
  return new Promise((res) => {
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", PS_KIDS(root)], { windowsHide: true, timeout: 6000, maxBuffer: 4 << 20 }, (err, out) => {
      if (err) return res([]);
      try { const j = JSON.parse(String(out || "[]")); res(Array.isArray(j) ? j : j ? [j] : []); } catch (e) { res([]); }
    });
  });
}

function create(o = {}) {
  const log = o.log || (() => {});
  const now = o.now || (() => Date.now());
  const supported = () => { try { return o.supported ? !!o.supported() : process.platform === "win32" && winBuild() >= 19041; } catch (e) { return false; } };
  const enabled = () => { try { return o.enabled ? !!o.enabled() : true; } catch (e) { return true; } };
  let w = null, ready = false, q = [], lent = false, small = false, hold = false, mediaOn = false, task = null, lastEnd = 0, closeT = null;
  let meterT = null, gpuT = null, procT = null, cpuPrev = null, gpuBusy = false, procBusy = false;
  const alive = () => !!(w && !w.isDestroyed());
  const send = (msg) => {
    if (!alive()) return;
    if (!ready) { q.push(msg); if (q.length > 300) q.shift(); return; }
    try { w.webContents.send("dash", msg); } catch (e) {}
  };
  const state = () => ({ k: "state", open: alive(), lent, small, hold, task, mediaOn });
  const disp = () => o.screen.getPrimaryDisplay();
  const fullB = () => { const b = disp().bounds; return { x: b.x, y: b.y, width: b.width, height: b.height }; };
  const smallB = () => { const wa = disp().workArea, W = 400, H = 248; return { x: wa.x + wa.width - W - 16, y: wa.y + wa.height - H - 16, width: W, height: H }; };

  function make() {
    const B = fullB();
    w = new o.BrowserWindow({ ...B, frame: false, transparent: false, backgroundColor: "#02060c", resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
      focusable: false, skipTaskbar: true, alwaysOnTop: true, show: false, hasShadow: false, ...(process.platform === "win32" ? { type: "toolbar" } : {}), title: "捞小智 · 控制大屏", icon: o.icon,
      webPreferences: { preload: path.join(__dirname, "dash-preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: true, backgroundThrottling: false, spellcheck: false } });
    ready = false;
    try { w.setAlwaysOnTop(true, "screen-saver"); } catch (e) {}
    try { w.setIgnoreMouseEvents(true); } catch (e) {}
    try { w.setContentProtection(true); } catch (e) {}
    try { w.setOpacity(o.opacity || 0.97); } catch (e) {}
    const wc = w.webContents;
    try { wc.setWindowOpenHandler(() => ({ action: "deny" })); } catch (e) {}
    try { wc.on("will-navigate", (e) => e.preventDefault()); } catch (e) {}
    // 你的小窗里开网页：单独的进程，不给它任何本地的能力；只开 http(s)
    try { wc.on("will-attach-webview", (e, wp, params) => { delete wp.preload; wp.nodeIntegration = false; wp.contextIsolation = true; wp.sandbox = true; params.partition = "persist:lg-dash-media"; if (!/^https?:\/\//i.test(String(params.src || ""))) e.preventDefault(); }); } catch (e) {}
    try { wc.on("did-finish-load", () => { ready = true; for (const m of q.splice(0)) send(m); send(state()); }); } catch (e) {}
    w.on("closed", () => { w = null; ready = false; stopMeters(); });
    w.once("ready-to-show", () => { if (alive()) { try { w.showInactive(); } catch (e) { w.show(); } } });
    w.loadFile(path.join(__dirname, "renderer", "dash.html"));
  }

  // 能不能点：AI 在动鼠标时点穿过去（点到底下的软件）；借着、做完了等你关、两件事之间（AI 没在动鼠标）点得到大屏——
  //   不然你一点，点到的是被大屏盖着、你看不见的软件。只有借着、做完了才拿焦点（要打字：网址）
  let focusNow = false;
  function apply() {
    if (!alive()) return;
    const clicky = lent || hold || !task, focus = lent || hold;
    try { w.setIgnoreMouseEvents(!clicky); } catch (e) {}
    try { w.setFocusable(!!focus); } catch (e) {}
    if (focus && !focusNow) { try { w.focus(); } catch (e) {} }
    focusNow = focus;
  }
  function setSmall(on) {
    small = !!on;
    if (alive()) { try { w.setBounds(small ? smallB() : fullB()); } catch (e) {} }
    send(state());
  }

  function open(t) {
    if (!supported() || !enabled()) return false;
    clearTimeout(closeT); closeT = null;
    if (t) task = { goal: String(t.goal || "").slice(0, 80), scope: String(t.scope || "").slice(0, 30), media: !!t.media, at: now() };
    if (hold) { hold = false; }
    if (!alive()) { make(); focusNow = false; log("控制大屏：打开"); }
    else { if (small && !lent) setSmall(false); try { if (!w.isVisible()) w.showInactive(); } catch (e) {} }
    apply();
    startMeters();
    send(state());
    return true;
  }
  function close(why) {
    clearTimeout(closeT); closeT = null;
    stopMeters();
    if (alive()) { try { w.destroy(); } catch (e) { try { w.close(); } catch (x) {} } log("控制大屏：关上" + (why ? "（" + why + "）" : "")); }
    w = null; ready = false; q = []; lent = false; small = false; hold = false; mediaOn = false; task = null;
    return true;
  }
  // 做完了：几秒后关（这几秒里又派了活就接着用）；你在看视频就不关，换成「做完了」等你自己关
  function scheduleClose() {
    clearTimeout(closeT);
    closeT = setTimeout(() => {
      closeT = null;
      if (!alive()) return;
      if (task || lent) return;   // 又在做 / 借着呢：做完、还了再说
      const busy = (() => { try { return !!(o.busy && o.busy()); } catch (e) { return false; } })();
      if (busy && now() - lastEnd < (o.betweenMs || 15000)) { scheduleClose(); return; }   // 大模型在想下一件：先不关（最多等 15 秒）
      if (mediaOn) { hold = true; setSmall(false); apply(); send(state()); return; }
      close("做完了");
    }, o.lingerMs != null ? o.lingerMs : 4000);
    if (closeT.unref) closeT.unref();
  }

  // pc.js 的 onFlow：派下来的活、现在在哪一段、每一下、借没借鼠标
  function flow(e) {
    if (!e || typeof e !== "object") return;
    if (e.k === "task" && e.on) open(e);
    if (!alive()) return;
    send({ k: "flow", e });
    if (e.k === "task" && !e.on) { task = null; lastEnd = now(); apply(); send(state()); scheduleClose(); }
  }
  // pc.js 的 onLend（hand 报的）：借走了 → 大屏能点；还回来了 → 大屏回来、点穿过去
  function lendTo(on, ms) {
    lent = !!on;
    if (!alive()) return;
    if (!lent && small) setSmall(false);
    apply();
    send({ k: "lend", on: lent, ms: Math.round(ms || 0) });
    send(state());
    if (!lent && !task) scheduleClose();
  }
  // 大模型那边的事（想了多久、调了什么工具）：show.js 转过来
  function agent(e) { if (alive() && e) send({ k: "agent", e }); }
  // 它眼里的样子（core/mind.js 算好的那一份）、意图层要画的、上方提示条的字：大屏开着时由大屏画
  function put(kind, data) { if (alive()) send({ k: kind, d: data }); return alive(); }

  // ---------- 仪表 ----------
  function cpuNow() {
    let idle = 0, total = 0;
    for (const c of os.cpus()) { const t = c.times; idle += t.idle; total += t.user + t.nice + t.sys + t.idle + t.irq; }
    const p = cpuPrev; cpuPrev = { idle, total };
    if (!p) return null;
    const di = idle - p.idle, dt = total - p.total;
    return dt > 0 ? Math.max(0, Math.min(100, Math.round((1 - di / dt) * 100))) : null;
  }
  const ramNow = () => { const t = os.totalmem(), f = os.freemem(); return { used: Math.round(((t - f) / 2 ** 30) * 10) / 10, total: Math.round((t / 2 ** 30) * 10) / 10, pct: Math.round(((t - f) / t) * 100) }; };
  async function gpuNow() {
    if (gpuBusy || !o.gpus) return; gpuBusy = true;
    try { const g = await o.gpus(); send({ k: "gpu", list: (g || []).map((x) => ({ name: x.name, util: x.util, used: x.used, vram: x.vram, temp: x.temp, power: x.power })) }); } catch (e) {}
    finally { gpuBusy = false; }
  }
  async function procsNow() {
    if (procBusy) return; procBusy = true;
    try {
      const mets = o.appMetrics ? o.appMetrics() : [];
      const kids = o.kids ? await o.kids() : process.platform === "win32" ? await kidsWin(o.rootPid || process.pid) : [];
      send({ k: "procs", list: ledger(kids, mets).slice(0, 10), t: now() });
    } catch (e) {}
    finally { procBusy = false; }
  }
  function startMeters() {
    if (meterT) return;
    cpuNow();
    const tick = () => send({ k: "meters", cpu: cpuNow(), ram: ramNow(), t: now() });
    meterT = setInterval(tick, o.meterMs || 1000); gpuT = setInterval(() => { gpuNow(); }, o.gpuMs || 2000); procT = setInterval(() => { procsNow(); }, o.procMs || 8000);
    for (const t of [meterT, gpuT, procT]) if (t.unref) t.unref();
    setTimeout(() => { gpuNow(); procsNow(); }, 50);
  }
  function stopMeters() { for (const t of [meterT, gpuT, procT]) if (t) clearInterval(t); meterT = gpuT = procT = null; }

  // ---------- 页面发来的 ----------
  if (o.ipcMain) {
    o.ipcMain.handle("dash", async (ev, op, a) => {
      if (!alive() || ev.sender !== w.webContents) throw new Error("不是控制大屏");
      if (op === "hello") return state();
      if (op === "giveBack") return o.giveBack ? !!(await o.giveBack()) : false;
      if (op === "lend") return o.lend ? !!(await o.lend()) : false;
      if (op === "stop") { if (o.stop) await o.stop(); return true; }
      if (op === "close") return close("你关的");
      if (op === "small") { setSmall(!!(a && a.on)); return state(); }
      if (op === "media") { mediaOn = !!(a && a.on); return mediaOn; }
      if (op === "pickMedia") {
        if (!o.dialog) return null;
        const r = await o.dialog.showOpenDialog(w, { title: "选一个视频或音乐", properties: ["openFile"], filters: [{ name: "视频 / 音乐", extensions: ["mp4", "webm", "mkv", "mov", "m4v", "mp3", "m4a", "aac", "flac", "wav", "ogg", "opus"] }] });
        if (!r || r.canceled || !r.filePaths || !r.filePaths[0]) return null;
        const f = r.filePaths[0];
        return { url: require("url").pathToFileURL(f).href, name: path.basename(f), audio: /\.(mp3|m4a|aac|flac|wav|ogg|opus)$/i.test(f) };
      }
      throw new Error("不支持：" + op);
    });
  }

  return { open, close, flow, lend: lendTo, agent, put, isOpen: () => alive(), lent: () => lent, supported, enabled, win: () => w, state, _ledger: ledger, _label: labelOf };
}

module.exports = { create, ledger, labelOf, winBuild };
