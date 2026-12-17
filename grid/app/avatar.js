// 捞小智的形象：默认是机器人捞小智；也可以换成「老师的 3D 小人」——
//   上传一张照片（要先勾选授权）→ AI 画 3 张 Q版立绘 → 挑一张 → 做成带贴图的 3D 模型（Hunyuan3D-2）→ 绑骨骼、让眼睛和嘴会动 → avatar.glb
//   用的是和捞捞PPT助手同一套「捞捞形象工坊」（app/ai3d/lao3d，Python，打包时从 pptassist/ai3d 拷过来）和 Hunyuan3D-2 整合包（约 10G，要 NVIDIA 显卡），
//   全部在这台电脑上跑，照片不上传。也可以直接导入做好的 avatar.glb（比如捞捞PPT助手里做的）。
//   随时可以一键删掉照片、立绘和模型。
//   形象库：做好的、导入的（avatar.glb、从 Blender 导入的）都放进库里，各起一个名字，随时换；捞小智用哪个（或者机器人）记在 avatar.json。
//   加入了捞捞（有邀请码登录过）的：还能把库里的形象给某个演说人用（比如赵老师换成导入的写实形象）；捞捞（机器人捞小智）的形象不让换。
//   每个形象记住配哪个声音（捞小智 / 赵老师这些捞捞里公开的演说人，或者老师自己的录音）：换上这个形象，声音跟着换。
//   分享：库里的形象一键分享到捞捞（要勾授权），加入了捞捞的其他电脑在「大家分享的形象」里一键下载、直接换上（连同配的声音）。
"use strict";
const fs = require("fs");
const crypto = require("crypto");
const path = require("path");
const PPT = (f) => require(path.join(__dirname, "ppt", f));
const IMG = ["png", "jpg", "jpeg", "webp"];

