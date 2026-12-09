// 捞小智的「大脑」：本机模型，或者接自己的云端模型（DeepSeek、通义千问、智谱、Kimi、硅基流动、任何 OpenAI 兼容的接口，用自己的 Key）
//   · 配置存在数据文件夹的 cloud.json（Key 只存在这台电脑上）；DeepSeek 的 Key 也可以用环境变量 LAOLAO_DEEPSEEK_KEY 给
//   · 和本机模型是同一个接口（start / chat），xiaozhi.js、agent.js、ground.js 不用改：wrap(本机, 云端) 包一层就行
//   · 现在用哪个：current = "local"（本机）或 "厂商/模型"（比如 deepseek/deepseek-flash）；界面上对话框下面的下拉就是改它
//   · 图片：云端模型现在都按「看不了图」处理 → 这一句带图的交给本机模型（Qwen3-VL）；之前发过的图在云端那边换成一句话
//   · 思考模式（各家参数不一样）：DeepSeek 默认讲题、办事开，照资料回答、逐句核对关；别家「自动」= 用它自己的默认；也能设成总是 / 不思考
//     DeepSeek 带工具的对话里，历史上每一轮的思考内容都要带回去（agent.js 会带）；历史里有不带思考内容的回答 → 这一句先不开思考，免得报 400
//     别家不认 reasoning_content：发出去之前去掉
//   · 用量：每一句记下 token 数；DeepSeek 按刊例价估个钱数（别家看它自己的账单）
//   · 多个助手一起干活（team.js）用「干活模型」：默认是现在这家最便宜的那个，省 token
//   · 云端优先（create({ cloudFirst: true })，捞小智电脑版的「动静分离、专模专用」）：
//     对话、拆任务全交给云端大脑；本机对话大模型只在老师自己选了「纯离线模式」（offline: true）时才开，用到才加载；
//     没有混合模式；旧版存的「本机」（current: local，多半是以前的默认）不算选了离线：哪家云端能用就用哪家；
//     一家都接不上又没选离线：不偷偷开本机大模型，说清楚怎么接（加入捞捞 / 填 Key / 选纯离线模式）
"use strict";
const fs = require("fs");
const path = require("path");
const http = require("http");
const https = require("https");
const CHAT = require("./chat");

// 价格：元 / 百万 tokens，[空闲, 高峰]；高峰 = 北京时间周一到周五 9:00–12:00、14:00–18:00（2026-11 DeepSeek 开放平台的刊例价，只用来估算）
const LOCAL_NAME = "捞小智v1";   // 本机模型的名字
const OFFLINE_NAME = "纯离线模式：" + LOCAL_NAME + "（本机大模型，没网时用；用到才加载，占显卡）";
const NOBRAIN = "还没接上云端大脑：用邀请码加入捞捞（捞捞算力 → 加入，就能用捞捞内置的 DeepSeek），或者在「插件 → 模型」里填一家的 Key；没网的时候在对话框下面选「纯离线模式」用本机大模型";
const PROVIDERS = {
  // 捞捞内置：用邀请码加入了捞捞的电脑，经调度中心转发用捞捞的 DeepSeek（密钥只在服务器上，见 grid/server/llmproxy.js）；不用填 Key
  laolao: {
    name: "捞捞内置 DeepSeek", base: "", site: "", style: "deepseek", cheap: "deepseek-flash", builtin: true,
    models: [
      { id: "deepseek-flash", name: "DeepSeek Flash（快，推荐）", price: { hit: [0.02, 0.04], miss: [1, 2], out: [4, 8] } },
      { id: "deepseek-v4-pro", name: "DeepSeek V4 Pro（更强）", price: { hit: [0.15, 0.3], miss: [4.5, 9], out: [13.5, 27] } },
      { id: "glm-4.6v-flash", name: "GLM-4.6V-Flash（看图）", vision: true },   // 服务器上配了智谱的 Key 才有（看 Blender 快照、看照片）
    ],
  },
  deepseek: {
    name: "DeepSeek", base: "https://api.deepseek.com", site: "https://platform.deepseek.com", style: "deepseek", cheap: "deepseek-flash",
    models: [
      { id: "deepseek-flash", name: "DeepSeek Flash（快、便宜，推荐）", price: { hit: [0.02, 0.04], miss: [1, 2], out: [4, 8] } },
      { id: "deepseek-v4-pro", name: "DeepSeek V4 Pro（更强，贵三倍多）", price: { hit: [0.15, 0.3], miss: [4.5, 9], out: [13.5, 27] } },
    ],
  },
  qwen: { name: "通义千问（阿里云百炼）", base: "https://dashscope.aliyuncs.com/compatible-mode/v1", site: "https://bailian.console.aliyun.com", style: "qwen", cheap: "qwen-flash",
    models: [{ id: "qwen-plus", name: "qwen-plus（均衡）" }, { id: "qwen-flash", name: "qwen-flash（快、便宜）" }, { id: "qwen-max", name: "qwen-max（最强）" }, { id: "qwen3-vl-plus", name: "qwen3-vl-plus（看图）", vision: true }] },
  zhipu: { name: "智谱 GLM", base: "https://open.bigmodel.cn/api/paas/v4", site: "https://open.bigmodel.cn", style: "zhipu", cheap: "glm-4.7-flash",
    models: [{ id: "glm-4.7-flash", name: "GLM-4.7-Flash（免费，一次只能问一句）" }, { id: "glm-4.6v-flash", name: "GLM-4.6V-Flash（看图，免费）", vision: true }] },
  kimi: { name: "Kimi（月之暗面）", base: "https://api.moonshot.cn/v1", site: "https://platform.moonshot.cn", style: "plain", models: [] },
  siliconflow: { name: "硅基流动", base: "https://api.siliconflow.cn/v1", site: "https://cloud.siliconflow.cn", style: "plain", models: [] },
  custom: { name: "自定义（OpenAI 兼容接口）", base: "", site: "", style: "plain", models: [], custom: true },
};
const THINK = ["auto", "on", "off"];
const MODEL_RE = /^[\w.:\-/@+]{1,100}$/;

