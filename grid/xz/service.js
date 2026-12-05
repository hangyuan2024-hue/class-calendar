// 捞小智电脑版 · 后台：只有捞小智用得到的部分（本地大模型、声音、成品展示「捞小智」），不带训练网的任何东西
//   · 大模型、声音组件第一次用时从国内镜像下载（和捞捞算力用的是同一套下载代码）
//   · 训练、考试通过的新版模型：从公开发布清单（https://dl.laolaokechengbiao.cn/dl/models/manifest.json）自动下载、换上
//   · 这里不领任务、不跑训练配方、不连调度中心的接口；只读那份公开清单
"use strict";
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const APP = path.join(__dirname, "..", "app");
const LLMW = require(path.join(APP, "llmw"));
const GSVW = require(path.join(APP, "gsvw"));
const Region = require(path.join(APP, "region"));

const PUB = "https://dl.laolaokechengbiao.cn";
const SOURCES = [PUB + "/dl/models/manifest.json"];

// GPT-SoVITS 的整合包放在路径里有中文或空格的文件夹会出错：用户名是中文时换到公共文件夹
function pickBase(user) {
  const ok = (p) => /^[\x20-\x7e]+$/.test(p) && !/\s/.test(p);
  if (ok(user)) return user;
  const pub = process.platform === "win32" ? path.join(process.env.PUBLIC || "C:\\Users\\Public", "LaolaoXiaozhi") : path.join(require("os").tmpdir(), "LaolaoXiaozhi");
  return ok(pub) ? pub : user;
}

// 显卡名字、显存（G）：nvidia-smi 问一下（没有 NVIDIA 显卡就是空的）
function gpuName() {
  return new Promise((ok) => {
    if (process.platform !== "win32") return ok({ name: "", vram: 0 });
    execFile("nvidia-smi", ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"], { windowsHide: true, timeout: 8000 }, (e, out) => {
      const [name, mb] = String(e ? "" : out || "").split(/\r?\n/)[0].split(",").map((x) => x.trim());
      ok({ name: name || "", vram: +mb ? Math.round((+mb / 1024) * 10) / 10 : 0 });
    });
  });
}

