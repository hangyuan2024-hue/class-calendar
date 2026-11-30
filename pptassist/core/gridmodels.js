// 捞捞自己训练的模型（捞捞算力每天训练、评测通过才发布）：老师端自动更新，老师感觉不到。
//   · 每隔几个小时看一眼发布清单（/pub/models/manifest.json）
//   · 有新版就后台下载到 userData/grid-models/<名字>/<版本>/，核对大小和 sha256
//   · 不在用的时候才换：下一次生成形象时（use()）才换成新版，正在生成的不受影响
//   · 新版加载出问题可以退回上一版（留着上一版）；更早的删掉省硬盘
//   · 清单里没有了（管理员撤回）→ 退回清单里那一版
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const SOURCES = [
  "http://43.129.244.29:8787/pub/models/manifest.json",
];

function create(o) {
  const dir = o.dir;
  fs.mkdirSync(dir, { recursive: true });
  const STATE = path.join(dir, "state.json");
  let st = { current: {}, pending: {}, checked: 0, extra: [], listed: {} };
  try { st = { ...st, ...JSON.parse(fs.readFileSync(STATE, "utf8")) }; } catch (e) {}
  const save = () => fs.writeFileSync(STATE, JSON.stringify(st, null, 1));
  const want = o.want || ["qversion-lora"];
  st.extra = Array.isArray(st.extra) ? st.extra : []; st.listed = st.listed || {};
  const doFetch = o.fetch || fetch;
  let busy = false, timer = null;
  const log = (m) => { try { o.onEvent && o.onEvent(m); } catch (e) {} };

  async function manifest() {
    let out = null;
    for (const u of o.sources || SOURCES) {
      try { const r = await doFetch(u + "?t=" + Date.now(), { signal: AbortSignal.timeout(15000) }); if (r.ok) { const m = await r.json(); if (m && m.models) { out = m; out.publicOk = true; break; } } } catch (e) {}
    }
    // 不公开的模型（老师自己的声音）：凭声音码拿
    for (const code of (o.codes ? o.codes() : []).filter(Boolean)) {
      for (const u of o.sources || SOURCES) {
        try {
          const r = await doFetch(privateUrl(u, code) + "?t=" + Date.now(), { signal: AbortSignal.timeout(15000) });
          if (r.ok) { const m = await r.json(); if (m && m.models) { out = out || { models: {} }; Object.assign(out.models, m.models); privateNames = Object.keys(m.models); break; } }
        } catch (e) {}
      }
    }
    return out;
  }
  let privateNames = [];
  // 声音码对不对（老师在「我的声音」里填的时候先查一下）：对的话返回模型名
  async function tryCode(code) {
    for (const u of o.sources || SOURCES) {
      try { const r = await doFetch(privateUrl(u, code) + "?t=" + Date.now(), { signal: AbortSignal.timeout(15000) }); if (r.status === 404) return null; if (r.ok) { const m = await r.json(); return Object.keys(m.models || {})[0] || ""; } } catch (e) {}
    }
    throw new Error("连不上捞捞算力的服务器，等会儿再试");
  }
  async function download(url, file, size, onProg) {
    const r = await doFetch(url, { signal: AbortSignal.timeout(6 * 3600e3) });
    if (!r.ok || !r.body) throw new Error("下载失败 " + r.status);
    const tmp = file + ".part", ws = fs.createWriteStream(tmp);
    const h = crypto.createHash("sha256");
    let got = 0;
    for await (const c of r.body) { h.update(c); got += c.length; if (!ws.write(c)) await new Promise((ok) => ws.once("drain", ok)); onProg && onProg(got, size); }
    await new Promise((ok, bad) => ws.end((e) => (e ? bad(e) : ok())));
    fs.renameSync(tmp, file);
    return { size: got, sha256: h.digest("hex") };
  }

  async function check() {
    if (busy) return status();
    busy = true;
    try {
      const m = await manifest();
      st.checked = Date.now();
      if (!m) { save(); return status(); }
      // 公开的演说人（捞捞 + speaker-*）：记下清单里有哪些、叫什么，界面上列出来让人选；选了哪个才下哪个
      st.names = Object.keys(m.models).filter((n) => !(m.models[n] && m.models[n].private));
      st.listed = {};
      for (const [n, v] of Object.entries(m.models)) if (isSpeaker(n) && !v.private) st.listed[n] = { version: v.version, label: (v.metrics && v.metrics.label) || LABELS[n] || n.replace(/^speaker-/, "") };
      const all = [...want, ...st.extra.filter((n) => !want.includes(n))];
      for (const name of [...all, ...privateNames.filter((n) => !all.includes(n))]) {
        const rel = m.models[name];
        const cur = st.current[name];
        // 3D 形象（演说人-avatar）整个从清单里撤掉了（管理员在控制中心撤回了，比如训练失败的那个）：这台电脑上也不用了、删掉
        //   只在公开清单确实拿到了的时候这么做（网不好拿不到清单不算撤回）
        if (!rel && m.publicOk && /-avatar$/.test(name) && (cur || st.pending[name])) {
          delete st.current[name]; delete st.pending[name]; if (st.prev) delete st.prev[name];
          const d = path.join(dir, name.replace(/[^\w.\-]/g, (ch) => "_" + ch.charCodeAt(0).toString(16)));
          try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) {}
          log({ name, stage: "removed" });
          continue;
        }
        if (!rel) continue;
        // 管理员撤回了：清单里的版本比现在用的旧，也要换回去
        if (cur && cur.version === rel.version) { delete st.pending[name]; continue; }
        if (st.bad && st.bad[name] === rel.version) continue;   // 这一版在这台电脑上用不了（退回过）
        if (st.pending[name] && st.pending[name].version === rel.version) continue;
        const vd = path.join(dir, name.replace(/[^\w.\-]/g, (ch) => "_" + ch.charCodeAt(0).toString(16)), String(rel.version));
        fs.mkdirSync(vd, { recursive: true });
        const files = {};
        try {   // 一个模型下不好，不耽误别的
        // 只有训练才用的文件（peft 参数包、底座永久层的 train 包）老师端不下：省流量、省硬盘
        for (const f of rel.files.filter((x) => !(o.skipFiles || ["peft", "train"]).includes(x.name))) {
          const p = path.join(vd, f.name + path.extname(new URL(f.url).pathname || ""));
          let ok = false;
          try { ok = fs.statSync(p).size === f.size; } catch (e) {}
          if (!ok) {
            log({ name, version: rel.version, stage: "download", file: f.name });
            const r = await download(f.url, p, f.size, (a, b) => log({ name, version: rel.version, stage: "progress", p: b ? a / b : 0 }));
            if ((f.size && r.size !== f.size) || (f.sha256 && r.sha256 !== f.sha256)) { fs.rmSync(p, { force: true }); throw new Error(`${name} 第 ${rel.version} 版下载不完整，下次再下`); }
          }
          files[f.name] = p;
        }
        } catch (e) { log({ name, stage: "error", error: e.message }); continue; }
        st.pending[name] = { version: rel.version, files, metrics: rel.metrics || {}, at: Date.now() };
        log({ name, version: rel.version, stage: "ready" });
      }
      save();
      return status();
    } catch (e) { log({ stage: "error", error: e.message }); return status(); }
    finally { busy = false; }
  }
  // 要用的时候才换：返回现在该用的那一版 { version, files: { 名字: 本机路径 } }，没有就是 null
  function use(name) {
    const p = st.pending[name];
    if (p) {
      const prev = st.current[name];
      st.current[name] = p; delete st.pending[name];
      st.prev = st.prev || {}; if (prev) st.prev[name] = prev;
      save();
      cleanup(name);
      log({ name, version: p.version, stage: "switched" });
    }
    const c = st.current[name];
    return c && Object.values(c.files).every((f) => fs.existsSync(f)) ? c : null;
  }
  // 新版用起来出问题：退回上一版
  function rollback(name) {
    const prev = st.prev && st.prev[name];
    if (!prev) return false;
    // 记住坏的是哪一版：下次看清单时不再把它下回来（不然会 换上 → 出问题 → 退回 → 又换上 来回折腾），等更新的一版
    st.bad = st.bad || {}; if (st.current[name]) st.bad[name] = st.current[name].version;
    st.current[name] = prev; delete st.prev[name]; delete st.pending[name]; save();
    log({ name, version: prev.version, stage: "rollback" });
    return true;
  }
  // 只留现在的、上一版、等着换的
  function cleanup(name) {
    const keep = new Set([st.current[name], st.prev && st.prev[name], st.pending[name]].filter(Boolean).map((x) => String(x.version)));
    const d = path.join(dir, name.replace(/[^\w.\-]/g, (ch) => "_" + ch.charCodeAt(0).toString(16)));
    for (const v of fs.existsSync(d) ? fs.readdirSync(d) : []) if (!keep.has(v)) fs.rmSync(path.join(d, v), { recursive: true, force: true });
  }
  // 多下一个模型（选了别的演说人）：记住，以后每次看清单都管它的更新
  function add(name) {
    name = String(name || "");
    if (!name || want.includes(name) || st.extra.includes(name)) return false;
    st.extra.push(name); save();
    check().catch(() => {});
    return true;
  }
  // 能选的演说人：清单里公开的 + 本机已经有的（断网时也能列出来）
  function speakers() {
    const out = {};
    for (const [k, v] of Object.entries(st.listed || {})) out[k] = { key: k, label: v.label, version: v.version };
    for (const k of Object.keys({ ...st.current, ...st.pending })) if (isSpeaker(k) && !out[k]) out[k] = { key: k, label: (st.current[k] && st.current[k].metrics && st.current[k].metrics.label) || LABELS[k] || k.replace(/^speaker-/, ""), version: (st.current[k] || st.pending[k]).version };
    if (!out["laolao-voice"]) out["laolao-voice"] = { key: "laolao-voice", label: LABELS["laolao-voice"], version: null };
    return Object.values(out).map((x) => ({ ...x, lite: !!(st.names || []).includes(x.key + "-lite") || !!st.current[x.key + "-lite"], ready: !!(st.current[x.key] || st.pending[x.key] || st.current[x.key + "-lite"] || st.pending[x.key + "-lite"]) })).sort((a, b) => (a.key === "laolao-voice" ? -1 : b.key === "laolao-voice" ? 1 : a.label.localeCompare(b.label, "zh")));
  }
  function status() { return { current: Object.fromEntries(Object.entries(st.current).map(([k, v]) => [k, { version: v.version, metrics: v.metrics }])), pending: Object.fromEntries(Object.entries(st.pending).map(([k, v]) => [k, v.version])), checked: st.checked }; }
  function start() {
    if (timer) return;
    const t0 = setTimeout(() => check().catch(() => {}), o.firstDelayMs != null ? o.firstDelayMs : 90e3);
    timer = setInterval(() => check().catch(() => {}), o.everyMs || 3 * 3600e3);
    t0.unref && t0.unref(); timer.unref && timer.unref();   // 不拖住程序退出
  }
  function stop() { clearInterval(timer); timer = null; }
  // 发布清单里有没有这个模型（最近一次看到的）；清单的地址（老师端拿它推出调度中心念句子的地址）
  const has = (name) => (st.names || []).includes(name);
  const sources = () => (o.sources || SOURCES).slice();
  return { check, use, rollback, status, start, stop, tryCode, add, speakers, has, sources, privateNames: () => privateNames.slice() };
}
// 演说人：捞捞（laolao-voice）和公开发布的 speaker-*（比如 speaker-zhao：赵老师）
const isSpeaker = (n) => n === "laolao-voice" || (/^speaker-[\w\-]+$/.test(n) && !/-(lite|avatar)$/.test(n));   // 「-lite」是某位演说人的轻量版、「-avatar」是 TA 的 3D 形象，不是另一个人
const LABELS = { "laolao-voice": "捞捞" };
// 公开清单的地址 → 凭码的清单地址（同一台服务器）
const privateUrl = (u, code) => u.replace(/\/pub\/models\/manifest\.json$/, "") + "/pub/private/" + encodeURIComponent(code) + "/manifest.json";

module.exports = { create, SOURCES, privateUrl, isSpeaker, LABELS };