// 北京时间是不是高峰（不管法定节假日：节假日按高峰估，宁可估多）
function peak(t = new Date()) {
  const bj = new Date(t.getTime() + 8 * 3600e3), d = bj.getUTCDay(), h = bj.getUTCHours();
  return d >= 1 && d <= 5 && ((h >= 9 && h < 12) || (h >= 14 && h < 18));
}
const dayOf = (t = new Date()) => new Date(t.getTime() + 8 * 3600e3).toISOString().slice(0, 10);
const hasImg = (m) => Array.isArray(m && m.content) && m.content.some((c) => c && c.type === "image_url");

function cost(model, u, isPeak) {
  const pr = model && model.price; if (!pr || !u) return 0;
  const k = isPeak ? 1 : 0;
  const hit = u.prompt_cache_hit_tokens || 0, miss = u.prompt_cache_miss_tokens != null ? u.prompt_cache_miss_tokens : Math.max(0, (u.prompt_tokens || 0) - hit);
  return (hit * pr.hit[k] + miss * pr.miss[k] + (u.completion_tokens || 0) * pr.out[k]) / 1e6;
}
// "deepseek/deepseek-flash" → ["deepseek", "deepseek-flash"]（模型名里也可能有 /，比如硅基流动的 deepseek-ai/DeepSeek-V3）
const split = (v) => { const s = String(v || ""), i = s.indexOf("/"); return i < 0 ? [s, ""] : [s.slice(0, i), s.slice(i + 1)]; };