function create(o) {
  const dir = () => { const d = path.join(o.base(), "avatar"); fs.mkdirSync(d, { recursive: true }); return d; };
  const F = (...a) => path.join(dir(), ...a);
  const CFG = () => F("avatar.json");
  let cfg = null;
  const load = () => { if (!cfg) { try { cfg = JSON.parse(fs.readFileSync(CFG(), "utf8")); } catch (e) { cfg = {}; } } return cfg; };
  const save = () => { try { fs.writeFileSync(CFG(), JSON.stringify(load(), null, 1)); } catch (e) {} };
  const AI3D = o.ai3dMod || PPT("ai3d.js");
  const ai = (o.ai3dFactory || AI3D.create)({ lib: o.lib || path.join(__dirname, "ai3d").replace(/app\.asar([\\/])/, "app.asar.unpacked$1"), ...(o.ai3dOpt || {}) });
  const log = o.log || (() => {});
  const glb = () => F("out", "avatar.glb");
  const photo = () => IMG.map((e) => F("photo." + e)).find((f) => fs.existsSync(f)) || null;
  const figure = () => (fs.existsSync(F("figure.png")) ? F("figure.png") : null);
  const cands = () => { try { return fs.readdirSync(F("cands")).filter((f) => /\.png$/i.test(f)).sort().map((f) => F("cands", f)); } catch (e) { return []; } };
  const dataUrl = (f) => "data:image/png;base64," + fs.readFileSync(f).toString("base64");
  // 3D 引擎（Hunyuan3D-2 整合包）在哪：装过的记在 avatar.json；没记就看数据文件夹 ai/LaolaoAI-Hunyuan3D
  function engine() {
    const c = load(), tries = [c.hyDir, path.join(o.base(), "ai", "LaolaoAI-Hunyuan3D")].filter(Boolean);
    for (const d of tries) { const r = AI3D.inspect(d); if (r.ok && r.hy) return r; }
    return null;
  }
  // ---- 形象库：avatar/lib/<id>.glb；名字、哪来的记在 avatar.json 的 lib
  const LOCKED = new Set(["zhi", "laolao", "laolao-voice"]);   // 捞捞的形象不让换
  const keyed = () => { try { return !!(o.keyed && o.keyed()); } catch (e) { return false; } };
  const libF = (id) => F("lib", id + ".glb");
  function lib() {
    const c = load();
    if (!Array.isArray(c.lib)) {
      c.lib = [];
      // 以前只有一个（out/avatar.glb）：搬进库里
      if (fs.existsSync(glb())) {
        const it = { id: "a" + Date.now().toString(36), name: c.src && c.src.from === "blender" ? "从 Blender 导入的形象" : "我的 3D 小人", from: (c.src && c.src.from) || "build", at: Date.now() };
        fs.mkdirSync(F("lib"), { recursive: true }); fs.copyFileSync(glb(), libF(it.id));
        c.lib.push(it); if (c.use === "3d") c.current = it.id;
      }
      save();
    }
    c.lib = c.lib.filter((x) => (x.kind === "doll" ? !!x.spec : fs.existsSync(libF(x.id))));
    if (c.current && !c.lib.some((x) => x.id === c.current)) { c.current = null; c.use = "robot"; }
    for (const k of Object.keys(c.bind || {})) if (!c.lib.some((x) => x.id === c.bind[k])) delete c.bind[k];
    return c.lib;
  }
  const cleanName = (n) => String(n || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 24);
  // 物体名字里像人名的（有中文、不是一串乱码）拿来当默认名字
  const guessName = (meta = {}) => {
    // 先用这些物体共同的上级（Blender 里挂在「赵老师」下面的那种）；没有再从物体名字里找像人名的（部位的名字不算）
    if (meta.name && /[\u4e00-\u9fffA-Za-z]/.test(meta.name) && !/^[0-9a-f-]{8,}/i.test(meta.name)) return cleanName(meta.name);
    const ns = (meta.objects || []).map(String).filter((n) => /[\u4e00-\u9fff]/.test(n) && !/^[0-9a-f-]{8,}/i.test(n));
    const top = ns.find((n) => !/头|发|眼|嘴|唇|鼻|耳|眉|颊|脸|手|臂|袖|腿|脚|鞋|身|裙|衣|领|腰|胸|带|脖|颈/.test(n));
    return cleanName(top || "");
  };
  function add(b, meta = {}) {
    need(b.length > 12 && b.toString("ascii", 0, 4) === "glTF", "这不是 .glb 的 3D 模型文件");
    need(b.length < 200e6, "模型太大了（超过 200MB）");
    const L = lib(), c = load();
    const base = cleanName(meta.name) || { blender: "Blender 形象", import: "导入的形象", build: "照片做的 3D 小人" }[meta.from] || "形象";
    let name = base, k = 2;
    while (L.some((x) => x.name === name)) name = base + " " + k++;
    const it = { id: "a" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name, from: meta.from || "import", at: Date.now(), ...(meta.voice ? { voice: meta.voice } : {}), ...(meta.sharedFrom ? { sharedFrom: meta.sharedFrom } : {}) };
    fs.mkdirSync(F("lib"), { recursive: true }); fs.writeFileSync(libF(it.id), b);
    L.push(it); c.current = it.id; c.use = "3d"; save();
    return it;
  }
  // 上次从 Blender 导入的结果（show/blender/avatar-from-blender.glb）：库里删了 / 搞丢了也能从这里找回来
  let lastMemo = null;
  function lastBlender() {
    const f = o.blenderLast && o.blenderLast();
    if (!f) return null;
    let s; try { s = fs.statSync(f); } catch (e) { return null; }
    if (s.size < 12) return null;
    const key = f + ":" + s.size + ":" + s.mtimeMs + ":" + lib().map((x) => x.id).join(",");
    if (lastMemo && lastMemo.key === key) return lastMemo.v;
    const h = (file) => crypto.createHash("sha1").update(fs.readFileSync(file)).digest("hex");
    const hf = h(f);
    const inLib = lib().some((x) => { try { return fs.statSync(libF(x.id)).size === s.size && h(libF(x.id)) === hf; } catch (e) { return false; } });
    const v = inLib ? null : { file: f, at: s.mtimeMs, size: s.size };
    lastMemo = { key, v };
    return v;
  }
  function restoreBlender() {
    const v = lastBlender(); need(v, "没有可以找回的（上次从 Blender 导入的已经在列表里了，或者这台电脑上没导入过）");
    lastMemo = null;
    const it = add(fs.readFileSync(v.file), { from: "blender", name: "找回的 Blender 形象" });
    return { ...state(), added: it };
  }
  // 导出成普通的 .glb（文件名就是形象的名字），打开所在的文件夹：拿去 Blender 里「文件 → 导入 → glTF 2.0」就能接着改
  function exportItem(id) {
    const it = lib().find((x) => x.id === id); need(it, "库里没有这个形象");
    const d = F("导出"); fs.mkdirSync(d, { recursive: true });
    const f = path.join(d, it.name.replace(/[\\/:*?"<>|]/g, "_") + (it.kind === "doll" ? ".公仔.json" : ".glb"));
    if (it.kind === "doll") fs.writeFileSync(f, JSON.stringify({ laolaoDoll: 1, name: it.name, spec: it.spec }, null, 1)); else fs.copyFileSync(libF(id), f);
    if (o.reveal) o.reveal(f); else if (o.openPath) o.openPath(d);
    return { file: f };
  }
  function state() {
    const c = load(), e = engine(), L = lib();
    const cur = c.use === "3d" ? L.find((x) => x.id === c.current) : null;
    return { use: cur ? "3d" : "robot", current: cur ? cur.id : null, currentName: cur ? cur.name : null, has3d: L.length > 0,
      lib: L.map((x) => ({ id: x.id, name: x.name, from: x.from, at: x.at, kind: x.kind || "glb", ...(x.kind === "doll" ? { spec: x.spec } : {}), voice: x.voice || null, shared: x.shared || null, sharedFrom: x.sharedFrom || null })), keyed: keyed(), voices: voices(), voice: c.voice || null, lastBlender: (() => { try { const v = lastBlender(); return v ? { at: v.at } : null; } catch (e) { return null; } })(), bind: keyed() ? { ...(c.bind || {}) } : {}, locked: [...LOCKED],
      engine: !!e, ready: !!(e && setupDone()), consent: c.consent || null,
      photo: !!photo(), cands: cands().length, figure: !!figure(), busy: ai.state().busy, step: ai.state().cmd || null };
  }
  const need = (cond, msg) => { if (!cond) throw new Error(msg); };
  // ---- 声音：能选的（捞捞里公开的演说人 + 老师自己的录音），每个形象记一个；换上形象时把声音也换上
  function voices() {
    let sp = []; try { sp = (o.voices && o.voices()) || []; } catch (e) {}
    const out = sp.map((x) => ({ key: x.key, label: x.key === "laolao-voice" ? "捞小智的声音" : (x.label || x.key.replace(/^speaker-/, "")) + "的声音", ready: !!x.ready, lite: !!x.lite }));
    if (!out.some((x) => x.key === "laolao-voice")) out.unshift({ key: "laolao-voice", label: "捞小智的声音", ready: true, lite: false });
    let t = null; try { t = o.teacherVoice ? o.teacherVoice() : null; } catch (e) {}
    out.push({ key: "teacher", label: "老师自己的录音", ready: !!(t && t.ready), local: true });
    return out;
  }
  async function applyVoice(v) {
    if (!v || !o.applyVoice) return null;
    try { return await o.applyVoice(v); } catch (e) { log("换声音没成：" + e.message); return null; }
  }
  // 给一个形象（或者机器人：id = "robot"）配声音；正在用的就马上换
  async function setVoice(id, v) {
    v = String(v || "");
    need(voices().some((x) => x.key === v), "没有这个声音");
    const c = load();
    if (id === "robot") c.robotVoice = v;
    else { const it = lib().find((x) => x.id === id); need(it, "库里没有这个形象"); it.voice = v; }
    save();
    const s = state();
    if ((id === "robot" && s.use !== "3d") || s.current === id) { await applyVoice(v); c.voice = v; save(); }
    return state();
  }
  // 装 3D 引擎：下整合包（国内存储优先）、解压，再装工坊要的 Python 包（画立绘的 4bit 引擎等）
  // 组件版本：2 = 加了上色组件（custom_rasterizer、mesh_processor）。以前装好的（1）再跑一次 setup 补上
  const SETUP_VER = 2;
  const setupDone = () => { const c = load(); return !!c.setupOk && (c.setupVer || 1) >= SETUP_VER; };
  // 上色组件在 GitHub Actions 里编好（.github/workflows/hy3d-wheels.yml → Release「hy3d-wheels」），这里下到 ai/hy3d-wheels
  const REL = "hangyuan2024-hue/class-calendar", TAG = "hy3d-wheels";
  const WHEELS = ["custom_rasterizer-0.1-cp312-cp312-win_amd64.whl", "mesh_processor.cp312-win_amd64.pyd"];
  const GHX = ["https://ghfast.top/", "https://gh-proxy.com/", ""];
  async function fetchWheels(say = () => {}) {
    const dir = path.join(o.base(), "ai", "hy3d-wheels");
    fs.mkdirSync(dir, { recursive: true });
    let names = WHEELS;
    try {
      const r = await (o.fetch || fetch)(`https://api.github.com/repos/${REL}/releases/tags/${TAG}`, { headers: { accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(10000) });
      if (r.ok) { const a = ((await r.json()).assets || []).map((x) => x.name).filter((n) => /^(custom_rasterizer-.*\.whl|mesh_processor.*\.pyd)$/.test(n)); if (a.length) names = a; }
    } catch (e) { log("查上色组件的发布没成（用固定的文件名）：" + e.message); }
    const DL = PPT("dl.js");
    for (const n of names) {
      const dest = path.join(dir, n);
      if (fs.existsSync(dest)) continue;
      say("下载上色组件 " + n + "…");
      try { await (o.download || DL.download)(GHX.map((g) => `${g}https://github.com/${REL}/releases/download/${TAG}/${n}`), dest, {}); }
      catch (e) { log("上色组件 " + n + " 没下来：" + e.message); }
    }
    return dir;
  }
  async function install(say = () => {}) {
    let e = engine();
    if (!e) {
      const INSTALL = PPT("installer.js"), MIRROR = PPT("mirror.js");
      const r = await (o.install || INSTALL.install)("hy3d", path.join(o.base(), "ai"), { mirror: MIRROR.create(o.mirrorOpt || {}), gpu: o.gpuName ? o.gpuName() : "", onMsg: (m) => say(typeof m === "string" ? m : m.msg || m.text || "", m) });
      load().hyDir = r.dir; save();
      e = engine(); need(e, "3D 引擎装好了，但是找不到 Hunyuan3D-2 的代码：删掉 ai/LaolaoAI-Hunyuan3D 重新装");
    }
    if (!setupDone()) {
      say("安装画立绘、做 3D 要用的组件（第一次要几分钟）…");
      const wd = await fetchWheels(say);
      await ai.run(e, ["setup"], (m) => say(m.msg || "", m), wd ? { LAO3D_WHEEL_DIR: wd } : {});
      const c = load(); c.setupOk = Date.now(); c.setupVer = SETUP_VER; save();
    }
    say("3D 引擎准备好了", { done: true });
    return state();
  }
  // 上传照片：必须先勾选授权（照片里的人是本人，或者已经得到本人同意）
  async function setPhoto(consent) {
    need(consent && consent.ok, "要先勾选：照片里是我本人，或者我已经得到照片里的人同意，只用来做捞小智的形象");
    const f = o.pickFile ? await o.pickFile(IMG, "选一张老师的照片（正脸、光线好、只有一个人）", "照片") : null;
    if (!f) return null;
    need(fs.statSync(f).size <= 20e6, "照片太大了（超过 20MB）");
    for (const e of IMG) fs.rmSync(F("photo." + e), { force: true });
    fs.copyFileSync(f, F("photo." + path.extname(f).slice(1).toLowerCase().replace("jpeg", "jpg")));
    load().consent = { at: Date.now(), by: String(consent.by || "").slice(0, 40), ...(consent.cloud ? { cloud: Date.now() } : {}), ...(consent.ali ? { ali: Date.now() } : {}), ...(consent.tripo ? { tripo: Date.now() } : {}) }; save();
    return state();
  }
  // AI 画 3 张 Q版立绘（要 NVIDIA 显卡，几分钟）
  //   优先用这台电脑的 AI 引擎（ComfyUI + Qwen-Image-Edit-2511，模型从国内存储下，和「画 Q版」任务、捞捞PPT助手同一套）；
  //   没装 AI 引擎才用 3D 工坊自己的画法（diffusers，模型要从 Hugging Face / hf-mirror 下，国内网络经常连不上）
  async function comfyReady() { try { return !!(o.comfy && (await o.comfy.ready())); } catch (e) { return false; } }
  async function stylizeComfy(opt, say) {
    const WF = PPT("workflows.js"), work = F("comfy");
    fs.rmSync(work, { recursive: true, force: true }); fs.mkdirSync(work, { recursive: true });
    const src = photo(), local = path.join(work, "photo" + path.extname(src).toLowerCase());
    fs.copyFileSync(src, local);
    const ctx = { dir: work, onMsg: (m) => say(typeof m === "string" ? m : m.msg || m.text || "画 Q版立绘…", m && m.p != null ? { p: m.p } : undefined) };
    say("用 AI 引擎画 Q版立绘（ComfyUI，第一次启动要一两分钟）…", { p: 0.02 });
    const info = await o.comfy.call("info", {}, ctx);
    const up = await o.comfy.call("upload", { path: path.basename(local), as: "avatar-photo" + path.extname(local) }, ctx);
    const n = Math.max(1, Math.min(4, parseInt(opt.n) || 3));
    const g = WF.portrait({ photo: up.name, style: "toy", batch: n, fast: opt.quality !== "best", seed: 1 + Math.floor(Math.random() * (2 ** 31 - 2)) }, (k) => (info.models && info.models[k]) || WF.MODELS[k].name);
    const r = await o.comfy.call("run", { graph: g, kind: "画 Q版立绘" }, ctx);
    const imgs = (r.files || []).filter((f) => /\.(png|jpe?g|webp)$/i.test(f));
    need(imgs.length, "AI 引擎没画出图来：看看日志里的报错");
    imgs.slice(0, n).forEach((f, i) => fs.copyFileSync(f, F("cands", `cand-${i + 1}.png`)));
    fs.rmSync(work, { recursive: true, force: true });
  }
  async function stylize(opt = {}, say = () => {}) {
    const viaComfy = await comfyReady(), e = engine();
    if (!viaComfy) need(e && load().setupOk, "先装好 3D 引擎");   // 画立绘只要第一版组件
    need(photo(), "先上传老师的照片");
    fs.rmSync(F("cands"), { recursive: true, force: true }); fs.mkdirSync(F("cands"), { recursive: true });
    if (viaComfy) { await stylizeComfy(opt, say); return cands().map(dataUrl); }
    await ai.run(e, ["stylize", "--photo", photo(), "--out", F("cands"), "--n", String(Math.max(1, Math.min(4, parseInt(opt.n) || 3))), "--quality", opt.quality === "fast" ? "fast" : "best", "--clothes", ["style", "photo"].includes(opt.clothes) ? opt.clothes : "guochao"], (m) => say(m.msg || "", m));
    return cands().map(dataUrl);
  }
  function choose(i) { const c = cands()[parseInt(i)]; need(c, "没有这一张"); fs.copyFileSync(c, F("figure.png")); return dataUrl(F("figure.png")); }
  // 做成 3D（Hunyuan3D-2，几分钟）→ 绑骨骼、让眼睛和嘴会动 → avatar.glb，换上
  async function build(opt = {}, say = () => {}) {
    const e = engine(); need(e && load().setupOk, "先装好 3D 引擎");
    need(figure(), "先挑一张 Q版立绘");
    if (!setupDone()) await install(say);   // 以前装的没有上色组件：先补上
    fs.mkdirSync(F("gen"), { recursive: true }); fs.mkdirSync(F("out"), { recursive: true });
    const raw = F("gen", "raw.glb"); fs.rmSync(raw, { force: true });
    // Hunyuan3D-2 的模型（造型约 5G、上色约 7G，第一次做才下）：捞捞国内存储里有就先从那里下（工坊 lao3d/fetch.py 读这份清单）
    const env = {};
    try {
      const MIRROR = PPT("mirror.js"), mir = MIRROR.create(o.mirrorOpt || {}), map = {};
      for (const x of await mir.list()) if (/^hy3d:/.test(x.model || "")) map[x.model.slice(5)] = { urls: mir.sources(x).filter((u) => typeof u === "string"), size: x.size || 0, sha256: x.sha256 || "" };
      if (Object.keys(map).length) { fs.writeFileSync(F("gen", "mirror.json"), JSON.stringify(map)); env.LAO3D_MIRROR = F("gen", "mirror.json"); }
    } catch (x) { log("读国内存储的清单没成：" + x.message); }
    // 做 3D 要整块显卡：画立绘用的 AI 引擎（ComfyUI）、本地大模型、看图引擎都先关掉（6G 的卡上它们占着 1～3G，上色就不够了）
    if (o.gpuFree) { say("先腾出显卡…"); try { await o.gpuFree(); } catch (x) { log("腾显卡没成：" + x.message); } }
    const to3d = () => ai.run(e, ["to3d", "--image", figure(), "--out", raw, "--quality", opt.quality === "fast" ? "fast" : "best"], (m) => say(m.msg || "", m), env);
    try { await to3d(); }
    catch (x) {
      // 上色组件不在（整合包换过、被杀毒软件删了……）：重装一次组件再做
      if (!/NO_TEXGEN|custom_rasterizer|mesh_processor/.test(x.message || "")) throw x;
      const c = load(); c.setupVer = 1; save();
      await install(say);
      await to3d();
    }
    const r = await ai.run(e, ["build", "--src", raw, "--out", F("out")], (m) => say(m.msg || "", m));
    need(fs.existsSync(glb()), "3D 小人没做出来");
    const it = add(fs.readFileSync(glb()), { from: "build" });
    return { ...state(), added: it, warn: r.warn || [], notes: r.notes || [] };
  }
  // 导入做好的 avatar.glb（捞捞PPT助手「AI 3D 形象」做出来的那个）
  async function importGlb() {
    const f = o.pickFile ? await o.pickFile(["glb"], "选一个做好的 3D 形象（avatar.glb）", "3D 形象") : null;
    if (!f) return null;
    const b0 = fs.readFileSync(f);
    need(b0.length > 1000 && b0.toString("ascii", 0, 4) === "glTF", "这不是 .glb 的 3D 模型文件");
    const nm = path.basename(f).replace(/\.glb$/i, "");
    const it = add(fs.readFileSync(f), { from: "import", name: /^avatar$/i.test(nm) ? "" : nm });
    return { ...state(), added: it };
  }
  // 从 Blender 导入的人物（core/blender_avatar.py 做好的 avatar.glb）：换上
  function importFile(f, meta = {}) {
    const b = fs.readFileSync(f);
    need(b.length > 1000 && b.toString("ascii", 0, 4) === "glTF", "做出来的不是 .glb 文件");
    const it = add(b, { from: "blender", name: guessName(meta) });
    return { ...state(), added: it };
  }
  // 用哪个：库里的 id；"3d" = 最近用的那个（老的叫法）；别的 = 机器人。这个形象配了声音的，声音一起换
  async function use(kind) {
    const L = lib(), c = load();
    if (kind && kind !== "robot" && kind !== "3d") { need(L.some((x) => x.id === kind), "库里没有这个形象"); c.current = kind; c.use = "3d"; }
    else if (kind === "3d" && L.length) { if (!L.some((x) => x.id === c.current)) c.current = L[L.length - 1].id; c.use = "3d"; }
    else c.use = "robot";
    save();
    // 机器人没单独配过声音：从配了别的声音的形象换回机器人时，用回捞小智的声音
    const it = c.use === "3d" ? L.find((x) => x.id === c.current) : null, v = it ? it.voice : c.robotVoice || (c.voice ? "laolao-voice" : null);
    if (v) { const ok = await applyVoice(v); if (ok !== null && v !== c.voice) { c.voice = v; save(); } }   // 每次都真的换一下：别处改过声音的话，这里记的和实际用的会对不上
    return state();
  }
  function rename(id, name) {
    const it = lib().find((x) => x.id === id); need(it, "库里没有这个形象");
    const n = cleanName(name); need(n, "名字不能是空的");
    need(!lib().some((x) => x.id !== id && x.name === n), "已经有一个叫「" + n + "」的了");
    it.name = n; save(); return state();
  }
  function remove(id) {
    const L = lib(), c = load(), i = L.findIndex((x) => x.id === id); need(i >= 0, "库里没有这个形象");
    L.splice(i, 1); fs.rmSync(libF(id), { force: true });
    if (c.current === id) { c.current = null; c.use = "robot"; }
    for (const k of Object.keys(c.bind || {})) if (c.bind[k] === id) delete c.bind[k];
    save(); return state();
  }
  // 给演说人用（只有加入了捞捞的能用；捞捞自己的不让换）：id 为空 = 换回演说人原来的样子
  function bind(persona, id) {
    need(keyed(), "加入捞捞（用邀请码登录）以后才能把形象给演说人用");
    const k = String(persona || ""); need(k && !LOCKED.has(k), "捞捞的形象不能换");
    const c = load(); c.bind = c.bind || {};
    if (id) { need(lib().some((x) => x.id === id), "库里没有这个形象"); c.bind[k] = id; } else delete c.bind[k];
    save(); return state();
  }
  // 现在用 3D 小人的话，给界面 glb 的内容（base64）
  function model() { const s = state(), it = s.use === "3d" ? lib().find((x) => x.id === s.current) : null; return it && it.kind !== "doll" ? fs.readFileSync(libF(it.id)).toString("base64") : null; }
  // 现在的样子：机器人（null）/ 公仔（参数，界面直接捏出来）/ 3D 模型（glb，界面另外用 showAvatarModel 拿）
  function look() { const s = state(), it = s.use === "3d" ? lib().find((x) => x.id === s.current) : null; return !it ? null : it.kind === "doll" ? { kind: "doll", id: it.id, name: it.name, spec: it.spec } : { kind: "glb", id: it.id, name: it.name }; }
  function lookFor(persona) {
    if (!keyed() || LOCKED.has(String(persona))) return null;
    const id = (load().bind || {})[persona], it = id && lib().find((x) => x.id === id);
    return !it ? null : it.kind === "doll" ? { kind: "doll", id: it.id, name: it.name, spec: it.spec } : { kind: "glb", id: it.id, name: it.name };
  }
  // ---- Q版公仔（默认推荐）：程序直接捏出来的 3D 小人（avatar3d.js 的公仔），骨骼、表情是为动画专门做的，又轻又稳
  //   参数：发型、刘海、发色、肤色、眼镜、耳环、上衣颜色、新中式 / 日常、裙子 / 裤子、鞋；存在 avatar.json 的 lib 里（没有 glb 文件）
  const HAIR = ["short", "bob", "long", "flare", "ponytail", "bun", "curly"];
  const hex = (v, d) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(v == null ? "" : v).trim()); return m ? "#" + m[1].toLowerCase() : d; };
  function cleanDoll(v = {}) {
    return {
      faceStyle: "doll", body: v.body === "tall" ? "tall" : "chibi",
      hairStyle: HAIR.includes(v.hairStyle) ? v.hairStyle : "bob", bangs: ["full", "side", "middle", "none"].includes(v.bangs) ? v.bangs : "full",
      hair: hex(v.hair, "#2a1b14"), skin: hex(v.skin, "#f3cfb3"), eye: hex(v.eye, "#2b1d18"), eyeStyle: v.eyeStyle === "smile" ? "smile" : "open",
      glasses: !!v.glasses, glassesColor: hex(v.glassesColor, "#3b3b46"), earrings: !!v.earrings, blush: v.blush !== false,
      outfit: v.outfit === "guochao" ? "guochao" : "modern", top: hex(v.top, "#f3f5fb"), bottom: v.bottom === "skirt" ? "skirt" : "pants", pants: hex(v.pants, "#3b4a6b"), shoes: hex(v.shoes, "#2f3650"),
    };
  }
  function addDoll(spec, meta = {}) {
    const L = lib(), c = load();
    const base = cleanName(meta.name) || "我的 Q版公仔";
    let name = base, k = 2;
    while (L.some((x) => x.name === name)) name = base + " " + k++;
    const it = { id: "d" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name, from: meta.from || "doll", kind: "doll", at: Date.now(), spec: cleanDoll(spec), ...(meta.voice ? { voice: meta.voice } : {}), ...(meta.sharedFrom ? { sharedFrom: meta.sharedFrom } : {}) };
    L.push(it); c.current = it.id; c.use = "3d"; save();
    return it;
  }
  async function dollNew(opt = {}) {
    const it = addDoll(opt.spec || {}, { name: opt.name, voice: opt.voice });
    if (opt.voice) { try { await setVoice(it.id, opt.voice); } catch (e) {} }
    return { ...state(), added: it };
  }
  function dollSave(id, spec, name) {
    const it = lib().find((x) => x.id === id); need(it && it.kind === "doll", "这不是公仔形象");
    it.spec = cleanDoll(spec);
    if (name != null) { const n = cleanName(name); if (n && !lib().some((x) => x.id !== id && x.name === n)) it.name = n; }
    save(); return { ...state(), saved: it };
  }
  // 照片 → 公仔：AI 看一眼照片，认出发型、发色、肤色、眼镜、衣服颜色（照片发到捞捞服务器 → 智谱看图，不保存）；认不出来的用常见的
  const LOOK_PROMPT = '看这张照片里的人（只有一个人就看他 / 她；有几个人看最中间、最大的那个），要把他 / 她做成一个 Q版 3D 公仔。只回一行 JSON，不要别的字：' +
    '{"gender":"女或男","hairStyle":"short（短发，男生常见）| bob（齐耳到齐肩的短发）| long（过肩直长发）| flare（过肩、发尾外翻或大波浪）| ponytail（扎马尾）| bun（盘发、丸子头）| curly（卷发）",' +
    '"bangs":"full（齐刘海）| side（斜刘海）| middle（中分）| none（没有刘海、额头露出来）","hair":"#rrggbb 发色","skin":"#rrggbb 肤色（取脸颊亮处）","glasses":true 或 false,"glassesColor":"#rrggbb 镜框颜色",' +
    '"earrings":true 或 false,"top":"#rrggbb 上衣主色","bottom":"pants（裤子）| skirt（裙子；看不到下身就按 pants）","pants":"#rrggbb 裤子或裙子的颜色","shoes":"#rrggbb 鞋的颜色（看不到就用 #2f3650）"}';
  function parseLook(t) {
    const m = /\{[\s\S]*\}/.exec(String(t || "")); need(m, "AI 没认出来照片里的人：换一张正脸、光线好的照片，或者直接自己捏");
    let j; try { j = JSON.parse(m[0]); } catch (e) { throw new Error("AI 回的格式不对：再点一次，或者直接自己捏"); }
    const hs = String(j.hairStyle || "").split(/[\s|（(]/)[0];
    const male = /男|male|man/i.test(String(j.gender || ""));
    return cleanDoll({ ...j, hairStyle: HAIR.includes(hs) ? hs : male ? "short" : "bob", bangs: String(j.bangs || "").split(/[\s|（(]/)[0], bottom: String(j.bottom || "").startsWith("skirt") ? "skirt" : "pants", outfit: "modern" });
  }
  async function dollFromPhoto(opt = {}) {
    need(o.vision, "这台电脑认不了照片：先在左下角「账号」里登录捞捞课程表的老师账号，或者直接自己捏一个");
    if (!photo() || opt.newPhoto) { const s = await setPhoto(opt.consent); if (!s) return null; }
    need(opt.consent && opt.consent.look, "要先勾选：照片会发给 AI 看一眼（经过捞捞的服务器，只用来认发型、颜色，不保存）");
    const img = shrink(photo(), false);
    const url = "data:image/" + (img[0] === 0x89 ? "png" : "jpeg") + ";base64," + img.toString("base64");
    const t = await o.vision(url, LOOK_PROMPT);
    const spec = parseLook(t);
    const it = addDoll(spec, { name: opt.name || "照片捏的公仔", from: "photo-doll", voice: opt.voice });
    if (opt.voice) { try { await setVoice(it.id, opt.voice); } catch (e) {} }
    return { ...state(), added: it };
  }
  // 某个演说人换成了库里的形象：给界面它的 glb（没换、没加入捞捞、是捞捞：null）
  function modelFor(persona) {
    if (!keyed() || LOCKED.has(String(persona))) return null;
    const id = (load().bind || {})[persona]; lib();
    const it = id && lib().find((x) => x.id === id);
    return it && it.kind !== "doll" && fs.existsSync(libF(id)) ? fs.readFileSync(libF(id)).toString("base64") : null;
  }
  // 一键删除：照片、立绘、3D 模型都删掉，授权记录也撤回
  function wipe() {
    for (const d of ["cands", "gen", "out"]) fs.rmSync(F(d), { recursive: true, force: true });
    for (const e of IMG) fs.rmSync(F("photo." + e), { force: true });
    fs.rmSync(F("figure.png"), { force: true });
    const c = load(); delete c.consent; c.wiped = Date.now();
    // 用照片做的那些也删（导入的、从 Blender 来的不是照片做的，留着）
    for (const it of lib().filter((x) => x.from === "build")) { fs.rmSync(libF(it.id), { force: true }); }
    lib(); if (c.use !== "3d" || !c.current) c.use = "robot"; save();
    return state();
  }
  // ---- 分享到捞捞 / 下载别人分享的（要加入捞捞）
  const api = (p, b) => { need(keyed() && o.api, "加入捞捞（用邀请码登录）以后才能分享、下载形象"); return o.api(p, b); };
  const http = () => o.fetch || fetch;
  const sha256 = (b) => crypto.createHash("sha256").update(b).digest("hex");
  async function share(id, opt = {}) {
    need(opt.consent === true, "要先勾选授权：形象里的人是我本人，或者我已经得到本人同意给捞捞里的其他人用");
    const it = lib().find((x) => x.id === id); need(it, "库里没有这个形象");
    const b = it.kind === "doll" ? Buffer.from(JSON.stringify({ laolaoDoll: 1, name: it.name, spec: it.spec })) : fs.readFileSync(libF(id)), voice = it.voice && it.voice !== "teacher" ? it.voice : "laolao-voice";   // 老师自己的录音只在本机，不跟着分享
    const r = await api("/api/avatar/share", { name: it.name, voice, size: b.length, sha256: sha256(b), consent: true });
    if (r.url) {
      const up = await http()(r.url, { method: "PUT", body: b });
      need(up.ok, "上传没成（" + up.status + "）：过一会儿再点");
      await api("/api/avatar/shared", { id: r.id });
    }
    it.shared = { id: r.id, at: Date.now(), voice }; save();
    return { ...state(), sharedId: r.id, voiceNote: it.voice === "teacher" ? "老师自己的录音不会分享出去：别人下载以后用捞小智的声音" : "" };
  }
  async function unshare(id) {
    const it = lib().find((x) => x.id === id); need(it && it.shared, "这个形象没有分享过");
    await api("/api/avatar/unshare", { id: it.shared.id });
    delete it.shared; save(); return state();
  }
  async function sharedList() {
    const r = await api("/api/avatar/list", {});
    const have = new Set(lib().map((x) => x.sharedFrom).filter(Boolean)), mine = new Set(lib().map((x) => x.shared && x.shared.id).filter(Boolean));
    const vl = Object.fromEntries(voices().map((v) => [v.key, v.label]));
    return (r.items || []).map((x) => ({ ...x, have: have.has(x.id) || mine.has(x.id), voiceLabel: vl[x.voice] || "捞小智的声音" }));
  }
  async function fetchShared(sid, say = () => {}) {
    const ex = lib().find((x) => x.sharedFrom === sid);
    if (ex) { await use(ex.id); return { ...state(), added: ex, again: true }; }
    const g = await api("/api/avatar/get", { id: sid });
    say(`下载「${g.name}」（${Math.max(1, Math.round(g.size / 1e6))}M）…`);
    const r = await http()(g.url); need(r.ok, "下载没成（" + r.status + "）：过一会儿再点");
    const b = Buffer.from(await r.arrayBuffer());
    need(sha256(b) === g.sha256, "下载的文件不完整：再点一次");
    let dj = null; if (b[0] === 0x7b) { try { dj = JSON.parse(b.toString("utf8")); } catch (e) {} }
    const it = dj && dj.laolaoDoll ? addDoll(dj.spec || {}, { from: "shared", name: g.name, voice: g.voice, sharedFrom: sid }) : add(b, { from: "shared", name: g.name, voice: g.voice, sharedFrom: sid });
    await use(it.id);   // 换上，声音一起换
    say("换上了「" + it.name + "」", { done: true });
    return { ...state(), added: it };
  }
  // ---- 云端做（默认）：普通老师的电脑没有大显卡，画立绘、做 3D 交给腾讯混元，绑骨骼在调度中心做；这台电脑只上传一张图、下载做好的形象
  //   要加入捞捞；照片上传前要勾「云端」那一条授权；每天有次数限制（调度中心定）
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const POLL = o.pollMs || 4000;
  // 图压小：长边 1600、jpg（立绘是 png 透明底，保持 png；太大才转 jpg）
  function shrink(file, keepPng) {
    const b = fs.readFileSync(file);
    if (o.shrink) return o.shrink(b, keepPng);
    try {
      const { nativeImage } = require("electron");
      let im = nativeImage.createFromBuffer(b); const sz = im.getSize(), k = 1600 / Math.max(sz.width, sz.height);
      if (k < 1) im = im.resize({ width: Math.round(sz.width * k), height: Math.round(sz.height * k), quality: "best" });
      if (keepPng) { const p = im.toPNG(); if (p.length < 2.8e6) return p; }
      return im.toJPEG(88);
    } catch (e) { return b; }
  }
  // 云端做形象走哪个口令：捞捞课程表的老师账号（o.cloudApi，宿主管）；老的写法（测试里）用加入捞捞的口令
  const capi = (p, b) => (o.cloudApi ? o.cloudApi(p, b) : o.api(p, b));
  const cget = (p) => (o.cloudGet ? o.cloudGet(p) : o.apiGet(p));
  const cloudReady = () => (o.cloudReady ? o.cloudReady() : keyed() && !!o.api);
  async function cloudInfo() {
    if (!cloudReady()) return { on: false, needLogin: true, why: "云端做形象只给老师用：用捞捞课程表的老师账号登录就能用" };
    try {
      const r = await capi("/api/avatar/cloud/info", { ali: true, tripo: true });
      if (r.needLogin) return r;
      return r.on ? { ...r, who: r.who || (o.cloudWho ? o.cloudWho() : null) } : { ...r, why: r.why || "服务器还没开通云端做形象（管理员要先配腾讯云密钥）" };
    } catch (e) { return { on: false, why: "连不上调度中心：" + e.message, needLogin: /登录/.test(e.message) }; }
  }
  async function calLogin(account, password) { need(o.calLogin, "这一版还不能用课程表账号登录"); const r = await o.calLogin(account, password); return { ...state(), cal: r, cloud: await cloudInfo() }; }
  async function calLogout() { if (o.calLogout) await o.calLogout(); return { ...state(), cloud: await cloudInfo() }; }
  // 交给云端以后先记下来（任务号、接下来要做什么）：捞小智中途关了，下次打开按这个接着取
  function notePend(id, v) { const c = load(); c.cloudPend = { ...(c.cloudPend || {}) }; if (v) c.cloudPend[id] = v; else delete c.cloudPend[id]; save(); }
  // 定制：风格、衣服、发型、表情、补充说明、画几张、先挑再做、PBR 材质（存在这台电脑上，下次接着用）
  const STYLE0 = { style: "q", face: "smile", glasses: "auto", clothes: "", hair: "", extra: "", n: 2, pick: true, pbr: true };
  function style(v) {
    const c = load();
    if (v && typeof v === "object") {
      const t = (x, n) => String(x == null ? "" : x).replace(/[\r\n]/g, " ").slice(0, n);
      c.style = { style: ["q", "cartoon", "clay", "real"].includes(v.style) ? v.style : "q", face: ["smile", "natural", "laugh"].includes(v.face) ? v.face : "smile", glasses: ["auto", "no", "yes"].includes(v.glasses) ? v.glasses : "auto",
        clothes: t(v.clothes, 40), hair: t(v.hair, 30), extra: t(v.extra, 60), n: Math.max(1, Math.min(3, +v.n || 2)), pick: v.pick !== false, pbr: v.pbr !== false };
      save();
    }
    return { ...STYLE0, ...(c.style || {}) };
  }
  async function cloudRun(kind, file, keepPng, say, label, then) {
    const img = shrink(file, keepPng), st = style();
    const { id } = await capi("/api/avatar/cloud/start", { kind, consent: true, ...(((load().consent || {}).ali) ? { ali: true } : {}), ...(((load().consent || {}).tripo) ? { tripo: true } : {}), image: img.toString("base64"), ...(kind === "draw" ? { style: { style: st.style, face: st.face, glasses: st.glasses, clothes: st.clothes, hair: st.hair, extra: st.extra } } : { pbr: st.pbr }) });
    notePend(id, { kind, at: Date.now(), ...(then || {}) });
    return waitJob(id, kind, say, label);
  }
  async function waitJob(id, kind, say, label) {
    const t0 = Date.now(); let netErr = 0;
    for (;;) {
      if (cancelled) throw new Error("已经停了");
      // 网断了一下、服务器在重启：接着等（服务器那边照样在做），连着 5 分钟问不到才算
      let j;
      try { j = await capi("/api/avatar/cloud/job", { id }); netErr = 0; }
      catch (e) {
        if (/没有这个任务|登录|只给老师用/.test(String(e.message))) throw e;
        if (!netErr) netErr = Date.now();
        if (Date.now() - netErr > 5 * 60e3) throw new Error(label + "：连不上捞捞服务器（" + e.message + "）。服务器那边还在做，网络好了重新打开捞小智会自动取回来");
        say(`${label}：网络不太好，接着等…`, { p: kind === "draw" ? 0.2 : 0.6 });
        await sleep(Math.max(POLL, 3000)); continue;
      }
      if (j.status === "done") return j;
      if (j.status === "fail") { notePend(id, null); throw new Error(label + "没成：" + (j.error || "云端没做出来")); }
      say(`${label}：${j.step || "处理中"}（${Math.round((Date.now() - t0) / 1000)} 秒）`, { p: kind === "draw" ? 0.2 : 0.6 });
      // 排队、重交、绑骨骼都由服务器管（太久没做完它会说）；这里只防万一：画 40 分钟、做 3D 90 分钟还没好就先不等了，下次打开捞小智接着取
      if (Date.now() - t0 > (kind === "draw" ? 40 : 90) * 60e3) throw new Error(label + "等了太久，先不等了：服务器还在做，下次打开捞小智会自动取回来");
      await sleep(POLL);
    }
  }
  // 下载做好的文件：断了重来几次
  const fetchFile = async (id, name) => { let last; for (let k = 0; k < 4; k++) { try { return await cget(`/api/avatar/cloud/file/${id}/${name}`); } catch (e) { last = e; await sleep(2000 * (k + 1)); } } throw last; };
  let cancelled = false;
  // 云端画立绘：一张（不满意再画）
  // 授权：界面上勾的「云端」那一条（opt.consent.cloud）记下来；以前勾过的也算
  function cloudConsent(opt) { const c = load(); if (opt && opt.consent && opt.consent.cloud) { c.consent = { ...(c.consent || { at: Date.now() }), cloud: Date.now(), ...(opt.consent.ali ? { ali: Date.now() } : {}), ...(opt.consent.tripo ? { tripo: Date.now() } : {}) }; save(); } return !!(c.consent && c.consent.cloud); }
  async function cloudDraw(say = () => {}, opt = {}) {
    need(photo(), "先选一张老师的照片");
    const c0 = load(); cloudConsent(opt); need(c0.consent && c0.consent.cloud, "要先勾选：照片会上传到捞捞的服务器和云端（阿里云、Tripo、腾讯云）处理");
    cancelled = false;
    // 画几张（定制里选，1～3 张，每张算一次）；第一张设成要做 3D 的那张，老师可以换
    const n = Math.max(1, Math.min(3, +(opt.n || (opt.then && opt.then.auto ? 1 : style().n)) || 1)), first = cands().length;
    for (let k = 0; k < n; k++) {
      const j = await cloudRun("draw", photo(), false, say, n > 1 ? `画立绘（第 ${k + 1} / ${n} 张）` : "画立绘", opt.then);
      await takeDraw(j);
    }
    if (n > 1 && cands()[first]) fs.copyFileSync(cands()[first], F("figure.png"));
    say("立绘画好了", { p: 0.4 });
    return cands().map(dataUrl);
  }
  async function takeDraw(j) {
    fs.mkdirSync(F("cands"), { recursive: true });
    const n = cands().length, to = F("cands", `cand_${String(n).padStart(2, "0")}.png`);
    fs.writeFileSync(to, await fetchFile(j.id, j.files[0]));
    fs.copyFileSync(to, F("figure.png"));
    await took(j.id);
  }
  async function took(id) { notePend(id, null); try { await capi("/api/avatar/cloud/took", { id }); } catch (e) {} }
  // 云端做 3D：立绘 → 腾讯混元生3D → 调度中心绑骨骼 → 下载 avatar.glb，放进形象库换上
  async function cloudBuild(opt = {}, say = () => {}) {
    const src = opt.src || figure();
    need(src, "先有一张 Q版立绘");
    const c0 = load(); cloudConsent(opt); need(c0.consent && c0.consent.cloud, "要先勾选：照片会上传到捞捞的服务器和云端（阿里云、Tripo、腾讯云）处理");
    cancelled = false;
    const j = await cloudRun("make", src, true, say, "做 3D", opt.voice ? { voice: opt.voice } : null);
    return takeMake(j, opt, say);
  }
  async function takeMake(j, opt = {}, say = () => {}) {
    let b;
    if (j.rigged) b = await fetchFile(j.id, "avatar.glb");
    else {
      // 服务器没法绑骨骼：这台电脑装了 3D 工坊就在这里绑；没有就说清楚
      const e = engine(); need(e, "云端做好了 3D，但服务器还不能绑骨骼（管理员要在服务器上装 numpy、scipy、opencv）");
      fs.mkdirSync(F("gen"), { recursive: true }); fs.mkdirSync(F("out"), { recursive: true });
      fs.writeFileSync(F("gen", "raw.glb"), await fetchFile(j.id, "raw.glb"));
      await ai.run(e, ["build", "--src", F("gen", "raw.glb"), "--out", F("out"), "--keep-face", "--smooth", "0.4", "--tag", "cloud"], (m) => say(m.msg || "", m));
      b = fs.readFileSync(glb());
    }
    const it = add(b, { from: "build", ...(opt.voice ? { voice: opt.voice } : {}) });
    if (opt.voice) { try { await setVoice(it.id, opt.voice); } catch (e) {} }
    await took(j.id);
    say("3D 小人做好了，已经换上", { done: true });
    return { ...state(), added: it };
  }
  // 捞小智重新打开：上次交给云端、还没取回来的（服务器那边捞小智关着也会做完）接着取；一键做画完立绘就关了的，接着做 3D
  async function cloudResume(say = () => {}) {
    if (!cloudReady()) return null;
    const list = await capi("/api/avatar/cloud/pending", {});
    if (!list || !list.length) return null;
    cancelled = false;
    const mine = load().cloudPend || {};
    let urls = null, added = null, out = null;
    for (const p of list) {
      const m = mine[p.id] || {};
      if (p.kind === "draw") {
        const j = await waitJob(p.id, "draw", say, "接着取上次画的立绘");
        await takeDraw(j); urls = cands().map(dataUrl);
        if (m.auto) { say("立绘取回来了，接着做 3D", { p: 0.5 }); out = await cloudBuild({ voice: m.voice }, say); added = out.added; }
      } else {
        const j = await waitJob(p.id, "make", say, "接着取上次做的 3D");
        out = await takeMake(j, { voice: m.voice }, say); added = out.added;
      }
    }
    return { ...state(), resumed: list.length, ...(added ? { added } : {}), ...(urls ? { cands: urls } : {}) };
  }
  // ---- 一键做：选照片（要授权）→ 没装 3D 引擎就装 → 画 3 张 Q版立绘 → 用第 1 张做 3D → 换上；配好声音。中间哪一步不满意都能在「分步做」里单独重来
  async function auto(opt = {}, say = () => {}) {
    if (opt.cloud) {
      // 云端：选照片 → 云端画立绘 → 云端做 3D、调度中心绑骨骼 → 换上
      const ci = await cloudInfo(); need(ci.on, ci.why || "云端做形象现在用不了");
      need(opt.consent && opt.consent.ok && opt.consent.cloud, "要先勾选授权：照片会上传到捞捞的服务器和云端（阿里云、Tripo、腾讯云）处理");
      if (!photo() || opt.newPhoto) { const s = await setPhoto(opt.consent); if (!s) return null; }
      // 混元生图没额度（它没有免费额度）：跳过画立绘——之前画好的立绘还在就用它，没有就直接拿照片做 3D（写实一些，不是 Q版）
      const noQuota = (e) => (e && e.code === "NOQUOTA") || /没有额度|资源不足|资源包/.test(String((e && e.message) || e));
      let urls = [], src = null, note = "";
      if (ci.can && ci.can.draw === false) note = "skip";
      else {
        // 默认先让老师挑：画好几张立绘就停下，挑一张满意的再做 3D（定制里能改成一口气做完）
        const pick = opt.pick != null ? !!opt.pick : style().pick;
        try { urls = await cloudDraw(say, pick ? { n: style().n } : { then: { auto: true, ...(opt.voice ? { voice: opt.voice } : {}) } }); } catch (e) { if (!noQuota(e)) throw e; note = "skip"; }
        if (pick && !note) { say("立绘画好了：挑一张满意的，点「用这张立绘做 3D」；都不满意就改改定制、点「再画立绘」", { p: 0.5 }); return { ...state(), cands: urls, needPick: true }; }
      }
      if (note) {
        src = !opt.newPhoto && figure() ? figure() : photo();
        note = src === photo() ? "混元生图还没开通（没有额度），这次直接用照片做 3D：会写实一些，不是 Q版。开通混元生图以后就是先画 Q版再做" : "混元生图还没开通（没有额度），这次用之前画好的立绘做 3D";
        say(note, { p: 0.4 });
      }
      const r = await cloudBuild({ voice: opt.voice, ...(src ? { src } : {}) }, say);
      return { ...r, cands: urls, ...(note ? { notes: [note] } : {}) };
    }
    if (!photo() || opt.newPhoto) { const s = await setPhoto(opt.consent); if (!s) return null; }
    if (!state().ready) { say("第一次要先装 3D 引擎（约 3.5G 下载，只装这一次）…", { p: 0.02 }); await install(say); }
    say("画 Q版立绘…", { p: 0.3 });
    const urls = await stylize({ n: opt.n || 3 }, say);
    need(urls.length, "立绘没画出来");
    choose(0);
    say("做成 3D 小人…", { p: 0.6 });
    const r = await build(opt, say);
    if (opt.voice && r.added) { try { await setVoice(r.added.id, opt.voice); } catch (e) { log("配声音没成：" + e.message); } }
    return { ...state(), added: r.added, cands: urls, notes: r.notes || [] };
  }
  const figureUrl = () => { const f = figure() || cands()[0]; return f ? dataUrl(f) : null; };   // 挑好的那张立绘（还没挑就第一张）
  return { figureUrl, state, install, setPhoto, stylize, choose, build, importGlb, importFile, use, rename, remove, bind, model, modelFor, restoreBlender, exportItem, wipe, voices, setVoice, share, unshare, sharedList, fetchShared, auto, cloudInfo, cloudDraw, cloudBuild, cloudResume, style, look, lookFor, dollNew, dollSave, dollFromPhoto, cleanDoll, parseLook, calLogin, calLogout, cancel: () => { cancelled = true; return ai.cancel(); }, cands: () => cands().map(dataUrl) };
}

// 界面用的几个功能（算力客户端、捞小智电脑版共用）：进度用 send({ type: "avatar", text, p }) 报给界面
function handlers(av, send) {
  const say = (m, x) => send({ type: "avatar", text: String(m || ""), p: x && x.p != null ? x.p : null, done: !!(x && x.done) });
  return {
    showAvatar: async () => av.state(),
    showAvatarInstall: async () => av.install(say),
    showAvatarPhoto: async (consent) => av.setPhoto(consent),
    showAvatarStylize: async (opt) => av.stylize(opt || {}, say),
    showAvatarCands: async () => av.cands(),
    showAvatarFigure: async () => av.figureUrl(),
    showAvatarChoose: async (i) => av.choose(i),
    showAvatarBuild: async (opt) => av.build(opt || {}, say),
    showAvatarImport: async () => av.importGlb(),
    showAvatarUse: async (k) => av.use(k),
    showAvatarModel: async () => av.model(),
    showAvatarLook: async () => av.look(),
    showAvatarLookFor: async (persona) => av.lookFor(persona),
    showAvatarDollNew: async (opt) => av.dollNew(opt || {}),
    showAvatarDollSave: async (id, spec, name) => av.dollSave(id, spec, name),
    showAvatarDollFromPhoto: async (opt) => av.dollFromPhoto(opt || {}),
    showAvatarModelFor: async (persona) => av.modelFor(persona),
    showAvatarRename: async (id, name) => av.rename(id, name),
    showAvatarRemove: async (id) => av.remove(id),
    showAvatarBind: async (persona, id) => av.bind(persona, id),
    showAvatarRestoreBlender: async () => av.restoreBlender(),
    showAvatarExport: async (id) => av.exportItem(id),
    showAvatarWipe: async () => av.wipe(),
    showAvatarCancel: async () => av.cancel(),
    showAvatarVoice: async (id, v) => av.setVoice(id, v),
    showAvatarShare: async (id, opt) => av.share(id, opt || {}),
    showAvatarUnshare: async (id) => av.unshare(id),
    showAvatarShared: async () => av.sharedList(),
    showAvatarFetch: async (sid) => av.fetchShared(sid, say),
    showAvatarAuto: async (opt) => av.auto(opt || {}, say),
    showAvatarCloud: async () => av.cloudInfo(),
    showCalLogin: async (a, p) => av.calLogin(a, p),
    showCalLogout: async () => av.calLogout(),
    showAvatarCloudDraw: async (opt) => av.cloudDraw(say, opt || {}),
    showAvatarCloudResume: async () => av.cloudResume(say),
    showAvatarStyle: async (v) => av.style(v),
    showAvatarCloudBuild: async (opt) => av.cloudBuild(opt || {}, say),
  };
}
module.exports = { create, handlers };
