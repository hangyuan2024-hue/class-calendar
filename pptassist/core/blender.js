// 捞小智 ↔ Blender：捞小智当中转站，把老师的话（和外面接进来的 AI 的请求）变成 Blender 里的操作
//   Blender 那边：core/blender_addon.py（连接插件），在 Blender 里开一个只听本机的小服务，连接信息写在 ~/.laolao/blender-link.json
//   这边：找到 / 打开 Blender、连上、给智能体一套 Blender 工具（看场景、跑代码、查接口、快照、渲染、撤销、导入导出）
//   云端大模型（DeepSeek 等）写 Blender 的 Python 代码最容易错在「版本不同、接口改名、要界面上下文」：
//     · 插件里带一套 lx 帮手（加形状、上材质、打关键帧、转台、镜头），代码短、不踩版本差异
//     · 出错时回报出错的那一行和改法提示，模型照着改了再跑（规则里写了一步一步来、每步都核对）
//     · blender_api 直接问这台 Blender：某个操作有哪些参数、某个节点有哪些接口，不靠猜
//     · blender_look 拍一张快照，本机能看图的模型说说画面里有什么（DeepSeek 看不了图），对照目标检查
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const LINK = () => process.env.LAOLAO_BLENDER_LINK || path.join(os.homedir(), ".laolao", "blender-link.json");
const ADDON_SRC = path.join(__dirname, "blender_addon.py");
const AVATAR_SRC = path.join(__dirname, "blender_avatar.py");   // 人物 → 捞小智的形象（在 Blender 里跑）
// 写在模型代码里就拒绝（插件那边也查一遍）：只操作 Blender 里的东西，不碰电脑上的文件、不联网、不开程序
const BAD = /\b(subprocess|os\.system|os\.popen|os\.remove|os\.unlink|os\.rmdir|shutil\.rmtree|shutil\.move|socket|urllib|requests|http\.client|ctypes|__import__|importlib|open_mainfile|quit_blender|sys\.exit)\b/;

const RULES = `用 Blender（老师电脑上开着的 Blender，通过 blender_ 开头的工具操作）：
0. 最要紧的一条：对方要做 / 搭 / 建 / 改 / 摆任何 3D 的东西（一间教室、一个木桶、一座房子、给它上色、做个动画……），就直接用 blender_ 工具在 Blender 里动手做出来，不要只讲「按 Shift+A 再……」这种操作步骤（除非对方明确问「怎么操作」「教我」）。Blender 没连上就先 blender_open。
1. 先看再动：不清楚场景里有什么就先 blender_scene（selected 是老师在 Blender 里选中的：老师说「这个」「选中的」就是它）；要改某个物体先 blender_object 看它的位置、包围盒（box）、材质。
   改已有的东西用 blender_edit（挪、转、缩放、设尺寸、放到谁上面、贴着谁、换材质、改名），删东西用 blender_delete——不要为了改一点点就删掉重建，也不要动老师没说的物体。
2. 先想清楚再做：在回答里列 3～8 步的计划，每步写清要做的部件和真实尺寸（米）。然后一步一个 blender_run，每段代码只做一个部件或一件事、不超过 60 行，跑完看返回的 changes / printed / auto_fixed 对不对，再做下一步。
3. 做得像、做得好看（质量要求）：
   · 用真实尺寸：门 0.9×2.1 米、墙厚 0.2、层高 2.8～3、课桌 1.2×0.6 高 0.75、椅子坐高 0.45、窗台 0.9、人 1.7。东西之间留合理间距。
   · 拼成一个整体，不要零零散散：每个部件都要贴着它该贴的东西——墙立在地面 / 地基上，屋顶的底面 = 墙顶的高度，门窗嵌在墙里，家具放在地板上。
     先算好每个部件的底面高度再放（lx.box / lx.cyl 的 at=(x, y, 底面高度)），拿不准就用 lx.on(部件, "托着它的东西") / lx.next_to(部件, "旁边的东西", side=) 贴上去。
   · 先搭主体（地基 → 墙 → 屋顶），检查拼好了再加细节（门窗、台阶、装饰），最后才是周围的东西（树、路、灯）。周围的东西别离主体太远。
   · 每个物体都要上材质，优先用 preset（木头 / 地板 / 砖墙 / 白墙 / 混凝土 / 石头 / 瓦片 / 玻璃 / 水 / 金属 / 金 / 塑料 / 布 / 皮革 / 草地 / 泥土 / 黑板 / 屏幕），比纯色真实得多。
   · 方的东西加 bevel=0.01～0.03 倒角；圆的 lx.smooth。门窗用 lx.cut 在墙上挖洞再放门窗。重复的（一排桌子、一排窗）用循环或 lx.array。
   · 细节决定像不像：房子要有门、窗、屋顶、台阶；桌子要有桌面和四条腿。宁可多做几个小部件。
   · 起中文名字，一个整体（一张桌子、一栋房子）用 lx.group 放进一个集合。
   · 最后 lx.studio()（室外加 ground="草地"，室内 style="soft"）把灯光、环境、镜头一次弄好。
4. 写代码优先用 lx 帮手（代码里直接用 lx.xxx，不用 import）：
   lx.box(名字, size=(长x, 宽y, 高z), at=(x, y, 底面z), rot=(角度), bevel=, preset=, color=) 按真实尺寸放长方体（墙、地板、桌面、柜子）
   lx.cyl(名字, r=半径, h=高, at=(x, y, 底面z), preset=, color=, cone=False) 圆柱 / 圆锥（柱子、桌腿、树干）
   lx.add("cube|sphere|ico|cylinder|cone|plane|torus|monkey|text|empty", name=, size=, loc=(x,y,z 中心), rot=, scale=, text=) 其它形状
   lx.mat(物体或名字, preset="木头", color="#RRGGBB"或"红", metallic=, roughness=, emission=, strength=, alpha=, scale=纹理疏密) 上材质
   lx.cut(墙, 洞的形状) 挖门洞窗洞 · lx.bevel(物体, 0.02) · lx.smooth(物体) · lx.array(物体, count, offset=(x,y,z)) · lx.group(集合名, 物体…)
   lx.ground(size=30, preset="草地") · lx.studio(style="day|soft|night|studio", ground=None) 一键灯光环境镜头 · lx.check() 自查
   lx.light("SUN|POINT|AREA|SPOT", energy=, loc=, look_at=) · lx.camera(loc=, look_at=, lens=) · lx.frame_all(view="iso|front|top|left") · lx.world(color, strength)
   lx.key(物体, 帧, location=, rotation=(角度), scale=, interp="LINEAR|BEZIER") 关键帧 · lx.frames(开始, 结束, fps) · lx.turntable(目标, frames=120) 转台展示
   lx.modifier(物体, "SUBSURF|BEVEL|SOLIDIFY|ARRAY|MIRROR|BOOLEAN", 参数=值) · lx.parent(子, 父) · lx.delete(名字) · lx.clear() · lx.obj("名字")
   帮手不够用再写 bpy：优先 bpy.data 的写法（bpy.ops 常常因为没有界面上下文报错）；拿不准某个属性 / 参数 / 节点接口叫什么，先 blender_api 查，不要猜。
   要把结果带回来就赋值给 result（比如 result = [o.name for o in D.objects]），print 的内容也会带回来。auto_fixed 是插件替你按这台 Blender 的版本改过的写法，下次照新写法写。
5. 出错了：看返回的 error、line、code_line、hints，只改出错的地方再跑；同一个错连着 3 次改不好，就换个做法（或者 blender_undo 撤掉重来），并告诉老师卡在哪。
6. 每搭完一个整体（主体、一组家具）就 blender_check：issues 里的悬空、散开都要用 blender_edit 的 on / next_to 修好（不要重建）。交差之前再 blender_look（四视图），对照老师要的检查比例、位置、颜色、有没有缺部件；geometry 是算出来的，最准，和看图说的冲突时信 geometry。
7. 要图 / 视频：blender_render（still 一张图、animation 一段 mp4）；只是看看效果用 blender_look，别动不动就渲染（慢）。动画先 lx.frames 定好帧数。
8. 坐标：Z 朝上，单位是米；角度一律写度数（lx 帮手自己换算）。
9. 不要动老师没说的东西；要清空场景、删很多东西之前先问一句。不能碰电脑上的文件和网络：存文件、导入导出用 blender_file。
11. 老师说把 Blender 里的人物（比如赵老师的形象）「导入成捞小智的形象 / 换成这个形象 / 让它动起来」：用 blender_avatar（先 blender_scene 看看人物是哪些物体；老师选中了就直接导）。躺着、侧着、背对着都会自动摆正（返回的 fixed 说了怎么转的），不用先在 Blender 里转。看返回的 parts 和 warn：胳膊、手、眼睛、嘴认错或者没认出来，就按物体名字用 parts 指定再导一次。导好告诉老师认出了什么、会不会眨眼张嘴。
10. 每做完一步用一句话说做了什么；全部做完总结一下，告诉老师在 Blender 里怎么看（按小键盘 0 看镜头、空格播放动画）。`;

