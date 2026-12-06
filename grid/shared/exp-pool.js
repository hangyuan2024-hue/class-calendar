// 经验共享 · 合并（调度中心用，测试也用）
//   每台电脑交上来的是它对每个软件的「结构经验」快照（pptassist/core/exp.js 的 share()）。调度中心按台存最新一份，合并成大家共用的经验池：
//   · 收的时候再查一遍内容：只收有角色、或者像界面上固定的字的东西；数字、长句子这类屏幕内容去掉；字段白名单、数值夹紧、条数封顶
//     （不信任客户端：就算哪台电脑改了代码乱交，这里也只留得下结构）
//   · 一台电脑在一条经验上最多算 10 次成功、10 次失败——一台电脑刷不上去
//   · 至少两台电脑都做成过才发给别人（一台说了不算）；老师在经验地图上说「不对」的直接压下，说「对」的一台也算数
//   · 位置：各台报的位置取中位数，离中位数太远的那台这一条不算（多半是它那边窗口布局不一样，或者乱报）
//   · 界面：各台的地标集合按相像程度归到一起，留「一半以上的电脑都看到」的地标；路线按归好的界面合并
//   · 图标（潜在语言）：按形状码的短编号合并；只收形状码（长度、字符都对得上才收）、0～1 的轮廓路径、意思编号的对错次数——没有提示里的字、没有软件起的名字；
//     两台以上都验证过同一个意思才发；老师说「不对」的压下
//   · 规矩：每条规矩验证了几次、对了几次，各台加起来（一台最多算 LCAP 次）
"use strict";

const KINDS = new Set(["text", "button", "tab", "menu", "icon", "input", "link", "check", "radio", "combo", "slider", "item"]);
const ROLES = new Set(["search", "play", "pause", "next", "prev", "playall", "send", "attach", "emoji", "new", "save", "open", "close", "settings", "back", "ok", "cancel", "login", "home", "mine", "like", "download", "recent", "nowplaying"]);
const UI_NAME = /^[一-龥A-Za-z ]{1,6}$/;
const CAP = 10;
const int = (v, a = 0, b = 1000) => Math.max(a, Math.min(b, Math.round(+v || 0)));
// 结构（哪块能滚、能打字）凭什么知道的、声音听到以后屏幕上出了什么：只认这几种
const ST_HOW = ["seen", "wheel", "caret", "cursor", "teacher", "uia", "use"], SND_OUT = ["badge", "list", "overlay", "title", "none"];
// 两个声音指纹像不像（和 pptassist/core/ear.js 的一样：开头对齐前后错两帧，同一个键差一个半音也算）
function fpSim(a, b) {
  if (!a || !b || !a.length || !b.length) return 0;
  const na = a.filter(Boolean).length, nb = b.filter(Boolean).length; let best = 0;
  for (let s = -2; s <= 2; s++) { let hit = 0; for (let i = 0; i < a.length; i++) { const j = i + s; if (j < 0 || j >= b.length || !a[i] || !b[j]) continue; if (Math.abs(a[i] - b[j]) <= 1) hit++; } best = Math.max(best, hit / ((na + nb) / 2)); }
  return best;
}
const f01 = (v) => Math.round(Math.max(0, Math.min(1, +v || 0)) * 1000) / 1000;
const str = (v, n) => (typeof v === "string" ? v.slice(0, n) : "");
const okKey = (k) => typeof k === "string" && k.length <= 40 && !/[\u0000-\u001f]/.test(k);
const CLS_KEY = /^[a-z]{1,8}\|(gray|color|-)\|[0-7]\|[tmb]$/, RES = ["none", "local", "away", "page", "overlay", "closed"];
// 潜在语言：图标的短编号（8×8 剪影的 16 位十六进制 + 连通块数 + 洞数）、意思编号、规矩编号、轮廓路径（只有 M / L / Z 和数字）
const ICO_KEY = /^[0-9a-f]{16}\d{1,4}$/, MEANS = /^[a-z][a-z0-9-]{1,23}$/, LANG_KEY = /^(icon|cue|ad|layout):[\w-]{1,24}$/, PATH = /^[MLZ0-9. -]{0,1600}$/, LCAP = 100;
const B64 = (v, n) => typeof v === "string" && v.length === n && /^[A-Za-z0-9+/]+=*$/.test(v);
// 形状码（pptassist/core/sight-shape.js 的 pack）：四段定长 base64 + 三个小数字；多一个字段、长度不对都不收
function cleanCode(c) {
  if (!c || typeof c !== "object" || Array.isArray(c)) return null;
  if (!B64(c.g, 344) || !B64(c.s, 344) || !B64(c.o, 48) || !B64(c.e, 172)) return null;
  const k = +c.k, h = +c.h, ar = +c.ar;
  if (!Number.isInteger(k) || k < 1 || k > 40 || !Number.isInteger(h) || h < 0 || h > 40 || !(ar > 0.02 && ar < 50)) return null;
  return { g: c.g, s: c.s, o: c.o, e: c.e, k, h, ar: Math.round(ar * 100) / 100 };
}

