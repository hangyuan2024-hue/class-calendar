// 捞捞算力 · 本地大模型（llama.cpp 的 llama-server，跟着安装包走；Vulkan 版，NVIDIA / AMD / Intel 显卡都能用）
//   配方开头写「# needs: llm」，任务参数里写用哪个模型：
//     "llm": { "name": "Qwen3-8B-Q4_K_M.gguf", "size": 5027783488, "urls": ["https://www.modelscope.cn/...", "https://hf-mirror.com/..."], "ctx": 16384, "slots": 2 }
//   第一次先下载（断点续传，换地址重试；魔搭在前：国内快，也不花你存储的流量费），然后在本机 127.0.0.1 开 llama-server，
//   配方拿到地址（task.json 的 llm），用 OpenAI 兼容的 /v1/chat/completions 提问。
//   和 AI 引擎（ComfyUI）抢显存：开大模型前先关 ComfyUI，开 ComfyUI 前先关大模型（service.js 里接好）。
//   不用的时候关掉（10 分钟没用、任务停了、你要用电脑了）。
"use strict";
const fs = require("fs");
const path = require("path");
const http = require("http");
const { spawn } = require("child_process");

const PORT = 18298;

function ping(port) {
  return new Promise((ok) => {
    const r = http.get({ host: "127.0.0.1", port, path: "/health", timeout: 2000 }, (res) => { res.resume(); ok(res.statusCode === 200); });
    r.on("timeout", () => r.destroy()); r.on("error", () => ok(false));
  });
}