// 模型传代码的写法不一（code / script / python / source，还有整段带着 ```）：都认
const codeOf = (a) => { let c = String((a && (a.code || a.script || a.python || a.source || a.code_str)) || ""); const m = /^\s*```[\w+-]*\s*\n([\s\S]*?)\n?\s*```\s*$/.exec(c); if (m) c = m[1]; return c; };
const namesOf = (a) => { const v = a && (a.objects != null ? a.objects : a.name); return v == null || v === "" || (Array.isArray(v) && !v.length) ? "选中的物体" : (Array.isArray(v) ? v : [v]).slice(0, 4).join("、") + (Array.isArray(v) && v.length > 4 ? " 等 " + v.length + " 个" : ""); };
const STR = { type: "string" }, NUM = { type: "number" }, INT = { type: "integer" };

function create(o = {}) {
  const dir = () => (typeof o.dir === "function" ? o.dir() : o.dir);
  const log = (m) => { try { o.log && o.log("Blender：" + m); } catch (e) {} };
  const CFG = () => path.join(dir(), "blender.json");
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(CFG(), "utf8")); } catch (e) {}
  const saveCfg = () => { try { fs.mkdirSync(dir(), { recursive: true }); fs.writeFileSync(CFG(), JSON.stringify(cfg, null, 1)); } catch (e) {} };
  let child = null;

  const link = () => { try { return JSON.parse(fs.readFileSync(o.linkFile || LINK(), "utf8")); } catch (e) { return null; } };
  // 现在 Blender 是不是开着、连着（同步、很快：只看连接信息和那个进程还在不在）——捞小智挑工具用
  function live() {
    const l = link(); if (!l || !l.port) return false;
    if (!l.pid) return true;
    try { process.kill(l.pid, 0); return true; } catch (e) { return e.code === "EPERM"; }
  }
  // 连上以后顺手把插件装进 Blender、设成启用：以后老师直接打开 Blender 就连上了
  let persisted = false;
  async function persist() {
    if (persisted) return null;
    persisted = true;   // 一次打开只试一次（失败也不反复试）
    try { const r = await call("persist", {}, 30000); if (r && r.updated) log("插件装进 Blender 了，以后直接打开 Blender 就能连上"); return r; } catch (e) { log("插件没装进 Blender：" + e.message); return null; }
  }

  // 发一条命令给 Blender；Blender 里的插件是旧版、不认这个命令：先当场换新版再发一次
  async function call(cmd, args = {}, timeoutMs = 120000) {
    try { return await call0(cmd, args, timeoutMs); }
    catch (e) {
      if (!/没有这个命令/.test(e.message || "") || cmd === "ping" || cmd === "run") throw e;
      await status(true);
      return call0(cmd, args, timeoutMs);
    }
  }
  // 发一条命令给 Blender（插件在主线程里执行完才回）
  function call0(cmd, args = {}, timeoutMs = 120000) {
    const l = link();
    if (!l || !l.port) return Promise.reject(Object.assign(new Error("Blender 还没连上：在捞小智里点「打开 Blender」，或者在 Blender 里装上「捞小智连接」插件"), { code: "NOLINK" }));
    const body = Buffer.from(JSON.stringify({ cmd, args, timeout: Math.round(timeoutMs / 1000) }));
    return new Promise((resolve, reject) => {
      const r = http.request({ host: "127.0.0.1", port: l.port, method: "POST", path: "/cmd", timeout: timeoutMs + 5000,
        headers: { "Content-Type": "application/json", "Content-Length": body.length, "X-Laolao-Token": l.token } }, (res) => {
        let s = ""; res.setEncoding("utf8"); res.on("data", (c) => (s += c));
        res.on("end", () => {
          let j = null; try { j = JSON.parse(s); } catch (e) {}
          if (res.statusCode === 401) return reject(Object.assign(new Error("连到的不是刚打开的那个 Blender（多开了几个 Blender，或者旧的还在后台）：把 Blender 全部关掉（任务管理器里也结束 blender.exe），再让我打开"), { code: "TOKEN" }));
          if (!j) return reject(new Error("Blender 回的不是 JSON（" + res.statusCode + "）"));
          if (!j.ok) return reject(Object.assign(new Error(j.error || "Blender 出错了"), { trace: j.trace }));
          resolve(j.data);
        });
      });
      r.on("timeout", () => r.destroy(new Error("Blender 没响应（可能在渲染或者卡住了）")));
      r.on("error", (e) => reject(e.code === "ECONNREFUSED" ? Object.assign(new Error("Blender 关掉了（或者插件停了）：重新打开 Blender"), { code: "NOLINK" }) : e));
      r.end(body);
    });
  }

  // Blender 里跑的插件是旧版（捞小智更新了，Blender 还开着没关）：当场把新版的命令换进去，不用关 Blender
  const myHash = () => { try { return require("crypto").createHash("sha1").update(fs.readFileSync(addonFile())).digest("hex").slice(0, 12); } catch (e) { return ""; } };
  const upgraded = new Set();
  async function upgrade(p, force) {
    const key = String((link() || {}).pid || "") + "|" + p.addon;
    if (upgraded.has(key) && !force) return p;
    upgraded.add(key);
    const f = addonFile().replace(/\\/g, "/");
    const code = `import importlib.util\n_spec = importlib.util.spec_from_file_location("laolao_blender_hot", ${JSON.stringify(f)})\n_new = importlib.util.module_from_spec(_spec)\n_spec.loader.exec_module(_new)\n` +
      `_g = type(lx).obj.__globals__\n_g["CMDS"].clear()\n_g["CMDS"].update(_new.CMDS)\nresult = _new.ADDON_HASH`;
    try {
      const r = await call("run", { code, goal: "把 Blender 里的捞小智插件换成新版", trusted: true }, 30000);
      if (r && r.ok) { log("Blender 里的插件换成新版了（不用关 Blender）"); persisted = false; const q = await call("ping", {}, 4000); return q; }
      log("Blender 里的插件没换成：" + ((r && r.error) || ""));
    } catch (e) { log("Blender 里的插件没换成：" + e.message); }
    return { ...p, oldAddon: true, note: "Blender 里的捞小智插件是旧版，有的功能用不了：关掉 Blender 再让我打开" };
  }
  async function status(force) {
    try {
      let p = await call("ping", {}, 4000);
      const h = myHash();
      if (h && p.addon !== h) p = await upgrade(p, force === true);
      persist(); return { connected: true, ...p, exe: cfg.exe || null };
    }
    catch (e) { return { connected: false, error: e.message, code: e.code || null, exe: cfg.exe || findExe() || null, addon: addonFile() }; }
  }

  // 插件文件放到数据文件夹里（安装包里的文件 Blender 读不到）：老师想一直用就在 Blender 里「从磁盘安装」这个文件
  function addonFile() {
    const d = path.join(dir(), "blender"); fs.mkdirSync(d, { recursive: true });
    const f = path.join(d, "laolao_blender.py");
    const src = fs.readFileSync(o.addonSrc || ADDON_SRC);
    let same = false; try { same = fs.readFileSync(f).equals(src); } catch (e) {}
    if (!same) fs.writeFileSync(f, src);
    return f;
  }

  // 形象导入的程序：和插件放在一起（安装包里的文件 Blender 读不到，拷出来）
  function avatarLib() {
    const d = path.join(dir(), "blender"); fs.mkdirSync(d, { recursive: true });
    const f = path.join(d, "laolao_avatar.py");
    const src = fs.readFileSync(o.avatarSrc || AVATAR_SRC);
    let same = false; try { same = fs.readFileSync(f).equals(src); } catch (e) {}
    if (!same) fs.writeFileSync(f, src);
    return f;
  }
  // 把 Blender 里的人物做成捞小智的形象（avatar.glb）：opt = { objects, collection, parts }；返回检查结果（check 是检查图）
  async function avatar(opt = {}) {
    const out = path.join(dir(), "blender", "avatar-from-blender.glb");
    const args = { lib: avatarLib().replace(/\\/g, "/"), path: out.replace(/\\/g, "/") };
    if (Array.isArray(opt.objects) && opt.objects.length) args.objects = opt.objects.map(String).slice(0, 300);
    if (opt.collection) args.collection = String(opt.collection);
    if (opt.parts && typeof opt.parts === "object") args.parts = opt.parts;
    const r = await call("avatar", args, 300000);
    if (!fs.existsSync(out)) throw new Error("Blender 没写出形象文件");
    return { ...r, path: out };
  }

  // Blender 里装过的旧插件（以前「装进 Blender」留下的）先换成新的：Blender 一启动先跑的是装好的那份
  function addonDirs() {
    const h = os.homedir();
    const roots = process.platform === "win32" ? [path.join(process.env.APPDATA || path.join(h, "AppData", "Roaming"), "Blender Foundation", "Blender")]
      : process.platform === "darwin" ? [path.join(h, "Library", "Application Support", "Blender")] : [path.join(h, ".config", "blender")];
    const out = [];
    for (const r of (o.blenderConfigRoots || roots)) { try { for (const v of fs.readdirSync(r)) { const d = path.join(r, v, "scripts", "addons"); if (fs.existsSync(path.join(d, "laolao_blender.py"))) out.push(d); } } catch (e) {} }
    return out;
  }
  function syncInstalled() {
    const src = fs.readFileSync(o.addonSrc || ADDON_SRC); let n = 0;
    for (const d of addonDirs()) {
      const f = path.join(d, "laolao_blender.py");
      try { if (!fs.readFileSync(f).equals(src)) { fs.writeFileSync(f, src); n++; } } catch (e) {}
    }
    return n;
  }

  // 找 Blender：记住的 → 常见安装位置（挑版本号最大的）→ PATH 里的
  function findExe() {
    if (cfg.exe && fs.existsSync(cfg.exe)) return cfg.exe;
    const cands = [];
    const ver = (p) => { const m = String(p).match(/(\d+)\.(\d+)/); return m ? +m[1] * 100 + +m[2] : 0; };
    const scan = (root, sub) => { try { for (const d of fs.readdirSync(root)) { const f = path.join(root, d, sub); if (fs.existsSync(f)) cands.push(f); } } catch (e) {} };
    if (process.platform === "win32") {
      for (const pf of [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], "C:\\Program Files", "D:\\Program Files"].filter(Boolean)) scan(path.join(pf, "Blender Foundation"), "blender.exe");
      for (const st of ["C:\\Program Files (x86)\\Steam\\steamapps\\common\\Blender\\blender.exe", "D:\\SteamLibrary\\steamapps\\common\\Blender\\blender.exe"]) if (fs.existsSync(st)) cands.push(st);
      try { scan(path.join(process.env.LOCALAPPDATA || "", "Programs"), "blender.exe"); } catch (e) {}
    } else if (process.platform === "darwin") {
      for (const a of ["/Applications/Blender.app/Contents/MacOS/Blender", path.join(os.homedir(), "Applications/Blender.app/Contents/MacOS/Blender")]) if (fs.existsSync(a)) cands.push(a);
    } else {
      for (const a of ["/usr/bin/blender", "/usr/local/bin/blender", "/snap/bin/blender"]) if (fs.existsSync(a)) cands.push(a);
      scan("/opt", "blender");
    }
    cands.sort((a, b) => ver(b) - ver(a));
    return cands[0] || null;
  }
  function setExe(p) {
    if (p && !fs.existsSync(p)) throw new Error("没找到这个文件：" + p);
    cfg.exe = p || null; saveCfg(); return { exe: cfg.exe };
  }

  // 打开 Blender 并连上（不用装插件：--python 带上连接插件）；已经连着就直接用
  let spawnedAt = 0;
  const childAlive = () => { if (!child || !child.pid) return false; try { process.kill(child.pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
  async function open(opt = {}) {
    const s = await status();
    if (s.connected) return s;
    const waitMs = opt.waitMs || 120000;
    // 刚打开的 Blender 还在启动：接着等它，别再开一个（多开会抢端口）
    const starting = childAlive() && Date.now() - spawnedAt < waitMs;
    if (!starting) {
      const exe = opt.exe || findExe();
      if (!exe) throw Object.assign(new Error("这台电脑上没找到 Blender：去 blender.org 下载安装（免费），或者告诉我 blender.exe 在哪"), { code: "NOEXE" });
      try { if (syncInstalled()) log("Blender 里装的旧插件换成新的了"); } catch (e) {}
      const args = [...(opt.file ? [opt.file] : []), "--python", addonFile()];
      log("打开 " + exe);
      const sp = o.spawn || require("child_process").spawn;
      child = sp(exe, args, { detached: true, stdio: "ignore", windowsHide: false });
      try { child.unref && child.unref(); } catch (e) {}
      spawnedAt = Date.now();
      if (!cfg.exe) { cfg.exe = exe; saveCfg(); }
    }
    const t0 = Date.now(); let tokSince = 0;
    while (Date.now() - t0 < waitMs) {
      await new Promise((r) => setTimeout(r, opt.pollMs || 700));
      const x = await status();
      if (x.connected) { log("连上了（Blender " + x.blender + "）"); return x; }
      // 一直「口令不对」= 有别的 Blender 占着端口：不用干等两分钟
      if (x.code === "TOKEN") { tokSince = tokSince || Date.now(); if (Date.now() - tokSince > (opt.tokenGiveUpMs || 20000)) throw Object.assign(new Error(x.error), { code: "TOKEN" }); }
      else tokSince = 0;
    }
    throw new Error("Blender 打开了，但等了两分钟还没连上：看看 Blender 有没有弹出错误；也可以在 Blender 里装上插件（" + addonFile() + "）再试");
  }

  // 做出来的图 / 视频：搬到数据文件夹的 files 里（界面上点开），快照另放
  function keep(f, sub = "files") {
    if (!f || !fs.existsSync(f)) return null;
    const d = path.join(dir(), sub); fs.mkdirSync(d, { recursive: true });
    let to = path.join(d, path.basename(f));
    try { fs.renameSync(f, to); } catch (e) { fs.copyFileSync(f, to); try { fs.unlinkSync(f); } catch (x) {} }
    return to;
  }

  // ---------- 实时预览：Blender 里每改一步，截一张 3D 视图给捞小智界面（同时 Blender 窗口里照样看得到） ----------
  //   view：viewport（Blender 窗口里看到的，默认）/ camera / iso / front / top；同时只截一张，截的时候又改了就再截最新的
  let pvBusy = false, pvAgain = null;
  async function preview(view) {
    const r = await call("shot", { view: view || "viewport", w: 960, h: 600 }, 60000);
    if (!r || !r.image || !fs.existsSync(r.image)) throw new Error("没截到 Blender 的画面");
    const url = "data:image/png;base64," + fs.readFileSync(r.image).toString("base64");
    try { fs.unlinkSync(r.image); } catch (e) {}
    return { url, view: r.view, at: Date.now() };
  }
  function previewSoon(send, step, view) {
    if (!send) return;
    if (pvBusy) { pvAgain = { step, view }; return; }
    pvBusy = true;
    preview(view).then((p) => send({ ...p, step }), (e) => send({ error: e.message, step }))
      .finally(() => { pvBusy = false; if (pvAgain) { const n = pvAgain; pvAgain = null; previewSoon(send, n.step, n.view); } });
  }

  // ---------- 给智能体的工具 ----------
  // x.look：(图片 dataURL[], 问题) → 文字（本机能看图的模型）；x.onImage：渲染出的图交给智能体（insert_image 用），返回第几张；x.onFile：做出来的文件
  function tools(x = {}) {
    const look = x.look || o.look || null, onImage = x.onImage || o.onImage, onFile = x.onFile || o.onFile;
    const T = [
      { name: "blender_open", perm: () => ({ kind: "app", title: "打开 Blender", detail: (findExe() || "Blender") }), desc: "打开 Blender 并连上（已经连着就直接返回现在的状态）。其他 blender_ 工具报「还没连上」时先调它；file 可以写要打开的 .blend 文件", params: { file: STR },
        say: () => "打开 Blender", run: (a) => open({ file: a.file && fs.existsSync(a.file) ? a.file : undefined }) },
      { name: "blender_scene", desc: "看 Blender 现在的场景：有哪些物体（名字、类型、位置、大小、材质、动画帧）、镜头、帧数、渲染引擎。动手之前先看", params: { limit: { ...INT, description: "最多列多少个物体（默认 80）" } },
        say: () => "看 Blender 里的场景", run: (a) => call("scene", a, 30000) },
      { name: "blender_object", desc: "看 Blender 里某一个物体的细节：网格面数、材质（颜色、金属度）、修改器、子物体、关键帧", params: { name: STR }, req: ["name"],
        say: (a) => `看「${a.name}」`, run: (a) => call("object", a, 30000) },
      { name: "blender_run", perm: (a) => ({ kind: "blender", title: "在 Blender 里执行代码：" + (a.goal || ""), code: codeOf(a) }), desc: "在 Blender 里执行一段 Python（bpy）代码来建模、改场景、做动画。代码里可以直接用 bpy、C、D、math、Vector 和 lx 帮手（见规则），不用 import；把要带回来的东西赋给 result。goal 写一句这段代码要做什么。一次只做一件事", params: { goal: STR, code: { type: "string", description: "Python 代码" } }, req: ["code"], changes: true,
        say: (a) => "在 Blender 里" + (a.goal || "执行代码"),
        run: async (a) => {
          const code = codeOf(a);
          if (!code.trim()) throw new Error("code 是空的：把要执行的 Python 代码写在 code 里");
          const m = BAD.exec(code);
          if (m) throw new Error(`为了安全不能用「${m[1]}」：只操作 Blender 里的东西；存文件、导入导出用 blender_file，渲染用 blender_render`);
          const r = await call("run", { code, goal: a.goal || "改动" }, 300000);
          if (r.ok) return r;
          // 出错：抛出去（界面上这一步标红），错误里带上出错的那一行、改法提示、出错前已经做了的改动，模型照着改
          const ch = r.changes_before_error && Object.keys(r.changes_before_error).length ? `；出错前已经改了：${JSON.stringify(r.changes_before_error)}` : "";
          throw new Error(`${r.error}${r.auto_fixed ? "（代码已自动适配：" + r.auto_fixed.join("；") + "）" : ""}${r.line ? `（第 ${r.line} 行：${r.code_line || ""}）` : ""}${r.hints && r.hints.length ? "。提示：" + r.hints.join("；") : ""}${r.printed ? "。输出：" + r.printed.slice(-400) : ""}${ch}`);
        } },
      { name: "blender_api", desc: "查这台 Blender 的接口（不同版本名字不一样，拿不准就查，不要猜）：写完整的名字看参数 / 属性，比如 bpy.ops.mesh.primitive_cylinder_add、Object、Material、ShaderNodeBsdfPrincipled（会列出节点的输入输出）；写一个关键词就搜相关的名字", params: { query: STR }, req: ["query"],
        say: (a) => `查 Blender 接口「${a.query}」`, run: (a) => call("api", a, 30000) },
      { name: "blender_check", desc: "检查做出来的东西有没有毛病（不用看图）：没材质、穿到地下、悬空、尺寸离谱、重复重叠、默认名字、没灯没镜头。每做完一部分、交差之前都查一次，issues 里的都改掉", params: {},
        say: () => "检查 Blender 里做得对不对", run: () => call("check", {}, 30000) },
      { name: "blender_edit", perm: (a) => ({ kind: "blender", title: "改 Blender 里的「" + namesOf(a) + "」" }), changes: true,
        desc: "精细修改已有的物体（不用写代码、不用重建）。objects 写物体名字（数组；名字写一半也认，比如「桌子」改所有课桌；不写 = 老师在 Blender 里选中的）。可以同时写几项，按顺序做：" +
          "move=[dx,dy,dz] 相对挪动（米）/ to=[x,y,z] 挪到（不改的写 null）/ rotate=[rx,ry,rz] 再转几度 / rotation=[..] 转到几度 / scale=倍数或[sx,sy,sz] / size=[长,宽,高] 设成多少米（不改的写 null）/ " +
          "on=\"物体名\"或\"ground\" 放到它上面（底面贴着它的顶面；center=true 顺便水平居中）/ next_to=\"物体名\" 贴着它放（side=right|left|front|back|top|bottom，gap=留几米）/ preset 或 color 换材质 / hide=true 藏起来 / rename 改名（只改一个时）。" +
          "返回改完的位置和包围盒（box：最小角、最大角），还会说它现在是不是还悬空",
        params: { objects: { type: "array", items: STR }, move: { type: "array", items: NUM }, to: { type: "array", items: NUM }, rotate: { type: "array", items: NUM }, rotation: { type: "array", items: NUM },
          scale: { ...NUM, description: "倍数；三个方向不一样就写 [sx,sy,sz]" }, size: { type: "array", items: NUM }, on: STR, center: { type: "boolean" }, next_to: STR, side: { type: "string", enum: ["right", "left", "front", "back", "top", "bottom"] }, gap: NUM,
          preset: STR, color: STR, hide: { type: "boolean" }, rename: STR },
        say: (a) => "改「" + namesOf(a) + "」", run: (a) => call("edit", a, 60000) },
      { name: "blender_delete", perm: (a) => ({ kind: "blender", title: "删掉 Blender 里的物体：" + (a.collection ? "集合「" + a.collection + "」" : a.match ? "名字里带「" + a.match + "」的" : namesOf(a)) }), changes: true,
        desc: "删物体：objects 写名字（数组；不写 = 老师在 Blender 里选中的）/ match 删名字里带这几个字的 / collection 删整个集合；children=true 连子物体一起删。一次超过 60 个会被拦下：先问老师，确认了再带 many=true。删错了用 blender_undo",
        params: { objects: { type: "array", items: STR }, match: STR, collection: STR, children: { type: "boolean" }, many: { type: "boolean" } },
        say: (a) => "删掉「" + (a.match || a.collection || namesOf(a)) + "」", run: (a) => call("delete", a, 60000) },
      { name: "blender_look", desc: "检查 Blender 里现在的样子：先用几何检查算出谁悬空、谁散开、谁离太远（不靠看图，很准），再拍快照让能看图的模型对照着说画面里的问题。" +
          "view：multi 四个角度拼一张（默认，最好判断位置和比例）/ camera 镜头里看到的 / iso 斜上方 / front 正面 / top 俯视 / left / right / back；question 写想确认什么（比如「屋顶盖住墙了吗」「桌子摆齐了吗」）",
        params: { view: { type: "string", enum: ["multi", "camera", "iso", "front", "top", "left", "right", "back"] }, question: STR },
        say: (a) => "看一眼 Blender 的画面" + (a.view && a.view !== "multi" ? `（${a.view}）` : ""),
        run: async (a) => {
          let geo = null;
          try { geo = await call("layout", {}, 30000); } catch (e) {}
          const facts = geo ? (geo.floating || []).slice(0, 10).map((f) => `「${f.name}」悬空：离下面的「${f.above}」还有 ${f.gap} 米`)
            .concat((geo.loose_piles || []).slice(0, 5).map((g) => `${g.join("、")} 这一堆没挨着地面也没挨着别的部件`))
            .concat(geo.far && geo.far.length ? [`离主体很远：${geo.far.join("、")}`] : []) : [];
          let r;
          try { r = await call("shot", { view: a.view || "multi" }, 180000); } catch (e) { if ((a.view || "multi") !== "multi") throw e; r = await call("shot", { view: "iso" }, 120000); }
          const f = keep(r.image, "blender-shots");
          const out = { ok: true, view: r.view, image: f ? path.basename(f) : null, shot: f, geometry: facts.length ? facts : ["几何检查：没有悬空、散开、离太远的"] };
          const url = f ? "data:image/png;base64," + fs.readFileSync(f).toString("base64") : null;
          if (url) out.preview = url;   // 界面上直接显示（给模型的只有文字）
          if (f && look) {
            try {
              const how = r.view === "multi" ? "这张图是 Blender 场景的四个角度拼在一起：左上正面、右上右侧面、左下俯视、右下斜上方（灰模 / 简单着色）。" : "这是 Blender 场景的一张快照（灰模 / 简单着色）。";
              const ask = how + "你是 3D 场景的质检员，只说看得到的，不要编。按下面几条逐条检查，每条一句话：\n" +
                "1. 画面里有哪些主要部件（按位置从左到右、从下到上说）；\n2. 有没有东西悬空、没贴住（比如屋顶没盖在墙上、部件之间有缝）；\n3. 有没有散开、东一块西一块，不像一个整体；\n" +
                "4. 有没有穿插、比例明显不对（比如门比墙还高、树比房子大）；\n5. 整体像不像要做的东西，最明显的一个缺点是什么。" +
                (facts.length ? "\n几何检查已经算出：" + facts.join("；") + "。请在图里确认这些，再说别的问题。" : "") + (a.question ? "\n重点回答：" + a.question : "");
              out.seen = String(await look([url], ask)).slice(0, 1800);
            } catch (e) { out.seen_error = "看图没成功：" + e.message; }
          } else if (!look) out.note = "这台电脑没有能看图的模型，只拍了快照（界面上老师能看到）；位置关系以 geometry 为准";
          out.forModel = JSON.stringify({ view: out.view, geometry: out.geometry, seen: out.seen, seen_error: out.seen_error, note: out.note || "geometry 是算出来的，最准；seen 是看图模型说的，可能看错，和 geometry 冲突时信 geometry" });
          return out;
        } },
      { name: "blender_render", perm: (a) => ({ kind: "blender", title: a.kind === "animation" ? "在 Blender 里渲染动画（可能要几分钟，电脑会比较忙）" : "在 Blender 里渲染一张图" }), desc: "正式渲染：kind=still 出一张 PNG 图（frame 渲第几帧）；kind=animation 出一段 mp4 视频（start / end 帧，不写用场景的帧数）。engine：eevee 快（默认）/ cycles 真实但慢 / workbench 最快的灰模；percent 分辨率百分比（试看用 50）；samples 采样数。没有镜头会自动加一个把东西都框进来。做出来的图会显示给老师，也能用 insert_image 放进 PPT", params: { kind: { type: "string", enum: ["still", "animation"] }, name: STR, engine: { type: "string", enum: ["eevee", "cycles", "workbench"] }, percent: INT, width: INT, height: INT, samples: INT, frame: INT, start: INT, end: INT }, changes: true,
        say: (a) => (a.kind === "animation" ? "渲染动画" : "渲染一张图") + (a.name ? `「${a.name}」` : ""),
        run: async (a) => {
          const r = await call("render", a, a.kind === "animation" ? 3600000 : 900000);
          const f = keep(r.image || r.video);
          const out = { ok: true, ...r, ...(f ? { file: path.basename(f), kind: r.video ? "视频（mp4）" : "图片（PNG）", size: fs.statSync(f).size, path: f } : {}) };
          if (f && r.image && onImage) { try { const n = onImage("data:image/png;base64," + fs.readFileSync(f).toString("base64")); if (n) out.image_no = n; } catch (e) {} }
          if (f && onFile) try { onFile({ file: path.basename(f), path: f }); } catch (e) {}
          delete out.image; delete out.video;
          out.note = "做好了，界面上已经显示出来，老师点一下就能打开" + (out.image_no ? `；要放进 PPT 就 insert_image（image=${out.image_no}）` : "");
          return out;
        } },
      { name: "blender_avatar", desc: "把 Blender 里做好的人物（比如赵老师的形象）一键导入成捞小智的形象：自动认出头、眼睛、嘴、身子、胳膊、手、腿，绑上捞小智动作引擎的骨骼——之后捞小智说话时它会挥手、指、点头、眨眼、张嘴。" +
          "默认用老师在 Blender 里选中的物体（连带子物体）；没选就用场景里看得见的人物（地面、墙、桌椅、灯除外）。objects / collection 指定用哪些物体。" +
          "认错了（看返回的 parts、warn）就用 parts 指定：{\"head\": [物体名], \"hair\": [...], \"eye\": [...], \"mouth\": [...], \"torso\": [...], \"arm\": [...], \"hand\": [...], \"leg\": [...], \"foot\": [...]}（左右按位置自动分）再导一次",
        params: { objects: { type: "array", items: STR }, collection: STR, parts: { type: "object", description: "部位 → 物体名列表" } },
        say: () => "把 Blender 里的人物导入成捞小智的形象",
        run: async (a) => {
          const r = await avatar(a || {});
          const onPv = x.onPreview || o.onPreview;
          if (onPv && r.check) try { onPv({ url: r.check, step: "形象检查图：每种颜色跟一根骨头动，红点是关节" }); } catch (e) {}
          let used = null;
          const onAv = x.onAvatar || o.onAvatar;
          if (onAv) used = await onAv(r.path, r);
          let seen = "";
          if (look && r.check) { try { seen = String(await look([r.check], "这是把一个 3D 人物绑上骨骼后的检查图（正面）：每种颜色是跟着同一根骨头动的一块，黑线是骨骼，红点是关节。看看：两条胳膊、两只手是不是各自一种颜色、没有和身子混在一起；红点是不是在肩膀、手肘、手腕、脖子、胯、膝盖、脚踝的位置。只说看到的问题，没问题就说「没问题」。")).slice(0, 400); } catch (e) {} }
          return { ok: true, used: !!used, fixed: r.fixed || [], objects: r.objects && r.objects.length, how: r.how, parts: (r.parts || []).map((p) => p.name + "→" + (p.part || "?") + (p.side || "")).slice(0, 40), warn: r.warn, morphs: r.morphs, ...(seen ? { check_seen: seen } : {}),
            note: used ? "已经换上了：捞小智现在用这个形象（形象卡片里能换回机器人）" : "做好了：" + r.path };
        } },
      { name: "blender_undo", perm: () => ({ kind: "blender", title: "撤销 Blender 里的上一步" }), desc: "撤销 Blender 里上一步改动（老师说「不对」「改回去」，或者一步做坏了想重来）", params: {}, changes: true, say: () => "撤销 Blender 里的上一步", run: () => call("undo", {}, 30000) },
      { name: "blender_file", perm: (a) => ({ kind: "blender", title: ({ save: "存 Blender 文件", open: "在 Blender 里打开文件（现在的场景会被换掉）", new: "Blender 新建空场景（现在的场景会被换掉）", import: "往 Blender 里导入模型", export: "从 Blender 导出模型" }[a.action] || "Blender 文件操作"), detail: a.path || "" }), desc: "Blender 文件：action=save 存盘（path 不写就存回原文件）/ open 打开 .blend / new 新建空场景 / import 导入模型（glb、fbx、obj、stl）/ export 导出（glb、fbx、obj、stl，objects 只导出这几个）。path 写完整路径；只写文件名就放在捞小智的 files 文件夹里", params: { action: { type: "string", enum: ["save", "open", "new", "import", "export"] }, path: STR, objects: { type: "array", items: STR } }, req: ["action"], changes: true,
        say: (a) => ({ save: "存 Blender 文件", open: "打开 Blender 文件", new: "新建 Blender 场景", import: "导入模型", export: "导出模型" }[a.action] || "Blender 文件"),
        run: async (a) => {
          let p = a.path ? String(a.path) : "";
          if (p && !path.isAbsolute(p)) { const d = path.join(dir(), "files"); fs.mkdirSync(d, { recursive: true }); p = path.join(d, path.basename(p)); }
          if ((a.action === "open" || a.action === "import") && (!p || !fs.existsSync(p))) throw new Error("没找到这个文件：" + (p || "（没写 path）"));
          const r = await call("file", { ...a, path: p }, 300000);
          if (a.action === "export" && p && fs.existsSync(p) && p.startsWith(path.join(dir(), "files"))) return { ...r, file: path.basename(p), kind: "模型", size: fs.statSync(p).size };
          return r;
        } },
    ];
    // 改了场景的（跑代码、导入、打开、撤销）：做完截一张给界面看（x.onPreview）；渲染出来的图直接当预览
    const onPreview = x.onPreview || o.onPreview;
    if (onPreview) for (const t of T) {
      if (!/^blender_(run|undo|file|open)$/.test(t.name) && t.name !== "blender_render") continue;
      const run = t.run;
      t.run = async (a) => {
        const r = await run(a);
        if (t.name === "blender_render") { if (r && r.path && /\.png$/i.test(r.path)) try { onPreview({ url: "data:image/png;base64," + fs.readFileSync(r.path).toString("base64"), view: "render", at: Date.now(), step: "渲染好了" }); } catch (e) {} }
        else if (!(t.name === "blender_file" && /^(save|export)$/.test(a && a.action))) previewSoon(onPreview, t.say ? t.say(a || {}) : t.name, x.previewView ? x.previewView() : "viewport");
        return r;
      };
    }
    // 要动电脑的（perm）：先问老师（core/permit.js）；x.permit 没给就不问（测试、旧调用）
    const permit = x.permit || o.permit, auto = !!x.auto, who = x.who;
    if (permit) for (const t of T) if (t.perm) { const run = t.run; t.run = async (a) => { await permit.check({ ...t.perm(a || {}), auto, who }); return run(a); }; }
    return T;
  }

  // ---------- 给外面的 AI（MCP）：同一套工具，换成 MCP 的格式 ----------
  function mcpTools() {
    return tools().map((t) => ({ name: t.name, description: t.desc + (t.name === "blender_run" ? "\n\n" + RULES : ""), inputSchema: { type: "object", properties: t.params || {}, ...(t.req ? { required: t.req } : {}) } }));
  }
  async function mcpCall(name, args, x = {}) {
    const t = tools().find((y) => y.name === name);
    // 外面的 AI 要动手：按「外面的 AI 经捞小智操作电脑」这一类问老师
    if (t && t.perm && (x.permit || o.permit)) { const p = t.perm(args || {}); await (x.permit || o.permit).check({ ...p, kind: "mcp", title: (x.who || "外面的 AI") + "想" + p.title, who: x.who || "外面的 AI" }); }
    if (!t) throw new Error("没有这个工具：" + name);
    const r = await t.run(args || {});
    const { forModel, shot, preview, path: p, ...rest } = r || {};
    const content = [{ type: "text", text: typeof forModel === "string" ? forModel : JSON.stringify(rest) }];
    const img = shot || (r && r.path && /\.png$/i.test(r.path) ? r.path : null);
    if (img && fs.existsSync(img) && fs.statSync(img).size < 4e6) content.push({ type: "image", data: fs.readFileSync(img).toString("base64"), mimeType: "image/png" });
    return { content, isError: !!(r && r.ok === false) };
  }

  return { avatar, avatarLib, status, open, call, syncInstalled, addonDirs, findExe, setExe, addonFile, tools, mcpTools, mcpCall, RULES, link, live, preview };
}

module.exports = { create, RULES, BAD, LINK, ADDON_SRC };