// 图标长相签名：只能是数字、数字数组（不能夹带别的）
function cleanSig(s) {
  if (!s || typeof s !== "object" || Array.isArray(s)) return null;
  const out = {}; let n = 0;
  for (const [k, v] of Object.entries(s)) {
    if (++n > 16 || !/^\w{1,12}$/.test(k)) return null;
    if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
    else if (Array.isArray(v) && v.length <= 64 && v.every((x) => typeof x === "number" && Number.isFinite(x))) out[k] = v.slice();
    else return null;
  }
  return JSON.stringify(out).length <= 600 ? out : null;
}

// 一份快照洗干净（不合格的整份不要）
function clean(snap) {
  if (!snap || typeof snap !== "object") return null;
  const app = str(snap.app, 60).trim();
  if (!app || !/^[\w一-龥. -]+$/.test(app)) return null;
  const els = {};
  for (const [k, e] of Object.entries(snap.els || {}).slice(0, 400)) {
    if (!okKey(k) || !e || typeof e !== "object" || !e.rel) continue;
    const role = ROLES.has(e.role) ? e.role : "";
    const name = UI_NAME.test(e.name || "") ? e.name : "";
    if (!role && !name) continue;   // 既没角色、又不像界面上固定的字：多半是屏幕内容，不收
    const kind = KINDS.has(e.kind) ? e.kind : "";
    if (!role && kind === "text" && !/^[一-龥A-Za-z ]{1,4}$/.test(name)) continue;
    const sig = cleanSig(e.sig);
    els[k] = { key: k, name, kind, role, rel: { x: f01(e.rel.x), y: f01(e.rel.y), w: f01(e.rel.w), h: f01(e.rel.h) }, ev: { ok: int(e.ev && e.ev.ok), fail: int(e.ev && e.ev.fail) }, dbl: { ok: int(e.dbl && e.dbl.ok), fail: int(e.dbl && e.dbl.fail) }, ...(sig ? { sig } : {}) };
  }
  const scr = {};
  for (const [id, s] of Object.entries(snap.scr || {}).slice(0, 100)) {
    if (!okKey(id) || !s || !Array.isArray(s.anchors)) continue;
    const anchors = s.anchors.filter((a) => okKey(a) && els[a]).slice(0, 40);
    if (anchors.length >= 2) scr[id] = { id, anchors, n: int(s.n) };
  }
  const edges = {};
  for (const [k, e] of Object.entries(snap.edges || {}).slice(0, 400)) {
    if (!e || !scr[e.from] || !els[e.key]) continue;
    const to = {}; for (const [t, n] of Object.entries(e.to || {})) if (scr[t]) to[t] = int(n);
    if (Object.keys(to).length) edges[k] = { from: e.from, key: e.key, to, n: int(e.n), ms: int(e.ms, 0, 60000) };
  }
  const dbl = {};
  for (const [k, q] of Object.entries((snap.quirks && snap.quirks.dbl) || {}).slice(0, 40)) if (/^\w{1,12}@[\d?]$/.test(k) && q) dbl[k] = { ok: int(q.ok), fail: int(q.fail), single: int(q.single) };
  // 长得像的一类点了会怎样（预测下一屏用）：键只能是「种类|颜色|第几列|哪一带」；结果只认那六种；弹框里的字只留像界面固定字的短字
  const cls = {};
  for (const [k, c] of Object.entries(snap.cls || {}).slice(0, 80)) {
    if (!c || typeof c !== "object" || !CLS_KEY.test(k) || !KINDS.has(k.split("|")[0])) continue;
    const res = {}; for (const r of RES) if (c.res && c.res[r]) res[r] = int(c.res[r]);
    if (!Object.keys(res).length) continue;
    cls[k] = { res, ov: int(c.ov), detour: Math.min(int(c.detour), int(c.ov)), ...(typeof c.say === "string" && /^[一-龥A-Za-z ]{2,8}$/.test(c.say) ? { say: c.say } : {}) };
  }
  // 结构：键只能是「scroll@列,行」「type@列,行」；位置 0～1；凭什么知道的只认那几种、次数封顶；不带任何字
  const st = {};
  for (const [k, r] of Object.entries(snap.st || {}).slice(0, 40)) {
    if (!r || typeof r !== "object" || !/^(scroll|type)@\d,\d$/.test(k) || r.role !== k.split("@")[0] || !r.rel) continue;
    const rel = { x: f01(r.rel.x), y: f01(r.rel.y), w: f01(r.rel.w), h: f01(r.rel.h) }; if (!(rel.w > 0.02 && rel.h > 0.02)) continue;
    const how = {}; for (const h of ST_HOW) if (r.how && r.how[h]) how[h] = int(r.how[h]);
    if (!Object.keys(how).length) continue;
    st[k] = { role: r.role, rel, how, ok: int(r.ok), fail: int(r.fail), ...(r.step > 0 ? { step: int(r.step, 1, 2000) } : {}), ...(/^(down|up|both)$/.test(r.more) ? { more: r.more } : {}) };
  }
  // 声音：指纹（每一帧最响的是钢琴上第几个键，最多 40 帧）+ 听到以后屏幕上出了什么的次数；不带声音本身
  const snd = {};
  for (const [k, x] of Object.entries(snap.snd || {}).slice(0, 20)) {
    if (!x || !Array.isArray(x.fp) || x.fp.length > 40 || x.fp.some((v) => !Number.isInteger(v) || v < 0 || v > 127) || x.fp.filter(Boolean).length < 3) continue;
    const out = {}; for (const r of SND_OUT) if (x.out && x.out[r]) out[r] = int(x.out[r]);
    if (!Object.keys(out).length) continue;
    snd[String(k).replace(/[^\w]/g, "").slice(0, 16) || "s"] = { fp: x.fp.slice(), kind: x.kind === "chime" ? "chime" : "other", out };
  }
  // 图标：形状码 + 轮廓 + 每个意思（手册里的编号）验证对 / 错几次
  const ico = {};
  for (const [k, I] of Object.entries(snap.ico || {}).slice(0, 300)) {
    if (!ICO_KEY.test(k) || !I || typeof I !== "object") continue;
    const code = cleanCode(I.code); if (!code) continue;
    const ev = {}; for (const [m, e] of Object.entries(I.ev || {}).slice(0, 8)) if (MEANS.test(m) && e && typeof e === "object" && (int(e.ok) || int(e.fail))) ev[m] = { ok: int(e.ok, 0, CAP), fail: int(e.fail, 0, CAP) };
    if (!Object.keys(ev).length) continue;
    ico[k] = { code, path: typeof I.path === "string" && PATH.test(I.path) ? I.path : "", ev };
  }
  // 规矩：对 / 错的次数
  const lang = {};
  for (const [k, L] of Object.entries(snap.lang || {}).slice(0, 200)) if (LANG_KEY.test(k) && L && typeof L === "object" && (int(L.ok) || int(L.fail))) lang[k] = { ok: int(L.ok, 0, 999), fail: int(L.fail, 0, 999) };
  return { app, cat: /^(music|chat|office|browser|files|other)$/.test(snap.cat) ? snap.cat : "other", v: 1, els, scr, edges, quirks: { dbl }, cls, st, snd, ico, lang };
}

