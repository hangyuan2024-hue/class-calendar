// 捞捞算力 · 成品展示「捞小智」：训练出来的几样本事合在一个对话里，就在算力客户端里看、里试（不用装捞捞PPT助手）
//   · 讲题：本地大模型（llama.cpp，客户端自带）+ 最新发布的答题 LoRA
//   · 做 PPT（做完接着说怎么改就怎么改，界面上实时看每一页）、办教务的事（模拟教务后端）：和捞捞PPT助手用同一份代码（app/ppt/，打包时从 pptassist/core 拷过来）
//   · 说话：捞捞的专属声音（GPT-SoVITS + 最新发布的 laolao-voice），一句一句边答边合成
//   「自动融合」：盯着调度中心的发布清单。哪一样训练、考试通过、发布了新版 → 后台下载、核对 → 下一句话就用新版
//   （答题 LoRA 换了就重新带上它启动大模型；声音下一句就用新的），并且在界面上记一笔「成品第几版」。不用人点。
//   · 打电话：界面上一直听着，说完一停就把这句话（wav）送到本机的听写（app/hear.js，FunASR）变成文字，再按语音通话的规矩回答；
//     这时候大模型带的是「口语对话」LoRA（chat-lora，训练、考试通过才有；没有就还用答题 LoRA），挂了电话换回答题 LoRA
//   · 检测报告（app/ppt/checkup.js）：头皮检测结果的统一接口——合作方接口 / 导入文件 / 捞捞自己的看图 + 问卷，插头可换；
//     看图要大模型带上视觉组件（mmproj，约 0.8G，第一次用才下载），带上以后这次开着就一直带着（不来回重启）
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const PPT = (f) => require(path.join(__dirname, "ppt", f));
const CLEAR = require("./sayclear");