function create(o = {}) {
  const cloudFirst = !!o.cloudFirst;
  const fileOf = () => (typeof o.file === "function" ? o.file() : o.file);
  const usageFile = () => { const f = fileOf(); return f ? path.join(path.dirname(f), "cloud-usage.json") : null; };
  const env = o.env || process.env;
  const now = o.now || (() => new Date());
  const read = (f, d) => { try { return f ? JSON.parse(fs.readFileSync(f, "utf8")) : d; } catch (e) { return d; } };
  const write = (f, v) => { if (!f) return; fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 1), { mode: 0o600 }); };

  // 读配置（旧版只有 DeepSeek：{ brain, key, model, think } → 换成新的样子）
  let raw = function () {
    const r = read(fileOf(), {}) || {};
    if (!r.providers) {
      const p = {}; if (r.key) p.deepseek = { key: r.key };
      const m = PROVIDERS.deepseek.models.some((x) => x.id === r.model) ? r.model : "deepseek-flash";
      return { current: r.brain === "cloud" ? "deepseek/" + m : "local", think: THINK.includes(r.think) ? r.think : "auto", worker: "", providers: p, lastDeepseek: m };
    }
    return { current: "local", think: "auto", worker: "", ...r, providers: { ...r.providers } };
  }
  // 没自己选过大脑、又加入了捞捞：默认用捞捞内置 DeepSeek
  const raw0 = raw;
  raw = function () { const r = read(fileOf(), {}) || {}, c = raw0(); if (!r.current && !r.brain && ll().token && ll().server) c.current = "laolao/deepseek-flash"; return cloudFirst ? firstCloud(r, c) : c; };
  // 云端优先：纯离线只认老师自己选的（offline: true）；不是离线、现在这个又用不了（旧版的「本机」、Key 删了）→ 换一家能用的云端
  function firstCloud(r, c) {
    c.hybrid = false; c.offline = r.offline === true;
    if (c.offline) { c.current = "local"; return c; }
    if (!target(c)) { const d = pickCloud(c); if (d) c.current = d; }
    return c;
  }
  function pickCloud(c) {
    for (const v of [c.lastCloud, ll().token && ll().server ? "laolao/deepseek-flash" : null, "deepseek/" + (c.lastDeepseek || "deepseek-flash")]) if (v && target(c, v)) return v;
    for (const id of Object.keys(PROVIDERS)) if (usable(c, id)) { const m = modelsOf(c, id).find((x) => !x.vision); if (m && target(c, `${id}/${m.id}`)) return `${id}/${m.id}`; }
    return null;
  }
  // 捞捞内置：o.laolao() → { server, token }（加入了捞捞才有 token）
  const ll = () => { try { return (typeof o.laolao === "function" ? o.laolao() : o.laolao) || {}; } catch (e) { return {}; } };
  const keyOf = (c, id) => { if (id === "laolao") return String(ll().token || ""); return keyOf0(c, id); };
  const keyOf0 = (c, id) => { const k = ((c.providers[id] || {}).key || "").trim(); return k || (id === "deepseek" && env.LAOLAO_DEEPSEEK_KEY ? String(env.LAOLAO_DEEPSEEK_KEY).trim() : ""); };
  // 捞捞内置可以有几个地址（HTTPS 域名、调度中心的 IP:端口）：先用上次通了的，不通换下一个
  let llGood = "";
  const llBases = () => { const l = ll(), out = [l.https, l.server].filter(Boolean).map((b) => String(b).replace(/\/+$/, "") + "/api/llm/v1"); return llGood && out.includes(llGood) ? [llGood, ...out.filter((x) => x !== llGood)] : out; };
  const baseOf = (c, id) => (id === "laolao" ? (llBases()[0] || "") : PROVIDERS[id].custom ? ((c.providers[id] || {}).base || "") : PROVIDERS[id].base);
  const modelsOf = (c, id) => {
    const P = PROVIDERS[id], extra = ((c.providers[id] || {}).models || []).filter((m) => MODEL_RE.test(m) && !P.models.some((x) => x.id === m));
    return [...P.models.map((m) => ({ id: m.id, name: m.name, ...(m.vision ? { vision: true } : {}) })), ...extra.map((m) => ({ id: m, name: m, ...(/vl|vision|4v|-v-|ocr/i.test(m) ? { vision: true } : {}) }))];
  };
  const usable = (c, id) => !!(PROVIDERS[id] && keyOf(c, id) && baseOf(c, id));
  // 现在用哪个：{ pid, mid } 或者 null（本机）
  function target(c, v) {
    const [pid, mid] = split(v == null ? c.current : v);
    if (pid === "local" || !PROVIDERS[pid] || !mid || !usable(c, pid)) return null;
    return { pid, mid, P: PROVIDERS[pid], model: PROVIDERS[pid].models.find((m) => m.id === mid) || { id: mid, name: mid } };
  }
  const active = () => !!target(raw());
  const hybrid = () => { if (cloudFirst) return false; const c = raw(); return !!(c.hybrid && target(c)); };
  // 现在能不能开本机对话大模型：云端优先时只有纯离线模式能；以前的样子（不是云端就是本机）
  const offline = () => (cloudFirst ? raw().offline === true : !active());
  // 云端优先、没选离线、一家云端都接不上：没有大脑
  const nobrain = () => cloudFirst && !raw().offline && !active();

  function setConfig(patch = {}) {
    const c = raw(), prov = { ...c.providers };
    const need = (cond, m) => { if (!cond) throw new Error(m); };
    const checkKey = (k) => { k = String(k).trim(); need(!k || /^[\x21-\x7e]{8,300}$/.test(k), "API Key 看着不对：应该是一串英文字母和数字（比如 sk- 开头），不要带空格和中文"); return k; };
    // 旧的写法（只管 DeepSeek）：{ brain, key, model }
    if (patch.key != null) prov.deepseek = { ...(prov.deepseek || {}), key: checkKey(patch.key) };
    if (patch.model != null) { need(PROVIDERS.deepseek.models.some((m) => m.id === patch.model), "没有这个模型：" + patch.model); c.lastDeepseek = patch.model; if (split(c.current)[0] === "deepseek") c.current = "deepseek/" + patch.model; }
    if (patch.brain != null) {
      need(["local", "cloud"].includes(patch.brain), "大脑只能选本机或云端"); c.hybrid = false; c.offline = patch.brain === "local";
      c.current = patch.brain === "local" ? "local" : "deepseek/" + (patch.model || (split(c.current)[0] === "deepseek" ? split(c.current)[1] : c.lastDeepseek) || "deepseek-flash");
    }
    // 新的写法：填某一家的 Key / 地址 / 自己加的模型名
    if (patch.provider) {
      const id = patch.provider.id || patch.provider; need(PROVIDERS[id], "还不支持这家：" + id);
      need(!PROVIDERS[id].builtin, "捞捞内置的不用填 Key：用邀请码加入捞捞就能用");
      const q = typeof patch.provider === "object" ? patch.provider : {}, cur = { ...(prov[id] || {}) };
      if (q.key != null) cur.key = checkKey(q.key);
      if (q.base != null) { const b = String(q.base).trim().replace(/\/+$/, ""); need(!b || /^https?:\/\/[^\s]+$/.test(b), "接口地址要以 http:// 或 https:// 开头"); cur.base = b; }
      if (q.name != null) cur.name = String(q.name).slice(0, 30);
      if (q.models != null) { const ms = (Array.isArray(q.models) ? q.models : String(q.models).split(/[,，\s]+/)).map((x) => String(x).trim()).filter(Boolean); need(ms.every((m) => MODEL_RE.test(m)), "模型名看着不对：只能是英文字母、数字和 . - / _ :"); cur.models = [...new Set(ms)].slice(0, 30); }
      if (q.remove) { delete prov[id]; if (c.lastCloud && split(c.lastCloud)[0] === id) delete c.lastCloud; if (split(c.current)[0] === id) c.current = (cloudFirst && !c.offline && pickCloud({ ...c, providers: prov })) || "local"; } else prov[id] = cur;
    }
    if (patch.current != null) {
      const v = String(patch.current);
      if (v === "local") { c.current = "local"; c.hybrid = false; c.offline = true; }
      // 云端优先没有混合：「auto」= 云端，自动挑一家能用的
      else if (v === "auto" && cloudFirst) {
        const tv = pickCloud({ ...c, providers: prov }); need(tv, NOBRAIN);
        c.current = tv; c.hybrid = false; c.offline = false;
      }
      // 混合：本机优先，难题自动交给云端（云端用的是之前选的那个模型；还没选过就用第一家能用的）
      else if (v === "auto") {
        let tv = target({ ...c, providers: prov }) ? c.current : null;
        if (!tv) { const pid = Object.keys(PROVIDERS).find((id) => usable({ providers: prov }, id)); if (pid) tv = `${pid}/${pid === "deepseek" ? c.lastDeepseek || "deepseek-flash" : (modelsOf({ providers: prov }, pid)[0] || {}).id}`; }
        need(tv && target({ ...c, providers: prov }, tv), "混合模式要先接一家云端模型：在「插件 → 模型」里填好 Key");
        c.current = tv; c.hybrid = true;
      }
      else {
        c.hybrid = false; c.offline = false;
        const [pid, mid] = split(v); need(PROVIDERS[pid], "还不支持这家：" + pid); need(mid && MODEL_RE.test(mid), "模型名看着不对");
        need(usable({ providers: prov }, pid) || (pid === "deepseek" && env.LAOLAO_DEEPSEEK_KEY), pid === "laolao" ? "要先用邀请码加入捞捞（捞捞算力 → 加入），才能用捞捞内置的 DeepSeek" : PROVIDERS[pid].custom && !(prov[pid] || {}).base ? "要先填接口地址和 Key" : `要先填 ${PROVIDERS[pid].name} 的 API Key（在 ${PROVIDERS[pid].site || "它的开放平台"} 申请）`);
        c.current = v;
      }
    }
    // 纯离线模式开关（云端优先时）：开 = 本机大模型；关 = 回到上次用的云端（没有就挑一家能用的）
    if (patch.offline != null && cloudFirst) {
      if (patch.offline) { c.current = "local"; c.offline = true; c.hybrid = false; }
      else { const tv = (c.lastCloud && target({ ...c, providers: prov }, c.lastCloud) ? c.lastCloud : null) || pickCloud({ ...c, providers: prov }); need(tv, NOBRAIN); c.current = tv; c.offline = false; }
    }
    if (patch.think != null) { need(THINK.includes(patch.think), "思考只能选 自动 / 总是 / 不思考"); c.think = patch.think; }
    if (patch.worker != null) { const w = String(patch.worker); need(!w || w === "local" || (PROVIDERS[split(w)[0]] && split(w)[1]), "干活模型看着不对"); c.worker = w; }
    // 选了云端却没 Key
    if (split(c.current)[0] !== "local") { const pid = split(c.current)[0]; need(usable({ providers: prov }, pid), pid === "laolao" ? "要先用邀请码加入捞捞，才能用捞捞内置的 DeepSeek" : `要先填 ${PROVIDERS[pid].name} 的 API Key（在 ${PROVIDERS[pid].site || "它的开放平台"} 申请）`); }
    if (patch.crew != null) c.crew = checkCrew(patch.crew, { ...c, providers: prov });
    if (patch.eyes != null) { const e = String(patch.eyes); const t = e && e !== "local" ? target({ ...c, providers: prov }, e) : null; need(!e || e === "local" || (t && t.model.vision), "这个模型看不了图，或者还没接好它的 Key"); c.eyes = e; badEyes.clear(); }
    if (split(c.current)[0] !== "local") c.lastCloud = c.current;
    write(fileOf(), { current: c.current, hybrid: !!c.hybrid, think: c.think, worker: c.worker || "", lastDeepseek: c.lastDeepseek, providers: prov, ...(c.crew ? { crew: c.crew } : {}), ...(c.eyes ? { eyes: c.eyes } : {}),
      ...(cloudFirst ? { offline: !!c.offline, ...(c.lastCloud ? { lastCloud: c.lastCloud } : {}) } : {}) });
    return info();
  }

  // ---------- 用量 ----------
  function record(model, u) {
    if (!u) return;
    const f = usageFile(), all = read(f, { days: {} }) || { days: {} }, d = dayOf(now()), x = all.days[d] || { calls: 0, hit: 0, miss: 0, out: 0, think: 0, cost: 0 };
    const hit = u.prompt_cache_hit_tokens || (u.prompt_tokens_details && u.prompt_tokens_details.cached_tokens) || 0;
    x.calls++; x.hit += hit; x.miss += u.prompt_cache_miss_tokens != null ? u.prompt_cache_miss_tokens : Math.max(0, (u.prompt_tokens || 0) - hit);
    x.out += u.completion_tokens || 0; x.think += (u.completion_tokens_details && u.completion_tokens_details.reasoning_tokens) || 0;
    x.cost = +(x.cost + cost(model, u, peak(now()))).toFixed(6);
    all.days[d] = x;
    for (const k of Object.keys(all.days).sort().slice(0, -62)) delete all.days[k];   // 留两个月
    try { write(f, all); } catch (e) {}
  }
  function usage() {
    const days = (read(usageFile(), { days: {} }) || { days: {} }).days, today = dayOf(now()), month = today.slice(0, 7);
    const sum = (ks) => ks.reduce((a, k) => { const x = days[k]; a.calls += x.calls; a.tokens += x.hit + x.miss + x.out; a.cached += x.hit; a.cost += x.cost; return a; }, { calls: 0, tokens: 0, cached: 0, cost: 0 });
    const r = (s) => ({ ...s, cost: +s.cost.toFixed(2) });
    return { today: r(sum(days[today] ? [today] : [])), month: r(sum(Object.keys(days).filter((k) => k.startsWith(month)))) };
  }

  const nameOf = (c, v) => { if (!v || v === "local") return LOCAL_NAME + "（本机）"; const t = target(c, v); return t ? `${t.P.custom && (c.providers.custom || {}).name ? c.providers.custom.name : t.P.name} · ${t.model.name}` : String(v); };
  // 多个助手一起干活时用哪个：设了就用设的；没设 = 现在这家最便宜的那个（DeepSeek Flash、qwen-flash、GLM-4.7-Flash）；本机就是本机
  function workerModel() {
    const c = raw();
    if (c.worker && ((c.worker === "local" && (!cloudFirst || c.offline)) || target(c, c.worker))) return c.worker;
    const t = target(c); if (!t) return "local";
    return t.P.cheap && modelsOf(c, t.pid).some((m) => m.id === t.P.cheap) ? `${t.pid}/${t.P.cheap}` : c.current;
  }
  // ---------- 看图（Blender 快照、照片）：本机模型看图弱，能用云端的看图模型就用（GLM-4.6V-Flash 免费） ----------
  //   eyes：""（自动：捞捞内置 → 智谱 → 通义，哪家接上了用哪家）/ "local"（只用本机）/ "厂商/模型"
  const badEyes = new Map();   // 这一阵用不了的（服务器没开通、Key 不对）：10 分钟内不再试
  function eyesList() {
    const c = raw(), want = c.eyes || "";
    if (want === "local") return [];
    const vis = (v) => { const t = target(c, v); return t && t.model.vision ? v : null; };
    if (want) return vis(want) ? [want] : [];
    const out = [];
    for (const id of Object.keys(PROVIDERS)) if (usable(c, id)) for (const m of modelsOf(c, id)) if (m.vision) out.push(`${id}/${m.id}`);
    return out.filter((v) => !(badEyes.get(v) > Date.now()));
  }
  async function look(imgs, prompt) {
    const list = eyesList();
    if (!list.length) throw Object.assign(new Error("没有能看图的云端模型"), { code: "NOEYES" });
    let last;
    for (const v of list) {
      try {
        const r = await chat([{ role: "user", content: [...imgs.map((u) => ({ type: "image_url", image_url: { url: u } })), { type: "text", text: prompt }] }], { model: v, think: false, temperature: 0.1, maxTokens: 1200 });
        if (r.content) return r.content;
      } catch (e) { last = e; if (!e.cut) badEyes.set(v, Date.now() + 600000); }
    }
    throw last || new Error("看图没成功");
  }

  // ---------- 多模型协同：几个角色各用各的模型一起干活（team.js） ----------
  //   mode：auto 自动分配（研究员用便宜的、写手用现在的大脑、审稿人用最强的）/ custom 自己定 / off 不分角色（都用干活模型）
  const STRONG = { deepseek: "deepseek-v4-pro", laolao: "deepseek-v4-pro", qwen: "qwen-max" };
  function strongest(c) {
    const t = target(c); if (!t) return "local";
    const sm = STRONG[t.pid]; return sm && modelsOf(c, t.pid).some((m) => m.id === sm) ? `${t.pid}/${sm}` : c.current;
  }
  const okModel = (c, v) => (v === "local" ? !cloudFirst || !!c.offline : !!target(c, v));
  function checkCrew(q, c) {
    const need = (cond, m) => { if (!cond) throw new Error(m); };
    const mode = String(q.mode || "auto"); need(["auto", "custom", "off"].includes(mode), "协同方式只能是 自动分配 / 自己定 / 关");
    const out = { mode, roles: [] };
    const roles = Array.isArray(q.roles) ? q.roles : ((c.crew || {}).roles || []);
    need(roles.length <= 6, "最多 6 个角色");
    const names = new Set(); let rv = 0;
    for (const r of roles) {
      const name = String((r && r.name) || "").trim().slice(0, 10); need(name, "每个角色要起个名字");
      need(!names.has(name), "角色名字重复了：" + name); names.add(name);
      const model = String((r && r.model) || ""); need(!model || model === "auto" || okModel(c, model), `「${name}」选的模型用不了：先在上面接好它的 Key`);
      if (r.reviewer) rv++;
      out.roles.push({ name, duty: String((r && r.duty) || "").trim().slice(0, 120), model: model === "auto" ? "" : model, tools: r && r.tools === "none" ? "none" : "read", reviewer: !!(r && r.reviewer) });
    }
    need(rv <= 1, "审稿人只能有一个");
    if (mode === "custom") need(out.roles.some((r) => !r.reviewer), "至少要有一个干活的角色（不是审稿人）");
    return out;
  }
  // 现在的角色（模型已经挑好）；off 或者只有本机模型时返回 null（team.js 就跟以前一样）
  function crew() {
    const c = raw(), cr = c.crew || { mode: "auto" };
    if (cr.mode === "off") return null;
    const main = target(c) ? c.current : "local";
    const named = (r, m) => ({ ...r, model: m, modelName: nameOf(c, m) });
    if (cr.mode === "custom" && (cr.roles || []).length) return cr.roles.map((r) => named(r, r.model && okModel(c, r.model) ? r.model : main));
    if (!target(c)) return null;
    return [named({ name: "研究员", duty: "查资料、找事实和数据，写清出处", tools: "read" }, workerModel()),
      named({ name: "写手", duty: "按要求写出完整的内容（讲稿、方案、题目、总结、代码）", tools: "read" }, main),
      named({ name: "审稿人", duty: "", tools: "none", reviewer: true }, strongest(c))];
  }

  function info() {
    const c = raw(), t = target(c), pid = t ? t.pid : "deepseek", P = PROVIDERS[pid], key = keyOf(c, pid);
    const providers = Object.entries(PROVIDERS).map(([id, Q]) => { const k = keyOf(c, id); return { id, builtin: !!Q.builtin, ...(Q.builtin ? { ready: usable(c, id), why: usable(c, id) ? "" : "用邀请码加入捞捞以后就能用（不用填 Key）" } : {}), name: Q.custom && (c.providers[id] || {}).name ? c.providers[id].name : Q.name, site: Q.site, custom: !!Q.custom, base: Q.custom ? baseOf(c, id) : "", keySet: !!k, keyTail: k && !Q.builtin ? k.slice(-4) : "", keyFromEnv: id === "deepseek" && !((c.providers.deepseek || {}).key) && !!k, models: modelsOf(c, id) }; });
    const choices = [{ value: "local", name: LOCAL_NAME + "（本机，免费、不联网，慢一些）" }];
    if (t || providers.some((p) => usable(c, p.id))) choices.push({ value: "auto", name: "混合：" + LOCAL_NAME + " 优先，难题用云端" });
    for (const p of providers) if (usable(c, p.id)) for (const m of p.models.filter((x) => !x.vision)) choices.push({ value: `${p.id}/${m.id}`, name: `${p.name} · ${m.name}` });
    if (c.current !== "local" && !choices.some((x) => x.value === c.current) && t) choices.push({ value: c.current, name: nameOf(c, c.current) });
    const wm = workerModel();
    const hy = !!(t && c.hybrid) && !cloudFirst;
    // 云端优先：下拉里先是能用的云端模型，最后是「纯离线模式」；一家都接不上又没选离线，最上面一行写着还没接
    if (cloudFirst) {
      choices.length = 0;
      for (const p of providers) if (usable(c, p.id)) for (const m of p.models.filter((x) => !x.vision)) choices.push({ value: `${p.id}/${m.id}`, name: `${p.name} · ${m.name}` });
      if (t && !choices.some((x) => x.value === c.current)) choices.push({ value: c.current, name: nameOf(c, c.current) });
      if (!t && !c.offline) choices.unshift({ value: "", name: "还没接云端大脑（加入捞捞，或接自己的模型）" });
      choices.push({ value: "local", name: OFFLINE_NAME });
    }
    const curV = cloudFirst ? (t ? c.current : c.offline ? "local" : "") : hy ? "auto" : t ? c.current : "local";
    const curName = cloudFirst ? (t ? nameOf(c, c.current) : c.offline ? "纯离线模式（" + LOCAL_NAME + "，本机）" : "还没接云端大脑") : hy ? `混合（难题用 ${nameOf(c, c.current)}）` : nameOf(c, t ? c.current : "local");
    return { on: !!t, hybrid: hy, ...(cloudFirst ? { cloudFirst: true, offline: !!c.offline, nobrain: !t && !c.offline, nobrainWhy: !t && !c.offline ? NOBRAIN : "" } : {}), current: curV, cloudModel: t ? c.current : "", currentName: curName, brain: t ? "cloud" : cloudFirst && !c.offline ? "none" : "local",
      provider: pid, providerName: P.name, site: P.site, keySet: !!key, keyTail: key ? key.slice(-4) : "", keyFromEnv: pid === "deepseek" && !((c.providers.deepseek || {}).key) && !!key,
      model: t ? t.mid : c.lastDeepseek || "deepseek-flash", models: modelsOf(c, "deepseek"), think: c.think, vision: false, peak: peak(now()), usage: usage(),
      providers, choices, worker: c.worker || "", workerNow: wm, workerName: nameOf(c, wm),
      eyes: c.eyes || "", eyesNow: (() => { const l = eyesList(); return l.length ? nameOf(c, l[0]) : LOCAL_NAME + "（本机）"; })(),
      eyesChoices: providers.filter((p) => usable(c, p.id)).flatMap((p) => p.models.filter((m) => m.vision).map((m) => ({ value: `${p.id}/${m.id}`, name: `${p.name} · ${m.name}` }))),
      crew: { mode: (c.crew || {}).mode || "auto", roles: (c.crew || {}).roles || [] }, crewNow: crew() };
  }

  // 这一句开不开思考：true / false / null（不传，用那家的默认）
  function thinkFor(c, style, opt, msgs) {
    let on = opt.think != null ? !!opt.think : c.think === "on" ? true : c.think === "off" ? false : style === "deepseek" ? !["ground", "check"].includes(opt.mode) : null;
    // DeepSeek：历史里有不带思考内容的回答（中途从本机换过来、或者上一句没开思考）：带工具时会报 400 → 这一句先不开
    if (style === "deepseek" && on && opt.tools && opt.tools.length && msgs.some((m) => m.role === "assistant" && !("reasoning_content" in m))) on = false;
    if (style === "plain") on = null;   // 不知道它认哪个参数：不传
    return on;
  }

  // 和本机模型一样的接口：返回带 abort() 的 Promise → { content, tool_calls, reasoning_content?, usage? }
  //   opt.model：这一句临时换一个模型（"厂商/模型"，多个助手一起干活时用）
  function chat(messages, opt = {}) {
    const c = raw(), t = target(c, opt.model);
    if (!t) { const p = Promise.reject(new Error(opt.model ? "这个模型用不了：先在插件页「模型」里填好它的 Key" : "还没选云端模型，或者还没填 API Key")); p.abort = () => {}; return p; }
    const style = t.P.style;
    // 云端看不了图：之前发过的图换成一句话（这一句本身带图的，wrap 会交给本机）；别家不认 reasoning_content：去掉
    const msgs = messages.map((m) => {
      let x = hasImg(m) && !t.model.vision ? { ...m, content: m.content.filter((y) => y.type !== "image_url").concat([{ type: "text", text: "（之前发过一张图片）" }]) } : m;
      if (style !== "deepseek" && "reasoning_content" in x) { x = { ...x }; delete x.reasoning_content; }
      return x;
    });
    const think = thinkFor(c, style, opt, msgs);
    const extra = { ...(opt.extra || {}) };
    if (style === "deepseek") { extra.thinking = { type: think ? "enabled" : "disabled" }; if (think) extra.reasoning_effort = c.effort || "high"; }
    else if (style === "zhipu" && think != null) extra.thinking = { type: think ? "enabled" : "disabled" };
    else if (style === "qwen" && think != null) extra.enable_thinking = !!think;
    let told = false;
    const onThink = (x) => { if (!told) { told = true; o.onThinking && o.onThinking(); } opt.onThink && opt.onThink(x); };
    const cap = style === "deepseek" ? 32768 : 8192;
    const { model: _m, think: _t, ...rest } = opt;
    // 连接中途断了、而且一个字都还没收到：悄悄再试一次（收到过字了就不重试，免得说两遍）
    let got = false, inner = null, stopped = false;
    const onDelta = opt.onDelta ? (x) => { got = true; opt.onDelta(x); } : null;
    const onThink2 = (x) => { got = true; onThink(x); };
    const bases = !o.base && t.pid === "laolao" ? llBases() : [o.base || baseOf(c, t.pid)];
    let bi = 0;
    const go = () => (inner = CHAT.chatAt(bases[bi], msgs, {
      ...rest, ...(onDelta ? { onDelta } : {}), model: t.mid, apiKey: keyOf(c, t.pid), onThink: onThink2, timeoutMs: o.timeoutMs || 180000,
      temperature: think ? null : opt.temperature,                      // 思考模式不认 temperature
      maxTokens: think ? Math.max(opt.maxTokens || 0, cap) : Math.max(opt.maxTokens || 0, 4096),   // 思考也算在输出里，给够，免得答到一半被截断
      extra,
    }));
    const first = go();
    // 连不上这个地址（不是对方回了错，是根本没连上）、一个字都还没收到：换下一个地址
    const netErr = (e) => e && !e.status && !e.laolao && /连不上 AI 服务|EHOSTUNREACH|ENETUNREACH|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|没有回音|certificate|SSL|TLS/i.test(e.message || "");
    let cutTries = 0;
    const retry = (e) => {
      if (stopped || got) throw e;
      if (e.cut && cutTries++ < 1) return go().catch(retry);
      // 这个地址不通，或者那边还没配好转发（HTTPS 域名回 404 / 502）：换下一个地址
      if ((netErr(e) || (bases.length > 1 && [404, 502].includes(e.status))) && bi + 1 < bases.length) { bi++; return go().catch(retry); }
      throw e;
    };
    const p = first.catch(retry).then((r) => { if (t.pid === "laolao") llGood = bases[bi]; record(t.model, r.usage); if (style === "deepseek" && think && r.reasoning_content == null) r.reasoning_content = ""; if (style !== "deepseek") delete r.reasoning_content; r.model = `${t.pid}/${t.mid}`; return r; });
    p.abort = () => { stopped = true; if (inner && inner.abort) inner.abort(); };
    return p;
  }

  // 试一下：Key 对不对、连不连得上、多快（v：哪个模型，不写就是现在用的）
  async function test(v) {
    const c = raw(), t = target(c, v) || (!v ? target(c, "deepseek/" + (c.lastDeepseek || "deepseek-flash")) : null);   // 还在用本机：试一下 DeepSeek 的 Key
    if (!t) throw new Error(v ? "这个模型用不了：先填好它的 Key" : `还没填 ${PROVIDERS.deepseek.name} 的 API Key`);
    const t0 = Date.now();
    const r = await chat([{ role: "user", content: "只回复两个字：好的" }], { model: `${t.pid}/${t.mid}`, think: false, maxTokens: 16, temperature: 0 });
    return { ok: true, ms: Date.now() - t0, model: t.mid, reply: (r.content || "").slice(0, 20) };
  }
  // 这家有哪些模型：问它的 /models（大多数 OpenAI 兼容的接口都有）；问不到就用我们写好的那几个
  function listModels(id) {
    const c = raw(); if (!PROVIDERS[id]) return Promise.reject(new Error("还不支持这家：" + id));
    const key = keyOf(c, id), base = o.base || baseOf(c, id), fallback = modelsOf(c, id).map((m) => m.id);
    if (!key || !base) return Promise.resolve({ models: fallback, from: "preset" });
    const url = new URL(base.replace(/\/+$/, "") + (/\/v\d+$/.test(base.replace(/\/+$/, "")) ? "/models" : "/v1/models")), lib = url.protocol === "https:" ? https : http;
    return new Promise((resolve) => {
      const req = lib.get(url, { headers: { Authorization: "Bearer " + key }, timeout: 15000 }, (res) => {
        let s = ""; res.setEncoding("utf8"); res.on("data", (x) => (s += x));
        res.on("end", () => { try { const ids = (JSON.parse(s).data || []).map((m) => m.id).filter((m) => typeof m === "string" && MODEL_RE.test(m)); resolve(ids.length ? { models: ids.sort(), from: "api" } : { models: fallback, from: "preset" }); } catch (e) { resolve({ models: fallback, from: "preset" }); } });
      });
      req.on("timeout", () => req.destroy()); req.on("error", () => resolve({ models: fallback, from: "preset" }));
    });
  }

  return { info, setConfig, active, hybrid, offline, nobrain, cloudFirst, chat, test, usage, listModels, workerModel, crew, look, eyesList, start: async () => ({ status: "ready", msg: nameOf(raw(), raw().current) }) };
}

