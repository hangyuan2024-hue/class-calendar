"use strict";
// 控制大屏（app/dash.js + renderer/dash.html）：捞小智操作电脑时盖在整个屏幕上的一页
//   · 窗口：截屏看不见、点穿过去、不抢焦点、不在任务栏和 Alt+Tab；派活就开、做完几秒后关（放掉内存）；大模型在想下一件时先不关；你在看视频就不关、换成「做完了」
//   · 借鼠标：借走了 → 大屏能点、能收起到右下角；还回来 → 回到整屏、点穿过去
//   · 进程账本：本地大模型、看图引擎、ComfyUI、真人感声音、界面自己的几个进程，按名字合起来、大的在前；命令行不进界面
//   · 接线：pc.js 的流程事件 / 借鼠标交给大屏；它眼里的样子、意图层、提示条在大屏开着时由大屏画；自己的声音不算别的软件在出声
//   · 页面（有 playwright + Chromium 才查）：仪表、世界画面（红圈 + 鼠标走过的路）、看 → 想 → 做 → 等画面、每一下的耗时、借鼠标的条、收起、做完了
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const ok = (m) => console.log("✓ " + m);
const R = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 3000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await sleep(15); } return !!fn(); };

(async () => {
  // ---------- 接线 ----------
  {
    const main = R("app/main.js"), svc = R("app/service.js"), show = R("app/show.js"), pcw = R("app/pcwin.js"), pre = R("app/dash-preload.js"), html = R("app/renderer/dash.html");
    assert.ok(/require\("\.\/dash"\)\.create\(\{/.test(main) && main.includes("pcDriver.setDash(dashWin);") && main.includes("pcDriver, dash: dashWin,"), "main.js 开大屏、交给驱动和后台");
    assert.ok(main.includes('giveBack: () => svc.H.showDashAct("giveBack")') && main.includes("stop: () => svc.H.showStop()"), "大屏上的「还给它」「不用做了」接到捞小智");
    for (const m of ["showDashAct: async", "dashInfo: async", "async setDash(on)"]) assert.ok(svc.includes(m), "service.js 有 " + m);
    assert.ok(/dash: o\.dash \? \{ flow: \(e\) => \{ if \(cfg\.dash !== false\) o\.dash\.flow\(e\); \}/.test(svc), "设置里关掉了就不开大屏");
    assert.ok(show.includes("onFlow: (e) => { try { o.dash && o.dash.flow(e); } catch (x) {} },") && show.includes("borrowable: () => { try { return !!(o.dash && o.dash.isOpen()); }") && show.includes("onLend: (on, ms) => { try { o.dash && o.dash.lend(on, ms); }"), "show.js 把流程、借鼠标接给大屏");
    assert.ok(/o\.dash\.agent\(\{ type: e\.type, stage: e\.stage \|\| "", name: e\.name \|\| "", say:/.test(show) && !/o\.dash\.agent\([^)]*args/.test(show), "大模型的事只交名字和耗时（不带参数、结果）");
    assert.ok(pcw.includes('if (dashOn()) { try { dash.put("mind", m); }') && pcw.includes('if (dashOn()) { try { dash.put("intent", ev); }') && pcw.includes('if (dashOn() && text != null) { try { dash.put("bar", text); }'), "大屏开着时：它眼里的样子、意图层、提示条由大屏画");
    assert.ok(/exposeInMainWorld\("lgDash"/.test(pre) && !/require\("(fs|child_process|path)"\)/.test(pre) && ["call: ", "on: "].every((k) => pre.includes(k)), "桥只给大屏用的两样");
    const csp = (html.match(/Content-Security-Policy"\s+content="([^"]+)"/) || [])[1] || "";
    assert.ok(/connect-src 'none'/.test(csp) && /default-src 'none'/.test(csp) && !/\bfetch\s*\(|XMLHttpRequest/.test(html), "大屏页面不许联网（网页只在单独的 webview 里开）");
    assert.ok(/<script src="mindsvg\.js"><\/script>/.test(R("app/renderer/mind.html")) && /<script src="mindsvg\.js"><\/script>/.test(html), "右下角小窗和大屏用同一份画法（mindsvg.js）");
    assert.ok(/id="stDashOn"/.test(R("app/renderer/index.html")) && R("app/renderer/xset.js").includes('call("setDash", $("#stDashOn").checked)'), "设置里有开关");
    ok("接线：pc.js 的流程事件、借鼠标经 show.js 交给大屏；它眼里的样子、意图层、提示条在大屏开着时由大屏画；桥只有两样；页面不许联网；设置里能关");
  }

  // ---------- 窗口模块 ----------
  const handlers = {};
  class FakeWin {
    constructor(o) { this.o = o; this.sent = []; this.ev = {}; this.wcev = {}; this.visible = false; this.ignore = null; this.focusable = o.focusable; this.protect = false; this.opacity = 1; this.bounds = { x: o.x, y: o.y, width: o.width, height: o.height }; this.top = null;
      const self = this; this.webContents = { send: (ch, x) => self.sent.push([ch, x]), setWindowOpenHandler() {}, on: (e, f) => { self.wcev[e] = f; } }; FakeWin.all.push(this); }
    loadFile(f) { this.file = f; } once(e, f) { this.ev[e] = f; } on(e, f) { this.ev[e] = f; }
    isDestroyed() { return !!this.dead; } isVisible() { return this.visible; } showInactive() { this.visible = true; } show() { this.visible = true; } focus() { this.focused = true; }
    setAlwaysOnTop(on, lvl) { this.top = on ? lvl : null; } setIgnoreMouseEvents(v) { this.ignore = v; } setContentProtection(v) { this.protect = v; } setOpacity(v) { this.opacity = v; } setFocusable(v) { this.focusable = v; }
    setBounds(b) { this.bounds = b; } destroy() { this.dead = true; this.ev.closed && this.ev.closed(); } close() { this.destroy(); }
    load() { this.wcev["did-finish-load"] && this.wcev["did-finish-load"](); this.ev["ready-to-show"] && this.ev["ready-to-show"](); }
    msgs(k) { return this.sent.filter(([ch, m]) => ch === "dash" && (!k || m.k === k)).map(([, m]) => m); }
  }
  FakeWin.all = [];
  const screen = { getPrimaryDisplay: () => ({ bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } }) };
  const D = require("../app/dash");
  {
    let busy = false, gave = 0, stops = 0;
    const d = D.create({ BrowserWindow: FakeWin, ipcMain: { handle: (ch, f) => (handlers[ch] = f) }, screen, supported: () => true, lingerMs: 60, betweenMs: 300, meterMs: 30, gpuMs: 40, procMs: 50,
      gpus: async () => [{ name: "NVIDIA GeForce RTX 4050 Laptop GPU", util: 63, used: 3.2, vram: 6, temp: 61, power: 42 }],
      appMetrics: () => [{ pid: 10, type: "Browser", memory: { workingSetSize: 180 * 1024 } }, { pid: 11, type: "Tab", memory: { workingSetSize: 240 * 1024 } }, { pid: 12, type: "GPU", memory: { workingSetSize: 120 * 1024 } }],
      kids: async () => [{ pid: 11, name: "laolao.exe", ws: 1, cmd: "" }, { pid: 20, name: "llama-server.exe", ws: 2.9 * 2 ** 30, cmd: "llama-server -m Qwen3VL-4B.gguf --port 18200 -ngl 999" }, { pid: 21, name: "llama-server.exe", ws: 0.6 * 2 ** 30, cmd: "llama-server -m Qwen3VL-2B-Instruct-Q4_K_M.gguf --port 18300" }, { pid: 22, name: "powershell.exe", ws: 90 * 2 ** 20, cmd: "powershell -File lgpc.ps1" }],
      busy: () => busy, giveBack: async () => { gave++; return true; }, stop: async () => { stops++; } });
    d.flow({ k: "phase", phase: "think" });
    assert.equal(FakeWin.all.length, 0, "没派活不开");
    d.flow({ k: "task", on: true, goal: "在酷狗里放周杰伦唱的《晴天》", scope: "酷狗音乐", media: true });
    const w = FakeWin.all[0];
    assert.ok(w && d.isOpen(), "派活就开");
    assert.ok(w.protect && w.ignore === true && w.o.focusable === false && w.o.skipTaskbar && w.top === "screen-saver" && w.o.frame === false && w.opacity < 1 && w.opacity >= 0.9, "截屏看不见、点穿过去、不抢焦点、不在任务栏、最上面、不是完全不透明：" + JSON.stringify({ p: w.protect, i: w.ignore, f: w.o.focusable, t: w.top, op: w.opacity }));
    assert.ok(process.platform !== "win32" || w.o.type === "toolbar", "Windows 上是工具窗口（不在 Alt+Tab 里）");
    assert.deepEqual(w.bounds, { x: 0, y: 0, width: 1920, height: 1080 }, "盖住整个屏幕");
    assert.ok(w.o.webPreferences.contextIsolation && w.o.webPreferences.sandbox && !w.o.webPreferences.nodeIntegration && /dash-preload\.js$/.test(w.o.webPreferences.preload), "沙箱、只给那座桥");
    d.flow({ k: "phase", phase: "think", media: true });
    assert.equal(w.msgs().length, 0, "页面没开好之前先攒着");
    w.load();
    assert.ok(w.visible && w.msgs("flow").length === 2 && w.msgs("state").some((m) => m.task && /晴天/.test(m.task.goal)), "开好了一起发过去：" + JSON.stringify(w.msgs().map((m) => m.k)));
    await until(() => w.msgs("meters").length >= 2 && w.msgs("gpu").length && w.msgs("procs").length, 2000);
    const mt = w.msgs("meters").pop(), pr = w.msgs("procs").pop().list;
    assert.ok(mt.ram && mt.ram.total > 0 && mt.ram.pct >= 0 && (mt.cpu == null || (mt.cpu >= 0 && mt.cpu <= 100)), "CPU、内存：" + JSON.stringify(mt));
    assert.ok(w.msgs("gpu").pop().list[0].util === 63, "显卡、显存");
    assert.deepEqual(pr.map((x) => x.label).slice(0, 3), ["本地大模型", "看图引擎（Qwen3-VL-2B）", "界面（窗口）"], "谁占了内存：大的在前、按名字认：" + JSON.stringify(pr));
    assert.ok(pr.every((x) => !("cmd" in x)) && pr.find((x) => x.label === "电脑驱动（PowerShell）") && !pr.some((x) => x.label === "laolao"), "命令行不进界面；界面自己的进程按 Electron 报的算、不算两遍");
    // 借鼠标
    d.lend(true, 0);
    assert.ok(w.ignore === false && w.focusable === true && w.focused && w.msgs("lend").pop().on === true, "借走了：大屏能点");
    await handlers.dash({ sender: w.webContents }, "small", { on: true });
    assert.ok(w.bounds.width < 600 && w.bounds.x > 1000 && d.state().small, "收起到右下角：" + JSON.stringify(w.bounds));
    await assert.rejects(() => handlers.dash({ sender: {} }, "giveBack"), /不是控制大屏/, "别的页面发来的不理");
    assert.equal(await handlers.dash({ sender: w.webContents }, "giveBack"), true); assert.equal(gave, 1, "点「还给它」交给捞小智");
    d.lend(false, 3200);
    assert.ok(w.ignore === true && w.focusable === false && !d.state().small && w.bounds.width === 1920 && w.msgs("lend").pop().ms === 3200, "还回来了：回到整屏、点穿过去");
    await handlers.dash({ sender: w.webContents }, "stop"); assert.equal(stops, 1, "「不用做了」");
    await assert.rejects(() => handlers.dash({ sender: w.webContents }, "rm -rf"), /不支持/);
    // 做完了：大模型在想下一件时先不关（最多 betweenMs），然后关上、放掉内存
    busy = true;
    d.flow({ k: "task", on: false, ok: true, ms: 5200, acts: 4, timing: { otherMs: 300 } });
    await sleep(150);
    assert.ok(d.isOpen() && w.ignore === false && w.focusable === false, "大模型在想下一件：先不关；AI 没在动鼠标，大屏点得到（点不到底下看不见的软件），但不抢焦点");
    d.flow({ k: "task", on: true, goal: "再放一首《稻香》", scope: "酷狗音乐" });
    assert.ok(FakeWin.all.length === 1 && d.isOpen() && w.ignore === true, "又派了活：接着用同一块大屏、又点穿过去");
    busy = false;
    d.flow({ k: "task", on: false, ok: true, ms: 3000 });
    await until(() => !d.isOpen(), 2000);
    assert.ok(!d.isOpen() && w.dead, "做完几秒后关上（窗口销毁，内存放掉）");
    // 你在大屏里看视频：做完了不关，换成「做完了」，你自己点关
    d.flow({ k: "task", on: true, goal: "在 WPS 里新建表格", scope: "WPS" });
    const w2 = FakeWin.all[1]; w2.load();
    await handlers.dash({ sender: w2.webContents }, "media", { on: true });
    d.flow({ k: "task", on: false, ok: true, ms: 2000 });
    await sleep(250);
    assert.ok(d.isOpen() && d.state().hold && w2.ignore === false, "看着视频：不关，换成「做完了」、能点");
    await handlers.dash({ sender: w2.webContents }, "close");
    assert.ok(!d.isOpen() && w2.dead, "你点了关才关");
    ok("窗口：派活就开（截屏看不见、点穿过去、不抢焦点、盖住整个屏幕）；仪表和谁占了内存；借鼠标能点、能收起，还回来回到整屏；做完几秒后关上、放掉内存；大模型想下一件时先不关；看着视频不关");
  }
  {
    const d = D.create({ BrowserWindow: FakeWin, screen, supported: () => false });
    const n = FakeWin.all.length;
    assert.equal(d.open({ goal: "x" }), false); d.flow({ k: "task", on: true, goal: "x" });
    assert.equal(FakeWin.all.length, n, "老 Windows：不开大屏（截屏会把它截进去）");
    const L = D.ledger([{ pid: 1, name: "python.exe", ws: 2 ** 30, cmd: "python main.py --listen ComfyUI" }, { pid: 2, name: "python.exe", ws: 2 ** 29, cmd: "runtime\\python.exe api_v2.py -a 127.0.0.1 GPT-SoVITS" }, { pid: 3, name: "llama-server.exe", ws: 2 ** 28, cmd: "llama-server --device none -ngl 0" }], []);
    assert.deepEqual(L.map((x) => x.label), ["AI 画图引擎（ComfyUI）", "真人感声音（GPT-SoVITS）", "本地大模型（放在 CPU 上）"]);
    ok("老 Windows 不开大屏；进程账本认得出 ComfyUI、真人感声音、放在 CPU 上的大模型");
  }
  // ---------- 驱动：大屏开着时由大屏画；自己的声音不算 ----------
  {
    const P = require("../app/pcwin");
    const put = [];
    const drv = P.create({ win: () => null, log: () => {} });
    drv.setDash({ isOpen: () => true, put: (k, d) => put.push([k, d]), win: () => null });
    assert.ok(drv.mind({ app: "酷狗音乐", w: 100, h: 60, cursor: { x: 1, y: 2 } }) && drv.intent({ op: "show", kind: "click", text: "点击「播放」" }), "大屏开着：画到大屏上");
    drv.busy("捞小智正在操作电脑：点「播放」");
    assert.deepEqual(put.map((x) => x[0]), ["mind", "intent", "bar"], JSON.stringify(put));
    drv.setDash(null);
    const pcm = Buffer.alloc(640);
    const self = require("path").basename(process.execPath).replace(/\.exe$/i, "");
    const r = P.decodeAudioWith({ rate: 16000, pcm: pcm.toString("base64"), sess: { WeChat: Buffer.from([200]).toString("base64"), [self]: Buffer.from([255]).toString("base64") } }, {}, Date.now(), new Set([self.toLowerCase()]));
    assert.ok(r.sess.WeChat && !r.sess[self], "自己放出来的声音（大屏里你开的视频、它念的话）不算别的软件在出声");
    try { drv.close && drv.close(); } catch (e) {}
    ok("驱动：大屏开着时它眼里的样子、意图层、提示条交给大屏；自己的声音不算");
  }

  // ---------- 页面 ----------
  let chromium = null; try { ({ chromium } = require("playwright")); } catch (e) {}
  const CHROME = ["/usr/bin/google-chrome", "/usr/bin/chromium", "/opt/pw-browsers/chromium", process.env.CHROME_PATH].find((f) => f && fs.existsSync(f));
  if (!chromium || !CHROME) { console.log("（没有 playwright / Chromium，跳过页面检查）"); console.log("控制大屏：全部通过"); process.exit(0); }
  const br = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  const pg = await (await br.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  const errs = []; pg.on("pageerror", (e) => errs.push(e.message)); pg.on("console", (m) => { if (m.type() === "error" && !/Content Security Policy|webview/i.test(m.text())) errs.push(m.text()); });
  await pg.addInitScript(() => { window.__calls = []; window.lgDash = { call: async (op, a) => { window.__calls.push([op, a]); return op === "hello" ? { open: true, lent: false, small: false, hold: false, task: null } : true; }, on: (fn) => { window.__fire = fn; } }; });
  await pg.goto("file://" + path.join(__dirname, "..", "app", "renderer", "dash.html"));
  await pg.waitForTimeout(200);
  const mind = { app: "KuGou", title: "酷狗音乐", w: 1200, h: 750, score: 72, bg: [24, 28, 36], blocks: [{ x: 0, y: 0, w: 1200, h: 60, c: [30, 40, 60] }, { x: 0, y: 60, w: 200, h: 690, c: [28, 32, 44] }],
    boxes: [{ x: 420, y: 13, w: 300, h: 34, r: 17, fill: [226, 236, 250] }], texts: [{ x: 20, y: 20, w: 70, h: 16, s: "酷狗音乐", c: [230, 236, 245] }, { x: 230, y: 90, w: 80, h: 20, s: "搜索结果", c: [230, 236, 245], b: 1 }, { x: 230, y: 160, w: 40, h: 14, s: "晴天", c: [210, 220, 230] }, { x: 330, y: 160, w: 40, h: 14, s: "周杰伦", c: [210, 220, 230] }],
    glyphs: [{ x: 690, y: 20, w: 18, h: 18, named: true, label: "搜索", src: "learned", d: "M0 0 L1 0 L1 1 L0 1 Z", c: [120, 130, 140] }], marks: [{ t: "scroll", x: 200, y: 150, w: 1000, h: 500 }], doing: { x: 260, y: 167, w: 80, h: 20, label: "双击「晴天 周杰伦」" }, cursor: { x: 250, y: 160 } };
  await pg.evaluate((mind) => {
    const F = window.__fire;
    F({ k: "state", open: true, lent: false, small: false, hold: false, task: { goal: "在酷狗里放周杰伦唱的《晴天》，不要 Live 版", scope: "酷狗音乐", media: true, at: Date.now() - 12000 } });
    F({ k: "flow", e: { k: "task", on: true, goal: "在酷狗里放周杰伦唱的《晴天》，不要 Live 版", scope: "酷狗音乐", media: true, prep: 420 } });
    F({ k: "agent", e: { type: "think", ms: 1830, round: 1, tools: 1 } });
    for (let i = 0; i < 20; i++) F({ k: "meters", cpu: 20 + ((i * 7) % 40), ram: { used: 9.6, total: 15.7, pct: 61 } });
    F({ k: "gpu", list: [{ name: "NVIDIA GeForce RTX 4050 Laptop GPU", util: 64, used: 3.3, vram: 6, temp: 62, power: 41 }] });
    F({ k: "procs", list: [{ label: "本地大模型", mb: 2950, n: 1 }, { label: "看图引擎（Qwen3-VL-2B）", mb: 610, n: 1 }, { label: "界面（窗口）", mb: 480, n: 3 }, { label: "捞小智主程序", mb: 190, n: 1 }, { label: "电脑驱动（PowerShell）", mb: 95, n: 2 }] });
    const steps = [["点 #6「搜索框」", "变了", 40, 610, 120, 260], ['输入 4 个字', "变了", 0, 380, 90, 220], ["按 回车", "搜索结果出来了", 0, 350, 30, 640]];
    steps.forEach(([said, effect, wait, think, act, settle], i) => F({ k: "flow", e: { k: "step", n: i + 1, said, effect, wait, think, act, settle, why: "停稳了", total: wait + think + act + settle, model: { where: "显卡" } } }));
    F({ k: "flow", e: { k: "phase", phase: "think", media: true } });
    for (let i = 0; i < 6; i++) F({ k: "mind", d: { ...mind, cursor: { x: 700 - i * 80, y: 30 + i * 25 } } });
    F({ k: "intent", d: { op: "show", kind: "click", text: "双击「晴天 周杰伦」" } });
  }, mind);
  await pg.waitForTimeout(250);
  assert.ok((await pg.textContent("#goal")).includes("在酷狗里放周杰伦") && (await pg.textContent("#pill")).includes("在做"), "顶上：正在做什么、在做");
  assert.ok((await pg.textContent("#gCpu .v")).match(/\d+/) && (await pg.textContent("#gGpu .v")).includes("64") && (await pg.textContent("#gVram .v")).includes("3.3") && (await pg.textContent("#gRam .v")).includes("9.6"), "四个仪表");
  assert.ok((await pg.$eval("#gCpu polyline", (x) => x.getAttribute("points").split(" ").length)) >= 15, "CPU 的曲线");
  assert.equal(await pg.$$eval("#ledger .lr", (n) => n.length), 5, "谁占了内存");
  assert.ok(await pg.$eval("#stage svg", (s) => !!s.querySelector("circle.ring") && s.querySelectorAll("line").length >= 4), "世界画面：红圈 + 鼠标走过的路");
  assert.ok(await pg.$eval('.st[data-s="think"]', (x) => x.classList.contains("on")) && (await pg.textContent("#msThink")).includes("350"), "看 → 想 → 做 → 等画面：现在在「想」，上一下想了 350 毫秒");
  assert.ok((await pg.$$eval("#log .ev", (n) => n.length)) >= 5 && (await pg.textContent("#log")).includes("大模型想了 1.8s") && (await pg.textContent("#log")).includes("搜索结果出来了"), "每一下的耗时、大模型想了多久");
  assert.ok(!(await pg.textContent("#log")).includes("晴天 周杰伦\""), "打的字不进大屏的日志（只写几个字）");
  await pg.screenshot({ path: path.join(os.tmpdir(), "dash-run.png") });
  // 你的小窗：这件事要听声音 → 你的视频先静音
  await pg.evaluate(() => { const b = document.querySelector("#mbox"); const v = document.createElement("video"); b.innerHTML = ""; b.appendChild(v); });
  // 借鼠标
  await pg.evaluate(() => { window.__fire({ k: "lend", on: true, ms: 0 }); window.__fire({ k: "state", open: true, lent: true, small: false, hold: false }); window.__fire({ k: "flow", e: { k: "phase", phase: "paused" } }); });
  assert.ok(await pg.$eval(".banner.lend", (x) => getComputedStyle(x).display !== "none") && (await pg.textContent("#pill")).includes("借给你了") && !(await pg.$eval("body", (b) => b.classList.contains("through"))), "借走了：顶上一条「还给它 / 收起 / 不用做了」，大屏能点");
  await pg.screenshot({ path: path.join(os.tmpdir(), "dash-lent.png") });
  await pg.click('.banner.lend [data-op="giveBack"]');
  await pg.click('.banner.lend [data-op="smallOn"]');
  assert.deepEqual(await pg.evaluate(() => window.__calls.filter((c) => c[0] !== "hello" && c[0] !== "media").map((c) => c[0] + (c[1] && c[1].on != null ? ":" + c[1].on : ""))), ["giveBack", "small:true"], "按钮交给主进程");
  await pg.evaluate(() => window.__fire({ k: "state", open: true, lent: true, small: true, hold: false }));
  assert.ok(await pg.$eval(".mini", (x) => getComputedStyle(x).display !== "none") && await pg.$eval(".app", (x) => getComputedStyle(x).display === "none"), "收起：只剩右下角一小块");
  await pg.setViewportSize({ width: 400, height: 248 });
  await pg.screenshot({ path: path.join(os.tmpdir(), "dash-small.png") });
  await pg.setViewportSize({ width: 1920, height: 1080 });
  await pg.evaluate(() => { window.__fire({ k: "state", open: true, lent: false, small: false, hold: false }); window.__fire({ k: "flow", e: { k: "task", on: false, ok: true, ms: 8200, acts: 4, timing: { otherMs: 900, pausedMs: 3100 } } }); window.__fire({ k: "state", open: true, lent: false, small: false, hold: true }); });
  assert.ok(await pg.$eval(".banner.done", (x) => getComputedStyle(x).display !== "none") && (await pg.textContent("#doneTx")).includes("做完了") && (await pg.textContent("#log")).includes("借走鼠标 3.1s"), "做完了：一条「关掉大屏」；借走鼠标的时间单独记");
  assert.deepEqual(errs, [], "页面没报错：" + errs.join(" | "));
  await br.close();
  ok("页面：顶上正在做什么；四个仪表和曲线、谁占了内存；世界画面（红圈 + 鼠标走过的路）；看 → 想 → 做 → 等画面和每一下的耗时；借鼠标的条、收起到右下角；做完了（截图在 " + os.tmpdir() + "/dash-*.png）");
  console.log("控制大屏：全部通过");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