// ---------- 数字怎么念：交给声音之前先换成汉字（不让语音模型自己猜，有时会念成「1 百二十 3」） ----------
//   学号、电话、编号这种长数字（5 位以上，或者 0 开头）一位一位念：「二零二五零一…」；年份也一位一位念：「二零二六年」；
//   日期「2026-11-27」→「二零二六年十一月二十七日」；时间「8:30」→「八点三十分」；百分数、小数；别的 4 位以内按数值念：「35」→「三十五」
const DIG = "零一二三四五六七八九";
const digitsZh = (x) => [...String(x)].map((c) => DIG[+c]).join("");
function natZh(n) {
  n = Math.floor(+n);
  if (!(n >= 0) || n > 9999) return digitsZh(n);
  if (n === 0) return "零";
  const u = ["", "十", "百", "千"], str = String(n);
  let out = "", zero = false;
  for (let i = 0; i < str.length; i++) { const d = +str[i], pos = str.length - 1 - i; if (!d) { zero = true; continue; } if (zero && out) out += "零"; zero = false; out += DIG[d] + u[pos]; }
  return out.replace(/^一十/, "十");
}
const numZh = (x) => (x.length >= 5 || (x.length > 1 && x[0] === "0") ? digitsZh(x) : natZh(+x));
function speakNums(t) {
  return String(t)
    .replace(/(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?/g, (_, y, m, d) => `${digitsZh(y)}年${natZh(m)}月${natZh(d)}日`)
    .replace(/(\d{1,2})月(\d{1,2})[日号]/g, (_, m, d) => `${natZh(m)}月${natZh(d)}日`)
    .replace(/(\d{4})\s*年/g, (_, y) => digitsZh(y) + "年")
    // 编号类的数字不管几位都一位一位念：「教室 301」「301 教室」「学号 2025…」「验证码 0815」
    .replace(/(学号|工号|编号|电话|手机|号码|验证码|密码|代码|房间号|房号|房间|教室|座位号|座位|车次|课程号|班级号)(\s*[:：]?\s*[A-Za-z]?)(\d+)/g, (_, a, b, d) => a + b + digitsZh(d))
    .replace(/(\d{3,4})(?=\s*(?:教室|室|房|号楼|号房|班))/g, (d) => digitsZh(d))
    .replace(/(\d{1,2}):(\d{2})/g, (_, h, m) => natZh(h) + "点" + (+m ? natZh(m) + "分" : ""))
    .replace(/(\d+)(?:\.(\d+))?\s*%/g, (_, a, b) => "百分之" + numZh(a) + (b ? "点" + digitsZh(b) : ""))
    .replace(/(\d+)\.(\d+)/g, (_, a, b) => numZh(a) + "点" + digitsZh(b))
    .replace(/\d+/g, numZh)
    .replace(/(^|[^一-龥])二(?=[个位次天本张条门节只件块种周年月人])/g, "$1两");
}

// ---------- 听写常见的听错：编程、计算机课上的词（Paraformer 不认识的英文名、同音字） ----------
const ASR_FIX = [
  [/(Pardon|帕顿|拍森|派森|排森|怕森|派生)\s*(语言)?/gi, "Python$2"], [/(加瓦|假哇|嘉娃)(语言)?/g, "Java$2"],
  [/(?:C|c|西|希|吸)\s*(?:加加|＋＋|\+\+)/g, "C++"], [/(?:C|c)\s*(?:元|圆|园|源|原)(?!素|旦)/g, "C语言"], [/(?:希|吸)\s*语言/g, "C语言"],
  [/硬件城/g, "硬件层"], [/内核城/g, "内核层"], [/系统调用城/g, "系统调用层"], [/数据解构/g, "数据结构"], [/算发/g, "算法"],
  [/置针/g, "指针"], [/指真/g, "指针"], [/驱东/g, "驱动"], [/冒泡排续/g, "冒泡排序"], [/链表(?:饭|反)转/g, "链表反转"],
];
const fixAsr = (t) => ASR_FIX.reduce((s, [a, b]) => s.replace(a, b), String(t || ""));

// 讲题用的底子：和答题 LoRA 训练时用的是同一个（通义千问 Qwen3-VL-4B 的 Q4 量化版）
const LLM_SPEC = { name: "Qwen3VL-4B-Instruct-Q4_K_M.gguf", mirrorModel: "llmMain", ctx: 16384, slots: 1, urls: [
  "https://www.modelscope.cn/models/Qwen/Qwen3-VL-4B-Instruct-GGUF/resolve/master/Qwen3VL-4B-Instruct-Q4_K_M.gguf",
  "https://hf-mirror.com/Qwen/Qwen3-VL-4B-Instruct-GGUF/resolve/main/Qwen3VL-4B-Instruct-Q4_K_M.gguf",
  "https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct-GGUF/resolve/main/Qwen3VL-4B-Instruct-Q4_K_M.gguf"] };
// 更聪明的大脑：显卡 8G 以上、答题大脑还没训练出来、不用看图的时候，用 Qwen3-8B（和答题数据工厂的出题老师是同一个文件，国内存储里有）
const BIG_SPEC = { name: "Qwen3-8B-Q4_K_M.gguf", size: 5027783488, mirrorModel: "gridTeacher", ctx: 16384, slots: 1, label: "更聪明的本地大模型（Qwen3-8B）", urls: [
  "https://www.modelscope.cn/models/Qwen/Qwen3-8B-GGUF/resolve/master/Qwen3-8B-Q4_K_M.gguf",
  "https://hf-mirror.com/Qwen/Qwen3-8B-GGUF/resolve/main/Qwen3-8B-Q4_K_M.gguf",
  "https://huggingface.co/Qwen/Qwen3-8B-GGUF/resolve/main/Qwen3-8B-Q4_K_M.gguf"] };
// Qwen3 会先写一段 <think>…</think> 再回答：关掉（chat_template_kwargs），万一还写了就滤掉，不显示、不念
function noThink(onDelta) {
  let inThink = false, buf = "";
  return (t) => {
    buf += t;
    for (;;) {
      if (inThink) { const k = buf.indexOf("</think>"); if (k < 0) { buf = buf.slice(-8); return; } buf = buf.slice(k + 8); inThink = false; continue; }
      const k = buf.indexOf("<think>");
      if (k < 0) { const at = buf.lastIndexOf("<"), tail = at >= 0 ? buf.slice(at) : "", keep = tail && "<think>".startsWith(tail) ? tail : ""; const out = buf.slice(0, buf.length - keep.length); buf = keep; if (out && onDelta) onDelta(out); return; }   // 只扣住可能是「<think>」开头的那一小截
      if (k > 0 && onDelta) onDelta(buf.slice(0, k));
      buf = buf.slice(k + 7); inThink = true;
    }
  };
}
// 看图组件（同一个模型的视觉部分）：只有检测报告看照片的时候才下载、才带上
const MMPROJ_SPEC = { name: "mmproj-Qwen3VL-4B-Instruct-F16.gguf", mirrorModel: "llmMmproj", urls: [
  "https://www.modelscope.cn/models/Qwen/Qwen3-VL-4B-Instruct-GGUF/resolve/master/mmproj-Qwen3VL-4B-Instruct-F16.gguf",
  "https://hf-mirror.com/Qwen/Qwen3-VL-4B-Instruct-GGUF/resolve/main/mmproj-Qwen3VL-4B-Instruct-F16.gguf",
  "https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct-GGUF/resolve/main/mmproj-Qwen3VL-4B-Instruct-F16.gguf"] };

// 本机大模型的防复读采样参数（llama-server）：DRY 惩罚「同一串字又出现」、repeat_penalty 轻一点免得影响公式和代码
const ANTI_LOOP = { dry_multiplier: 0.8, dry_base: 1.75, dry_allowed_length: 3, dry_penalty_last_n: 1024, repeat_penalty: 1.05, repeat_last_n: 256 };
function create(o) {
  const XZ = PPT("xiaozhi.js"), GM = PPT("gridmodels.js"), VOICE = PPT("voice.js"), MEDIA = PPT("media.js"), CHAT = PPT("chat.js"), CLOUD = PPT("cloud.js");
  const emit = (e) => {
    try { o.send && o.send(e); } catch (x) {}
    // 控制大屏开着：大模型那边想了多久、调了什么工具也画上去（只有名字和耗时，不带参数、结果）
    if (o.dash && e && (e.type === "think" || e.type === "tool")) { try { o.dash.agent({ type: e.type, stage: e.stage || "", name: e.name || "", say: e.stage === "start" || e.type === "think" ? String(e.say || "").slice(0, 60) : "", ms: e.ms != null ? e.ms : null, ok: e.ok, round: e.round || 0, tools: Array.isArray(e.tools) ? e.tools.length : 0 }); } catch (x) {} }
  };
  // 云端大脑（DeepSeek）：选了云端、填了 Key，讲题、做 PPT、办事就交给它（不占这台电脑的显卡）；看图照旧用本机模型。配置存在数据文件夹的 cloud.json
  // 捞捞内置 DeepSeek：加入了捞捞（有设备口令）就能经调度中心用，不用填 Key（密钥只在服务器上）
  const laolao = () => ({ server: o.llmServer ? o.llmServer() : o.server ? o.server() : "", https: o.llmHttps ? o.llmHttps() : "", token: o.llmToken ? o.llmToken() : o.token ? o.token() : "" });
  // 「动静分离、专模专用」：对话、拆任务默认全走云端大脑（cloudFirst）；本机对话大模型只在老师自己选了「纯离线模式」时用到才加载
  const cloud = (o.cloudFactory || CLOUD.create)({ file: () => path.join(o.dir(), "cloud.json"), laolao, cloudFirst: true, onThinking: () => emit({ type: "note", text: "正在想（DeepSeek 思考中）…" }), ...(o.cloudOpt || {}) });
  const cloudOn = () => { try { return cloud.active(); } catch (e) { return false; } };
  const offlineOn = () => { try { return cloud.offline ? !!cloud.offline() : !cloudOn(); } catch (e) { return false; } };
  // Blender（core/blender.js）：捞小智当中转站——老师说的话、外面接进来的 AI（MCP）都经它变成 Blender 里的操作
  let blenderInst = null;
  // Word / Excel / PowerPoint（WPS）：Windows 上接到老师开着的文件（core/office.js），大模型直接改
  // 内置浏览器（core/browse.js 的工具 + 电脑版给的窗口 grid/app/browser.js）：没有窗口（测试、命令行）就不带
  // 换形象：交给算力客户端 / 捞小智电脑版的形象卡片（avatar.js）存好、换上，界面重新读
  async function avatarInstall(f, rep) {
    if (!o.avatarImport) throw new Error("这个版本换不了形象");
    const r = await o.avatarImport(f, rep);
    emit({ type: "avatar-changed" });
    return r;
  }
  let browserInst = null;
  const browser = () => browserInst || (browserInst = o.browserAdapter ? PPT("browse.js").create({ adapter: o.browserAdapter, onPreview: (p) => emit({ type: "browser-preview", ...p }) }) : null);
  let officeInst = null;
  const office = () => officeInst || (officeInst = (o.officeFactory || PPT("office.js").create)({ dir: o.dir, log: (m) => log(m), ...(o.officeOpt || {}) }));
  const blender = () => blenderInst || (blenderInst = (o.blenderFactory || PPT("blender.js").create)({ dir: o.dir, log: (m) => log(m), ...(o.blenderOpt || {}) }));
  // 操作电脑（core/pc.js）：模拟鼠标键盘用别的软件（Windows 上 app/pcwin.js 动手）、执行命令装环境写代码（默认在「文档 / 捞小智工作区」）
  let pcInst = null;
  // 经验共享：在各个软件里学到的「结构经验」交给调度中心、拿回别的电脑学到的（没加入调度中心就不共享）
  async function expCall(method, p, body) {
    const s = o.server && o.server(), t = o.token && o.token();
    if (!s || !t) throw new Error("没加入调度中心");
    const r = await fetch(String(s).replace(/\/$/, "") + p, { method, headers: { authorization: "Bearer " + t, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error("调度中心回 " + r.status);
    return r.json();
  }
  const expShare = o.server && o.token ? { push: (apps) => expCall("POST", "/api/exp/push", { apps }), pull: async (apps) => ((await expCall("GET", "/api/exp/pull?apps=" + encodeURIComponent(apps.join(",")))) || {}).apps || [] } : null;
  // 操控台（app/console.js）开着时：中间舞台、整块大区域在屏幕上的位置（屏幕像素）；几条线同时做时正在动的软件放舞台，老师「放大」时放大区域
  let stageRect = null, bigRect = null;
  const pc = () => pcInst || (pcInst = (o.pcFactory || PPT("pc.js").create)({ driver: o.pcDriver || null, log: (m) => log(m), notify: (m) => emit({ type: "note", text: "捞小智：" + m }), expShare,
    // 轻量：默认不在本机开「慧眼 / 世界之眼」（本机一直看屏幕认字，只有 CPU 的电脑会卡死）；设置里打开「本机看屏幕」才开
    ...(o.sightOn && !o.sightOn() ? { sight: false } : {}),
    // 直驱：对话里让捞小智操作电脑（pc_task）也走云端看图模型看着整张屏幕做（和实时模式同一个），用不了才走老路线
    ...(o.direct ? { direct: (t, x) => o.direct(t, x) } : {}),
    // 听：语音消息交给本机听写（和「打电话」用的同一个，GPT-SoVITS 整合包里的 FunASR）；语音里像是让捞小智做事的，弹给老师，老师点「照做」才做
    hear: async (wav) => { const gd = o.gsvDir && o.gsvDir(); if (!gd) throw new Error("没装声音组件（GPT-SoVITS 整合包），听写用不了"); return fixAsr(await ear.hear(gd, wav)); },
    onHeard: (h) => emit({ type: "heard-ask", text: String(h.text || "").slice(0, 300), app: h.app || "", at: h.at || Date.now() }),
    stage: () => stageRect, stageBig: () => bigRect,
    // 控制大屏（app/dash.js）：派下来的活、现在在哪一段、每一下花了多久交给大屏画；大屏开着时老师一动 = 借走鼠标（AI 停在原地，不算接手、不记）
    onFlow: (e) => { try { o.dash && o.dash.flow(e); } catch (x) {} },
    borrowable: () => { try { return !!(o.dash && o.dash.isOpen()); } catch (x) { return false; } },
    onLend: (on, ms) => { try { o.dash && o.dash.lend(on, ms); } catch (x) {} },
    // 练兵采集的缓存（老师手动打开才存截图）：放在捞小智自己的数据文件夹里，不放「文档」（文档常被同步到网盘）
    drillDir: () => path.join(o.dir(), "练兵缓存"),
    // 练习记录（lg.step/1）记下是哪个模型出的动作：以后蒸馏「动作 LoRA」时分得清（2B 原版 / 挂了哪版 LoRA）
    brainName: () => { try { const i = eyesE ? eyesE.info() : null, t = i && (i.tier || i.plan); return t ? t.label + (t.lora ? " + 动作 LoRA" : "") : ""; } catch (e) { return ""; } },
    workdir: () => o.pcWorkdir ? o.pcWorkdir() : path.join(o.documents ? o.documents() : path.join(require("os").homedir(), "Documents"), "捞小智工作区") }));
  // 操作电脑之前先问老师（core/permit.js）：弹确认框，可以「始终允许」，设置 → 安全里能改
  let blPvView = "viewport";   // 实时预览看哪个角度（界面上选）
  let permitInst = null;
  const permit = () => permitInst || (permitInst = (o.permitFactory || PPT("permit.js").create)({ file: () => path.join(o.dir(), "permits.json"), timeoutMs: o.permitTimeoutMs,
    ask: (req) => { emit({ type: "permit", ...req }); try { o.attention && o.attention(req.title); } catch (e) {} } }));
  // 定时任务（core/schedule.js）：到点提醒 / 让后台的捞小智做一件事 / 在 Blender 里做；做完存成一段对话（左边能点开看），弹系统通知
  let schedInst = null;
  const sched = () => schedInst || (schedInst = (o.scheduleFactory || PPT("schedule.js").create)({ file: () => path.join(o.dir(), "schedule.json"), now: o.now }));
  const log = o.log || (() => {});
  let cur = null;       // { dir, models, xz }：数据文件夹搬了就重新来
  let speakOn = true, active = false, timer = null, url = null, lastBuild = -1, checking = null, calling = false, eyes = false;
  const voice = VOICE.create({});
  // 捞捞的声音还没训练好 / 这台电脑没装声音组件：先用电脑自带的中文朗读，训练好了自动换上
  const sys = (o.sysTtsFactory || PPT("systts.js").create)(o.sysTtsOpt || {});
  // 好听的临时声音（Kokoro）和「真人感」声音（声音组件 + 公开录音）：文件放在数据文件夹的 tts/ 里
  const tbase = () => (o.base ? o.base() : path.dirname(o.dir()));
  const kok = (o.kokoroFactory || require("./kokoro").create)({ base: tbase, log: (m) => log(m), ...(o.kokoroOpt || {}) });
  const real = (o.realFactory || require("./realvoice").create)({ base: tbase, log: (m) => log(m), ...(o.realOpt || {}) });
  // 演说人的轻量版（「演说人-lite」，比如 speaker-zhao-lite：CPU 上实时念，见 litevoice.js）：本机念得动就本机念，太慢 / 念不了就请调度中心念
  const LITE = require("./litevoice");
  const liteName = (k) => k + "-lite";
  function L(k) {
    const s = S(), n = liteName(k);
    s.lites = s.lites || {};
    if (!s.lites[n]) s.lites[n] = (o.liteFactory || LITE.create)({ model: () => s.models.use(n), remote: s.models.sources ? LITE.remoteFrom(s.models.sources(), { ...(o.liteRemoteOpt || {}), voice: k }) : null, log: (m) => log(m), ...(o.liteOpt || {}) });
    return s.lites[n];
  }
  // 这位演说人的轻量版能不能用：本机下好了，或者发布清单里有（调度中心能念；顺便开始下到本机）
  function liteOk(k) {
    const n = liteName(k), md = S().models, st = L(k).state();
    if (st.local) return true;
    const listed = !!(md.has && md.has(n));
    if (listed && md.add) md.add(n);
    return st.remote && listed;
  }
  // 演说人的 3D 形象（「演说人-avatar」，比如 speaker-zhao-avatar：照片做的几个 Q版 3D 公仔，老师端「换造型」在里面换）
  function avatarOf(k) {
    const n = k + "-avatar", md = S().models;
    let m = md.use(n);
    if (!m && md.has && md.has(n) && md.add) md.add(n);   // 发布了：下到本机（几十 M）
    if (!m || !m.files) return null;
    let cnt = 0; try { cnt = +JSON.parse(fs.readFileSync(m.files.info, "utf8")).count || 0; } catch (e) {}
    const glbs = [1, 2, 3, 4].map((i) => m.files["glb" + i]).filter((f) => f && fs.existsSync(f)).slice(0, cnt || 4);
    return glbs.length ? { name: n, version: m.version, glbs } : null;
  }
  // speaker：演说人（捞捞 / 赵老师……）。没选过：有轻量版的那位优先（教务室的低配电脑也能实时说话），都没有就是捞捞
  let voicePref = "kokoro", speaker = null;
  try { const j = JSON.parse(fs.readFileSync(path.join(o.dir(), "voice-pref.json"), "utf8")); voicePref = ["real", "teacher"].includes(j.pref) ? j.pref : "kokoro"; if (GM.isSpeaker && GM.isSpeaker(j.speaker)) speaker = j.speaker; } catch (e) {}
  const savePref = () => { try { fs.writeFileSync(path.join(o.dir(), "voice-pref.json"), JSON.stringify({ pref: voicePref, ...(speaker ? { speaker } : {}) })); } catch (e) {} };
  function speakerNow() {
    if (speaker) return speaker;
    const md = S().models, sps = md.speakers ? md.speakers() : [];
    const hit = sps.find((x) => x.key !== "laolao-voice" && ((md.has && md.has(liteName(x.key))) || md.use(liteName(x.key))));
    return hit ? hit.key : "laolao-voice";
  }
  let sysSt = { ok: false, why: "" };
  const soon = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms))]);   // 最多等这么久：Windows 朗读的检查有时要几十秒，不能让页面和第一句话等它
  const sysCheck = () => sys.available().then((st) => { sysSt = st; return st; }).catch(() => sysSt);
  // 本机看图引擎（app/eyes.js）：单独一个 llama-server（Qwen3-VL-2B），不和对话大模型抢着重启；「先看后想」
  let mainMm = false;   // 对话大模型这次开着时带没带视觉组件（带了，对话里的图片就直接给它看）
  const eyesE = o.eyesLlm ? (o.eyesFactory || require("./eyes").create)({ llm: o.eyesLlm, vram: () => (o.vram ? o.vram() : 0), log: (m) => log(m), onNote: (m) => emit({ type: "note", text: m }),
    mainGB: () => { try { return o.llm && o.llm.running && o.llm.running() ? +o.llm.loadedGB() || 0 : 0; } catch (e) { return 0; } },
    forceCpu: () => !!(o.busy && o.busy()),
    // 动作 LoRA（只配 Qwen3-VL-2B）：捞捞发下来的（act-lora），或者放在数据文件夹「动作小脑/act-lora.gguf」的
    actLora: () => {
      try { const m = cur && cur.models.use && cur.models.use("act-lora"); if (m && m.files && m.files.lora) return m.files.lora; } catch (e) {}
      try { const f = path.join(o.dir(), "动作小脑", "act-lora.gguf"); return fs.existsSync(f) ? f : null; } catch (e) { return null; }
    },
    ...(o.eyesOpt || {}) }) : null;
  const eyesGB = () => { try { return o.eyesLlm && o.eyesLlm.running && o.eyesLlm.running() ? +o.eyesLlm.loadedGB() || 0 : 0; } catch (e) { return 0; } };
  const ear = (o.hearFactory || require("./hear").create)({ log: (m) => log("听写：" + m), ...(o.hearOpt || {}) });
  // ffmpeg：用声音组件自带的那个（安装包里不另外带）
  const ffCmd = () => { const gd = o.gsvDir && o.gsvDir(); return o.ffmpeg || (gd && [path.join(gd, "ffmpeg.exe"), path.join(gd, "runtime", "ffmpeg.exe"), path.join(gd, "ffmpeg")].find((x) => fs.existsSync(x))) || (() => { try { return PPT("media.js").ffmpegPath(); } catch (e) { return "ffmpeg"; } })(); };
  // 老师的声音：上传一段录音，照着它说（零样本，不用训练）；和老师的 3D 小人配在一起，就是「老师的分身」
  const tv = (o.teacherVoiceFactory || require("./teachervoice").create)({ base: tbase, ffmpeg: ffCmd, ear, gsvDir: () => (o.gsvDir ? o.gsvDir() : null), media: PPT("media.js"), log: (m) => log(m) });

  // 纯离线模式的对话大模型怎么放：显卡剩的（总显存 - 2B 占的 - 留给系统 0.8G）放得下就整个放；放不下按层放（4B / 8B 都是 36 层）
  let mainFit = null;
  function fitMain(spec, big) {
    const ey = eyesGB(); if (!ey || !o.vram) return null;
    const free = (+o.vram() || 0) - ey - 0.8, mm = spec.mmproj ? 0.85 : 0, need = (big ? 6.6 : 4.1) + mm;
    if (free >= need) return null;
    const L = 36, per = big ? 0.172 : 0.103, fixed = 0.5 + mm;
    if (free - fixed < per * 4) return { cpu: true };
    const n = Math.max(1, Math.min(L - 1, Math.floor((free - fixed) / per)));
    log(`对话大模型（纯离线）：显卡上常驻着看图引擎 2B（${ey.toFixed(1)}G），对话大模型放 ${n}/${L} 层在显卡、其余放 CPU`);
    return { ngl: n, layers: L };
  }
  // 用不用 8B：显卡 8G 以上（o.vram 报的）、不看图、答题大脑 / 口语对话还没训练出来（训练出来的 LoRA 是配 4B 的）
  let bigNow = false;
  function useBig() {
    if (o.noBig || eyes) return false;
    const v = (o.vram ? +o.vram() || 0 : 0) - eyesGB();   // 显卡上常驻着看图引擎（2B）：扣掉它占的再看放不放得下 8B
    if (v < 7.5) return false;
    try { const m = cur && cur.models; if (m && (m.use("qa-lora") || m.use("base-stack") || (calling && m.use("chat-lora")))) return false; } catch (e) {}
    return true;
  }
  // 知识库里的视频、录音 → 带时间的文字稿：ffmpeg 抽成 16k 单声道 wav（用声音组件自带的 ffmpeg），本机听写分句带时间
  async function transcribe(file, say = () => {}) {
    const gd = o.gsvDir && o.gsvDir();
    if (!gd) throw new Error("听写组件还没装好：先在成品展示里接一次电话（会自动准备好）");
    const ff = ffCmd();
    const wav = path.join(require("os").tmpdir(), `lx-kb-${process.pid}-${Date.now()}.wav`);
    say(`把「${path.basename(file)}」的声音抽出来`);
    await new Promise((resolve, reject) => {
      const [cmd, ...pre] = Array.isArray(ff) ? ff : [ff];   // o.ffmpeg 可以是 [程序, 前面固定的参数…]（测试用 node 跑一个假的）
      const p = require("child_process").spawn(cmd, [...pre, "-y", "-i", file, "-vn", "-ac", "1", "-ar", "16000", "-f", "wav", wav], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
      let err = ""; p.stderr.on("data", (d) => (err = (err + d).slice(-600)));
      p.on("error", (e) => reject(new Error("抽声音没成：" + e.message)));
      p.on("exit", (c) => (c === 0 && fs.existsSync(wav) ? resolve() : reject(new Error("抽声音没成：" + err.split(/\r?\n/).filter(Boolean).slice(-1)[0]))));
    });
    try { say(`听写「${path.basename(file)}」（一小时的视频要几分钟到十几分钟）`); return await ear.segments(gd, wav, say); }
    finally { fs.rmSync(wav, { force: true }); }
  }
  // 底座的永久层：发布的 base-stack = stack（哪几个 LoRA、各是第几版、比例多少）+ bundle（这些 LoRA 的 .gguf 打成的包）
  //   第一次用时解压到 bundle 旁边；→ { layers, loras: [{ path, scale }] }
  async function baseStack(models) {
    const m = models.use("base-stack");
    if (!m || !m.files || !m.files.stack || !m.files.bundle) return null;
    const st = JSON.parse(fs.readFileSync(m.files.stack, "utf8"));
    const dir = m.files.bundle + ".d";
    if (!fs.existsSync(path.join(dir, ".ok"))) {
      fs.rmSync(dir, { recursive: true, force: true });
      await (o.extract || PPT("installer.js").extract)(m.files.bundle, dir, {});
      fs.writeFileSync(path.join(dir, ".ok"), "");
    }
    const layers = (st.layers || []).filter((l) => l && l.gguf);
    const loras = layers.map((l) => ({ path: path.join(dir, path.basename(l.gguf)), scale: +l.scale || 1 }));
    for (const x of loras) if (!fs.existsSync(x.path)) throw new Error("包里少了 " + path.basename(x.path));
    return { version: m.version, layers, loras };
  }
  function S() {
    const dir = o.dir();
    if (cur && cur.dir === dir) return cur;
    if (cur) { try { cur.models.stop(); } catch (e) {} for (const l of Object.values(cur.lites || {})) { try { l.stop(); } catch (e) {} } }
    fs.mkdirSync(dir, { recursive: true });
    const server = String(o.server() || "").replace(/\/+$/, "");
    const models = (o.modelsFactory || GM.create)({ dir: path.join(dir, "models"), want: [...XZ.PARTS.map((p) => p.key), ...(speaker && speaker !== "laolao-voice" ? [liteName(speaker)] : [])], ...(server ? { sources: [server + "/pub/models/manifest.json"] } : {}),
      onEvent: (e) => { if (e.stage === "download") emit({ type: "note", text: `有新版：正在下载「${nameOf(e.name)}」第 ${e.version} 版…` }); }, ...(o.modelsOpt || {}) });
    let loraIds = { base: [], main: -1, ground: -1, ppt: -1, eyes: -1, chat: -1 };
    const local = {
      // 每一句之前都看一眼：答题 LoRA 换了新版，就带上新版重新启动（llmw 发现 LoRA 路径变了会自己重启）；带上起不来就退回上一版
      start: async (opt) => {
        const say = (m) => emit({ type: "note", text: m });
        if (opt && opt.eyes && !eyesE) eyes = true;   // 有单独的看图引擎：看图不用把对话大模型重启成带视觉的
        // 一开始就把看图组件（0.8G）一起带上，第一次发图片不用重启大模型（重启要十几二十秒）——
        //   有单独的看图引擎（2B）时只在 10G 以上的显卡带：6G、8G 上这 0.8G 留给 2B 实时看屏幕（不然两个一起挤爆显存、被挤到内存里跑），
        //   对话里的图片由 2B 先看、写成文字再交给对话大模型
        if (!eyes && o.vram && (+o.vram() || 0) >= (eyesE ? 10 : 6) && !useBig()) eyes = true;
        // 文件名用组件镜像里的那个（和训练答题大脑时考试用的是同一个文件，不重复下 2.5G）
        const big = useBig();
        const spec = big ? { ...BIG_SPEC } : { ...LLM_SPEC, ...(eyes ? { mmproj: MMPROJ_SPEC } : {}) };
        if (!big && o.llmName) { try { const n = await o.llmName(); if (n && /\.gguf$/i.test(n)) spec.name = n; } catch (e) {} }
        // 显卡上常驻的是看图引擎（2B 动作小模型）：纯离线时对话大模型按剩下的显存放，放不下的层放 CPU，不把 2B 挤到内存里去跑。
        //   开着的时候照上次的放法（不然 2B 一开一关，对话大模型就得跟着重启）
        const running = !!(o.llm.running && o.llm.running());
        if (!running) mainFit = fitMain(spec, big);
        if (mainFit) Object.assign(spec, mainFit);
        bigNow = big;
        for (let i = 0; i < 3; i++) {
          // 底座的永久层（base-stack）：合进底座的几个 LoRA，各带比例，一直挂着；已经合进底座的那一版答题 / 口语 LoRA 不再单独挂（不然算了两遍）
          const stack = big ? null : await baseStack(models).catch((e) => { log("底座的永久层用不了（" + e.message + "）：退回上一版"); models.rollback("base-stack"); return null; });
          const absorbed = (k) => { const m = models.use(k); return !!(stack && m && stack.layers.some((l) => l.name === k && l.version >= m.version)); };
          // 打电话的时候优先带口语对话 LoRA（没训练好就用答题 LoRA）；换了 LoRA，llmw 会自己重启大模型
          //   以前打电话时把主 LoRA 换成口语对话的，要重启大模型；现在口语对话 LoRA 一直挂着（比例 0），打电话时按请求打开，不用重启
          const key = "qa-lora";
          const q = absorbed("qa-lora") ? null : models.use("qa-lora"), lora = q && q.files && q.files.lora;
          // 平时关着、用到时才打开的几个 LoRA（考过试才有；8B 不挂：LoRA 是配 4B 的；已经合进底座的那一版不再单独挂）：
          //   「先核对再回答」ground-lora（查资料回答、核对时）、「改 PPT」ppt-lora（调改 PPT 的工具时）、「眼力」vision-lora（看图还原 PPT、认公仔特征时）
          const EXTRA = [["ground", "ground-lora", "先核对再回答"], ["ppt", "ppt-lora", "改 PPT"], ["eyes", "vision-lora", "眼力"], ["chat", "chat-lora", "口语对话"]];
          const ex = big ? [] : EXTRA.map(([k, key, name]) => { const m = absorbed(key) ? null : models.use(key); return m && m.files && m.files.lora ? { k, key, name, path: m.files.lora } : null; }).filter(Boolean);
          const bl = stack ? stack.loras : [], nb = bl.length, nm = lora && !big ? 1 : 0;
          try { url = await o.llm.ensure({ ...spec, ...(nb ? { baseLoras: bl } : {}), ...(lora && !big ? { lora } : {}), ...(ex.length ? { extraLoras: ex.map((x) => x.path) } : {}) }, say);
            mainMm = !!spec.mmproj;
            loraIds = { base: bl.map((x, j) => ({ id: j, scale: x.scale })), main: nm ? nb : -1, ground: -1, ppt: -1, eyes: -1, chat: -1 };
            ex.forEach((x, j) => { loraIds[x.k] = nb + nm + j; });
            return; }
          catch (e) {
            if (ex.length) { const x = ex[ex.length - 1]; log(`带上「${x.name}」LoRA 启动不了（${e.message}）：退回上一版`); models.rollback(x.key); continue; }
            if (!lora || i === 2) throw e; log(`带上新的${key === "chat-lora" ? "口语对话" : "答题"} LoRA 启动不了（${e.message}）：退回上一版`); models.rollback(key);
          }
        }
      },
      chat: (m, opt = {}) => {
        try { o.llm.touch && o.llm.touch(); } catch (e) {}
        // 查资料回答、核对（opt.mode = ground / check）：打开 ground-lora；改 PPT（ppt）：打开 ppt-lora；看图（eyes）：打开 vision-lora
        //   这时关掉答题 / 口语 LoRA；llama-server 的 lora 字段没写到的都按 0。底座的永久层要照原来的比例写上（没写到的会被当成 0）
        const want = opt.mode === "ground" || opt.mode === "check" ? "ground" : opt.mode === "ppt" ? "ppt" : opt.mode === "eyes" ? "eyes" : calling && loraIds.chat >= 0 ? "chat" : null;
        const lo = want && loraIds[want] >= 0 ? { lora: [...(loraIds.base || []), ...(loraIds.main >= 0 ? [{ id: loraIds.main, scale: 0 }] : []), { id: loraIds[want], scale: 1 }] } : null;
        // 防复读（小模型偶尔卡在一个词上一直重复）：llama.cpp 的 DRY 采样 + 轻一点的重复惩罚；真卡住了 chat.js 里的复读检测会把它停下
        const extra = { ...ANTI_LOOP, ...(bigNow ? { chat_template_kwargs: { enable_thinking: false } } : {}), ...(lo || {}) };
        return CHAT.chatAt(url, m, { ...opt, ...(bigNow ? { onDelta: noThink(opt.onDelta) } : {}), ...(Object.keys(extra).length ? { extra } : {}) });
      },
    };
    // 云端开着：对话走云端，看图走本机（local）；关着：全部走本机
    // 混合模式：本机优先，难题交给云端；这台电脑显卡 8G 以上（本机跑 8B）就多留给本机；本机模型没准备好就都走云端
    const llm = CLOUD.wrap(local, cloud, {
      tier: () => (o.vram && (+o.vram() || 0) >= 7.5 && !o.noBig ? "big" : "small"),
      localOk: () => { try { return !!(o.llm && o.llm.ok()); } catch (e) { return false; } },
      onRoute: (r) => emit({ type: "route", ...r }),
      ...(eyesE ? {
        eyes: eyesE,
        // 「先看后想」：对话大模型自己能看图（本机 4B 带着视觉组件、没开云端）就直接给它看；不然看图引擎先把图写成文字
        describe: async (ms) => {
          if (!cloudOn() && mainMm && !bigNow && o.llm && o.llm.running && o.llm.running()) return null;
          const t0 = Date.now(), say = (m) => emit({ type: "note", text: m });
          // 本机的 2B 专管操作电脑：对话里的照片先交给云端看图模型写成文字（设置里钉死了「只用本机」就不走云端）；云端没接、没看成才让 2B 看
          let via = null;
          try { if (cloudOn() && (cloud.info().eyes || "") !== "local" && cloud.eyesList && cloud.eyesList().length) via = (imgs, p) => cloud.look(imgs, p); } catch (e) {}
          const r = await eyesE.describe(ms, say, via ? { via } : {});
          const i = eyesE.info(), byCloud = eyesE.lastVia && eyesE.lastVia() === "cloud";
          emit({ type: "route", where: byCloud ? "cloud" : "local", why: `${byCloud ? "云端看图" : "本机看图" + (i.tier ? "（" + i.tier.label + (i.tier.cpu ? "，CPU" : "") + "）" : "")} ${((Date.now() - t0) / 1000).toFixed(1)} 秒，看到的内容交给${cloudOn() ? "云端" : "本机"}大脑回答` });
          return r;
        },
      } : {}),
    });
    // 本机文件夹：选了就让捞小智自己去里面找、读（文件留在原地）
    const folder = PPT("folder.js").create({ file: path.join(dir, "folder.json"), cacheDir: path.join(dir, "foldercache") });
    const xz = XZ.create({ dir, llm, grid: models, folder, blender: blender(), office: office(), browser: browser(), schedule: sched(), permit: permit(), pc: pc(), onAvatar: (f, r) => avatarInstall(f, r), blenderPreview: (p) => emit({ type: "blender-preview", ...p }), blenderPreviewView: () => blPvView, ...(o.renderPage ? { webOpt: { render: o.renderPage } } : {}), kbOpt: { transcribe }, onEvent: (e) => { emit(e); if (e && e.type === "multi" && o.onMulti) try { o.onMulti(e); } catch (x) {} }, now: o.now, log: (m) => log(m), ...(o.xzOpt || {}) });
    cur = { dir, models, xz, llm, folder, local };
    lastBuild = xz.product().build;
    return cur;
  }
  const nameOf = (key) => { const p = PPT("xiaozhi.js").PARTS.find((x) => x.key === key); return p ? p.name : key; };

  // ---------- 自动融合 ----------
  // 去调度中心看发布清单；有新版就下载、换上，告诉界面（界面上弹一句「××第 N 版训练好了，已经换上」）
  function fuse(why) {
    // 正好有一次在看：等它，再看一次（它开始以后可能又发布了新的）
    const run = (checking || Promise.resolve()).catch(() => {}).then(() => fuse1(why));
    checking = run.finally(() => { if (checking === me) checking = null; });
    const me = checking;
    return run;
  }
  async function fuse1(why) {
    try {
      const { models, xz } = S();
      await models.check();
      if (!xz.busy()) for (const p of XZ.PARTS) models.use(p.key);   // 正在回答的时候不换，这一句说完再换
      const P = xz.product();
      if (P.build !== lastBuild) {
        const fresh = P.log.slice(0, Math.max(0, P.build - lastBuild));
        lastBuild = P.build;
        emit({ type: "product", product: P, fresh, why: why || "" });
        for (const f of fresh) log(`成品展示：「${f.name}」${f.from ? `第 ${f.from} 版 → ` : ""}第 ${f.to} 版，已经换上（成品第 ${P.build} 版）`);
      }
      return P;
    } finally { /* 下一次接着看 */ }
  }
  const product = () => S().xz.product();
  // 开着展示的时候每 3 分钟看一次；没开着的时候半小时看一次（新版先下好，打开就能用）
  function schedule() { clearInterval(timer); if (!active && o.used && !o.used()) return; timer = setInterval(() => fuse("定时").catch(() => {}), active ? (o.activeMs || 3 * 60e3) : (o.idleMs || 30 * 60e3)); timer.unref && timer.unref(); }
  // 打开对话页：显卡上只常驻看图引擎（2B 动作小模型，下好了才开）；对话大模型不预热——平时走云端，纯离线模式也是用到才加载
  let warming = null;
  function eyesResident() {
    try {
      if (!eyesE || (o.busy && o.busy()) || !eyesE.ready()) return;
      if (o.sightOn && !o.sightOn()) return;   // 轻量：不让本机看图模型常驻
      eyesE.warm().catch((e) => log("看图引擎（2B）常驻没开成：" + e.message));
    } catch (e) {}
  }
  async function prewarm() {
    try {
      if (warming || !offlineOn()) return;
      if (o.busy && o.busy()) return;
      if (o.llm && o.llm.running && o.llm.running()) return;
      if (!o.llm || !o.llm.ok || !o.llm.ok()) return;
      if (o.llm.hasModel && !o.llm.hasModel(await llmSpec())) return;
      warming = S().local.start().catch((e) => log("预热本机大模型没成：" + e.message)).finally(() => { warming = null; });
    } catch (e) {}
  }
  function setActive(v) { active = !!v; schedule(); if (active) { fuse("打开展示").catch(() => {}); earPrefetch(); setTimeout(o.prewarmChat ? prewarm : eyesResident, o.warmDelayMs != null ? o.warmDelayMs : 1500); try { L(speakerNow()).warm(); } catch (e) {} } return active; }
  // 听写模型（几百 M）：打开展示时就在后台先下好（只在还没下过的时候；下好后 10 分钟没人用自己关），不用等到打电话说完第一句才开始下
  const earSay = (m, p) => emit({ type: "ear", text: m, pct: p && p.pct != null ? p.pct : null, done: !!(p && p.done) });
  function earPrefetch() {
    const dir = o.gsvDir ? o.gsvDir() : null;
    if (!dir || ear.ready(dir) || ear.running || ear.preparing || o.noEarPrefetch || (o.busy && o.busy())) return false;   // 这台电脑在算任务时不抢内存
    log("后台先准备听写（第一次打电话要用）");
    // 只是先下好：下好、试开一次就关（以前开着 10 分钟，白占一两 G 内存）；正在打电话就留着
    ear.warm(dir, earSay).then((ok) => { if (ok && !calling) { try { ear.stop(); } catch (e) {} log("听写模型下好了，先关上（打电话时再开）"); } }).catch(() => {});
    return true;
  }

  // ---------- 说话 ----------
  const sayable = (text, max = 200) => {
    let t = String(text || "").replace(/```[\s\S]*?```/g, "").replace(/\$\$?[^$]*\$\$?/g, "（公式）").replace(/<tool_call>[\s\S]*?(<\/tool_call>|$)/g, "").replace(/[#*`>_~|]/g, "").replace(/\s+/g, " ").trim();
    t = speakNums(t);
    if (t.length > max) { const cut = t.slice(0, max); const k = Math.max(cut.lastIndexOf("。"), cut.lastIndexOf("！"), cut.lastIndexOf("？")); t = k > 20 ? cut.slice(0, k + 1) : cut + "……"; }
    return t;
  };
  // 现在用哪种声音：捞捞声音轻量版（CPU 实时念 / 调度中心念）＞ 训练好的捞捞声音（要声音组件）＞ 真人感（声音组件 + 公开录音，用户选了才用）＞ Kokoro 中文女声 ＞ 电脑自带朗读
  // 选的演说人的模型；还没下好就先用捞捞的（下好了下一句自动换上）
  function speakerModel() {
    const ok = (x) => !!(x && x.files && x.files.gpt && x.files.sovits && x.files.ref), k = speakerNow();
    if (k !== "laolao-voice") {
      const x = S().models.use(k); if (ok(x)) return { m: x, key: k };
      if (o.gsvDir && o.gsvDir() && S().models.add) S().models.add(k);   // 装了声音组件：完整版也下（轻量版没有时用）
    }
    return { m: S().models.use("laolao-voice"), key: "laolao-voice", fallback: k !== "laolao-voice" };
  }
  const speakerLabel = (k) => { const x = (S().models.speakers ? S().models.speakers() : []).find((y) => y.key === k); return (x && x.label) || (k === "laolao-voice" ? "捞捞" : k.replace(/^speaker-/, "")); };
  function engineNow() {
    const sp = speakerModel(), m = sp.m;
    const ok = !!(m && m.files && m.files.gpt && m.files.sovits && m.files.ref);
    const gsv = o.gsvDir ? o.gsvDir() : null;
    if (voicePref === "teacher" && gsv && tv.ready()) return { eng: "teacher", m, gsv, ok };   // 选了老师的声音：比捞捞的声音优先
    // 演说人有轻量版：用轻量版，不用起 GPT-SoVITS（几十秒、要显卡）；选的人没有就看捞捞有没有
    const want = speakerNow();
    if (liteOk(want)) return { eng: "lite", m, gsv, ok, key: want };
    if (want !== "laolao-voice" && !(ok && gsv && sp.key === want) && liteOk("laolao-voice")) return { eng: "lite", m, gsv, ok, key: "laolao-voice", fallback: true };
    if (ok && gsv) return { eng: "trained", m, gsv, key: sp.key, fallback: sp.fallback };
    if (voicePref === "real" && gsv && real.ready()) return { eng: "real", m, gsv, ok };
    if (kok.ready()) return { eng: "kokoro", m, gsv, ok };
    if (sysSt.ok) return { eng: "sys", m, gsv, ok };
    return { eng: null, m, gsv, ok };
  }
  function voiceInfo() {
    const e = engineNow(), m = e.m, ok = e.eng === "trained" || !!e.ok;
    const ls = e.eng === "lite" ? L(e.key).state() : {};
    const after = ok ? `（捞捞的声音第 ${m.version} 版已下好，这台电脑装上声音组件就换上）` : "（捞捞的声音训练、考试通过后自动换上）";
    const label = e.eng === "teacher" ? "老师的声音（照着上传的录音说）"
      : e.eng === "lite" ? `${speakerLabel(e.key)}的声音（轻量版${ls.version ? "第 " + ls.version + " 版" : ""}，${ls.where === "server" || (!ls.local) ? "调度中心念" : "这台电脑念"}${ls.why ? "：" + ls.why : ""}）` + (e.fallback ? `（${speakerLabel(speakerNow())}的声音还在下载，下好了自动换）` : "")
      : e.eng === "trained" ? `${speakerLabel(e.key)}的声音（第 ${m.version} 版）` + (e.fallback ? `（${speakerLabel(speakerNow())}的声音还在下载，下好了自动换）` : "")
      : e.eng === "real" ? "真人感声音（声音组件照着公开录音说）" + after
      : e.eng === "kokoro" ? "好听的临时声音（Kokoro 中文女声）" + after
      : e.eng === "sys" ? "临时用电脑自带的朗读" + after
      : ok ? `捞捞的声音第 ${m.version} 版（这台电脑还没装声音组件）` : `捞捞的声音还没训练好${sysSt.why ? "，" + sysSt.why : ""}：回答先只出字（训练、考试通过后自动下载）`;
    return { on: speakOn, model: ok, version: ok ? m.version : null, gsv: !!e.gsv, engine: voice.state.state, can: !!e.eng, temp: !["trained", "teacher", "lite"].includes(e.eng) && !!e.eng, kind: e.eng, pref: voicePref, lite: ls,
      choices: { kokoro: kok.ready(), real: !!(e.gsv && real.ready()), teacher: !!(e.gsv && tv.ready()) }, teacher: tv.info(), label,
      speaker: speakerNow(), chosen: speaker, speakers: S().models.speakers ? S().models.speakers() : [],
      avatar: (() => { const a = avatarOf(speakerNow()); return a ? { key: speakerNow(), version: a.version, n: a.glbs.length } : null; })() };
  }
  const cacheWav = (t, tag) => path.join(S().dir, "say", crypto.createHash("sha1").update(t + "|" + tag).digest("hex").slice(0, 20) + ".wav");
  function pack(buf, t, extra) { const w = MEDIA.readWav(buf); return { wav: buf.toString("base64"), text: t, ms: Math.round(w.seconds * 1000), levels: MEDIA.lipLevels(w.samples, w.rate, 25), ...extra }; }
  async function cached(t, tag, make) {
    fs.mkdirSync(path.join(S().dir, "say"), { recursive: true });
    const f = cacheWav(t, tag);
    if (!fs.existsSync(f)) fs.writeFileSync(f, await make());
    return fs.readFileSync(f);
  }
  async function speakSys(t) {
    const st = await sysCheck();
    if (!st.ok) return null;
    return pack(await cached(t, "sys", () => sys.tts(t)), t, { version: 0, temp: true, kind: "sys" });
  }
  const vtts = async (x) => CLEAR.clarify(await voice.tts(x));   // 声音组件念的也补清晰度、拉平音量
  // 完整版每次念都有点随机，偶尔吞字、含糊：讲课视频不赶时间，念完自己听一遍，和原文差得多就重念，挑最清楚的那次（听写模型下好了才听；听不了就照旧）
  async function careful(gsv, p, go) {
    let best = null;
    for (let i = 0; i < 4; i++) {
      const wav = await go(); if (CLEAR.han(p).length < 2 || calling || !ear.ready || !ear.ready(gsv)) return best && best.c < 0.5 ? best.wav : wav;
      let c = 0; try { c = CLEAR.cer(p, speakNums(await ear.hear(gsv, wav))); } catch (x) { log("听一遍没听成：" + x.message); return best ? best.wav : wav; }
      if (!best || c < best.c) best = { wav, c };
      if (c <= 0.1) break; log(`讲课视频：「${p.slice(0, 12)}…」念得不清楚（错 ${Math.round(c * 100)}%），重念`);
    }
    return best.wav;
  }
  let voiceErr = "";   // 最近一次声音出错的原因（界面上说清楚，不再只报声音的名字）
  async function speakKokoro(t) {
    if (!kok.ready()) return null;
    try { const r = pack(await cached(t, "kokoro" + (o.kokoroOpt && o.kokoroOpt.voice || ""), () => kok.tts(t)), t, { version: 0, temp: true, kind: "kokoro" }); voiceErr = ""; return r; }
    catch (e) { voiceErr = "Kokoro 声音出错：" + e.message; log(voiceErr); return null; }
  }
  // 老师的声音：有「声音底座」（所有老师的录音接着训的，发布了才有）就用底座的权重，没有就用声音组件自带的
  async function speakTeacher(t, qc) {
    const r = tv.ref(), b = S().models.use("voice-base"), w = b && b.files && b.files.gpt && b.files.sovits ? { gpt: b.files.gpt, sovits: b.files.sovits } : {};
    return pack(await cached(t, `${CLEAR.VER}|teacher|${r.at}|${r.text}|${w.gpt ? b.version : 0}${qc ? "|q" : ""}`, () => (qc || ((x, go) => go()))(t, () => vtts({ text: t, refWav: r.wav, promptText: r.text, ...w }))), t, { version: 0, kind: "teacher" });
  }
  // 临时声音：Kokoro，不行再电脑自带
  const speakTemp = async (t) => (await speakKokoro(t)) || (await speakSys(t));
  // 给讲课视频配音：指定用谁的声音念，念不了就说原因，绝不悄悄换成别人的声音
  //   平时聊天用轻量版（CPU 实时念，快，但有点机器味）；做视频不赶时间：装了声音组件就用完整版（更像本人）
  //   长讲稿一句一句念再接起来（一次念太长会被截断，后半段也容易走调）
  function sentences(t, max = 50) {
    const out = []; let cur = "";
    for (const s of t.match(/[^。！？!?；;\n]+[。！？!?；;\n]*/g) || [t]) for (let p = s; p; ) { const a = p.length > max ? (() => { const k = Math.max(p.lastIndexOf("，", max), p.lastIndexOf(",", max), p.lastIndexOf("、", max)); return k > 15 ? k + 1 : max; })() : p.length; const x = p.slice(0, a); p = p.slice(a); if (cur && (cur + x).length > max) { out.push(cur); cur = ""; } cur += x; }
    if (cur.trim()) out.push(cur); return out.map((x) => x.trim()).filter(Boolean);
  }
  function joinWavs(bufs, gap = 0.2) {
    const ws = bufs.map((b) => MEDIA.readWav(b)), rate = ws[0].rate, pad = Math.round(rate * gap); if (ws.some((w) => w.rate !== rate)) throw new Error("几句话的声音格式不一样");
    const all = new Float32Array(ws.reduce((n, w) => n + w.samples.length, 0) + pad * (ws.length - 1)); let o = 0; for (const w of ws) { all.set(w.samples, o); o += w.samples.length + pad; }
    return MEDIA.writeWav(all, rate);
  }
  async function speakFor(text, v) {
    v = String(v || ""); if (!v) v = voicePref === "teacher" ? "teacher" : speakerNow();
    const t = sayable(text, 1500); if (!t) throw new Error("这一段没有能念的字");
    const gsv = o.gsvDir ? o.gsvDir() : null, parts = sentences(t), md = S().models;
    const done = (bufs, x) => pack(bufs.length > 1 ? joinWavs(bufs) : bufs[0], t, x), each = async (fn) => { const out = []; for (const p of parts) out.push(await fn(p)); return out; };
    const up = async () => { if (voice.state.state !== "ready") await voice.start(gsv, o.voiceOpt || {}); };
    if (v === "teacher") {
      if (!tv.ready()) throw new Error("还没有老师的录音：在「捞小智的形象」里传一段，或者换一个声音");
      if (!gsv) throw new Error("用老师自己的录音要先装声音组件（设置里装），或者换一个声音");
      await up(); return done(await each(async (p) => Buffer.from((await speakTeacher(p, (x, go) => careful(gsv, x, go))).wav, "base64")), { who: "老师的声音", kind: "teacher" });
    }
    if (!GM.isSpeaker(v)) throw new Error("没有这个声音：在「声音」里重新选一个");
    const name = speakerLabel(v) + "的声音", whole = (m) => !!(m && m.files && m.files.gpt && m.files.sovits && m.files.ref); let why = "", note = "";
    if (gsv) {
      const m = md.use(v);
      if (whole(m)) {
        try {
          await up(); let prompt = "", vp = {}; try { prompt = fs.readFileSync(m.files.reftext, "utf8").trim(); } catch (x) {} try { if (m.files.params) vp = JSON.parse(fs.readFileSync(m.files.params, "utf8")) || {}; } catch (x) {}
          const extra = {}; for (const k of ["temperature", "top_p", "top_k"]) if (typeof vp[k] === "number") extra[k] = vp[k];
          return done(await each((p) => cached(p, CLEAR.VER + "q|" + (v !== "laolao-voice" ? v + "|v" : "v") + m.version, () => careful(gsv, p, () => vtts({ text: p, refWav: m.files.ref, promptText: prompt, gpt: m.files.gpt, sovits: m.files.sovits, speed: typeof vp.speed === "number" ? vp.speed : 1.0, extra })))), { who: name + " · 完整版", kind: "trained", note: "" });
        } catch (x) { why = x.message; log(`讲课视频：${name}完整版念不了（${why}），试轻量版`); note = "完整版这次没开起来：" + String(why).slice(0, 60); }
      } else if (!md.has || md.has(v)) { if (md.add) md.add(v); note = "完整版正在后台下载，下好后重新生成会更像本人"; }
    } else note = "轻量版有点机器味；装上声音组件（要显卡）后重新生成，会用更像本人的完整版";
    if (liteOk(v)) {
      try { const lv = L(v), tag = CLEAR.VER + "|" + liteName(v) + (lv.state().version || "srv"); return done(await each((p) => cached(p, tag, async () => (await lv.tts(p)).wav)), { who: name + " · 轻量版", kind: "lite", note }); }
      catch (x) { why = x.message; }
    }
    throw new Error(`${name}现在念不了${why ? "（" + String(why).slice(0, 80) + "）" : "：还在下载，等几分钟再点一次"}。没有替你换成别的声音；着急的话在「声音」里选另一个`);
  }
  async function speak(text, opt) {
    if (!speakOn && !(opt && opt.force)) return null;   // force：讲课视频配音，不管「念出来」开没开
    const t = sayable(text, opt && opt.force ? 1500 : 200); if (!t) return null;
    const e = engineNow();
    if (e.eng === "lite") {
      try {
        const lv = L(e.key), st = lv.state(), tag = CLEAR.VER + "|" + liteName(e.key) + (st.version || "srv");
        let where = null;
        const buf = await cached(t, tag, async () => { const r = await lv.tts(t); where = r.where; return r.wav; });
        return pack(buf, t, { version: st.version || 0, kind: "lite", where: where || "cache" });
      } catch (x) {
        log("轻量版声音说不了（" + x.message + "）：这一句先用临时声音");
        const r = await speakTemp(t); if (r) return r;
        throw x;
      }
    }
    if (e.eng === "trained" || e.eng === "real" || e.eng === "teacher") {
      try {
        if (voice.state.state !== "ready") await voice.start(e.gsv, o.voiceOpt || {});
        if (e.eng === "teacher") return await speakTeacher(t);
        if (e.eng === "trained") {
          const m = e.m; let prompt = ""; try { prompt = fs.readFileSync(m.files.reftext, "utf8").trim(); } catch (x) {}
          // 训练时定好的念法（语速、采样）：跟着模型一起发布的 voice-params.json，老版本没有就用默认
          let vp = {}; try { if (m.files.params) vp = JSON.parse(fs.readFileSync(m.files.params, "utf8")) || {}; } catch (x) {}
          const extra = {}; for (const k of ["temperature", "top_p", "top_k"]) if (typeof vp[k] === "number") extra[k] = vp[k];
          return pack(await cached(t, CLEAR.VER + "|" + (e.key && e.key !== "laolao-voice" ? e.key + "|v" : "v") + m.version, () => vtts({ text: t, refWav: m.files.ref, promptText: prompt, gpt: m.files.gpt, sovits: m.files.sovits, speed: typeof vp.speed === "number" ? vp.speed : 1.0, extra })), t, { version: m.version, kind: "trained" });
        }
        const r = real.ref();
        return pack(await cached(t, CLEAR.VER + "|real|" + r.wav, () => vtts({ text: t, refWav: r.wav, promptText: r.text })), t, { version: 0, temp: true, kind: "real" });
      } catch (x) {
        log("声音组件说不了（" + x.message + "）：这一句先用临时声音");
        const r = await speakTemp(t); if (r) return r;
        throw x;
      }
    }
    const r = await speakTemp(t);
    if (r) return r;
    const dir = o.gsvDir ? o.gsvDir() : null;
    return { skip: !dir && e.ok ? "这台电脑还没装声音组件（GPT-SoVITS）：领过一次训练声音的任务就有了，或者点「装上声音组件」" : voiceErr ? voiceErr + (sysSt.ok ? "" : "；" + (sysSt.why || "电脑自带朗读也用不了")) + "。点「试一下声音」看详细原因" : voiceInfo().label };
  }
  // 试一下声音：每种都试一句，告诉界面哪种能用、不能用的原因；能用的第一种的声音一起返回（界面上直接放出来）
  async function voiceTest() {
    const t = "你好，我是捞小智，很高兴见到你。", out = [];
    let play = null;
    const tryOne = async (kind, name, fn) => {
      const t0 = Date.now();
      try { const r = await fn(); if (!r) throw new Error("没准备好"); out.push({ kind, name, ok: true, ms: Date.now() - t0 }); if (!play) play = r; }
      catch (e) { out.push({ kind, name, ok: false, err: String(e.message || e).slice(0, 300) }); }
    };
    { const k = speakerNow(); if (liteOk(k)) await tryOne("lite", speakerLabel(k) + "的声音（轻量版）", async () => { const r = await L(k).tts(t); return pack(r.wav, t, { kind: "lite", where: r.where }); }); }   // 发布了轻量版才试
    await tryOne("kokoro", "Kokoro 中文女声", async () => { if (!kok.ready()) throw new Error("声音模型还没下好（在上面的「准备组件」里下）"); return pack(await kok.tts(t), t, { kind: "kokoro" }); });
    const st = await sysCheck(); sys.state && Object.assign(sysSt, st);
    await tryOne("sys", "Windows 自带的中文朗读" + (st.name ? "（" + st.name + "）" : ""), async () => { if (!st.ok) throw new Error(st.why || "这台电脑没有"); return pack(await sys.tts(t), t, { kind: "sys" }); });
    const dir = o.gsvDir ? o.gsvDir() : null;
    await tryOne("real", "真人感（声音组件）", async () => { if (!dir) throw new Error("还没装声音组件"); const r = real.ref(); if (!r) throw new Error("还没下参考录音"); if (voice.state.state !== "ready") await voice.start(dir, o.voiceOpt || {}); return pack(await voice.tts({ text: t, refWav: r.wav, promptText: r.text }), t, { kind: "real" }); });
    if (tv.ready()) await tryOne("teacher", "老师的声音（照着上传的录音）", async () => { if (!dir) throw new Error("还没装声音组件"); if (voice.state.state !== "ready") await voice.start(dir, o.voiceOpt || {}); return speakTeacher(t); });
    log("试声音：" + out.map((x) => `${x.name} ${x.ok ? "能用（" + x.ms + " 毫秒）" : "不行：" + x.err}`).join("；"));
    return { results: out, play };
  }
  // 声音自动考试（core/voiceexam.js）：现在用的声音念几句固定的话 → 本机听写回来 → 错字率、数字念对没有
  async function voiceExam() {
    const gd = o.gsvDir ? o.gsvDir() : null;
    if (!gd) throw new Error("听写组件还没装好：先在成品展示里接一次电话（会自动准备好）");
    const e = engineNow();
    const r = await PPT("voiceexam.js").run({ say: (t) => sayable(t),
      synth: async (t) => { const x = await speak(t); if (!x || !x.wav) throw new Error((x && x.skip) || "现在没有能用的声音"); return Buffer.from(x.wav, "base64"); },
      hear: (wav) => ear.hear(gd, wav) });
    const out = { ...r, engine: e.eng, at: Date.now() };
    try { fs.writeFileSync(path.join(o.dir(), "voice-exam.json"), JSON.stringify(out)); } catch (x) {}
    log(`声音考试（${e.eng}）：错字率 ${Math.round(r.cer * 100)}%，数字念对 ${r.numOk == null ? "—" : Math.round(r.numOk * 100) + "%"}`);
    return out;
  }
  // 演说人的第 i 个 3D 公仔（avatar.glb 的内容，base64）
  function personaGlb(i) { const a = avatarOf(speakerNow()); if (!a) return null; const f = a.glbs[Math.max(0, Math.min(a.glbs.length - 1, +i || 0))]; return fs.readFileSync(f).toString("base64"); }
  function setVoicePref(v) { voicePref = ["real", "teacher"].includes(v) ? v : "kokoro"; savePref(); return voiceInfo(); }
  // 换演说人：记住；这台电脑还没有这个声音就开始下（下好之前先用捞捞的）
  function setSpeaker(k) {
    if (!GM.isSpeaker(k)) throw new Error("没有这个演说人");
    speaker = k; savePref();
    const md = S().models;
    // 有轻量版就只下轻量版（几十 M、CPU 能念）；没有、而且装了声音组件，才下完整版（几百 M、要显卡）
    if (k !== "laolao-voice" && md.add) { if (md.has && md.has(liteName(k))) md.add(liteName(k)); else md.add(k); }
    return voiceInfo();
  }
  // 形象卡片选的声音：捞捞里的演说人（laolao-voice / speaker-*）或者 "teacher"（老师自己的录音）
  //   演说人不用装 8G 的声音组件：有轻量版就 CPU / 调度中心念，没有轻量版才要声音组件
  function useVoice(v) {
    if (v === "teacher") { if (!tv.ready()) throw new Error("还没有老师的录音：先在「老师自己的录音」里传一段"); return setVoicePref("teacher"); }
    if (voicePref === "teacher") setVoicePref("kokoro");
    return setSpeaker(v);
  }
  // 说过的话留 200 段，再多删旧的
  function tidy() { try { const d = path.join(S().dir, "say"); const fsx = fs.readdirSync(d).map((f) => ({ f: path.join(d, f), t: fs.statSync(path.join(d, f)).mtimeMs })).sort((a, b) => b.t - a.t); for (const x of fsx.slice(200)) fs.rmSync(x.f, { force: true }); } catch (e) {} }

  // ---------- 准备组件：打开展示时先把要用的都下好，必需的下好了才开放使用 ----------
  const PREP = [
    { key: "llm", name: "本地大模型（纯离线模式用）", what: "没网时讲题、做 PPT、办事；平时对话走云端，用不到它", size: "约 2.5G（8G 以上显卡用更聪明的 8B，约 5G）", required: true },
    { key: "voice", name: "好听的声音", what: "Kokoro 中文女声，本机合成", size: "约 330M", required: true },
    { key: "gsv", name: "声音组件", what: "打电话的听写、真人感声音（GPT-SoVITS）", size: "约 8G", required: false },
    { key: "eyes", name: "看图引擎（动作小模型）", what: "常驻显卡：操作电脑时看世界引擎这一帧（带编号的画面 + 状态），出一下一下的动作；对话里的照片先交给云端看", size: "约 1.9G（Qwen3-VL-2B，6G 显卡整个放得下）", required: false },
    { key: "ear", name: "听写模型", what: "打电话时把你说的话变成字", size: "约 1G", required: false, after: "gsv" },
    { key: "real", name: "真人感声音的参考录音", what: "公开录音 AISHELL-3 里的一位女声", size: "约 200M", required: false, after: "gsv" },
  ];
  const prep = { running: false, st: {} };
  const llmSpec = async () => { if (useBig()) return { ...BIG_SPEC }; const spec = { ...LLM_SPEC }; if (o.llmName) { try { const n = await o.llmName(); if (n && /\.gguf$/i.test(n)) spec.name = n; } catch (e) {} } return spec; };
  async function isReady(key) {
    const dir = o.gsvDir ? o.gsvDir() : null;
    // 用云端大脑：不用下本地大模型；没接云端又不是纯离线：也不下（那一行写着怎么接云端，不挡着用）
    if (key === "llm") return cloudOn() || (offlineOn() ? (o.llm && o.llm.hasModel ? o.llm.hasModel(await llmSpec()) : true) : false);
    if (key === "voice") return kok.ready();
    if (key === "gsv") return !!dir;
    if (key === "ear") return !!(dir && ear.ready(dir));
    if (key === "eyes") return !eyesE || eyesE.ready();
    if (key === "real") return real.ready();
    return false;
  }
  async function prepStatus() {
    const items = [];
    for (const p0 of PREP) { const p = p0.key === "llm" && cloudOn() ? { ...p0, name: "大脑：" + cloud.info().providerName + "（云端）", what: "对话、拆任务都交给云端，不用下本地大模型（显卡留给看图引擎 2B）", size: "不用下载" }
        : p0.key === "llm" && !offlineOn() ? { ...p0, name: "大脑：还没接云端", what: CLOUD.NOBRAIN || "用邀请码加入捞捞，或者在「插件 → 模型」里填一家的 Key", size: "不用下载", required: false } : p0;
      const r = await isReady(p.key); const s = prep.st[p.key] || {}; items.push({ ...p, state: r ? "ready" : s.state || "missing", pct: r ? 100 : s.pct != null ? s.pct : null, text: s.text || "", err: s.err || "" }); }
    const open = items.filter((x) => x.required).every((x) => x.state === "ready");
    return { items, open, running: prep.running, optional: !!prep.optional };
  }
  const pctIn = (m) => { const x = /(\d{1,3})%/.exec(String(m || "")); return x ? Math.min(100, +x[1]) : null; };
  async function prepRun(opt = {}) {
    if (prep.running) return prepStatus();
    prep.running = true; prep.optional = opt.all !== false;
    const tell = async () => emit({ type: "prep", prep: await prepStatus() });
    (async () => {
      try {
        for (const p of PREP) {
          if (!p.required && !prep.optional) continue;
          if (await isReady(p.key)) continue;
          if (p.key === "llm" && !offlineOn()) continue;   // 不是纯离线模式：不下本地对话大模型
          if (p.after && !(await isReady(p.after))) { prep.st[p.key] = { state: "error", err: "要先装好声音组件" }; continue; }
          prep.st[p.key] = { state: "running", pct: 0, text: "" }; await tell();
          let lastT = 0;
          const say = (m, x) => { const pct = x && x.pct != null ? x.pct : pctIn(m); prep.st[p.key] = { state: "running", pct: pct != null ? pct : prep.st[p.key].pct, text: String(m || "") }; if (Date.now() - lastT > 800) { lastT = Date.now(); tell(); } };
          try {
            const dir = o.gsvDir ? o.gsvDir() : null;
            if (p.key === "llm") { if (!o.llm.prefetch) throw new Error("这个版本不能先下载大模型"); await o.llm.prefetch(await llmSpec(), say); }
            else if (p.key === "voice") await kok.ensure(say);
            else if (p.key === "gsv") { if (!o.gsvEnsure) throw new Error("这里装不了声音组件"); await o.gsvEnsure(say); }
            else if (p.key === "eyes") { if (eyesE) await eyesE.ensureFiles(say); }
            else if (p.key === "ear") { if (!(await ear.warm(dir, say))) throw new Error("听写模型没准备好（检查网络后再试）"); }
            else if (p.key === "real") await real.ensure(say);
            prep.st[p.key] = { state: "ready", pct: 100 };
          } catch (e) { prep.st[p.key] = { state: "error", err: e.message }; log(`准备组件「${p.name}」没成：${e.message}`); }
          await tell();
        }
      } finally { prep.running = false; await tell(); }
    })();
    return prepStatus();
  }

  // ---------- 打电话 ----------
  function setCall(on) {
    calling = !!on; S().xz.setVoice(calling);
    const dir = o.gsvDir ? o.gsvDir() : null;
    if (calling && dir && !ear.running) ear.warm(dir, earSay);   // 一接通就准备听写（第一次下模型时界面上看得到进度），不等第一句说完
    return callInfo();
  }
  function callInfo() { const c = S().models.use("chat-lora"); return { on: calling, lora: c && c.files && c.files.lora ? c.version : null, ear: !!(o.gsvDir && o.gsvDir()), earReady: !!ear.running, earPct: ear.progress() }; }
  // 界面上录到的一句话（16k 单声道 wav 的 base64）→ 文字
  async function hear(b64) {
    const wav = Buffer.from(String(b64 || ""), "base64");
    if (wav.length < 44 || wav.toString("ascii", 0, 4) !== "RIFF") throw new Error("录到的声音格式不对");
    if (wav.length > 8 * 1048576) throw new Error("这句话太长了，分几句说");
    const dir = o.gsvDir ? o.gsvDir() : null;
    if (!dir) throw new Error("打电话要用声音组件（GPT-SoVITS，里面带听写）：先点「装上声音组件」");
    return { text: fixAsr(await ear.hear(dir, wav, earSay)) };
  }

  async function state() {
    const { xz } = S(); await xz.ready(); await soon(sysCheck(), o.sysWaitMs || 400);
    const me = xz.who(), actor = xz.campus.identities()[me.role], lp = xz.lastPpt();
    return { who: me, product: xz.product(), busy: xz.busy(), voice: voiceInfo(), prep: await prepStatus(), call: callInfo(), llm: { ok: !!(o.llm && o.llm.ok()), running: !!(o.llm && o.llm.running && o.llm.running()) },
      cloud: cloud.info(), team: xz.teamMode(), folder: S().folder.info(), task: o.busy ? o.busy() : null, ppt: lp ? { name: path.basename(lp.file), title: lp.title, pages: lp.pages, rev: lp.rev } : null, exam: xz.lastExam(),
      requests: xz.campus.myRequests(actor).requests.slice(0, 8), pending: xz.campus.pending(actor).requests.slice(0, 8), campus: xz.campus.stats() };
  }
  // ---------- 对话历史：每段对话存在这台电脑上（不上传），左边列出来，点开接着聊 ----------
  //   chats/index.json：[{ id, title, at, role }]，新的在前；chats/<id>.json：{ id, title, role, at, messages }
  let chatId = null;
  const chatDir = () => path.join(o.dir(), "chats");
  const chatIdx = () => { try { const a = JSON.parse(fs.readFileSync(path.join(chatDir(), "index.json"), "utf8")); return Array.isArray(a) ? a : []; } catch (e) { return []; } };
  const chatIdxSave = (a) => { fs.mkdirSync(chatDir(), { recursive: true }); const f = path.join(chatDir(), "index.json"); fs.writeFileSync(f + ".tmp", JSON.stringify(a)); fs.renameSync(f + ".tmp", f); };
  const chatFile = (id) => { if (!/^c[0-9a-z]{6,24}$/.test(String(id))) throw new Error("没有这段对话"); return path.join(chatDir(), id + ".json"); };
  const textOf = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.filter((x) => x && x.type === "text").map((x) => x.text).join("\n") : "");
  const CHAT_MAX = 300;
  // 存一段对话（定时任务在后台做完的也存成一段，左边列表里点开看）
  function chatWrite(id, ms, title, role) {
    const idx = chatIdx(), old = idx.find((x) => x.id === id);
    const row = { id, title: (old && old.title) || title || "新对话", at: Date.now(), role, n: ms.filter((m) => m.role === "user").length };
    fs.mkdirSync(chatDir(), { recursive: true });
    fs.writeFileSync(chatFile(id), JSON.stringify({ ...row, messages: ms }));
    const rest = idx.filter((x) => x.id !== id);
    for (const x of rest.slice(CHAT_MAX - 1)) { try { fs.rmSync(chatFile(x.id), { force: true }); } catch (e) {} }
    chatIdxSave([row, ...rest.slice(0, CHAT_MAX - 1)]);
    emit({ type: "chats" });
    return row;
  }
  const newChatId = () => "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  function chatSave() {
    const { xz } = S();
    const ms = xz.history().map((m) => { const { _c, ...r } = m; return r.role === "user" && Array.isArray(r.content) ? { ...r, content: textOf(r.content) || "（发过一张图片）" } : r; });
    if (!ms.some((m) => m.role === "user")) return null;
    // 标题只取问的那句话：带的文件全文、「附：屏幕截图」那句说明都不算
    const first = textOf((ms.find((m) => m.role === "user") || {}).content).split(ATT_MARK)[0].replace(/\n\n（附：我现在电脑屏幕的截图[\s\S]*$/, "").replace(/\s+/g, " ").trim();
    const idx = chatIdx();
    if (!chatId) chatId = "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const old = idx.find((x) => x.id === chatId);
    const row = { id: chatId, title: (old && old.title) || first.slice(0, 30) || "新对话", at: Date.now(), role: xz.who().role, n: ms.filter((m) => m.role === "user").length };
    fs.mkdirSync(chatDir(), { recursive: true });
    fs.writeFileSync(chatFile(chatId), JSON.stringify({ ...row, messages: ms }));
    const rest = idx.filter((x) => x.id !== chatId);
    for (const x of rest.slice(CHAT_MAX - 1)) { try { fs.rmSync(chatFile(x.id), { force: true }); } catch (e) {} }
    chatIdxSave([row, ...rest.slice(0, CHAT_MAX - 1)]);
    emit({ type: "chats" });
    return row;
  }
  // 给界面画的：一段对话里人能看的部分（问的话、回答、做了哪些事）
  function chatView(ms) {
    const out = [];
    for (const m of ms) {
      if (m.role === "user") {
        let t = textOf(m.content); const scr = /\n\n（附：我现在电脑屏幕的截图/.test(t); t = t.replace(/\n\n（附：我现在电脑屏幕的截图[^）]*）/, "");
        const i = t.indexOf(ATT_MARK), files = i < 0 ? [] : [...t.slice(i).matchAll(/【附件：([^】\n]+)】/g)].map((x) => x[1]);
        if (scr) files.push("屏幕截图.jpg");
        out.push({ k: "me", t: (i < 0 ? t : t.slice(0, i)).trim(), ...(files.length ? { files } : {}) });
      } else if (m.role === "tool" && /^(make_file|blender_render|blender_file)$/.test(m.name || "")) { try { const r = JSON.parse(m.content); if (r.file) out.push({ k: "file", file: r.file, kind: r.kind, size: r.size }); } catch (e) {} }
      else if (m.role === "assistant") {
        const t = textOf(m.content).replace(/<tool_call>[\s\S]*?(<\/tool_call>|$)/g, "").trim();
        if (t) out.push({ k: "bot", t });
        for (const c of m.tool_calls || []) { const n = c.function && c.function.name; if (n) out.push({ k: "step", t: AGENT_SAY(n) }); }
      }
    }
    return out;
  }
  const AGENT_SAY = (n) => { try { const a = PPT("agent.js"); return a.say ? a.say(n) : n; } catch (e) { return n; } };
  const chats = {
    list: () => ({ cur: chatId, list: chatIdx().map(({ id, title, at, role, n }) => ({ id, title, at, role, n })) }),
    open: async (id) => {
      const { xz } = S();
      if (xz.busy()) throw new Error("捞小智正在回答，等它说完再换");
      const c = JSON.parse(fs.readFileSync(chatFile(id), "utf8"));
      if (c.role && c.role !== xz.who().role) { try { xz.setRole(c.role); } catch (e) {} }
      xz.load(c.messages || []);
      chatId = c.id;
      return { id: c.id, title: c.title, role: xz.who().role, view: chatView(c.messages || []) };
    },
    remove: (id) => { chatFile(id); fs.rmSync(chatFile(id), { force: true }); chatIdxSave(chatIdx().filter((x) => x.id !== id)); if (chatId === id) { chatId = null; try { S().xz.reset(); } catch (e) {} } emit({ type: "chats" }); return chats.list(); },
    rename: (id, title) => { const t = String(title || "").replace(/\s+/g, " ").trim().slice(0, 40); if (!t) throw new Error("名字不能是空的"); const idx = chatIdx(); const x = idx.find((r) => r.id === id); if (!x) throw new Error("没有这段对话"); x.title = t; chatIdxSave(idx); try { const f = chatFile(id), c = JSON.parse(fs.readFileSync(f, "utf8")); c.title = t; fs.writeFileSync(f, JSON.stringify(c)); } catch (e) {} emit({ type: "chats" }); return chats.list(); },
  };

  // ---------- 传文件：存到 uploads，读成文字（Word、PPT、PDF、Excel、代码……）或图片；发的时候跟着这句话一起给模型 ----------
  //   .pptx 顺手打开成「手上这份」，接着说怎么改就行。做出来的文件在 files 里（make_file 工具，core/files.js）
  const ATT_MARK = "\n\n【附件：";
  const atts = new Map();
  const PER_ATT = 24000, ALL_ATT = 48000;
  async function attach(name, bytes) {
    const FILES = PPT("files.js");
    name = String(name || "").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").trim().slice(-80) || "文件";
    if (!FILES.canRead(name)) throw new Error(`「${name}」这种文件还读不了：能读 Word、PPT、PDF、Excel、网页、图片、代码和纯文本`);
    const buf = Buffer.from(bytes && bytes.buffer ? new Uint8Array(bytes.buffer, bytes.byteOffset || 0, bytes.byteLength) : bytes || []);
    if (!buf.length) throw new Error("文件是空的");
    if (buf.length > 30 * 1048576) throw new Error(`「${name}」太大了：最多 30M`);
    const d = path.join(o.dir(), "uploads"); fs.mkdirSync(d, { recursive: true });
    // 只留最近 50 个
    try { const old = fs.readdirSync(d).map((n) => ({ n, t: fs.statSync(path.join(d, n)).mtimeMs })).sort((a, b) => b.t - a.t).slice(49); for (const x of old) fs.rmSync(path.join(d, x.n), { force: true }); } catch (e) {}
    const id = "a" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const f = path.join(d, id + "-" + name); fs.writeFileSync(f, buf);
    const r = await FILES.read(f);
    let note = "";
    if (r.kind === "ppt") { try { await S().xz.openPpt(f, { keep: true }); note = "已经打开成手上这份 PPT，可以直接说怎么改"; } catch (e) { note = "PPT 里的文字读出来了（打开来改没成：" + e.message + "）"; } }
    const a = { id, name, file: f, kind: r.kind, text: r.text || "", image: r.image || null, size: buf.length };
    atts.set(id, a); if (atts.size > 30) atts.delete(atts.keys().next().value);
    return { id, name, kind: r.kind, size: buf.length, chars: a.text.length, note };
  }
  function withAtts(text, ids) {
    const list = (Array.isArray(ids) ? ids : []).map((i) => atts.get(i)).filter(Boolean).slice(0, 8);
    if (!list.length) return { text, images: [] };
    const images = list.filter((a) => a.image).map((a) => a.image).slice(0, 6);
    let left = ALL_ATT, body = "";
    for (const a of list) {
      if (a.image) { body += `${ATT_MARK}${a.name}】（图片，见上面发的第 ${images.indexOf(a.image) + 1} 张）`; continue; }
      const cap = Math.max(0, Math.min(PER_ATT, left)), t = a.text.slice(0, cap); left -= t.length;
      body += `${ATT_MARK}${a.name}】\n${t}${a.text.length > t.length ? `\n……（后面还有 ${a.text.length - t.length} 字没放进来；要看后面的部分就让对方说具体哪一段）` : ""}`;
    }
    return { text: (String(text || "").trim() || "看一下我发的文件") + body, images };
  }
  // 做出来的文件：只认 files 文件夹里的（防止界面传进来别的路径）
  function outFile(name) {
    if (/^folder:/.test(String(name || ""))) return S().folder.inside(String(name).slice(7));   // 存进本机文件夹的
    const f = path.join(o.dir(), "files", path.basename(String(name || "")));
    if (!name || !fs.existsSync(f)) throw new Error("文件不在了：可能被删掉或者挪走了");
    return f;
  }

  // 捞小智手上有没有活（说着话、做着定时任务）：有活的时候捞捞算力不自动开始
  let activeN = 0;
  let wakeAt = 0;   // 实时模式的屏幕记忆：上次叫醒世界之眼的时候
  async function send(text, ids, opt = {}) {
    // 同一时间只开一边：捞捞算力在算的时候在这里说话 = 打开捞小智（算力先停下、清掉它的进程）
    if (o.side && o.side() === "grid" && o.toXiaozhi) await o.toXiaozhi("你在捞小智里说了一句话");
    const t = o.busy ? o.busy() : null;
    if (t && !cloudOn()) throw new Error(`这台电脑正在算「${t}」，显卡腾不出来：先点「暂停计算」再试（或者把大脑换成云端，就不用停）`);
    const { xz } = S();
    const m = withAtts(String(text || "").slice(0, 4000), ids);
    // 看屏幕不再每句截一张：要看的时候捞小智自己调 pc_look / pc_see（走「模拟鼠标键盘操作电脑」那条权限）
    activeN++;
    try { await xz.send(m.text, m.images); }
    finally { activeN--; try { chatSave(); } catch (e) { log("对话没存上：" + e.message); } }
    // 这一句说完了：要是刚才下好了新版，现在换上
    fuse("说完一句").catch(() => {});
    return state();
  }
  // ---------- 检测报告（界面右边那张卡片直接点的；对话里问由捞小智调工具） ----------
  const CK = () => S().xz.checkup;
  async function checkupScan(a = {}) {
    const t = o.busy ? o.busy() : null;
    if (t && Array.isArray(a.images) && a.images.length && (a.source || CK().config().source) !== "partner") throw new Error(`这台电脑正在算「${t}」，显卡腾不出来看照片：先点「暂停计算」再测（只答问卷不用显卡）`);
    if (S().xz.busy()) throw new Error("捞小智正在回答，等它说完再测");
    const r = await CK().scan({ images: a.images, answers: a.answers, source: a.source });
    return { report: r, view: CK().view() };
  }

  schedule();
  sysCheck();
  // ---------- 定时任务的执行：一个后台的捞小智（自己的对话，不打扰界面上正在聊的），一次做一件，排队 ----------
  let bgX = null, bgFor = null, bgEv = null, bgChain = Promise.resolve(), bgNow = null;
  function bgXz() {
    const s = S();
    if (bgX && bgFor === s) return bgX;
    bgFor = s;
    bgX = XZ.create({ dir: path.join(o.dir(), "tasks-work"), llm: s.llm, grid: s.models, folder: s.folder, blender: blender(), office: office(), browser: browser(), schedule: sched(), permit: permit(), pc: pc(), permitAuto: true, kb: s.xz.kb, campus: s.xz.campus, mindmap: s.xz.mindmap || false,
      ...(o.renderPage ? { webOpt: { render: o.renderPage } } : {}), onEvent: (e) => { if (bgEv) try { bgEv(e); } catch (x) {} }, now: o.now, log: (m) => log("定时任务：" + m), ...(o.xzOpt || {}) });
    return bgX;
  }
  const stamp = () => { const d = o.now ? o.now() : new Date(), p = (n) => String(n).padStart(2, "0"); return `${d.getMonth() + 1}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
  const notify = (title, body) => { try { o.notify && o.notify(title, String(body || "").slice(0, 200)); } catch (e) {} };
  async function runTask(t, manual) {
    activeN++;
    try { return await runTask0(t, manual); } finally { activeN--; }
  }
  async function runTask0(t, manual) {
    if (t.kind === "remind") {
      emit({ type: "task", stage: "remind", task: { id: t.id, name: t.name, text: t.text, speak: t.speak } });
      notify("捞小智提醒：" + t.name, t.text);
      sched().record(t.id, { ok: true, summary: t.text, manual });
      return { ok: true, summary: t.text };
    }
    const busyT = o.busy ? o.busy() : null;
    if (busyT && !cloudOn()) {
      const error = `那时这台电脑在算「${busyT}」，显卡腾不出来（大脑换成云端就不受影响）`;
      sched().record(t.id, { ok: false, error, manual }); emit({ type: "task", stage: "done", id: t.id, name: t.name, ok: false, error }); notify("定时任务没做成：" + t.name, error);
      return { ok: false, error };
    }
    bgNow = { id: t.id, name: t.name, at: Date.now() };
    emit({ type: "task", stage: "start", id: t.id, name: t.name });
    const x = bgXz(); x.reset();
    try { x.setRole(S().xz.who().role); } catch (e) {}
    const head = `（这是定时任务「${t.name}」，现在是 ${stamp()}，到点自动做的，对方不在电脑前：不要反问，按最合理的理解把事做完；做完用两三句话说结果，做出了文件就说文件名）\n`;
    const body = t.kind === "blender" ? `用 Blender 做：${t.blend ? `先 blender_open 打开「${t.blend}」，再` : ""}${t.text}` : t.text;
    let error = null;
    bgEv = (e) => { if (e.type === "tool" && e.stage === "done") emit({ type: "task", stage: "step", id: t.id, say: e.say, ok: e.ok }); };
    try { await x.send(head + body); } catch (e) { error = e.message; }
    finally { bgEv = null; bgNow = null; }
    const ms = x.history().map((m) => { const { _c, ...r } = m; return r.role === "user" && Array.isArray(r.content) ? { ...r, content: textOf(r.content) } : r; });
    const last = [...ms].reverse().find((m) => m.role === "assistant" && textOf(m.content).trim());
    const summary = last ? textOf(last.content).replace(/<tool_call>[\s\S]*?(<\/tool_call>|$)/g, "").trim() : "";
    let chat = null;
    try { if (ms.length) chat = chatWrite(newChatId(), ms, `⏰ ${t.name} · ${stamp()}`, x.who().role).id; } catch (e) { log("定时任务的对话没存上：" + e.message); }
    const ok = !error && !!summary;
    sched().record(t.id, { ok, chat, summary, error: error || (summary ? null : "没有回答"), manual });
    emit({ type: "task", stage: "done", id: t.id, name: t.name, ok, summary, error, chat, speak: t.speak });
    notify((ok ? "定时任务做完了：" : "定时任务没做成：") + t.name, ok ? summary : error || "没有回答");
    return { ok, summary, error, chat };
  }
  const queueTask = (t, manual) => (bgChain = bgChain.then(() => runTask(t, manual)).catch((e) => { log("定时任务出错：" + e.message); return { ok: false, error: e.message }; }));
  // 捞捞算力在算（同一时间只开一边）：定时任务先不做，到点的留着，捞小智打开了再做
  const schedTick = () => { if (o.side && o.side() === "grid") return; try { for (const t of sched().due()) queueTask(t, false); } catch (e) { log("定时任务检查出错：" + e.message); } };
  const schedTimer = o.noSchedule ? null : setInterval(schedTick, o.scheduleTickMs || 20000);
  if (schedTimer && schedTimer.unref) schedTimer.unref();
  if (!o.noSchedule) { const t0 = setTimeout(schedTick, 3000); if (t0.unref) t0.unref(); }

  // 本机大模型接口（app/localapi.js）：给捞捞思维导图当「自定义接口」用，背后就是捞小智现在用的模型和 LoRA
  const api = (o.apiFactory || require("./localapi").create)({ dir: o.dir, log, busy: o.busy, port: o.apiPort, maxOut: o.apiMaxOut,
    // 外面的 AI（Cursor、Claude…）走 /mcp：拿到的是 Blender 那一套工具（看场景、跑代码、查接口、快照、渲染…）
    mcp: { tools: () => blender().mcpTools(), call: (n, a, who) => blender().mcpCall(n, a, { permit: permit(), who: who || "外面的 AI" }), instructions: "这是捞小智（捞捞课程表的校园智能体）转接的老师电脑上的 Blender。\n" + PPT("blender.js").RULES },
    touch: () => { try { o.llm.touch && o.llm.touch(); } catch (e) {} },
    // 不是纯离线：导图里的提问、生成都交给云端大脑（带图的先看后想）；没接云端也不偷偷开本机大模型
    backend: async ({ eyes: e }) => { if (!offlineOn() || (cloudOn() && !e)) return { chat: (ms, opt) => S().llm.chat(ms, opt) };
      const s = S(); await s.llm.start(e ? { eyes: true } : {}); return { url, extra: bigNow ? { chat_template_kwargs: { enable_thinking: false } } : null }; } });
  const mm = () => S().xz.mindmap;
  // 思维导图电脑版（app/mapdesk.js）：导图库和网站 / 课程表电脑版是同一个；上课实时导图问捞小智的大脑
  let deskInst = null;
  async function ask(messages, opt = {}) {
    const r = await S().llm.chat(messages, { think: false, ...opt });
    return String((r && typeof r === "object" ? (r.content || r.text || "") : r) || "");
  }
  // 导图库（app/mmstore.js）：存在这台电脑上，格式和网站 / 课程表电脑版一样
  let storeInst = null;
  const store = () => storeInst || (storeInst = require("./mmstore").create(o.mmRoot ? { root: o.mmRoot } : {}));
  const storeLib = { list: async () => ({ via: "desk", maps: store().list() }), get: async (id) => store().get(id), save: async (m) => { store().save(m); return { via: "desk" }; } };
  const desk = () => deskInst || (deskInst = require("./mapdesk").create({ MM: PPT("mindmap.js"), lib: () => storeLib, ask }));
  // 思维导图页（renderer/mm-page.js）用的：只放行这些
  const MM_OPS = new Set(["list", "get", "save", "folders", "addFolder", "renameFolder", "moveFolder", "removeFolder", "place", "trashList", "remove", "restore", "purge", "duplicate"]);
  // 思维导图里的捞小智（app/mmai.js）：问答、生成、展开、总结、检查结构、检查公式、多张汇总
  let aiInst = null;
  const mmAi = (op, b) => (aiInst || (aiInst = require("./mmai").create({ ask, get: async (id) => store().get(String(id)) }))).run(String(op || ""), b || {});
  async function mmOp(op, args) {
    if (op === "media") { const f = store().mediaPath(args[0], args[1]); return { name: path.basename(f), b64: require("fs").readFileSync(f).toString("base64") }; }
    if (op === "addMedia") return store().addMedia(args[0], args[1], args[2]);
    if (op === "copyMedia" || op === "removeMedia") return store()[op](...args);
    // PDF.js 要的字体、CMap（中文 PDF 要用）：从自带的 vendor/pdfjs 里读，不走网络
    if (op === "pdfAsset") {
      const kind = { cMapUrl: "cmaps", standardFontDataUrl: "standard_fonts", wasmUrl: "wasm" }[args[0]], name = String(args[1] || "");
      if (!kind || !/^[\w.+-]{1,80}$/.test(name)) throw new Error("没有这个文件");
      return require("fs").readFileSync(path.join(__dirname, "renderer", "vendor", "pdfjs", kind, name));
    }
    // 导出：图片、Markdown 直接写；PDF 用一个看不见的窗口把导出的图片打印成 PDF（一页，按导图大小）
    if (op === "export") {
      const [title, ext, bytes, w, h] = args, dir = path.join(require("electron").app.getPath("documents"), "捞小智导图");
      let data = bytes;
      if (ext === "pdf") {
        const { BrowserWindow } = require("electron");
        // 图片先写到临时文件夹里（导图大了 data: 地址装不下），一页纸 = 导图那么大（最长 190 英寸，太大就等比缩）
        const fs2 = require("fs"), tmp = fs2.mkdtempSync(path.join(require("os").tmpdir(), "lgmm-"));
        const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true, javascript: false } });
        try {
          let W = Math.max(200, Math.round(w || 1200)), H = Math.max(200, Math.round(h || 800));
          const k = Math.min(1, (190 * 96) / W, (190 * 96) / H); W = Math.round(W * k); H = Math.round(H * k);
          fs2.writeFileSync(path.join(tmp, "map.png"), Buffer.from(bytes));
          fs2.writeFileSync(path.join(tmp, "map.html"), `<!doctype html><html><head><style>@page{margin:0}html,body{margin:0}img{width:${W}px;height:${H}px;display:block}</style></head><body><img src="map.png"></body></html>`);
          await win.loadFile(path.join(tmp, "map.html"));
          data = await win.webContents.printToPDF({ printBackground: true, margins: { marginType: "none" }, pageSize: { width: W / 96, height: H / 96 } });
        } finally { win.destroy(); fs2.rmSync(tmp, { recursive: true, force: true }); }
      }
      const r = store().exportFile(dir, title, ext, data);
      try { require("electron").shell.showItemInFolder(r.file); } catch (e) {}
      return r;
    }
    if (!MM_OPS.has(op)) throw new Error("不支持的操作：" + op);
    return store()[op](...args);
  }
  return {
    mapList: () => desk().list(), mapOpen: (id) => desk().open(id), mapSave: (b) => desk().save(b), mapLive: (b) => desk().live(b), mapLiveMap: (b) => desk().liveMap(b), mapTree: (m) => desk().tree(m), mmOp, mmAi,
    apiInfo: () => api.info(),
    // 思维导图电脑版的 AI 走这个本机接口（背后是捞小智现在用的大脑：本机模型或云端）
    apiEnsure: async () => { const p = await api.start(); return { port: p, key: api.key(), model: require("./localapi").MODEL }; },
    // Blender：状态、打开、选 blender.exe、插件文件（想一直用就在 Blender 里从磁盘安装它）、给外面的 AI 的接入配置
    blenderStatus: () => blender().status(),
    // 实时预览：现在截一张（界面上点「刷新」或换角度）
    // Blender 里的人物一键导入成捞小智的形象（认部位、绑骨骼、换上）
    avatarFromBlender: async (opt) => {
      const r = await blender().avatar(opt || {});
      if (r.check) emit({ type: "blender-preview", url: r.check, step: "形象检查图：每种颜色跟一根骨头动，红点是关节", at: Date.now() });
      const st = await avatarInstall(r.path, r);
      return { ...(st || {}), fixed: r.fixed || [], warn: r.warn || [], how: r.how || {}, parts: r.parts || [], morphs: r.morphs || [], objects: r.objects || [] };
    },
    browserPreview: async () => { const A = o.browserAdapter; if (!A) throw new Error("这个版本没有内置浏览器"); const [url, i] = await Promise.all([A.shot(), A.info()]); return { url, page: i.url, title: i.title, t: Date.now() }; },
    browserShow: async () => { if (!o.browserAdapter) throw new Error("这个版本没有内置浏览器"); await o.browserAdapter.show(); return { ok: true }; },
    browserClear: async () => (o.browserAdapter ? o.browserAdapter.clear() : { ok: true }),
    blenderPreview: async (view) => { if (view) blPvView = view; const p = await blender().preview(blPvView); return p; },
    // 安全：确认框的回答、每一类「每次问 / 始终允许 / 不允许」
    // 实时模式直接用手（不经过大模型）：「点发送」「打开计算器」「打字……」——和大模型用的是同一套工具、同一个「先问老师」
    // 实时模式开着：眼睛先睁开（世界之眼一直看着屏幕），「点发送」时不用现截现认
    pcWarm: async () => { try { await pc().screenText({}); } catch (e) {} return true; },
    // 现在最前面的窗口（实时模式交给大脑时带上：老师说「这个」「这页」指的是哪儿）
    pcFront: async () => { try { const D = o.pcDriver; if (!D || !D.windows) return null; const w = (await D.windows()).find((x) => x.active); return w ? { app: w.app || "", title: w.title || "" } : null; } catch (e) { return null; } },
    // 世界之眼现在看到的（实时模式的屏幕记忆每秒看一眼）：眼睛没睁开就是 null，不去开它
    pcView: () => {
      try {
        const E = pc().eye && pc().eye(); if (E && E.live()) return E.view();
        return null;   // 眼睛没开就不看（省电脑：实时模式不为它专门开「世界之眼」）
      } catch (e) { return null; }
    },
    // 学生模式的家教：直接问大脑（不带工具、不碰电脑），不进老师的对话记录
    // 直驱「先想后做」：问一句大脑（不带工具、不进对话记录），要的是一段 JSON
    quick: (msgs, x = {}) => { const q = S().llm.chat(msgs, { think: false, maxTokens: 500, temperature: 0.1 }); if (x.signal && q && q.abort) x.signal.addEventListener("abort", () => { try { q.abort(); } catch (e) {} }, { once: true }); return Promise.resolve(q).then((r) => String((r && r.content) || "")); },
    tutor: (msgs) => { const q = S().llm.chat(msgs, { think: false, maxTokens: 400, temperature: 0.6 }); const p = Promise.resolve(q).then((r) => String((r && r.content) || "")); p.abort = () => { try { q.abort && q.abort(); } catch (e) {} }; return p; },
    pcDo: async (name, args) => {
      const T = pc().tools({ permit: permit(), auto: false }), t = T.find((x) => x.name === name);
      if (!t) throw new Error("这台电脑上用不了：" + name);
      return t.run(args || {});
    },
    permitAnswer: (id, choice) => permit().answer(id, choice),
    // 经验地图（shared/exp-map.html）：在各个软件里学到了什么、每条的证据、老师判对错、分享开关、在真窗口上对照
    expMap: async (op, a) => { if (!["list", "summary", "audit", "skills", "verdict", "share", "ghost", "lang", "icons", "redraw"].includes(op)) throw new Error("不支持"); return pc().expMap(op, a || {}); },
    // 练兵采集（设置 → 安全）：开关（只这一次开着）、存了多少、一键销毁原始截图
    drill: async (op, a) => { if (!["get", "set", "purge"].includes(op)) throw new Error("不支持"); return pc().drill(op, a || {}); },
    permitList: () => permit().list(),
    permitSet: (k, p) => permit().set(k, p),
    permitReset: () => permit().reset(),
    // 定时任务：列表 / 建 / 改 / 删 / 现在跑一次（手动跑不动下一次的时间）
    scheduleList: () => ({ tasks: sched().list(), running: bgNow }),
    scheduleAdd: (a) => sched().add(a || {}),
    scheduleUpdate: (id, a) => sched().update(id, a || {}),
    scheduleRemove: (id) => sched().remove(id),
    scheduleRun: async (id) => { const t = sched().get(id); return queueTask(t, true); },
    scheduleTick: () => schedTick(),
    blenderOpen: (opt) => blender().open(opt || {}),
    blenderSetExe: (p) => blender().setExe(p),
    blenderAddon: () => blender().addonFile(),
    blenderMcp: async () => {
      await api.start(); const i = api.info();
      // 命令行转接（Claude 桌面版这种只认命令的）：把 mcpstdio.js 放到数据文件夹里（安装包里的文件别的程序读不到）
      const stdio = path.join(o.dir(), "mcpstdio.js"); try { fs.writeFileSync(stdio, fs.readFileSync(path.join(__dirname, "mcpstdio.js"))); } catch (e) {}
      const exe = o.exePath ? o.exePath() : process.execPath;
      return { url: i.mcp, key: i.key, seen: i.mcpSeen, calls: i.mcpCalls,
        cursor: { mcpServers: { "laolao-blender": { url: i.mcp, headers: { Authorization: "Bearer " + i.key } } } },
        claudeCode: `claude mcp add --transport http laolao-blender ${i.mcp} --header "Authorization: Bearer ${i.key}"`,
        claudeDesktop: { mcpServers: { "laolao-blender": { command: exe, args: [stdio, o.dir()], env: { ELECTRON_RUN_AS_NODE: "1" } } } } };
    },
    apiConnect: async () => { if (!mm()) throw new Error("没有带思维导图的接入"); return api.connect(mm()); }, apiDisconnect: async () => api.disconnect(mm()),
    state, send, speak, speakFor, fuse, product, setActive, hear, setCall, prepStatus, prepRun, setVoicePref, setSpeaker, useVoice, voiceInfo, freeGpu: () => { if (eyesE) eyesE.stop(); }, personaGlb, voiceTest, voiceExam,
    // 知识库：捞小智「先核对再回答」查的本机资料（一个文件夹，放 .txt / .md）
    kb: async () => { const x = S().xz, k = x.kb; fs.mkdirSync(k.dir, { recursive: true }); let maps = null; try { maps = x.mindmap ? (await x.mindmap.list()).maps.map((m) => m.title) : null; } catch (e) {}
      let r = null; try { r = await k.refresh({}); } catch (e) {}
      return { dir: k.dir, files: k.list(), maps, status: k.status(), errors: r ? r.errors : [] }; },
    // 联网考试（core/webexam.js）：第一次录快照（要上网），以后都按快照考，分数能和上一版比
    webExam: async (mode) => {
      const t = o.busy ? o.busy() : null;
      if (t && !cloudOn()) throw new Error(`这台电脑正在算「${t}」，先暂停计算再考`);
      if (!offlineOn()) throw new Error("联网考试考的是本地大模型：先在对话框下面切到「纯离线模式」再考（平时对话走云端，不开本地大模型）");
      const { llm } = S(), dir = path.join(o.dir(), "webexam");
      // 考的是「查实了再回答」（core/research.js）：本机模型写和核对，云端（这家最便宜的干活模型）只在录快照时出主意
      const m = mode === "record" || !fs.existsSync(path.join(dir, "record-research.json")) ? "record" : "replay";
      const c = llm.cloud, wm = c && c.active && c.active() && c.workerModel ? c.workerModel() : null;
      const local = { start: (x) => llm.start && llm.start(x), chat: (ms, x) => llm.chat(ms, { ...x, model: "local" }) };
      const cloud = wm && wm !== "local" ? { chat: (ms, x) => llm.chat(ms, { ...x, model: wm }) } : null;
      return PPT("webexam.js").run({ dir, mode: m, engine: "research", llm: local, cloud, onProgress: (i, n) => emit({ type: "note", text: `联网考试：第 ${i}/${n} 道` }) });
    },
    // 整理知识库：读新放进来的文件，视频、录音听写成带时间的文字稿（慢，点了才做）
    kbImport: async () => { const k = S().xz.kb; const r = await k.refresh({ media: true, say: (m) => emit({ type: "note", text: m }) }); return { ...r, status: k.status() }; },
    // 训练任务要开始了：把显存让出来（声音组件、听写；本地大模型由 service 关）
    releaseGpu: () => { try { voice.stop(); } catch (e) {} try { ear.stop(); } catch (e) {} try { eyesE && eyesE.stop(); } catch (e) {} },
    // 往对话框里放图片：后台先把看图引擎开好、热身（等老师发出去时就快了）
    eyesWarm: () => { if (!eyesE || (o.busy && o.busy())) return { on: false }; if (!eyesE.ready()) return { on: true, ready: false, ...eyesE.info() }; eyesE.warm((m) => emit({ type: "note", text: m })).catch((e) => log("看图引擎没开起来：" + e.message)); return { on: true, ready: true, ...eyesE.info() }; },
    eyesInfo: () => (eyesE ? { on: true, ready: eyesE.ready(), ...eyesE.info() } : { on: false }),
    apiStop: () => api.stop(false),
    stop: (why) => S().xz.stop(why), reset: () => { S().xz.reset(); chatId = null; return true; },
    attach, outFile, web: () => PPT("websearch.js"), sourceBad: (u) => S().xz.sourceBad(u),
    folderInfo: () => S().folder.info(), folderSet: (dir) => S().folder.set(dir || null),
    chatList: () => chats.list(), chatOpen: (id) => chats.open(id), chatRemove: (id) => chats.remove(id), chatRename: (id, t) => chats.rename(id, t),
    // 云端大脑：看设置、改设置（换了大脑就开一段新对话：两边的对话记录格式不一样）、试一下连不连得上
    cloudInfo: () => cloud.info(),
    cloudSet: (patch) => { const before = cloud.info(), r = cloud.setConfig(patch || {}); if (before.current !== r.current || before.think !== r.think) { try { S().xz.reset(); chatId = null; } catch (e) {} } return r; },
    cloudModels: (id) => cloud.listModels(String(id || "")),
    // 「多个助手一起做」开关（对话框下面）
    setTeam: (on) => S().xz.setTeam(!!on),
    // 操控台（几条线同时做）：现在在做的、管一条线（暂停 / 接着 / 停下 / 老师接手 / 还回来）、舞台在屏幕上的位置
    consoleState: () => { const cd = cur && cur.xz.conductor ? cur.xz.conductor() : null; return { runs: cd ? cd.runs() : [] }; },
    consoleAct: async (op, a = {}) => {
      const cd = cur && cur.xz.conductor ? cur.xz.conductor() : null; if (!cd) throw new Error("现在没有在同时做的任务");
      const all = cd.runs(), id = a.run || (all.length ? all[all.length - 1].id : null), run = id ? cd.run(id) : null;
      if (!run) throw new Error("现在没有在同时做的任务");
      const lane = typeof a.lane === "string" ? a.lane.slice(0, 12) : undefined;
      if (op === "pause") return run.pause(lane);
      if (op === "resume") return run.resume(lane);
      if (op === "stop") return run.stop(lane);
      if (op === "takeover") return run.takeover(lane);
      if (op === "giveBack") return run.giveBack();
      if (op === "steps") return run.steps(lane);
      throw new Error("不支持：" + op);
    },
    consoleStage: (r, big) => {
      const ok = (x) => x && [x.x, x.y, x.w, x.h].every((v) => Number.isFinite(+v)) && x.w >= 320 && x.h >= 240 ? { x: Math.round(+x.x), y: Math.round(+x.y), w: Math.round(+x.w), h: Math.round(+x.h) } : null;
      stageRect = ok(r); bigRect = ok(big); return { stage: stageRect, big: bigRect };
    },
    cloudTest: (v) => cloud.test(v || undefined),
    // 老师的声音：传录音（要授权）→ 挑好参考、默认就用它；改参考文字；听一下截出来的那段；删掉
    teacherVoice: () => tv.info(),
    teacherVoiceFrom: async (file, consent) => {
      const say = (m, x) => emit({ type: "avatar", text: String(m || ""), p: x && x.p != null ? x.p : null, done: !!(x && x.done) });
      if (!(o.gsvDir && o.gsvDir())) { if (!o.gsvEnsure) throw new Error("要先装好声音组件（GPT-SoVITS）"); say("先装声音组件（GPT-SoVITS，约 8G，只装这一次）…"); await o.gsvEnsure((m) => say(m)); }
      const r = await tv.fromFile(file, consent, say);
      if (r.ready) setVoicePref("teacher");
      return { ...r, voice: voiceInfo() };
    },
    teacherVoiceText: (t) => { const r = tv.setText(t); if (r.ready && voicePref !== "teacher") setVoicePref("teacher"); return { ...r, voice: voiceInfo() }; },
    teacherVoicePreview: () => tv.preview(),
    teacherVoiceWipe: () => { const r = tv.wipe(); if (voicePref === "teacher") setVoicePref("kokoro"); return { ...r, voice: voiceInfo() }; },
    setRole: async (r) => { const was = S().xz.who().role; S().xz.setRole(r); if (r !== was) chatId = null; return state(); },
    setSpeak: (on) => { speakOn = !!on; if (!speakOn) { try { voice.stop(); } catch (e) {} } return voiceInfo(); },
    approve: async (id, ok) => { S().xz.campus.approveNext(String(id), ok !== false); return state(); },
    campusReset: async () => { S().xz.campus.reset(); S().xz.reset(); return state(); },
    lastPpt: () => S().xz.lastPpt(),
    checkupView: (base) => CK().view({ base: base || undefined }), checkupScan, checkupConfig: (c) => CK().setConfig(c || {}),
    checkupImport: (file) => CK().importFile(file), checkupDemo: () => CK().demo(), checkupWipe: () => CK().wipe(), checkupRemove: (id) => CK().remove(String(id)),
    checkupPhoto: (f) => CK().photo(f),
    // PPT 预览：每一页一张 SVG（rev 没变就返回 null）；界面上直接点的换配色、撤销；打开老师自己的 .pptx 让它改
    // 考一考现在这版模型做 PPT、改 PPT 的本事（8 道题，程序核对）
    pptExam: async () => { const t = o.busy ? o.busy() : null; if (t && !cloudOn()) throw new Error(`这台电脑正在算「${t}」，显卡腾不出来：先点「暂停计算」再考`); return S().xz.pptExam(); },
    slides: (rev) => S().xz.slides(rev), pptTheme: (k) => S().xz.pptTheme(k), pptUndo: () => S().xz.pptUndo(),
    openPpt: async (file) => { if (!/\.pptx$/i.test(String(file || ""))) throw new Error("只能打开 .pptx（老版本的 .ppt 先在 PowerPoint 里另存成 .pptx）"); await S().xz.openPpt(file); return state(); },
    // 捞捞算力开始了：捞小智的服务全关（本地大模型、看图、声音、听写、操作电脑），要用时再开
    suspend: (why) => {
      log("捞捞算力开始了（" + (why || "") + "）：捞小智的服务先关上");
      try { kok.stop(); } catch (e) {} try { voice.stop(); } catch (e) {} try { ear.stop(); } catch (e) {} try { eyesE && eyesE.stop(); } catch (e) {}
      if (cur) { try { cur.models.stop(); } catch (e) {} for (const l of Object.values(cur.lites || {})) { try { l.stop(); } catch (e) {} } }
      try { if (o.llm && o.llm.running && o.llm.running() && o.llm.stop) o.llm.stop(); } catch (e) {}
      try { if (pcInst) pcInst.stop(); } catch (e) {}
      emit({ type: "note", text: "捞捞算力在算：捞小智先关着（显卡和内存都给算力）。在这里说话就会把算力停下" });
    },
    activity: () => activeN > 0,
    // 控制大屏上点的：还给它 / 借走
    dashAct: (op) => { if (!pcInst) return false; if (op === "giveBack") return pcInst.giveBack(); if (op === "lend") return pcInst.lend(); throw new Error("不支持：" + op); },
    shutdown: () => { try { permitInst && permitInst.close(); } catch (e) {} try { officeInst && officeInst.stop(); } catch (e) {} try { api.stop(false); } catch (e) {} clearInterval(timer); if (schedTimer) clearInterval(schedTimer); try { kok.stop(); } catch (e) {} try { voice.stop(); } catch (e) {} try { ear.stop(); } catch (e) {} try { eyesE && eyesE.stop(); } catch (e) {} if (cur) { try { cur.models.stop(); } catch (e) {} for (const l of Object.values(cur.lites || {})) { try { l.stop(); } catch (e) {} } } tidy(); },
    LLM_SPEC, MMPROJ_SPEC,
  };
}

module.exports = { create, LLM_SPEC, MMPROJ_SPEC, BIG_SPEC, speakNums, fixAsr, noThink };
