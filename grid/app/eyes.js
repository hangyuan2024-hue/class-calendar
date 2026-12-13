// 捞小智 · 本机看图引擎（「快眼」）：看屏幕、看照片、操作电脑时截屏找按钮，都走它
//   以前：看图和对话共用一个大模型。要看图时如果对话大模型没带视觉组件（8B、或者显存小没带），就得整个重启换成带视觉的 4B，
//         一次二三十秒；图片原样（1600 宽）送进去，一张图一千多个 token，在小显卡上编码、读图都慢；还得用 4B 把整段回答写完。
//   现在：
//   · 单独一个看图引擎（第二个 llama-server，端口 18300），和对话大模型互不影响：换 LoRA、换 8B、打电话都不用重启它
//   · 「动静分离、专模专用」：对话、拆任务交给云端大脑；这台电脑的显卡上只常驻这一个「GUI 视觉动作小模型」——
//     它不闲聊，只吃世界引擎这一帧（带编号的画面 + 客观状态），吐一行标准动作（点 #编号 / 输入 / 滚 …，lg.step/1）。
//     以后的微调全在它身上：练兵采集录下的真实轨迹（世界引擎的真实画面 → 标准动作）蒸馏成「动作 LoRA」，挂在这里（o.actLora）
//   · 只有一个看图模型：GUI-Owl-1.5-2B（认界面的，见下面 GUI；下不来退回 Qwen3-VL-2B）（另下约 1.9G：模型 1.1G + 视觉组件 0.8G）。
//     6G 显卡（3060 这种）上 4B 实时看图容易爆显存、被挤到内存里跑（慢 5～20 倍）；2B 整个放得下显卡，一下一下看得快。
//     看清界面靠世界引擎：屏幕上的字、按钮、输入框由世界引擎认好、带编号写进「这一帧」，2B 只管对上编号、认没字的图标、看照片。
//     不借对话大模型（4B）看图，也不让对话大模型为了看图重启。按显卡剩多少放：
//     剩 2.9G 以上 → 整个放显卡；剩 1.3G 以上 → 放得下几层放几层（视觉组件放显卡，剩下的层放 CPU）；都不够 → 整个放 CPU
//     上下文 6144：操作电脑的一问约 3000 个 token（图最多 1024 个 + 这一帧最多 1500 字 + 规矩），还原 PPT 一页这类长的也放得下；比 8192 省 0.23G
//   · 图片先缩小（长边 1280，细看 1600）、一张图最多 1024 个 token；看图的回答只写要的（几百字以内）
//   · 「先看后想」：对话里发的图片、看屏幕的截图，先让它把图里的内容（题目原文、公式、表格、界面上的字）写成文字，
//     再交给对话大脑（云端或本机 8B）去想、去回答；同一张图只看一次（记着）
//   · 提前热身：往对话框里放图片、要操作电脑时就在后台开好、先看一张小图（第一次看图显卡要编译，不让它落在老师等的那一下）
//   · 常驻：开起来就一直开着（不再 15 分钟没人用就关）；捞捞算力要显卡（releaseGpu）、退出时才关
//   · 对话里的照片：先交给云端看图模型写成文字（o.via，show.js 传进来），云端没接或没看成才让 2B 看，不跟操作电脑抢
"use strict";
const crypto = require("crypto");
const path = require("path");
const PPT = (f) => require(path.join(__dirname, "ppt", f));