// 包一层：云端开着就走云端；看图（start({ eyes: true })、这一句带图）走本机；其它方法照旧用本机的
//   opt.model = "local"：这一句指定用本机（多个助手一起干活、干活模型选了本机时）
// ---------- 混合模式：这一句交给本机还是云端 ----------
//   本机优先（免费、不联网、快）；难的才交给云端：证明推导、写代码查报错、论文报告、长文翻译润色、带了长文件、做 PPT、
//   说的话很长、一次要几个助手一起做。电脑好（显卡 8G 以上，本机跑的是 8B）就多留一些给本机；本机模型还没准备好就都走云端。
//   查课表、请假、闲聊这些办事和日常一律本机。
const HARD = /证明|推导|求证|论文|综述|文献|代码|编程|程序|函数|报错|调试|bug|debug|算法|复杂度|数据结构|高数|高等数学|微积分|积分|导数|极限|微分方程|矩阵|线性代数|行列式|概率论|统计学|物理|化学|有机|电路|经济学|金融|法律|翻译|润色|改写|写一篇|作文|报告|方案|计划书|策划|总结一下|详细分析|深入|对比.*(区别|优缺点)|优缺点|原理|为什么会|推荐.*(方案|路线)|面试|简历/i;
const EASY = /课表|有什么课|请假|销假|借教室|空教室|成绩|绩点|学分|考试安排|校历|几点|在哪|食堂|宿舍|你好|您好|谢谢|再见|哈哈|在吗|你是谁|你叫什么|天气/;
const ATT = "【附件：";
function route(messages, opt = {}, env = {}) {
  const lastUser = [...messages].reverse().find((m) => m.role === "user");
  const t = !lastUser ? "" : typeof lastUser.content === "string" ? lastUser.content : (lastUser.content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
  if (env.localOk && !env.localOk()) return { where: "cloud", why: "本机模型还没准备好" };
  const ask = t.split("\n\n" + ATT)[0].replace(/\n\n（附：我现在电脑屏幕的截图[\s\S]*$/, "");
  const big = env.tier && env.tier() === "big";
  let score = 0; const why = [];
  if (t.includes(ATT) && t.length > 3000) { score += 3; why.push("带了长文件"); }
  if (ask.length > 300) { score += 2; why.push("问题很长"); }
  if (HARD.test(ask)) { score += 3; why.push("问题比较难"); }
  // 手上开着 PPT 时每句都带着改 PPT 的工具（mode = ppt），但只有真在说 PPT 的事才算「做 PPT」
  if (opt.mode === "ppt" && /PPT|ppt|幻灯片|课件|第\s*\d+\s*页|这一页|配色|版式|讲稿/.test(ask)) { score += 3; why.push("做 PPT"); }
  if ((opt.tools || []).some((x) => (x.function || x).name === "team_work") && /team|对比|整理|汇总/.test(ask)) { score += 1; }
  if (EASY.test(ask) && ask.length < 80) score -= 3;
  const need = big ? 5 : 3;
  return score >= need ? { where: "cloud", why: why.join("、") || "问题比较难" } : { where: "local", why: big ? "日常问题，本机（8B）就能答好" : "日常问题，本机就能答" };
}

function wrap(local, cloud, env = {}) {
  const w = Object.create(local);
  // 云端优先（cloud.cloudFirst）、又没选纯离线模式：本机对话大模型一律不开（显卡留给看图引擎 2B）
  const localBan = () => !!cloud.cloudFirst && !(cloud.offline && cloud.offline());
  const fail = (m) => { const p = Promise.reject(Object.assign(new Error(m), { code: "NOBRAIN" })); p.catch(() => {}); p.abort = () => {}; return p; };
  w.start = async (opt) => {
    if (opt && opt.eyes && env.eyes) return env.eyes.warm();
    if (cloud.active() && !(opt && opt.eyes)) return cloud.start();
    if (localBan()) return cloud.active() ? cloud.start() : { status: "nobrain", msg: NOBRAIN };
    return local.start(opt);
  };
  const viaLocal = (messages, opt, eyes) => {
    let inner = null, stopped = false;
    const { model: _m, ...rest } = opt;
    const p = (async () => {
      await local.start(eyes ? { eyes: true } : undefined);
      if (stopped) return { content: "", tool_calls: [] };
      inner = local.chat(messages, rest);
      return inner;
    })();
    p.abort = () => { stopped = true; if (inner && inner.abort) inner.abort(); };
    return p;
  };
  let lastTold = "";
  const tell = (r, lastUser) => { const k = r.where + "|" + (lastUser ? JSON.stringify(lastUser.content).slice(0, 200) : ""); if (k === lastTold) return; lastTold = k; if (env.onRoute) try { env.onRoute(r); } catch (e) {} };
  // 本机有单独的看图引擎（env.eyes，电脑版 grid/app/eyes.js）：
  //   · 要原样看图的（opt.mode = eyes：还原 PPT、认公仔特征…）→ 直接交给它
  //   · 对话里带图的 →「先看后想」：env.describe 把图换成看到的文字（返回 null 就是不换，原样走），再按没有图的一句话走（云端 / 本机都行）
  const later = (fn) => { let inner = null, stopped = false; const p = (async () => { const r = await fn((q) => { inner = q; return q; }, () => stopped); return r; })(); p.abort = () => { stopped = true; if (inner && inner.abort) inner.abort(); }; return p; };
  w.chat = (messages, opt = {}) => {
    if (env.eyes && opt.mode === "eyes") return later(async (hold) => hold(env.eyes.chat(messages, opt)));
    if (env.describe && opt.mode !== "eyes" && messages.some(hasImg)) {
      return later(async (hold, stopped) => {
        const ms = await env.describe(messages, opt);
        if (stopped()) return { content: "", tool_calls: [] };
        if (!ms) return hold(raw(messages, opt));
        return hold(w.chat(ms, opt));
      });
    }
    return raw(messages, opt);
  };
  const raw = (messages, opt = {}) => {
    if (opt.model === "local") { if (!localBan()) return viaLocal(messages, opt, false); const { model: _m, ...rest } = opt; opt = rest; }   // 不是纯离线：指定本机的那句也交给云端
    if (!cloud.active() && !opt.model) return localBan() ? fail(NOBRAIN) : local.chat(messages, opt);
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    if (!hasImg(lastUser) && !opt.model && cloud.hybrid && cloud.hybrid()) {
      const r = route(messages, opt, env); tell(r, lastUser);
      return r.where === "local" ? viaLocal(messages, opt, false) : cloud.chat(messages, opt);
    }
    if (hasImg(lastUser) && cloud.hybrid && cloud.hybrid()) tell({ where: "local", why: "带了图片，本机看图" }, lastUser);
    if (!hasImg(lastUser)) return cloud.chat(messages, opt);
    if (localBan()) return fail("这一句带了图片：云端大脑只认字，这台电脑又没有看图引擎（不是纯离线模式不开本机对话大模型）——装上「看图引擎」，或者在「插件 → 模型」里接一个云端看图模型");
    // 这一句带图：本机模型（带视觉组件）来看；它的回答没有思考内容，下一句云端会先不开思考（见 thinkFor）
    return viaLocal(messages, opt, true);
  };
  // 看图（本地+云端混合）：定位靠本机 CV（在 pc.js 里），"认"这一步按电脑性能智能调——
  //   强显卡全本机、没显卡云端为主、离线纯本机；前面的不成再换后面的。
  const VPLAN = require("./visionplan");
  let lastVisionPlan = null, lastRouteSay = "", warmingBg = null;
  w.visionPlan = () => lastVisionPlan;
  const lookCloud = async (imgs, prompt) => { if (!(cloud.eyesList && cloud.eyesList().length)) throw Object.assign(new Error("云端没接好"), { code: "NOEYES" }); return cloud.look(imgs, prompt); };
  const lookLocal = async (imgs, prompt, opt) => {
    if (env.eyes) return env.eyes.look(imgs, prompt, opt || {});   // 本机看图引擎（grid/app/eyes.js）：没下载会自动下（带进度）
    if (localBan()) throw new Error("这台电脑还没有看图引擎：在「设置 → 准备组件 → 看图引擎」里装上（不是纯离线模式不开本机对话大模型来看图）");
    // 没有独立看图引擎（老版本客户端）：让对话大模型自己带上视觉组件看
    const r = await viaLocal([{ role: "user", content: [...imgs.map((u) => ({ type: "image_url", image_url: { url: u } })), { type: "text", text: prompt }] }], { temperature: 0.1, maxTokens: 900 }, true)
      .catch((e) => { throw new Error("这台电脑还看不了图：更新到带看图引擎的新版客户端，或在「设置 → 准备组件 → 看图引擎」里开通，或接一个云端看图模型的 Key"); });
    return r.content || "";
  };
  w.look = async (imgs, prompt) => {
    const hasCloud = !!(cloud.eyesList && cloud.eyesList().length);
    const hasLocal = true;   // 本机的对话大模型始终在（没独立引擎时它带视觉组件顶上），所以本机这条路永远可试
    let tierKey = null; try { tierKey = env.eyes && env.eyes.pick ? env.eyes.pick().key : null; } catch (e) {}
    // 本机看图模型下好没有：没下好就别"本机为主"让老师干等下载/加载
    let localReady = true; try { if (env.eyes && env.eyes.ready) localReady = !!env.eyes.ready(); } catch (e) {}
    const p = VPLAN.plan({ tierKey, hasLocal, hasCloud, localReady, online: env.online ? env.online() : true, forced: (cloud.info && cloud.info().eyes) || "", dedicated: !!(env.eyes && env.eyes.dedicated) });
    lastVisionPlan = p;
    // 本机没准备好、这次先用云端：本机在后台准备（下载 + 开起来），下次就能本机看了
    if (!localReady && p.order[0] === "cloud" && env.eyes && env.eyes.warm && !warmingBg) {
      warmingBg = Promise.resolve().then(() => env.eyes.warm()).catch((e) => { if (env.onRoute) try { env.onRoute({ where: "cloud", why: "本机看图模型没准备成：" + e.message + "（先继续用云端）" }); } catch (x) {} }).finally(() => { warmingBg = null; });
    }
    // 同样的调度说明只说一次，不每看一次图就刷一条
    const say = VPLAN.phrase(p);
    if (env.onRoute && say !== lastRouteSay) { lastRouteSay = say; try { env.onRoute({ where: p.order[0] || "none", why: say, ratio: p.ratio }); } catch (x) {} }
    if (!p.order.length) throw new Error("这台电脑还看不了图：更新到带看图引擎的新版客户端，或在「设置 → 准备组件 → 看图引擎」里开通，或接一个云端看图模型的 Key");
    let last;
    for (let i = 0; i < p.order.length; i++) {
      const who = p.order[i];
      try { return who === "cloud" ? await lookCloud(imgs, prompt) : await lookLocal(imgs, prompt); }
      catch (e) { last = e; if (env.onRoute && i + 1 < p.order.length) try { env.onRoute({ where: p.order[i + 1], why: (who === "cloud" ? "云端看图没成功，换本机：" : "本机看图没成功，换云端：") + e.message }); } catch (x) {} }
    }
    throw last || new Error("看图没成功");
  };
  // 只走本机看图：操作电脑的决策大脑用（截图不出这台电脑，也不让云端模型决定点哪）。w.look 会按调度走云端，这里不走
  w.lookLocal = (imgs, prompt, opt) => lookLocal(imgs, prompt, opt);
  w.eyesReady = () => { try { return env.eyes && env.eyes.ready ? !!env.eyes.ready() : true; } catch (e) { return true; } };
  w.eyesWarm = () => (env.eyes && env.eyes.warm ? env.eyes.warm() : Promise.resolve(null));
  w.cloud = cloud;
  w.isCloud = () => cloud.active();
  return w;
}

module.exports = { create, wrap, route, LOCAL_NAME, OFFLINE_NAME, NOBRAIN, PROVIDERS, peak, cost, dayOf };