function createXz(o) {
  const user = o.user;
  fs.mkdirSync(user, { recursive: true });
  const CFG = path.join(user, "xiaozhi.json");
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(CFG, "utf8")); } catch (e) {}
  const save = () => { try { fs.writeFileSync(CFG, JSON.stringify(cfg, null, 1)); } catch (e) {} };
  const base = () => { const b = cfg.dataDir || o.dataDir || pickBase(user); fs.mkdirSync(b, { recursive: true }); return b; };
  const send = o.send || (() => {});
  const logFile = path.join(user, "xiaozhi.log");
  const log = (m) => { try { fs.appendFileSync(logFile, `${new Date().toISOString()} ${m}\n`); } catch (e) {} };

  const region = (o.regionFactory || Region.create)({ get: () => cfg.region, set: (v) => { cfg.region = v; save(); }, pref: () => "auto" });
  const regionNow = () => { try { return region.current(); } catch (e) { return "cn"; } };
  if (!o.noDetect) { const t = setTimeout(() => { try { region.detect().catch(() => {}); } catch (e) {} }, 20000); t.unref && t.unref(); }
  const mirror = (() => { try { return require(path.join(APP, "ppt", "mirror.js")).create({ region: regionNow }); } catch (e) { return null; } })();
  let gpu = "", vram = 0;
  gpuName().then((g) => { gpu = g.name; vram = g.vram; }).catch(() => {});

  // 捞捞模型仓库：和捞小智（捞捞算力）、PPT 助手共用一份大模型和声音组件（core/modelstore.js）
  const store = o.store || (!o.sharedStore ? null : (() => { try { return require(path.join(APP, "ppt", "modelstore.js")).create({ app: "捞小智电脑版" }); } catch (e) { return null; } })());
  const llm = (o.llmFactory || LLMW.create)({ exe: o.llamaExe, base, store, mirror, region: regionNow, ...(o.llmOpt || {}) });
  // 看图引擎（app/eyes.js）用的第二个 llama-server：和对话大模型分开，端口 18300
  const eyesLlm = (o.eyesLlmFactory || LLMW.create)({ exe: o.llamaExe, base, store, mirror, region: regionNow, port: 18300, ...(o.eyesLlmOpt || {}) });
  if (store) { const t = setTimeout(() => { try { if (llm.running && llm.running()) return; store.sweep([path.join(base(), "llm")]); } catch (e) {} }, 20000); t.unref && t.unref(); }
  const gsv = (o.gsvFactory || GSVW.create)({ base, store, get: () => cfg.gsv, set: (v) => { cfg.gsv = { ...(cfg.gsv || {}), ...v }; save(); }, gpuName: () => gpu,
    mirrorOpt: { region: regionNow }, beforeStart: async () => { try { llm.stop(); } catch (e) {} }, ...(o.gsvOpt || {}) });
  // 形象卡片（avatar.js）：照片做 3D、导入 glb、Blender 导入的人物都交给它
  const avatarCard = require(path.join(APP, "avatar")).create({ base, pickFile: o.pickFile, reveal: o.reveal, openPath: o.openPath, blenderLast: () => path.join(base(), "show", "blender", "avatar-from-blender.glb"), gpuName: () => gpu, mirrorOpt: { region: regionNow }, log });
  const show = (o.showFactory || require(path.join(APP, "show")).create)({
    dir: () => path.join(base(), "show"), server: () => "", llm, eyesLlm, log, send: (e) => send("show", e),
    captureScreen: o.captureScreen,
    pcDriver: o.pcDriver, documents: o.documents,
    notify: o.notify, attention: o.attention,
    // 几条线同时做的事件：交给操控台（app/console.js），第一次拆好时自动打开
    onMulti: (e) => { try { o.onMulti && o.onMulti(e); } catch (x) {} },
    renderPage: o.renderPage,
    browserAdapter: o.browserAdapter,
    avatarImport: (f, r) => avatarCard.importFile(f, r),
    modelsOpt: { sources: o.sources || SOURCES, ...(o.modelsOpt || {}) },
    busy: () => null, used: () => true,
    gsvDir: () => { const r = gsv.inspect((cfg.gsv || {}).dir) || gsv.find(path.join(base(), "ai", "LaolaoAI-GPT-SoVITS")) || (store && store.pack("gsv") ? gsv.inspect(store.pack("gsv")) : null); return r ? r.dir : null; },
    llmName: async () => { if (!mirror) return null; try { const hit = (await mirror.model("llmMain"))[0]; return hit && hit.name; } catch (e) { return null; } },
    gsvEnsure: (say) => gsv.ensure((m) => say(m)), base, vram: () => vram,
    ...(o.showOpt || {}) });

  const st = async () => ({ ...(await show.state()), paused: false, joined: true, fullscreen: o.isFullscreen ? !!o.isFullscreen() : false, app: { version: o.version || "", trial: true } });
  const H = {
    showState: st,
    async showSend(text, ids, opt) { await show.send(text, ids, opt || {}); return st(); },
    showAttach: async (name, bytes) => show.attach(name, bytes),
    // 插件页「本地模型」：仓库里有哪些模型（谁什么时候用过）、整合包装在哪、现在开着什么
    showLocalModels: async () => { if (!store) return { on: false }; const L = store.list(); return { on: true, ...L, running: { llm: !!(llm.running && llm.running()), gb: llm.loadedGB ? llm.loadedGB() : 0 } }; },
    showLocalPrune: async () => { if (!store) throw new Error("这个版本没有模型仓库"); return store.prune(60, []); },
    showLocalOpen: async () => { if (store) o.openPath && o.openPath(store.dir()); return true; },
    // 本机文件夹：选一个（文件留在原地，捞小智用到再去读）/ 不用了
    showFolderPick: async () => { const d = o.pickFolder ? await o.pickFolder() : null; if (!d) return show.folderInfo(); return show.folderSet(d); },
    showFolderClear: async () => show.folderSet(null),
    showFolderOpen: async () => { const i = show.folderInfo(); if (i.root) o.openPath && o.openPath(i.root); return i; },
    // 新闻、图片、视频卡片上的按钮：只开国内网站（websearch.isCn）；play = 在小窗口里播放
    showOpenUrl: async (u, how) => { const W = show.web(); if (!W.isCn(String(u || ""))) throw new Error("只打开国内网站的链接"); if (how === "play" && o.openVideo) o.openVideo(u); else o.openExternal && o.openExternal(u); return true; },
    // 捞小智做出来的文件：open 打开、reveal 在文件夹里看、save 另存到别处
    showFileOpen: async (name, how) => { const f = show.outFile(name); if (how === "reveal") o.reveal && o.reveal(f); else if (how === "save") return o.saveCopy ? o.saveCopy(f) : (o.reveal && o.reveal(f), null); else o.openPath && o.openPath(f); return true; },
    // 回答下面「这个来源不对」：网站信誉 -1、用过它的知识卡片作废（core/research.js）
    showSourceBad: async (u) => show.sourceBad(String(u || "")),
    showStop: async () => show.stop(),
    showReset: async () => show.reset(),
    showChats: async () => show.chatList(),
    showChatOpen: async (id) => show.chatOpen(id),
    showChatRemove: async (id) => show.chatRemove(id),
    showChatRename: async (id, t) => show.chatRename(id, t),
    async showRole(r) { await show.setRole(r); return st(); },
    async showCheck() { await show.fuse("手动"); return st(); },
    async showApprove(id, ok) { await show.approve(id, ok); return st(); },
    async showCampusReset() { await show.campusReset(); return st(); },
    async showOpenPpt(reveal) { const lp = show.lastPpt(); if (!lp || !fs.existsSync(lp.file)) throw new Error("还没有做好的 PPT"); if (reveal) o.reveal && o.reveal(lp.file); else o.openPath && o.openPath(lp.file); return true; },
    showSlides: async (rev) => show.slides(rev),
    async showPptExam() { const r = await show.pptExam(); return { exam: r, state: await st() }; },
    async showPptTheme(k) { await show.pptTheme(String(k)); return true; },
    async showPptUndo() { return show.pptUndo(); },
    async showPickPpt() { const f = o.pickFile ? await o.pickFile(["pptx"], "打开一份 PPT（.pptx），让捞小智改", "PowerPoint") : null; if (!f) return null; await show.openPpt(f); return st(); },
    showSpeak: async (text) => show.speak(text),
    // 讲课视频插件：用捞小智现在的声音配一段（不管「念出来」开没开）；捞小智刚做 / 刚改的那份 PPT
    // 思维导图电脑版：导图库（和网站 / 课程表电脑版同一个）、打开、存、上课实时导图
    showMapList: async () => show.mapList(),
    showMapOpen: async (id) => show.mapOpen(String(id || "")),
    showMapSave: async (b) => show.mapSave(b && typeof b === "object" ? b : {}),
    showMapLive: async (b) => show.mapLive(b && typeof b === "object" ? b : {}),
    showMapLiveMap: async (b) => show.mapLiveMap(b && typeof b === "object" ? b : {}),
    showMapTree: async (m) => show.mapTree(m),
    showMm: async (op, ...args) => show.mmOp(String(op || ""), args),
    showMmAi: async (op, b) => show.mmAi(String(op || ""), b),
    showSpeakFor: async (text) => show.speak(String(text || "").slice(0, 2000), { force: true }),
    showLastPpt: async () => { const l = show.lastPpt(); return l && l.file ? { file: l.file, title: l.title, pages: l.pages } : null; },
    showHear: async (b64) => show.hear(b64),
    async showCall(on) { show.setCall(!!on); return st(); },
    setShowSpeak: async (on) => show.setSpeak(on),
    async showActive(on) { show.setActive(!!on); return st(); },
    async showPause() { return st(); },
    async showInstallVoice() { await gsv.ensure((m) => send("show", { type: "note", text: m })); return st(); },
    showCheckup: async (b) => show.checkupView(b),
    showCheckupScan: async (a) => show.checkupScan(a || {}),
    showCheckupConfig: async (c) => show.checkupConfig(c),
    async showCheckupImport() { const f = o.pickFile ? await o.pickFile(["json", "csv", "txt"], "导入检测结果（合作方导出的 JSON，或 Excel 另存的 CSV）", "检测结果") : null; if (!f) return null; const r = show.checkupImport(f); return { added: r.added, view: show.checkupView() }; },
    async showCheckupDemo() { show.checkupDemo(); return show.checkupView(); },
    async showCheckupWipe() { show.checkupWipe(); return show.checkupView(); },
    async showCheckupRemove(id) { show.checkupRemove(id); return show.checkupView(); },
    showCheckupPhoto: async (f) => show.checkupPhoto(f),
    async showFullscreen(on) { if (o.fullscreen) o.fullscreen(!!on); return !!on; },
    ...require(path.join(APP, "avatar")).handlers(avatarCard, (e) => send("show", e)),
    showPrep: async () => show.prepStatus(),
    showPrepRun: async (opt) => show.prepRun(opt || {}),
    showEyesWarm: async () => show.eyesWarm(),
    showEyesInfo: async () => show.eyesInfo(),
    async showVoicePref(v) { return show.setVoicePref(v); },
    async showSpeaker(k) { return show.setSpeaker(k); },
    async showPersonaGlb(i) { return show.personaGlb(i); },
    showVoiceTest: async () => show.voiceTest(),
    showApi: async () => show.apiInfo(),
    showApiEnsure: async () => show.apiEnsure(),
    // Blender：捞小智当中转站（状态 / 打开 / 选 blender.exe / 插件文件 / 给外面的 AI 的接入配置）
    showBlender: async () => show.blenderStatus(),
    showBlenderOpen: async () => show.blenderOpen(),
    showBlenderPreview: async (view) => show.blenderPreview(view),
    // 内置浏览器：现在截一张、把窗口拿出来给老师（登录、扫码、自己点）、清掉登录记录
    showBrowserPreview: async () => show.browserPreview(),
    showAvatarBlender: async (opt) => show.avatarFromBlender(opt),
    showBrowserOpen: async () => show.browserShow(),
    showBrowserClear: async () => show.browserClear(),
    async showBlenderPickExe() { const f = o.pickFile ? await o.pickFile(process.platform === "win32" ? ["exe"] : ["*"], "找到 blender.exe（一般在 C:\\Program Files\\Blender Foundation 里）", "Blender") : null; if (!f) return null; show.blenderSetExe(f); return show.blenderStatus(); },
    async showBlenderAddon() { const f = show.blenderAddon(); if (o.reveal) o.reveal(f); return f; },
    showBlenderMcp: async () => show.blenderMcp(),
    // 安全：操作电脑前的确认框（回答）、设置里的「每次问 / 始终允许 / 不允许」
    showPermit: async (id, choice) => show.permitAnswer(id, choice),
    permitList: async () => show.permitList(),
    permitSet: async (k, p) => show.permitSet(k, p),
    permitReset: async () => show.permitReset(),
    // 经验地图：学到了什么、对不对（窗口里的数据走这里；设置页的按钮打开窗口）
    showExpMap: async (op, a) => show.expMap(op, a),
    showExpMapOpen: async (app) => ({ ok: !!(o.openExpMap && o.openExpMap(app)) }),
    // 操控台（几条线同时做）
    showConsoleOpen: async () => ({ ok: !!(o.openConsole && o.openConsole()) }),
    showConsoleState: async () => show.consoleState(),
    showConsoleAct: async (op, a) => show.consoleAct(op, a),
    showConsoleStage: async (r, big) => show.consoleStage(r, big),
    // 定时任务
    showTasks: async () => show.scheduleList(),
    showTaskAdd: async (a) => show.scheduleAdd(a),
    showTaskUpdate: async (id, a) => show.scheduleUpdate(id, a),
    showTaskRemove: async (id) => { show.scheduleRemove(id); return show.scheduleList(); },
    showTaskRun: async (id) => show.scheduleRun(id),
    async showTaskPickBlend() { return o.pickFile ? o.pickFile(["blend"], "选要打开的 Blender 文件（.blend）", "Blender 文件") : null; },
    // 捞小智的大脑：本机模型 / 云端（DeepSeek）
    showCloud: async () => show.cloudInfo(),
    async showCloudSet(patch) { show.cloudSet(patch || {}); return st(); },
    showCloudTest: async (v) => show.cloudTest(v),
    showCloudModels: async (id) => show.cloudModels(id),
    async showTeam(on) { show.setTeam(on); return st(); },
    // 老师的声音：选一段老师的录音（要先勾授权）→ 自动听写、截一段当参考 → 捞小智用老师的声音说话
    async showTeacherVoicePick(consent) { const f = o.pickFile ? await o.pickFile(["wav", "mp3", "m4a", "aac", "flac", "ogg", "opus", "wma", "amr", "mp4", "mov"], "选一段老师的录音（安静的地方、自然说几句话，几十秒到几分钟都行）", "录音") : null; if (!f) return null; return show.teacherVoiceFrom(f, consent); },
    showTeacherVoice: async () => show.teacherVoice(),
    showTeacherVoiceText: async (t) => show.teacherVoiceText(t),
    showTeacherVoicePreview: async () => show.teacherVoicePreview(),
    showTeacherVoiceWipe: async () => show.teacherVoiceWipe(),
    showKbImport: async () => show.kbImport(),
    showWebExam: async (mode) => show.webExam(mode),
    showVoiceExam: async () => show.voiceExam(),
    showApiConnect: async () => show.apiConnect(),
    showApiDisconnect: async () => show.apiDisconnect(),
    showKb: async (open) => { const k = await show.kb(); if (open) o.openPath && o.openPath(k.dir); return k; },
    // ---------- 设置（左下角）：大脑和本地模型的卡片挪过去了，这里是存储位置、开机启动、关窗口留在后台 ----------
    settingsGet: async () => settingsView(),
    async settingsSet(patch) {
      patch = patch || {};
      if (patch.autostart != null) { cfg.autostart = !!patch.autostart; try { o.setAutostart && o.setAutostart(cfg.autostart); } catch (e) {} }
      if (patch.tray != null) cfg.tray = !!patch.tray;
      save(); return settingsView();
    },
    async settingsOpen(what) { const v = settingsView(); const f = { data: v.dataDir, store: v.storeDir, log: logFile }[what]; if (!f) throw new Error("没有这个位置"); if (what === "log") o.reveal && o.reveal(f); else o.openPath && o.openPath(f); return true; },
    // 数据换个地方放：对话、定时任务、知识库这些（show 文件夹）复制过去；声音组件这种大的不搬（用到时重新装）；重启后生效
    async settingsMoveData() {
      const d = o.pickDir ? await o.pickDir("选一个新的文件夹放捞小智的数据（路径里最好不要有中文和空格）") : null;
      if (!d) return null;
      const to = path.join(d, "LaolaoXiaozhi"), from = base();
      if (path.resolve(to) === path.resolve(from)) throw new Error("就是现在这个位置");
      if (!/^[\x20-\x7e]+$/.test(to) || /\s/.test(to)) throw new Error("路径里有中文或空格：声音组件在这种路径下会出错，换一个文件夹");
      fs.mkdirSync(to, { recursive: true });
      if (fs.existsSync(path.join(from, "show"))) fs.cpSync(path.join(from, "show"), path.join(to, "show"), { recursive: true });
      cfg.dataDir = to; save();
      return { dataDir: to, restart: true, note: "对话、定时任务、知识库都复制过去了；声音组件这类大的没搬，用到时会重新准备。重启捞小智后生效（旧文件夹确认没问题再自己删）" };
    },
    relaunch: async () => { if (o.relaunch) o.relaunch(); return true; },
    // PPT 讲课（原 PPT助手）那一块在窗口里的位置：主进程放界面
    openSite: async () => { o.openExternal && o.openExternal("https://www.laolaokechengbiao.cn/xiaozhi/"); return true; },
  };
  function settingsView() {
    return { version: o.version || "", dataDir: base(), storeDir: store ? store.dir() : null, logFile, autostart: !!cfg.autostart, tray: cfg.tray !== false, platform: process.platform };
  }
  return { H, show, llm, gsv, settings: () => settingsView(), shutdown: () => { try { show.shutdown(); } catch (e) {} try { llm.stop(); } catch (e) {} } };
}

module.exports = { createXz, SOURCES, pickBase };