const MS = "https://www.modelscope.cn/models", HFM = "https://hf-mirror.com", HF = "https://huggingface.co";
const urls = (repo, f) => [`${MS}/${repo}/resolve/master/${f}`, `${HFM}/${repo}/resolve/main/${f}`, `${HF}/${repo}/resolve/main/${f}`];
// 文件名、镜像名和以前的 2B 一样：以前下过的直接用，不重下
const SMALL = {
  key: "2b", label: "Qwen3-VL-2B",
  main: { name: "Qwen3VL-2B-Instruct-Q4_K_M.gguf", mirrorModel: "eyesMain", label: "看图引擎", urls: urls("Qwen/Qwen3-VL-2B-Instruct-GGUF", "Qwen3VL-2B-Instruct-Q4_K_M.gguf") },
  mmproj: { name: "mmproj-Qwen3VL-2B-Instruct-F16.gguf", mirrorModel: "eyesMmproj", label: "看图引擎的视觉组件", urls: urls("Qwen/Qwen3-VL-2B-Instruct-GGUF", "mmproj-Qwen3VL-2B-Instruct-F16.gguf") },
};
// GCA v2 的本机眼手：GUI-Owl-1.5-2B（mPLUG，MIT 许可；在 Qwen3-VL-2B 上用大量软件界面操作数据训练过，原生出 computer_use 调用）。
//   和 Qwen3-VL-2B 同一架构（28 层、同一种视觉组件），同一个 llama-server 直接跑，显存占用一样；看照片、写文字这些也照样能做。
//   v1 真机测试的根因就在这：通用的 2B 没学过认界面（小电视当播放键）。GGUF 是 mradermacher 转的（llama.cpp 用的格式）。
//   下不来（镜像没有、网络不通）：退回 Qwen3-VL-2B，照样能用，只是认界面差一些
const GUI = {
  key: "gui2b", label: "GUI-Owl-1.5-2B",
  main: { name: "GUI-Owl-1.5-2B-Instruct.Q4_K_M.gguf", mirrorModel: "eyesGuiMain", label: "看图引擎（认界面）", urls: urls("mradermacher/GUI-Owl-1.5-2B-Instruct-GGUF", "GUI-Owl-1.5-2B-Instruct.Q4_K_M.gguf") },
  mmproj: { name: "GUI-Owl-1.5-2B-Instruct.mmproj-f16.gguf", mirrorModel: "eyesGuiMmproj", label: "看图引擎（认界面）的视觉组件", urls: urls("mradermacher/GUI-Owl-1.5-2B-Instruct-GGUF", "GUI-Owl-1.5-2B-Instruct.mmproj-f16.gguf") },
};
const CTX = 6144;
const FULL_NEED = 2.9;    // 整个放显卡要剩这么多（模型 1.1G + 视觉组件 0.8G + 上下文 0.7G + 计算缓冲）
const PART_NEED = 1.3;    // 放得下几层放几层：至少要放下视觉组件和计算缓冲
const LAYERS = 28, MM_GB = 0.82, BUF_GB = 0.3, PER_LAYER_GB = 0.064;   // Qwen3-VL-2B：28 层，每层（权重 0.04G + 这一层 6144 的上下文 0.025G）
const SIZE = "约 1.9G";
const WARM_IMG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKElEQVR42u3NsQkAAAgDsP6PP9srHIRA9mQnpyIQCAQCgUAgEAi+BAX5sCxbfL8lnwAAAABJRU5ErkJggg==";   // 32×32 的橙色小图

const hasImg = (m) => m && Array.isArray(m.content) && m.content.some((c) => c && c.type === "image_url");
const textOf = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.filter((x) => x && x.type === "text").map((x) => x.text).join("\n") : "");

// 「先看后想」的看图提示：按对方的问题，把图里要用的东西一字不差写下来
const DESCRIBE = (q) => `你是「眼睛」：别人看不到这张图，要靠你写下来的文字回答问题。${q ? `对方的问题是：「${String(q).slice(0, 300)}」。` : ""}
按问题把图里要用到的内容写清楚：
· 有文字（题目、选项、通知、界面上的字、表格）：原文照抄，不改不漏；数学公式写成 LaTeX（$...$）；表格写成「列名：值」一行一行
· 有图（照片、示意图、函数图像、电路图、界面）：说清楚画的是什么、关键的数、位置和关系
· 是电脑屏幕：哪个软件、在哪个界面、主要内容、能点的按钮
只写看得到的，看不清就说看不清；不要解题、不要回答问题，只负责看。400 字以内。`;