const median = (a) => { const s = [...a].sort((p, q) => p - q), m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : 0; };
const center = (r) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
const jacc = (a, b) => { if (!a.size || !b.size) return 0; let i = 0; for (const x of a) if (b.has(x)) i++; return i / (a.size + b.size - i); };
function vote(list, field) { const m = new Map(); for (const c of list) if (c[field]) m.set(c[field], (m.get(c[field]) || 0) + (c.ok || 1)); return [...m.entries()].sort((p, q) => q[1] - p[1])[0]?.[0] || ""; }

// 合并：rows = [{ device, snap }]（每台一份最新的，已经洗过）；verdicts = [{ key, ok }]（老师的判断，后来的算数）
function merge(rows, verdicts = [], o = {}) {
  const minDev = o.minDevices || 2;
  const snaps = rows.filter((r) => r && r.snap);
  if (!snaps.length) return null;
  const app = snaps[0].snap.app;
  const verdict = new Map(); for (const v of verdicts || []) if (v && v.key) verdict.set(v.key, !!v.ok);
  // ---- 东西 ----
  const byKey = new Map();
  for (const { device, snap } of snaps) for (const e of Object.values(snap.els)) {
    if (!byKey.has(e.key)) byKey.set(e.key, []);
    byKey.get(e.key).push({ device, ok: Math.min(CAP, e.ev.ok), fail: Math.min(CAP, e.ev.fail), dblOk: Math.min(CAP, e.dbl.ok), dblFail: Math.min(CAP, e.dbl.fail), rel: e.rel, name: e.name, role: e.role, kind: e.kind, sig: e.sig });
  }
  const els = {}, dropped = [];
  for (const [key, cs] of byKey) {
    // 没发出去的也记下长什么样、为什么（管理员在经验地图里能看到，要发就点「对」）
    const look = () => { const r = cs[0].rel || { x: 0, y: 0, w: 0, h: 0 }; return { name: vote(cs, "name"), role: vote(cs, "role"), kind: vote(cs, "kind"), rel: { x: f01(r.x), y: f01(r.y), w: f01(r.w), h: f01(r.h) }, ev: { ok: cs.reduce((s2, c) => s2 + c.ok, 0), fail: cs.reduce((s2, c) => s2 + c.fail, 0) } }; };
    if (verdict.get(key) === false) { dropped.push({ key, why: "老师说不对", ...(o.withDropped ? look() : {}) }); continue; }
    const good = cs.filter((c) => c.ok > 0);
    const mx = median(good.map((c) => center(c.rel).x)), my = median(good.map((c) => center(c.rel).y));
    const keep = cs.filter((c) => !good.length || Math.hypot(center(c.rel).x - mx, center(c.rel).y - my) <= 0.12);
    const out = cs.length - keep.length;
    const devices = new Set(keep.filter((c) => c.ok > 0).map((c) => c.device)).size;
    if (devices < minDev && verdict.get(key) !== true) { dropped.push({ key, why: devices ? `只有 ${devices} 台电脑做成过` : "没有电脑做成过", out, devices, ...(o.withDropped ? look() : {}) }); continue; }
    const w = keep.reduce((s, c) => s + Math.max(1, c.ok), 0);
    const rel = keep.reduce((r, c) => ({ x: r.x + c.rel.x * Math.max(1, c.ok) / w, y: r.y + c.rel.y * Math.max(1, c.ok) / w, w: r.w + c.rel.w * Math.max(1, c.ok) / w, h: r.h + c.rel.h * Math.max(1, c.ok) / w }), { x: 0, y: 0, w: 0, h: 0 });
    const sigFrom = keep.filter((c) => c.sig).sort((p, q) => q.ok - p.ok)[0];
    els[key] = { key, name: vote(keep, "name"), role: vote(keep, "role"), kind: vote(keep, "kind"), rel: { x: f01(rel.x), y: f01(rel.y), w: f01(rel.w), h: f01(rel.h) },
      ev: { ok: keep.reduce((s, c) => s + c.ok, 0), fail: keep.reduce((s, c) => s + c.fail, 0) }, dbl: { ok: keep.reduce((s, c) => s + c.dblOk, 0), fail: keep.reduce((s, c) => s + c.dblFail, 0) },
      devices, ...(out ? { outliers: out } : {}), ...(verdict.has(key) ? { verdict: verdict.get(key) } : {}), ...(sigFrom ? { sig: sigFrom.sig } : {}) };
  }
  // ---- 界面：各台的地标集合归到一起 ----
  const pools = [], mapOf = new Map();   // mapOf: device + 原 id → 合并后的 id
  for (const { device, snap } of snaps) for (const s of Object.values(snap.scr)) {
    const set = new Set(s.anchors);
    let best = null, bj = 0;
    for (const p of pools) { const j = jacc(set, p.union); if (j > bj) { bj = j; best = p; } }
    if (!best || bj < 0.5) { best = { id: "p" + (pools.length + 1), members: [], union: new Set() }; pools.push(best); }
    best.members.push({ device, anchors: s.anchors, n: s.n }); for (const a of s.anchors) best.union.add(a);
    mapOf.set(device + "|" + s.id, best.id);
  }
  const scr = {};
  for (const p of pools) {
    const devices = new Set(p.members.map((m) => m.device)).size;
    if (devices < minDev) continue;
    const cnt = new Map(); for (const m of p.members) for (const a of new Set(m.anchors)) cnt.set(a, (cnt.get(a) || 0) + 1);
    const anchors = [...cnt.entries()].filter(([a, n]) => n * 2 >= p.members.length && els[a]).map(([a]) => a).slice(0, 40);
    if (anchors.length >= 2) scr[p.id] = { id: p.id, anchors, n: p.members.reduce((s, m) => s + m.n, 0), devices };
  }
  // ---- 路线 ----
  const ed = new Map();
  for (const { device, snap } of snaps) for (const e of Object.values(snap.edges)) {
    const from = mapOf.get(device + "|" + e.from); if (!scr[from] || !els[e.key]) continue;
    const k = from + ">" + e.key, x = ed.get(k) || { from, key: e.key, to: {}, n: 0, ms: [], devs: new Set() };
    for (const [t, n] of Object.entries(e.to)) { const to = mapOf.get(device + "|" + t); if (scr[to]) x.to[to] = (x.to[to] || 0) + Math.min(CAP, n); }
    x.n += Math.min(CAP, e.n); if (e.ms) x.ms.push(e.ms); x.devs.add(device); ed.set(k, x);
  }
  const edges = {};
  for (const [k, x] of ed) if (x.devs.size >= minDev && Object.keys(x.to).length) edges[k] = { from: x.from, key: x.key, to: x.to, n: x.n, ms: Math.round(median(x.ms)), devices: x.devs.size };
  // ---- 脾气 ----
  const dq = new Map();
  for (const { device, snap } of snaps) for (const [k, q] of Object.entries(snap.quirks.dbl)) { const x = dq.get(k) || { ok: 0, fail: 0, single: 0, devs: new Set() }; x.ok += Math.min(CAP, q.ok); x.fail += Math.min(CAP, q.fail); x.single += Math.min(CAP, q.single); if (q.ok) x.devs.add(device); dq.set(k, x); }
  const dbl = {}; for (const [k, x] of dq) if (x.devs.size >= minDev) dbl[k] = { ok: x.ok, fail: x.fail, single: x.single, devices: x.devs.size };
  // ---- 长得像的一类点了会怎样：每台最多算 CAP 次；两台以上都见过才发；弹框里的字取说得最多的 ----
  const dc = new Map();
  for (const { device, snap } of snaps) for (const [k, c] of Object.entries(snap.cls || {})) {
    const x = dc.get(k) || { res: {}, ov: 0, detour: 0, says: new Map(), devs: new Set() };
    for (const [r, v] of Object.entries(c.res)) x.res[r] = (x.res[r] || 0) + Math.min(CAP, v);
    x.ov += Math.min(CAP, c.ov); x.detour += Math.min(CAP, c.detour); if (c.say) x.says.set(c.say, (x.says.get(c.say) || 0) + 1);
    x.devs.add(device); dc.set(k, x);
  }
  const cls = {}; for (const [k, x] of dc) if (verdict.get(k) !== false && (x.devs.size >= minDev || verdict.get(k) === true)) { const say = [...x.says.entries()].sort((p, q) => q[1] - p[1])[0]; cls[k] = { res: x.res, ov: x.ov, detour: x.detour, ...(say ? { say: say[0] } : {}), devices: x.devs.size }; }
  // ---- 结构：同一块（键一样）每台最多算 CAP 次；两台以上都摸到过才发；老师判过的照判 ----
  const dst = new Map();
  for (const { device, snap } of snaps) for (const [k, r] of Object.entries(snap.st || {})) {
    const x = dst.get(k) || { role: r.role, rel: r.rel, how: {}, ok: 0, fail: 0, step: [], more: new Map(), devs: new Set() };
    for (const [h, v] of Object.entries(r.how || {})) x.how[h] = (x.how[h] || 0) + Math.min(CAP, v);
    x.ok += Math.min(CAP, r.ok || 0); x.fail += Math.min(CAP, r.fail || 0); if (r.step) x.step.push(r.step); if (r.more) x.more.set(r.more, (x.more.get(r.more) || 0) + 1);
    x.devs.add(device); dst.set(k, x);
  }
  const st = {};
  for (const [k, x] of dst) { const vk = "st:" + k; if (verdict.get(vk) === false || !(x.devs.size >= minDev || verdict.get(vk) === true)) continue; const more = [...x.more.entries()].sort((p, q) => q[1] - p[1])[0]; st[k] = { key: vk, role: x.role, rel: x.rel, how: x.how, ok: x.ok, fail: x.fail, ...(x.step.length ? { step: x.step.sort((p, q) => p - q)[x.step.length >> 1] } : {}), ...(more ? { more: more[0] } : {}), devices: x.devs.size }; }
  // ---- 声音：指纹对得上的算一个；两台以上都听到过才发 ----
  const gs = [];
  for (const { device, snap } of snaps) for (const x of Object.values(snap.snd || {})) {
    let g = gs.find((q) => fpSim(q.fp, x.fp) >= 0.6); if (!g) { g = { fp: x.fp, kind: x.kind, out: {}, devs: new Set() }; gs.push(g); }
    for (const [r, v] of Object.entries(x.out || {})) g.out[r] = (g.out[r] || 0) + Math.min(CAP, v);
    g.devs.add(device);
  }
  const snd = {};
  gs.forEach((g, i) => { const vk = "snd:" + i; if (verdict.get(vk) !== false && (g.devs.size >= minDev || verdict.get(vk) === true)) snd["s" + i] = { key: vk, fp: g.fp, kind: g.kind, out: g.out, devices: g.devs.size }; });
  // ---- 图标：按短编号合并；每个意思各台加起来（一台最多 CAP 次）；至少两台验证对过同一个意思才发；老师判过的照判 ----
  const di = new Map();
  for (const { device, snap } of snaps) for (const [k, I] of Object.entries(snap.ico || {})) {
    const x = di.get(k) || { ev: {}, devs: {}, best: null };
    let mine = 0;
    for (const [m, e] of Object.entries(I.ev || {})) {
      const E = x.ev[m] || (x.ev[m] = { ok: 0, fail: 0 }); E.ok += Math.min(CAP, e.ok); E.fail += Math.min(CAP, e.fail);
      if (e.ok > e.fail) (x.devs[m] || (x.devs[m] = new Set())).add(device);
      mine += e.ok;
    }
    if (!x.best || mine > x.best.n) x.best = { n: mine, code: I.code, path: I.path };   // 形状码、轮廓用验证得最多的那台的
    di.set(k, x);
  }
  const ico = {};
  for (const [k, x] of di) {
    if (verdict.get(k) === false) continue;
    const ev = {}; let devs = 0;
    for (const [m, E] of Object.entries(x.ev)) { const d = x.devs[m] ? x.devs[m].size : 0; if (d >= minDev || verdict.get(k) === true) { ev[m] = E; devs = Math.max(devs, d); } }
    if (Object.keys(ev).length) ico[k] = { code: x.best.code, path: x.best.path || "", ev, devices: devs, ...(verdict.has(k) ? { verdict: verdict.get(k) } : {}) };
  }
  // ---- 规矩：各台加起来（一台最多算 LCAP 次） ----
  const lang = {};
  for (const { snap } of snaps) for (const [k, L] of Object.entries(snap.lang || {})) { const x = lang[k] || (lang[k] = { ok: 0, fail: 0, devices: 0 }); x.ok += Math.min(LCAP, L.ok); x.fail += Math.min(LCAP, L.fail); x.devices++; }
  const cats = new Map(); for (const { snap } of snaps) cats.set(snap.cat, (cats.get(snap.cat) || 0) + 1);
  return { app, cat: [...cats.entries()].sort((p, q) => q[1] - p[1])[0][0], v: 1, devices: new Set(snaps.map((r) => r.device)).size, els, scr, edges, quirks: { dbl }, cls, st, snd, ico, lang, dropped: dropped.length, ...(o.withDropped ? { droppedList: dropped.slice(0, 300) } : {}) };
}

module.exports = { clean, merge, CAP, LCAP, ROLES, KINDS, fpSim, cleanCode };