function create(o) {
  const exe = o.exe;   // llama-server(.exe) 的路径；没有就跑不了
  const DL = o.dl || require(path.join(__dirname, "ppt", "dl.js"));
  const doSpawn = o.spawn || spawn;
  const port = o.port || PORT;
  let child = null, cur = null, idle = null, starting = null;
  const ok = () => !!(exe && fs.existsSync(exe));
  const dir = () => { const d = path.join(o.base(), "llm"); fs.mkdirSync(d, { recursive: true }); return d; };
  const safe = (n) => String(n || "").replace(/[^\w.\-]/g, "_");

  async function fetchModel(spec, say) {
    const name = safe(spec.name);
    if (!name || !/\.gguf$/i.test(name)) throw new Error("任务没说用哪个模型（llm.name）");
    // 共用的模型仓库（core/modelstore.js）：别的捞捞软件下过就直接用；自己以前下在 llm 文件夹里的收进仓库；新下的直接下进仓库
    const store = o.store || null;
    if (store) {
      try { const hit = store.find(name, spec.size); if (hit) return hit; } catch (e) {}
      const old = path.join(dir(), name);
      if (fs.existsSync(old) && (!spec.size || fs.statSync(old).size === spec.size)) { try { const x = store.adopt(old); store.used(name); return typeof x === "string" ? x : x.file; } catch (e) { return old; } }
    }
    const f = store ? store.target(name) : path.join(dir(), name);
    if (fs.existsSync(f) && (!spec.size || fs.statSync(f).size === spec.size)) return f;
    // 组件镜像里有这个模型（spec.mirrorModel，比如 gridTeacher）：按地区排好的地址放最前面（国内腾讯云 / 国外自己的 GitHub）
    let mirrored = [];
    if (spec.mirrorModel && o.mirror) { try { const hit = (await o.mirror.model(spec.mirrorModel))[0]; if (hit && (!spec.size || !hit.size || hit.size === spec.size)) mirrored = o.mirror.sources(hit); } catch (e) {} }
    let urls = (spec.urls || []).filter((u) => /^https?:\/\//.test(u));
    if (o.region && o.region() === "global") urls = [...urls.filter((u) => /huggingface\.co/.test(u)), ...urls.filter((u) => !/huggingface\.co/.test(u))];
    urls = [...mirrored, ...urls];
    if (!urls.length) throw new Error("任务没给模型的下载地址");
    let last = 0;
    say(`下载${spec.label || "本地大模型"} ${name}（第一次，约 ${spec.size ? (spec.size / 1e9).toFixed(1) + "G" : "几个 G"}；断了会接着下）`);
    await DL.download(urls, f, { want: { size: spec.size || 0, sha256: spec.sha256 || "" }, onProg: (p) => {
      if (!p.got || Date.now() - last < 3000) return; last = Date.now();
      const pct = p.total ? Math.floor((p.got / p.total) * 100) : 0;
      say(`下载${spec.label || "本地大模型"}：${pct}%${p.speed ? `，${(p.speed / 1e6).toFixed(1)}M/秒` : ""}`);
    } });
    if (store) try { store.used(name); } catch (e) {}
    return f;
  }

  function bump() { clearTimeout(idle); idle = setTimeout(stop, o.idleMs || 10 * 60e3); idle.unref && idle.unref(); }

  // 笔记本常有两块显卡（Intel 集显 + NVIDIA 独显）：Vulkan 两块都看得见，只用独显（显存最大的那块）
  let devPick;
  function listDevices() {
    if (devPick !== undefined) return Promise.resolve(devPick);
    return new Promise((done) => {
      let out = "", p;
      const fin = () => {
        const devs = [...out.matchAll(/^\s*(Vulkan\d+)\s*:\s*(.+?)\s*\((\d+)\s*MiB/gm)].map((m) => ({ id: m[1], name: m[2], mib: +m[3] }));
        const best = devs.filter((d) => /nvidia|geforce|rtx|radeon rx|arc a/i.test(d.name)).sort((a, b) => b.mib - a.mib)[0] || devs.sort((a, b) => b.mib - a.mib)[0];
        devPick = devs.length > 1 && best ? best.id : null;
        done(devPick);
      };
      try { p = doSpawn(exe, ["--list-devices"], { cwd: path.dirname(exe), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }); } catch (e) { devPick = null; return done(null); }
      const add = (d) => { out += d.toString("utf8"); };
      p.stdout && p.stdout.on("data", add); p.stderr && p.stderr.on("data", add);
      const t = setTimeout(() => { try { p.kill(); } catch (e) {} }, 20000);
      p.on("error", () => { clearTimeout(t); devPick = null; done(null); });
      p.on("exit", () => { clearTimeout(t); fin(); });
    });
  }

  let loadedGB = 0;
  function launch(file, spec, lite, dev) {
    const ctx = Math.max(2048, +spec.ctx || 16384), slots = Math.max(1, +spec.slots || 2);
    const cpuMode = !!(o.cpu || spec.cpu);   // spec.cpu：这一次放在 CPU 上（比如看图引擎：显卡被对话大模型占满了）
    // CPU 版（o.cpu：CPU 工位用）：不放进显卡，线程数按 o.threads()（默认一半核心）
    // spec.ngl：只把前 N 层放进显卡（显卡剩的不够放整个模型时，放得下几层放几层，比全放 CPU 快）
    const ngl = cpuMode ? "0" : Number.isFinite(+spec.ngl) && spec.ngl != null ? String(Math.max(1, Math.round(+spec.ngl))) : "999";
    const args = ["-m", file, "--host", "127.0.0.1", "--port", String(port), "-ngl", ngl, "-c", String(lite ? Math.min(ctx, 8192) : ctx), "-np", String(lite ? 1 : slots), "--jinja"];
    // CPU 版：-ngl 0 还不够（Vulkan 版照样会在显卡上开计算缓冲、把大的矩阵乘法搬上显卡，占掉一两 G 显存，同一台电脑的训练就说「显存不够」）
    //   → 加 --device none 一点都不碰显卡；老版本 llama.cpp 不认得这个参数：第二次（lite）不带它再试
    if (cpuMode) { args.push("-t", String(Math.max(1, +(spec.threads || (o.threads ? o.threads() : 0)) || Math.floor(require("os").cpus().length / 2) || 1))); if (!lite) args.push("--device", "none"); }
    if (!lite && !spec.noKvQuant) args.push("-ctk", "q8_0", "-ctv", "q8_0");   // 省一半显存（8G 显卡上下文才放得下）；不支持就退回去
    if (dev && !lite && !cpuMode) args.push("--device", dev);
    // 额外参数（老版本 llama.cpp 可能不认得：只在第一次带，起不来第二次不带）：比如看图引擎限制一张图最多多少个 token
    if (!lite && Array.isArray(spec.extra)) args.push(...spec.extra.map(String));
    // 底座的永久层（base-stack：合进底座的几个 LoRA，各带比例）：排在最前面，编号 0、1、2…
    for (const x of spec.baseLoras || []) if (x && x.path && fs.existsSync(x.path)) args.push("--lora-scaled", x.path, String(x.scale != null ? x.scale : 1));
    if (spec.lora && fs.existsSync(spec.lora)) args.push("--lora", spec.lora);   // 训练好的 LoRA（考试用）
    // 另外挂着、平时不起作用的 LoRA（比如「先核对再回答」ground-lora）：按请求里的 lora: [{ id, scale }] 临时打开
    for (const x of spec.extraLoras || []) if (x && fs.existsSync(x)) args.push("--lora-scaled", x, "0");
    // 局域网里几台电脑合起来跑（别的电脑开着 rpc-server）：模型按层分到几台的显卡上
    if (Array.isArray(spec.rpc) && spec.rpc.length && !cpuMode) args.push("--rpc", spec.rpc.map(String).join(","));
    if (spec.mmFile) args.push("--mmproj", spec.mmFile);   // 看图要的视觉组件（spec.mmproj：Qwen3-VL 的 mmproj，约 0.8G；只有要看图时才带）
    const p = doSpawn(exe, args, { cwd: path.dirname(exe), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let tail = "";
    const keep = (d) => { tail = (tail + d.toString("utf8")).slice(-2000); };
    p.stdout && p.stdout.on("data", keep); p.stderr && p.stderr.on("data", keep);
    p.tail = () => tail;
    return p;
  }

  // 开好（需要的话先下载），返回地址
  async function ensure(spec, say = () => {}) {
    if (!ok()) throw new Error("这台电脑的客户端里没有 llama.cpp（更新到新版客户端）");
    if (starting) await starting.catch(() => {});
    const key = safe(spec.name) + "|" + (spec.ctx || "") + "|" + (spec.slots || "") + "|" + (spec.baseLoras || []).map((x) => x.path + "@" + x.scale).join(",") + "|" + (spec.lora || "") + "|" + (spec.extraLoras || []).join(",") + "|" + (spec.mmproj ? safe(spec.mmproj.name) : "") + "|" + (spec.ngl != null ? "ngl" + spec.ngl : "") + "|" + (Array.isArray(spec.rpc) ? spec.rpc.join(",") : "") + "|" + (spec.cpu ? "cpu" : "") + "|" + (spec.extra || []).join(" ");
    if (child && cur === key && (await ping(port))) { bump(); return `http://127.0.0.1:${port}`; }
    starting = (async () => {
      const file = await fetchModel(spec, say);
      const mmFile = spec.mmproj ? await fetchModel({ label: "看图组件", ...spec.mmproj }, say) : null;
      stop();
      if (o.beforeStart) await o.beforeStart();   // 关掉 ComfyUI，让出显存
      const dev = o.cpu || spec.cpu ? null : await listDevices();
      if (dev) say(`用独立显卡（${dev}）`);
      for (const lite of [false, true]) {
        say(lite ? "换一种省事的方式再启动一次…" : spec.startSay || "启动本地大模型（把模型放进显卡，大约半分钟）");
        child = launch(file, { ...spec, mmFile }, lite, dev);
        loadedGB = o.cpu || spec.cpu ? 0 : (((() => { try { return fs.statSync(file).size; } catch (e) { return 0; } })() * (spec.ngl != null && spec.layers ? Math.min(1, spec.ngl / spec.layers) : 1)) + (mmFile ? (() => { try { return fs.statSync(mmFile).size; } catch (e) { return 0; } })() : 0)) / 2 ** 30 + 0.8;
        const c = child;
        let dead = false;
        c.on("exit", () => { dead = true; if (child === c) child = null; });
        for (let i = 0; i < 240 && !dead; i++) { if (await ping(port)) { cur = key; bump(); return; } await new Promise((r) => setTimeout(r, 500)); }
        const why = c.tail ? c.tail().split(/\r?\n/).filter(Boolean).slice(-3).join(" / ") : "";
        try { c.kill(); } catch (e) {}
        child = null;
        if (lite) throw new Error("本地大模型没启动起来：" + why.slice(0, 300));
      }
    })();
    try { await starting; } finally { starting = null; }
    return `http://127.0.0.1:${port}`;
  }
  function stop() { clearTimeout(idle); if (child) { try { child.kill(); } catch (e) {} child = null; } cur = null; }
  // llama.cpp 的版本号（b6xxx）：转换 LoRA 格式要用同一个版本的脚本
  let ver;
  // 和 llama-server 一起打包的转换脚本（convert_lora_to_gguf.py + gguf-py）：训练答题大脑以后转格式用，不用再上 GitHub 下
  function convertDir() { const d = exe ? path.join(path.dirname(exe), "convert") : ""; return d && fs.existsSync(path.join(d, "convert_lora_to_gguf.py")) ? d : ""; }
  function version() {
    // 打包时写下的版本号（发布名 bNNNN）最准；没有再问 llama-server --version
    if (ver === undefined && exe) { try { const v = fs.readFileSync(path.join(path.dirname(exe), "version.txt"), "utf8").trim(); if (/^b\d+$/.test(v)) ver = v; } catch (e) {} }
    if (ver !== undefined || !ok()) return Promise.resolve(ver || "");
    return new Promise((done) => {
      let out = "";
      let p; try { p = doSpawn(exe, ["--version"], { cwd: path.dirname(exe), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }); } catch (e) { ver = ""; return done(""); }
      const add = (d) => { out += d.toString("utf8"); };
      p.stdout && p.stdout.on("data", add); p.stderr && p.stderr.on("data", add);
      const t = setTimeout(() => { try { p.kill(); } catch (e) {} }, 15000);
      p.on("error", () => { clearTimeout(t); ver = ""; done(""); });
      p.on("exit", () => { clearTimeout(t); const m = /version:\s*(\d+)/.exec(out); ver = m && +m[1] >= 1000 ? "b" + m[1] : ""; done(ver); });
    });
  }
  // 任务还在用（配方直接问 llama-server，不经过 ensure）：续一下「没人用就关」的计时
  function touch() { if (child) bump(); }
  // 准备组件页用：只下载不启动；下好了没有
  const hasModel = (spec) => { try { if (o.store && o.store.find(safe(spec.name), spec.size)) return true; const f = path.join(dir(), safe(spec.name)); return fs.existsSync(f) && (!spec.size || fs.statSync(f).size === spec.size); } catch (e) { return false; } };
  // 现在放在显卡里的大约有多大（模型文件 + 上下文，G）：调度中心算「真正空着的显存」时，这部分算可以腾出来的（训练开始前会关掉它）
  return { ensure, stop, ok, version, convertDir, touch, running: () => !!child, pid: () => (child ? child.pid : null), loadedGB: () => (child ? Math.round(loadedGB * 10) / 10 : 0), PORT: port, prefetch: (spec, say = () => {}) => fetchModel(spec, say), hasModel };
}

module.exports = { create, PORT };