function create(o = {}) {
  const log = o.log || (() => {});
  const note = (m) => { try { (o.onNote || (() => {}))(m); } catch (e) {} log(m); };
  const eyesLlm = o.llm;                         // 第二个 llama-server（app/llmw.js，端口 18300）
  const CHAT = o.chat || PPT("chat.js");
  const now = o.now || (() => Date.now());
  const vram = () => +(o.vram ? o.vram() : 0) || 0;
  const mainGB = () => +(o.mainGB ? o.mainGB() : 0) || 0;
  let url = null, tier = null, warming = null, idleT = null, lastMs = 0, uses = 0, lastT = null;
  const cache = new Map();                       // 图片的 sha1 → 看到的文字（「先看后想」同一张图只看一次）

  // 挑怎么放：显卡剩多少（总显存 - 对话大模型占的 - 留给系统 0.8G）
  // 用哪个模型：默认 GUI-Owl（认界面的）；它下不来过就用 Qwen3-VL-2B（o.model 可以指定）
  //   以前下过 Qwen3-VL-2B、还没下 GUI-Owl 的（老用户升级）：先用 Qwen 不耽误，后台把 GUI-Owl 下好，下次开看图引擎时换上
  let guiBad = false, guiFetch = null;
  const has = (t) => { try { return !!(eyesLlm.hasModel(t.main) && eyesLlm.hasModel(t.mmproj)); } catch (e) { return false; } };
  const base = () => {
    if (o.model === "qwen" || guiBad) return SMALL;
    if (o.model === "gui" || has(GUI) || !has(SMALL)) return GUI;
    if (!guiFetch && eyesLlm.prefetch) guiFetch = (async () => { await eyesLlm.prefetch(GUI.main, () => {}); await eyesLlm.prefetch(GUI.mmproj, () => {}); log("认界面的看图模型（GUI-Owl）下好了，下次开看图引擎时换上"); })().catch((e) => { log("认界面的看图模型（GUI-Owl）没下成，先用 Qwen3-VL-2B：" + e.message); });
    return SMALL;
  };
  // 动作 LoRA 是在 Qwen3-VL-2B 上练的，挂不到 GUI-Owl 上
  const t2 = (x) => { const b = base(); return { ...b, cpu: false, ...x, label: x.ngl ? `${b.label}（${x.ngl}/${LAYERS} 层在显卡）` : b.label, lora: b === SMALL ? actLora() : null }; };
  // 动作 LoRA（照练兵采集的真实轨迹蒸馏出来的，只配 Qwen3-VL-2B）：有就挂上；换了新的下次开的时候带上
  const actLora = () => { try { return o.actLora ? o.actLora() || null : null; } catch (e) { return null; } };
  function pick() {
    // 这台电脑在算训练任务：显卡让给它，看图放在 CPU 上
    if (o.forceCpu && o.forceCpu()) return t2({ cpu: true });
    const free = vram() - mainGB() - 0.8;
    if (free >= FULL_NEED) return t2({});
    // 放得下几层放几层：视觉组件和计算缓冲放显卡，剩下的按每层约 0.06G 算
    if (free >= PART_NEED) { const n = Math.max(1, Math.min(LAYERS - 1, Math.floor((free - MM_GB - BUF_GB) / PER_LAYER_GB))); return t2({ ngl: n, layers: LAYERS }); }
    return t2({ cpu: true });
  }
  const specOf = (t) => ({ ...t.main, mmproj: t.mmproj, ctx: o.ctx || CTX, slots: 1, cpu: t.cpu, noKvQuant: true, ...(t.ngl ? { ngl: t.ngl, layers: t.layers } : {}), startSay: `启动看图引擎（${t.label}${t.cpu ? "，放在 CPU 上" : ""}）`,
    extra: ["--image-max-tokens", String(o.maxImageTokens || 1024)], ...(t.lora ? { lora: t.lora } : {}) });
  // 常驻：默认不因为没人用就关（o.idleMs 给了才关，测试用）
  const bump = () => { clearTimeout(idleT); if (!o.idleMs) return; idleT = setTimeout(stop, o.idleMs); if (idleT.unref) idleT.unref(); };

  // 开好（第一次要下载），看一张小图热身
  function warm(say = () => {}) {
    if (url && eyesLlm.running && eyesLlm.running()) { bump(); return Promise.resolve(url); }
    if (warming) return warming;
    warming = (async () => {
      if (!tier || !(eyesLlm.running && eyesLlm.running())) tier = pick();
      const t0 = now();
      const prog = (m) => { say && say(m); note(m); };
      if (!ready()) prog(`第一次用看图：正在下载本机看图模型（${tier.label}，${SIZE}，只下这一次，下完以后就快了）…`);
      try { url = await eyesLlm.ensure(specOf(tier), prog); }
      catch (e) {
        // 认界面的模型下不来 / 起不来：退回 Qwen3-VL-2B（以前下过的直接用）
        if (tier.key !== GUI.key || o.model === "gui") throw e;
        log("认界面的看图模型（GUI-Owl）没准备成，换回 Qwen3-VL-2B：" + e.message); guiBad = true; tier = pick();
        url = await eyesLlm.ensure(specOf(tier), prog);
      }
      try { await CHAT.chatAt(url, [{ role: "user", content: [{ type: "image_url", image_url: { url: WARM_IMG } }, { type: "text", text: "一个字回答：这是什么颜色？" }] }], { maxTokens: 4, temperature: 0 }); } catch (e) { log("看图引擎热身没成：" + e.message); }
      log(`看图引擎开好了（${tier.label}${tier.cpu ? "，CPU" : ""}，${((now() - t0) / 1000).toFixed(1)} 秒）`);
      bump();
      return url;
    })().finally(() => { warming = null; });
    return warming;
  }
  function stop() { clearTimeout(idleT); url = null; try { eyesLlm.stop(); } catch (e) {} }

  // 图片缩小：长边 maxEdge（Electron 的 nativeImage；测试里换掉）
  const shrink = o.resize || ((u, maxEdge) => {
    try {
      const { nativeImage } = require("electron");
      const im = nativeImage.createFromDataURL(u), sz = im.getSize(), k = maxEdge / Math.max(sz.width, sz.height);
      if (!sz.width || k >= 1) return u;
      return "data:image/jpeg;base64," + im.resize({ width: Math.round(sz.width * k), height: Math.round(sz.height * k), quality: "good" }).toJPEG(85).toString("base64");
    } catch (e) { return u; }
  });
  const fit = (m, edge) => m.map((x) => (!Array.isArray(x.content) ? x : { ...x, content: x.content.map((c) => (c && c.type === "image_url" && c.image_url && /^data:image\//.test(c.image_url.url) ? { ...c, image_url: { ...c.image_url, url: shrink(c.image_url.url, edge) } } : c)) }));

  // 直接看（要原样输出的：还原 PPT 一页、认公仔特征、操作电脑找按钮）：messages 原样（带图），opt 和 llm.chat 一样
  async function chat(messages, opt = {}) {
    const tw = now();
    const u = await warm(opt.say);
    const warmMs = now() - tw;   // 没开着：这一次先把模型装进显卡（不算在「读、写」里）
    const t0 = now();
    const ms = fit(messages, opt.detail ? 1600 : 1280);
    const r = await CHAT.chatAt(u, ms, { temperature: opt.temperature != null ? opt.temperature : 0.1, maxTokens: Math.min(opt.maxTokens || 900, 1500), ...(opt.onDelta ? { onDelta: opt.onDelta } : {}),
      extra: { chat_template_kwargs: { enable_thinking: false } } });
    lastMs = now() - t0; uses++; bump();
    // 这一次花在哪（llama-server 自己报的）：读了多少 token（图 + 字）、读用了多久；写了多少 token、写用了多久。
    //   读得慢（显卡上每秒不到 300 个 token）多半是显存不够、模型被挤到了内存里跑（Windows 显卡驱动会悄悄这样做，慢 5～20 倍）
    const tm = r && r.timings ? r.timings : null, cpu = !!(tier && tier.cpu);
    const T = { ms: lastMs, ...(r && r.ttftMs != null ? { ttftMs: r.ttftMs } : {}), ...(tm ? { promptN: tm.prompt_n | 0, promptMs: Math.round(tm.prompt_ms || 0), genN: tm.predicted_n | 0, genMs: Math.round(tm.predicted_ms || 0) } : {}),
      model: tier ? tier.label : "", where: cpu ? "CPU" : tier && tier.ngl ? "显卡 + CPU" : "显卡", ...(warmMs > 50 ? { warmMs } : {}) };
    if (T.promptN >= 200 && T.promptMs > 0) { T.readTps = Math.round(T.promptN / (T.promptMs / 1000)); if (!cpu && T.readTps < 300) T.slow = "读图太慢：像是显存不够、模型被挤到内存里跑了"; }
    if (T.genN >= 4 && T.genMs > 0) T.genTps = Math.round(T.genN / (T.genMs / 1000));
    lastT = T;
    if (opt.onTiming) { try { opt.onTiming(T); } catch (e) {} }
    return r;
  }
  async function look(imgs, prompt, opt = {}) {
    // 操作电脑的决策大脑问的（opt.gui）：温度 0，同一屏同一个问题答得一样
    // opt.system：本机眼手（GCA v2）要带 computer_use 工具说明当系统提示
    const r = await chat([...(opt.system ? [{ role: "system", content: String(opt.system) }] : []), { role: "user", content: [...imgs.map((u) => ({ type: "image_url", image_url: { url: u } })), { type: "text", text: prompt }] }], { maxTokens: opt.maxTokens || 700, detail: opt.detail, ...(opt.temperature != null ? { temperature: opt.temperature } : {}), ...(opt.onTiming ? { onTiming: opt.onTiming } : {}) });
    // 本机眼手（opt.actor）：llama-server 开着 --jinja，会把回答里的 <tool_call>…</tool_call> 挑出去放进 tool_calls、
    //   把想的那段放进 reasoning_content，正文就剩空的（真机测试 28 次全是「看不懂」就是这个）。三样都拼回来交给 gca-actor 解析
    if (opt.actor) {
      const tc = (r.tool_calls || []).map((c) => `<tool_call>{"name":${JSON.stringify((c.function && c.function.name) || "computer_use")},"arguments":${(c.function && c.function.arguments) || "{}"}}</tool_call>`).join("\n");
      return [String(r.content || ""), tc, String(r.reasoning_content || "")].filter((x) => x.trim()).join("\n").trim();
    }
    return String(r.content || "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  }
  // 「先看后想」：把对话里的图片换成看到的文字，交给对话大脑
  //   只换还没换过的；每张图按 sha1 记着看到的内容；返回新的 messages（不改原来的）
  //   x.via(imgs, prompt)：先交给它看（云端看图模型）；没给、没看成才让本机 2B 看
  let lastVia = "";
  async function describe(messages, say, x = {}) {
    const lastQ = (() => { for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === "user") return textOf(messages[i].content); return ""; })();
    const out = [];
    for (const m of messages) {
      if (!hasImg(m)) { out.push(m); continue; }
      const q = textOf(m.content) || lastQ, parts = [];
      let n = 0;
      for (const c of m.content) {
        if (!c || c.type !== "image_url") continue;
        n++;
        const u = c.image_url && c.image_url.url || "", k = crypto.createHash("sha1").update(u).digest("hex") + "|" + q.slice(0, 80);
        let seen = cache.get(k);
        if (seen == null) {
          if (say) say(n > 1 ? `看第 ${n} 张图…` : "看图…");
          const detail = /题|字|公式|表|抄|认|读|写的/.test(q);
          if (x.via) { try { seen = String((await x.via([/^data:image\//.test(u) ? shrink(u, detail ? 1600 : 1280) : u], DESCRIBE(q))) || "").trim() || null; if (seen) lastVia = "cloud"; } catch (e) { log("云端看图没成，换本机 2B：" + e.message); seen = null; } }
          if (seen == null) { seen = await look([u], DESCRIBE(q), { maxTokens: 700, detail }); lastVia = "local"; }
          cache.set(k, seen); if (cache.size > 200) cache.delete(cache.keys().next().value);
        }
        parts.push(`【第 ${n} 张图里】\n${seen || "（没看清）"}`);
      }
      const text = textOf(m.content);
      out.push({ ...m, content: `${text || "（发来了图片）"}\n\n（下面是看图引擎从图片里看到的内容，图片本身你看不到；按这些内容回答，看不清的地方照实说）\n${parts.join("\n\n")}` });
    }
    return out;
  }
  // 下载（准备组件页用）：按现在显卡的情况挑的那种
  async function ensureFiles(say = () => {}) {
    const t = pick();
    await eyesLlm.prefetch(t.main, say); await eyesLlm.prefetch(t.mmproj, say);
    return t;
  }
  const ready = () => { const t = pick(); try { return !!(eyesLlm.hasModel(t.main) && eyesLlm.hasModel(t.mmproj)); } catch (e) { return false; } };
  const info = () => ({ running: !!(url && eyesLlm.running && eyesLlm.running()), borrowed: false, resident: !o.idleMs, tier: tier ? { key: tier.key, label: tier.label, cpu: tier.cpu, ...(tier.ngl ? { ngl: tier.ngl } : {}), ...(tier.lora ? { lora: true } : {}) } : null, plan: (() => { const t = pick(); return { key: t.key, label: t.label, cpu: t.cpu }; })(), lastMs, uses, last: lastT, vramGB: vram(), mainGB: mainGB() });
  return { warm, stop, chat, look, describe, ensureFiles, ready, info, pick, hasImg, DESCRIBE, lastMs: () => lastMs, lastVia: () => lastVia, dedicated: true };
}

module.exports = { create, SMALL, GUI, FULL_NEED, PART_NEED, CTX, DESCRIBE, hasImg, WARM_IMG };
