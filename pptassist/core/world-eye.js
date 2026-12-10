// 世界之眼：视频流 → 世界引擎（lg-world，接口 lg.world/1）→ 本机执行字典程序时看的那个世界
//   ┌ 视网膜（sight-stream.js）一直接着屏幕的流：哪几块变了、整块挪了多少、光标在哪
//   ├ 这里按「人眼的刷新率」（默认每秒 30 拍，最快 60）把变了的那几块交给世界引擎：只变一处几毫秒，没变的一拍不花力气
//   ├ 世界引擎给每样东西一个稳定的编号（悬停变色、滚动、拖动都不换号）——手认准一个编号走过去，不会被同名的东西拽走
//   └ 识别器（本机小模型）：字的内容、图标的意思。只在东西刚出现、样子变了的时候认一次，按外观指纹缓存：
//       · 字：本机 OCR 小模型（model-eye.js 装好了用它；没装用 Windows 自带的 OCR）。几行字攒成一批认，不一行问一次
//       · 图标：形状码（sight-shape.js）对潜在语言手册（ui-lang.js）的 60 种原型
"use strict";
const crypto = require("crypto");
const LGW = require("./lgw-index");
const RASTER = require("./raster");
const ICONS = require("./sight-icons");
const SH = require("./sight-shape");
const LANG = require("./ui-lang");

const MAXLOG = 3000;
const AD_RE = /^(广告|ad|ads|推广|赞助|sponsored)$/i;

function create(o = {}) {
  const drv = o.driver || {}, log = o.log || (() => {}), now = o.now || Date.now;
  const retina = () => (typeof o.retina === "function" ? o.retina() : o.retina);
  const fps = Math.max(5, Math.min(60, o.fps || 30)), gap = 1000 / fps;
  const model = o.model || null;   // 本机小模型（model-eye.js）：{ read(img) → 字 | null }，没有就用驱动的 OCR
  let eng = null, unsub = null, on = false, pumping = false, again = false, lastPump = 0, tiles = null, moves = [], cur = null, winT = 0, winBusy = false, lastF = null, lastFT = 0;
  // 老师借走了鼠标（控制大屏）：先不看——帧来了也不认（老师在回微信、看视频，不认他屏幕上的字）；还回来接着认
  let held = false;
  function hold(v) { const was = held; held = !!v; if (was && !held) { tiles = null; touch(); pump(); } return held; }
  const changes = [], waiters = new Set();
  // 现在的世界（view）记一份：世界引擎没出新的一拍、窗口列表没变、没动手，就一直是这一份——一拍里问几十次也只算一次（以前每问一次都重新拷一遍实体、算一遍指纹）
  let vMemo = null, lastList = null;
  // 没人用就关（以前开了就一直开着：看完一次以后，世界引擎和视频流一直在算，你看视频它也跟着算）：
  //   idleMs（默认 2 分钟）没人问世界、没动手，就停下、放开视频流（视频流自己再过 20 秒关掉）；要用时 eyeOn 再开
  const IDLE = o.idleMs == null ? 120000 : o.idleMs;
  let lastUse = 0, idleT = null, inUse = 0;
  const touch = () => { lastUse = now(); };
  // 正在做一件事（pc_task 开着）：再久没人问也不关——执行器一拍里等耳朵、等窗口列表时可能好一会儿不问世界，关了就看不见了
  function use(on) { inUse = Math.max(0, inUse + (on ? 1 : -1)); touch(); return inUse; }
  function armIdle() {
    if (!IDLE || idleT) return;
    idleT = setTimeout(() => { idleT = null; if (!on) return; if (held || inUse > 0 || now() - lastUse < IDLE) { armIdle(); return; } log("世界之眼：" + Math.round(IDLE / 1000) + " 秒没人用，先关上"); stop(); }, Math.min(IDLE, 10000));
    if (idleT.unref) idleT.unref();
  }
  const dirtyV = () => { vMemo = null; };
  const stat = { frames: 0, ms: 0, maxMs: 0, ocrCalls: 0, ocrItems: 0, ocrMs: 0, ocrMaxMs: 0, model: 0, modelMs: 0, icons: 0, lastTier: "", winCalls: 0, winMs: 0, winMaxMs: 0 };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const wake = () => { for (const w of [...waiters]) w(); };

  // ---------- 识别器：字（几行攒一批认）----------
  let q = [], qT = null;
  const ocrP = {
    name: "eye-ocr", kinds: ["text", "icon"],
    recognize: (img, e) => new Promise((res) => { q.push({ img, e, res }); if (!qT) qT = setTimeout(flush, 12); }),
  };
  const area = (b) => b.w * b.h;
  const ov = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  async function flush() {
    qT = null; const batch = q.splice(0); if (!batch.length) return;
    const useModel = !!(model && (await model.available().catch(() => false)));   // 小模型装好了用它；没装用驱动的 OCR（Windows 自带）
    // 挨得近的放一组，一组认一次（整屏换页时几十行字也就认几次）
    batch.sort((a, b) => a.e.box.y - b.e.box.y || a.e.box.x - b.e.box.x);
    const groups = [];
    for (const it of batch) {
      const b = it.e.box, g = groups.find((G) => b.y <= G.y1 + 80 && b.y + b.h >= G.y0 - 80 && G.n < 40);
      if (g) { g.items.push(it); g.x0 = Math.min(g.x0, b.x); g.y0 = Math.min(g.y0, b.y); g.x1 = Math.max(g.x1, b.x + b.w); g.y1 = Math.max(g.y1, b.y + b.h); g.n++; }
      else groups.push({ items: [it], x0: b.x, y0: b.y, x1: b.x + b.w, y1: b.y + b.h, n: 1 });
    }
    for (const g of groups) {
      let words = [];
      if (!useModel && drv.ocr) {
        const U = { x: Math.max(0, Math.floor(g.x0) - 3), y: Math.max(0, Math.floor(g.y0) - 3), w: Math.ceil(g.x1 - g.x0) + 6, h: Math.ceil(g.y1 - g.y0) + 6 };
        try {
          stat.ocrCalls++; stat.ocrItems += g.items.length;
          const tO = now();
          const r = await drv.ocr(U, 1);
          const dO = now() - tO; stat.ocrMs += dO; if (dO > stat.ocrMaxMs) stat.ocrMaxMs = dO;
          for (const l of (r && r.lines) || []) {
            const ws = l.ws && l.ws.length ? l.ws.map((w) => ({ t: w[0], x: U.x + w[1], y: U.y + (w[2] != null ? w[2] : l.y), w: w[3] != null ? w[3] : l.w, h: w[4] != null ? w[4] : l.h })) : [{ t: l.t, x: U.x + l.x, y: U.y + l.y, w: l.w, h: l.h }];
            words.push(...ws);
          }
        } catch (e) { words = []; }
      }
      for (const it of g.items) {
        const b = it.e.box;
        let text = null;
        if (useModel) { const tM = now(); try { stat.model++; text = await model.read(it.img, it.e); } catch (e) { text = null; } stat.modelMs += now() - tM; }
        else {
          const pad = { x: b.x - 2, y: b.y - 3, w: b.w + 4, h: b.h + 6 };
          const hit = words.filter((w) => { const c = { x: w.x + w.w / 2, y: w.y + w.h / 2 }; return (c.x >= pad.x && c.x <= pad.x + pad.w && c.y >= pad.y && c.y <= pad.y + pad.h) || ov(w, b) >= 0.5 * Math.min(area(w), area(b)); });
          if (hit.length) text = hit.sort((p, q2) => p.x - q2.x).map((w) => w.t).join(/[一-鿿]$/.test(hit[0].t) ? "" : " ");
        }
        if (text && String(text).trim() && !(it.e.kind === "icon" && b.h > 40)) { it.res({ text: String(text).trim(), kind: "text", conf: 0.85 }); continue; }
        if (it.e.kind === "icon") { it.res(iconName(it.img)); continue; }
        it.res(null);
      }
    }
  }
  // 图标的意思：形状码对手册里的原型，认得准（像、而且比第二像的明显像）才给名字
  function iconName(img) {
    try {
      if (!img || img.w < 8 || img.h < 8 || img.w > 96 || img.h > 96) return null;
      const sh = ICONS.shapeOf(img, { box: { x: 0, y: 0, w: img.w, h: img.h } });
      if (!sh || !sh.code) return null;
      const g = SH.guess(sh.code, { top: 2 });
      if (g.length && g[0].sim >= 0.5 && (g.length < 2 || g[0].sim - g[1].sim >= 0.08)) { stat.icons++; const ic = LANG.ICON[g[0].id]; return { name: ic ? ic.cn : g[0].id, conf: Math.min(0.95, g[0].sim) }; }
    } catch (e) {}
    return null;
  }

  // ---------- 喂帧 ----------
  function rects(set, F) {
    if (!set || !F) return undefined;
    const T = F.tile, out = [], rows = new Map();
    for (const i of set) { const r = (i / F.cols) | 0, c = i % F.cols; if (!rows.has(r)) rows.set(r, []); rows.get(r).push(c); }
    for (const [r, cs] of rows) { cs.sort((a, b) => a - b); let s = cs[0], p = cs[0]; for (let k = 1; k <= cs.length; k++) { if (k < cs.length && cs[k] === p + 1) { p = cs[k]; continue; } out.push({ x: s * T, y: r * T, w: (p - s + 1) * T, h: T }); if (k < cs.length) { s = p = cs[k]; } } }
    return out;
  }
  // 不看的地方：捞小智自己画在屏幕上的东西（AI 的鼠标轨迹、要点的红圈、说明条、「它眼里的样子」、大屏、提示条）——
  //   驱动报（0～1 的框），换成像素交给世界引擎：引擎不把它们认成界面，盖着的地方原来认出来的留着。
  //   截屏本来就看不见它们的（Windows 10 2004 以后设了「截屏看不见」）驱动不报
  let maskP = null, maskAt = 0, maskN = [];
  function maskRefresh() {
    if (!drv.mask || maskP || now() - maskAt <= 80) return maskP;
    maskAt = now();
    maskP = Promise.resolve().then(() => drv.mask()).then((m) => { maskN = Array.isArray(m) ? m : []; }, () => { maskN = []; }).finally(() => { maskP = null; });
    return maskP;
  }
  const masks = (W, H) => maskN.map((m) => ({ x: Math.floor(m.x * W) - 4, y: Math.floor(m.y * H) - 4, w: Math.ceil(m.w * W) + 8, h: Math.ceil(m.h * H) + 8 })).filter((r) => r.w > 0 && r.h > 0);
  async function pump() {
    if (!on || held) return;
    if (pumping) { again = true; return; }
    pumping = true;
    try {
      do {
        again = false;
        const w = lastPump + gap - now(); if (w > 0) await sleep(w);
        const R = retina(); if (!R || !on || held) break;
        const f = await R.frame();
        lastPump = now(); lastF = f; lastFT = lastPump;
        const dirty = tiles ? rects(tiles, f.F) : undefined; tiles = new Set();
        const mv = moves.splice(0).map((m) => ({ from: { x: m.x, y: m.y, w: m.w, h: m.h }, to: { x: m.x + m.dx, y: m.y + m.dy } }));
        const t0 = now();
        { const mp = maskRefresh(); if (mp) await mp; }   // 问驱动「哪些地方不看」（隔 80 毫秒问一次，本机几乎不花时间）：等它回来再喂这一帧，别让刚画上去的那一下漏进来
        const mk = masks(f.img.w, f.img.h); stat.masked = mk.length;
        const tick = eng.frame({ t: now(), w: f.img.w, h: f.img.h, data: f.img.data, format: "rgba", ...(dirty ? { dirty } : {}), ...(mv.length ? { moves: mv } : {}), ...(cur ? { cursor: { x: cur.x, y: cur.y } } : {}), ...(mk.length ? { mask: mk } : {}) });
        const d = now() - t0; stat.frames++; stat.ms += d; if (d > stat.maxMs) stat.maxMs = d; stat.lastTier = tick && tick.tier;
        if (now() - winT > 1000) windows();
      } while (again && on);
    } catch (e) { log("世界之眼：喂帧出错：" + String(e.message || e).slice(0, 120)); }
    finally { pumping = false; }
  }
  // 窗口列表交给世界引擎：每个窗口一个实体，看到的界面挂在它下面（字典里「在 "酷狗音乐" 里」靠它）
  async function windows() {
    if (winBusy || !drv.windows || !eng) return; winBusy = true; winT = now();
    try {
      const R = retina(), F = R && R.snap ? R.snap() : null, W = F ? F.w : 1920, H = F ? F.h : 1080;
      const tW = now(), raw = (await drv.windows()) || [], dW = now() - tW;
      stat.winCalls++; stat.winMs += dW; if (dW > stat.winMaxMs) stat.winMaxMs = dW;
      const list = raw.filter((w) => !w.hidden).map((w, i) => ({ id: w.id, title: String(w.title || ""), app: String(w.app || ""), box: { x: Math.round((w.fx || 0) * W), y: Math.round((w.fy || 0) * H), w: Math.max(1, Math.round((w.fw || 0) * W)), h: Math.max(1, Math.round((w.fh || 0) * H)) }, z: w.z != null ? w.z : i, focused: !!w.active, minimized: !!w.min }));
      lastList = list; eng.hint({ kind: "windows", list, t: now() }); dirtyV();
    } catch (e) {} finally { winBusy = false; }
  }
  async function start() {
    if (on) return true;
    const R = retina(); if (!R) return false;
    if (!(await R.ensure())) return false;
    eng = LGW.createEngine({ now, providers: [ocrP], concurrency: 4, onError: (e) => log("世界之眼：识别器出错：" + String(e && e.message || e).slice(0, 80)) });
    eng.on("change", (c) => { dirtyV(); changes.push({ ...c, t: c.t != null ? c.t : now() }); if (changes.length > MAXLOG) changes.splice(0, changes.length - MAXLOG); wake(); });
    eng.on("tick", () => { dirtyV(); wake(); });
    on = true; tiles = null; R.keep(true); touch(); armIdle();
    unsub = R.on((info) => { if (!info) return; if (info.cur) cur = info.cur; if (info.tiles == null) tiles = null; else if (tiles) for (const i of info.tiles) tiles.add(i); if (info.moves && info.moves.length) moves.push(...info.moves); pump(); });
    await windows();
    // 只等第一帧喂进去：视频在播时画面一直在来，「喂到追上」永远等不到（pump 自己接着喂）
    const fr0 = stat.frames;
    pump();
    for (let k = 0; k < 150 && on && stat.frames === fr0; k++) await sleep(20);
    return true;
  }
  async function stop() { if (!on) return; on = false; if (idleT) { clearTimeout(idleT); idleT = null; } if (unsub) { unsub(); unsub = null; } const R = retina(); if (R) R.keep(false); if (eng) eng.close(); eng = null; vMemo = null; lastF = null; wake(); }
  // 现在的世界（给字典的执行器）：快照 + 现在的窗口 + 盖在最上面的那一块 + 声音
  function view() {
    if (!eng) return { entities: [] };
    touch();
    if (vMemo) return { ...vMemo };
    const W = eng.world();
    const win = W.entities.find((e) => e.kind === "window" && e.state && e.state.focused) || null;
    const ov = overlay(W, win);
    if (edWant(win)) edRefresh(win).catch(() => {});
    // pending：识别器还有几块字没认完（执行器等它认完、这一帧看清了再问小模型）；这个窗口的打字区第一次还没问回来也算
    vMemo = { entities: W.entities, screen: W.screen, sounds: W.sounds, cursor: cur, win, overlay: ov, ...(ddNow ? { dropdown: ddNow } : {}), sig: sigOf(W, win, ov), pending: ((W.stats && W.stats.pending) || 0) + (ED.first ? 1 : 0) };
    return { ...vMemo };
  }
  // ---------- 大块的打字区（lg-world 1.3 的 editor）：记事本的正文一整块白、没边没字，世界引擎从画面上看不出是个东西，模型就找不到往哪打字 ----------
  //   有事在做（pc_task 开着）时问驱动的 UI Automation（能键盘聚焦、够大、真能打字的 Document / Pane / Edit），按无障碍旁路信息（组 editors）交给世界引擎，
  //   这一帧里就有「#编号 文本编辑区」。换了窗口马上问（第一次问回来以前执行器先等着）；有打字区的窗口动了手以后最多 1.5 秒再问一次（焦点、位置跟着变），
  //   没有的 20 秒才再问；超时的这次任务里不再问。问不到的记事本：按窗口算出正文区（菜单下面、状态栏上面），点正中就能打字
  const ED = { busy: false, first: false, byWin: new Map() };
  const NOTEPAD = /^notepad(\.exe)?$/i, MENU_W = /^(文件|编辑|查看|格式|帮助|File|Edit|View|Format|Help)$/, STATUS_W = /^(行\s*\d+|列\s*\d+|Ln\s*\d+|Col\s*\d+|UTF-?8.*|Windows\s*\(CRLF\)|Unix\s*\(LF\)|\d{2,3}\s*%)/i;
  function edWant(win) {
    if (!eng || !win || !win.ext || win.ext.os == null || inUse <= 0 || ED.busy) return false;
    const s = ED.byWin.get(String(win.ext.os));
    if (!s) return true;
    if (s.off) return false;
    const age = now() - s.at;
    return s.n > 0 ? (actAt > s.at && age >= 1500) || age >= 10000 : actAt > s.at && age >= 20000;
  }
  async function edRefresh(win) {
    const k = String(win.ext.os), app = String(win.ext.app || "").trim();
    ED.busy = true; ED.first = !ED.byWin.has(k);
    let items = null, slow = false;
    try { const r = drv.editors ? await drv.editors({ hwnd: Number(win.ext.os) || 0, ms: 800 }) : null; if (r && Array.isArray(r.items)) items = r.items; slow = !!(r && r.timeout); } catch (e) { items = null; }
    ED.busy = false; ED.first = false;
    if (!eng) return;
    const W = eng.world(), sw = Math.max(1, ((W.screen && W.screen.w) || 1920) - 1), sh = Math.max(1, ((W.screen && W.screen.h) || 1080) - 1);
    const wNow = W.entities.find((e) => e.kind === "window" && e.ext && String(e.ext.os) === k) || win;
    const nodes = (items || []).filter((it) => it && it.box && it.box.w > 0 && it.box.h > 0).slice(0, 4).map((it, i) => ({
      id: "uia:" + (it.rid || k + "." + i), role: "editor", name: "文本编辑区", own: true, state: { focused: !!it.focus },
      box: { x: Math.round(it.box.x * sw), y: Math.round(it.box.y * sh), w: Math.round(it.box.w * sw), h: Math.round(it.box.h * sh) } }));
    // 记事本兜底：问不到（没有这个本事、超时、没报）——按窗口算出正文区
    if (!nodes.length && NOTEPAD.test(app)) { const b = npDoc(W, wNow); if (b) nodes.push({ id: "np:" + k, role: "editor", name: "文本编辑区", own: true, box: b, state: { focused: false } }); }
    ED.byWin.set(k, { at: now(), n: nodes.length, off: slow && !nodes.length });
    if (ED.byWin.size > 50) ED.byWin.delete(ED.byWin.keys().next().value);
    try { eng.hint({ kind: "a11y", group: "editors", nodes, t: now() }); } catch (e) { log("世界之眼：打字区没交上：" + String(e.message || e).slice(0, 60)); }
    dirtyV(); wake();
  }
  // 记事本的正文区：菜单那一行（文件 编辑 查看）下面、状态栏（行 1，列 1 · UTF-8）上面；认不出就按窗口留出顶上一成、底下半成
  function npDoc(W, win) {
    const b = win && win.box; if (!b || b.w < 200 || b.h < 150) return null;
    const ts = W.entities.filter((e) => e.kind === "text" && e.box && e.text && e.text.value && e.box.x >= b.x - 2 && e.box.x + e.box.w <= b.x + b.w + 2 && e.box.y >= b.y - 2 && e.box.y + e.box.h <= b.y + b.h + 2);
    const menu = ts.filter((e) => MENU_W.test(String(e.text.value).trim()) && e.box.y < b.y + b.h * 0.3), stat = ts.filter((e) => STATUS_W.test(String(e.text.value).trim()) && e.box.y > b.y + b.h * 0.75);
    const top = menu.length ? Math.max(...menu.map((e) => e.box.y + e.box.h)) + 8 : b.y + Math.round(Math.min(b.h * 0.12, 110));
    const bot = stat.length ? Math.min(...stat.map((e) => e.box.y)) - 6 : b.y + b.h - Math.round(Math.min(b.h * 0.06, 40));
    return bot - top >= 60 ? { x: b.x + 2, y: top, w: b.w - 4, h: bot - top } : null;
  }
  // 这一屏「内容」的指纹：只看有哪些字、大概在哪（8 像素一格）、哪个窗口在前、有没有弹窗——
  //   鼠标挪动、悬停变色、识别器补认都不改它：同一屏、同一个问题只问一次模型，答案也一样
  function sigOf(W, win, ov) {
    const parts = [];
    for (const e of W.entities) if (e.kind === "text" && e.text && e.text.value && e.box) parts.push(`${e.text.value}@${e.box.x >> 3},${e.box.y >> 3}`);
    parts.sort();
    const h = crypto.createHash("sha1").update(`${win ? win.name || win.id : ""}|${ov ? [ov.x >> 3, ov.y >> 3, ov.w >> 3, ov.h >> 3].join(",") : "-"}|`).update(parts.join("|"));
    return h.digest("hex").slice(0, 16);
  }
  // 盖在最上面的那一块：动手以后冒出来、比旁边都高一层、不太大也不太小的一块底（弹窗、菜单）；慧眼认出的罩子优先
  let actAt = 0;
  // 搜索下拉联想框：刚点的输入框正下方冒出来的一块（热搜、搜索历史）——上边紧贴（差不到 20 像素）刚点过的输入框下边、横着和它对得上。
  //   一律认成「搜索下拉联想框」（view.dropdown），不算弹窗、也不算广告：实测酷狗点了搜索框，热搜下拉被当成弹窗，执行器去关它
  let lastClick = null, ddNow = null;
  function clickedInput(W) {
    if (!lastClick || lastClick.t < actAt - 50) return null;   // 最后一下不是点击
    const byId = new Map(W.entities.map((e) => [e.id, e]));
    const typey = (e) => !!e && !!e.box && (e.role === "input" || e.role === "editor" || (e.kind === "control" && e.box.w >= e.box.h * 3 && e.box.h <= 64));
    for (let p = lastClick.id != null ? byId.get(lastClick.id) : null, k = 0; p && k < 6; p = byId.get(p.parent), k++) if (typey(p)) return p;
    const L = lastClick, at = W.entities.filter((e) => typey(e) && L.x >= e.box.x - 2 && L.x <= e.box.x + e.box.w + 2 && L.y >= e.box.y - 2 && L.y <= e.box.y + e.box.h + 2).sort((a, b) => a.box.w * a.box.h - b.box.w * b.box.h)[0];
    if (at) return at;
    return L.box && L.box.w >= L.box.h * 2.5 && L.box.h <= 64 ? { id: L.id != null ? L.id : null, box: L.box } : null;
  }
  const hangsUnder = (b, ib) => !!b && !!ib && Math.abs(b.y - (ib.y + ib.h)) < 20 && b.x < ib.x + ib.w && ib.x < b.x + b.w;
  // 贴着窗口上边或下边、横着几乎占满整个窗口的一条（酷狗底下的播放栏、顶上的标题栏 / 搜索栏），或者贴着三条边的一大块：
  //   是软件本来的样子，不是弹窗——实测酷狗被认成「有弹窗」，执行器一上来就死磕关弹窗
  const barLike = (b, sc) => {
    if (!b || !sc) return false;
    const L = b.x - sc.x <= 16, R = sc.x + sc.w - (b.x + b.w) <= 16, T = b.y - sc.y <= 16, B = sc.y + sc.h - (b.y + b.h) <= 16;
    const wide = b.w >= sc.w * 0.85;
    return (wide && (T || B)) || [L, R, T, B].filter(Boolean).length >= 3;
  };
  function overlay(W, win) {
    const scope = win ? win.box : { x: 0, y: 0, w: W.screen.w, h: W.screen.h };
    const inp = clickedInput(W), ib = inp ? inp.box : null;
    ddNow = null;
    // 慧眼（老的那条）认出的罩子：只认这一眼真看到变暗的（按经验「以前见过」还原的不认——记错了就每次都当有弹窗）；那块弹出来的框优先
    try {
      const s = o.sight && o.sight(); const ov2 = s && s.overlay ? s.overlay() : null;
      const r = ov2 && !ov2.learned ? ov2.panel || ov2.rect || ov2.box : null;
      if (r && r.w > 0 && !barLike(r, scope)) { if (hangsUnder(r, ib)) ddNow = { box: { ...r }, id: null, of: inp.id != null ? inp.id : null }; else return r; }
    } catch (e) {}
    const cands0 = W.entities.filter((e) => (e.kind === "panel" || e.kind === "window") && e !== win && e.born != null && e.born >= actAt - 50 && actAt > 0 && e.box.w * e.box.h >= scope.w * scope.h * 0.03 && e.box.w * e.box.h <= scope.w * scope.h * 0.7 && !barLike(e.box, scope));
    // 刚点的输入框正下方的：搜索下拉联想框，一律不算弹窗
    const dds = ib ? cands0.filter((c) => hangsUnder(c.box, ib)) : [];
    if (dds.length) { const d = dds.slice().sort((a, b) => (b.z || 0) - (a.z || 0) || b.born - a.born)[0]; ddNow = { box: { ...d.box }, id: d.id, of: inp.id != null ? inp.id : null }; }
    const cands = cands0.filter((c) => !dds.includes(c) && !(ddNow && c.box.x >= ddNow.box.x - 2 && c.box.y >= ddNow.box.y - 2 && c.box.x + c.box.w <= ddNow.box.x + ddNow.box.w + 2 && c.box.y + c.box.h <= ddNow.box.y + ddNow.box.h + 2));
    if (!cands.length) return null;
    // 真的弹窗、菜单是「盖在」原来就有的东西上面的：底下压着动手之前就在的东西、层级比它们高。整页换掉（搜索结果出来）不算弹窗
    const byId = new Map(W.entities.map((e) => [e.id, e]));
    const anc = (a, b) => { let p = byId.get(b.parent), n = 0; while (p && n++ < 32) { if (p.id === a.id) return true; p = byId.get(p.parent); } return false; };
    const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    const covers = (c) => W.entities.some((e) => e !== c && e.born != null && e.born < actAt - 50 && e.kind !== "window" && e.kind !== "screen" && e.kind !== "cursor" && e.kind !== "panel" && (e.z || 0) < (c.z || 0) && !anc(c, e) && !anc(e, c) && hit(e.box, c.box));
    // 或者是「浮着」的一块：离窗口四边都有空、够大、里面有字或按钮、而且只有它一块（弹窗、下拉菜单）——
    //   整页换掉的内容是贴着边铺满的；一排一排的列表（搜索结果）是好几块一样大小的，都不算
    const kidsOf = (c) => W.entities.some((e) => e.parent === c.id && (e.kind === "text" || e.kind === "control" || e.kind === "icon"));
    const twins = (c) => W.entities.some((e) => e !== c && e.kind === "panel" && e.parent === c.parent && Math.abs(e.box.w - c.box.w) <= c.box.w * 0.1 && Math.abs(e.box.h - c.box.h) <= c.box.h * 0.25);
    const floating = (c) => c.box.w >= 120 && c.box.h >= 48 && c.box.x >= scope.x + 8 && c.box.y >= scope.y + 8 && c.box.x + c.box.w <= scope.x + scope.w - 8 && c.box.y + c.box.h <= scope.y + scope.h - 8 && c.box.w * c.box.h <= scope.w * scope.h * 0.6 && kidsOf(c) && !twins(c);
    const pops = cands.filter((c) => covers(c) || floating(c));
    if (!pops.length) return null;
    pops.sort((a, b) => (b.z || 0) - (a.z || 0) || b.born - a.born);
    return pops[0].box;
  }
  function act(a) {
    actAt = now(); touch(); dirtyV();
    lastClick = a && a.kind === "click" ? { x: +a.x, y: +a.y, id: a.target != null ? a.target : null, box: a.box || null, t: actAt } : null;
    try { return eng ? eng.act({ ...a, t: now() }) : null; } catch (e) { return null; }
  }
  // 一件新的事开始：「动手以后冒出来的」从这件事自己的第一下算（上一件最后一下之后冒出来的——切到酷狗、重画一遍——不算弹窗）；打字区重新问
  function taskStart() { actAt = 0; lastClick = null; ddNow = null; ED.byWin.clear(); dirtyV(); }
  function since(t0) { return changes.filter((c) => c.t >= t0); }
  function wait(ms) { return new Promise((res) => { const t = setTimeout(done, Math.max(1, ms)); function done() { clearTimeout(t); waiters.delete(done); res(); } waiters.add(done); }); }
  // 认识的东西：字比同一行、同一列的淡很多 = 灰的；带「广告」角标的那一块里 = 广告
  const lum = (c) => (c ? 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2] : 0);
  function grayOf(e) {
    if (!e.style || !e.style.ink || !e.style.fill) return false;
    const k = Math.abs(lum(e.style.ink) - lum(e.style.fill));
    if (k >= 110) return false;
    const W = eng ? eng.world() : { entities: [] };
    return W.entities.some((q2) => q2 !== e && q2.style && q2.style.ink && q2.style.fill && Math.abs((q2.box.y + q2.box.h / 2) - (e.box.y + e.box.h / 2)) < 200 && Math.abs(q2.box.x - e.box.x) < 30 && Math.abs(lum(q2.style.ink) - lum(q2.style.fill)) >= 150);
  }
  // 搜索下拉联想框本身不当广告的「底」（里面带「广告」角标的那一行才是广告）
  const isDd = (b) => !!ddNow && Math.abs(b.x - ddNow.box.x) <= 4 && Math.abs(b.y - ddNow.box.y) <= 4 && Math.abs(b.w - ddNow.box.w) <= 8 && Math.abs(b.h - ddNow.box.h) <= 8;
  function adBoxes() {
    if (!eng) return [];
    const W = eng.world(), out = [];
    for (const t of W.entities) {
      const s = String((t.text && t.text.value) || "").trim(); if (!AD_RE.test(s) || t.box.h > 24) continue;
      const host = W.entities.filter((p) => (p.kind === "panel" || p.kind === "control" || p.kind === "image") && !isDd(p.box) && p.box.w > t.box.w * 3 && t.box.x >= p.box.x - 2 && t.box.y >= p.box.y - 2 && t.box.x + t.box.w <= p.box.x + p.box.w + 2 && t.box.y + t.box.h <= p.box.y + p.box.h + 2 && (t.box.y - p.box.y < 30 || p.box.y + p.box.h - t.box.y < 30)).sort((a, b) => a.box.w * a.box.h - b.box.w * b.box.h)[0];
      if (host) out.push(host.box);
    }
    return out;
  }
  function inAd(e) { const c = { x: e.box.x + e.box.w / 2, y: e.box.y + e.box.h / 2 }; return adBoxes().some((b) => c.x >= b.x && c.x <= b.x + b.w && c.y >= b.y && c.y <= b.y + b.h); }
  const iconOf = (e) => { if (e.kind !== "icon" || !e.name) return null; for (const ic of LANG.ICONS) if (ic.cn === e.name || ic.id === e.name) return ic.id; return null; };
  // 窗口列表现在就再要一次（平时跟着画面一秒最多一次）：切完窗口、每步看「锁定的窗口在不在最前面」之前用
  async function freshWindows(maxAge = 300) { if (on && now() - winT > maxAge) await windows(); }
  // 世界引擎刚吃进去的那一帧（整屏像素，和 view() 的快照是同一帧）：小模型看图直接用它，不用再问驱动要一次像素
  const image = () => (lastF && lastF.img ? { img: lastF.img, t: lastFT } : null);
  const screen = () => (lastF && lastF.img ? { w: lastF.img.w, h: lastF.img.h } : null);   // 屏幕多大（不用为了这个拷一遍世界）
  // 刚按句柄切了窗口 / 手那边看到前台换了：照上一份窗口列表把它标成最前面（马上生效），完整的列表在后面慢慢刷——不用等驱动排队回话
  function focused(os) {
    if (!eng || !lastList || os == null) return false;
    const hit = lastList.find((w) => String(w.id) === String(os)); if (!hit) return false;
    const top = Math.min(...lastList.map((w) => w.z || 0)) - 1;   // 驱动给的 z：0 是最上面（越小越靠前）
    lastList = lastList.map((w) => (w === hit ? { ...w, focused: true, minimized: false, z: top } : { ...w, focused: false }));
    eng.hint({ kind: "windows", list: lastList, t: now() }); dirtyV();
    return true;
  }
  // 动静分流：在播放的画面（流）——世界引擎按每个实体自己的局部变化分出来（flow.kind === "stream"）
  const streams = () => (eng ? eng.world().entities.filter((e) => e.flow && e.flow.kind === "stream") : []);
  // 一个流最近的 4 张关键帧拼成 2×2 的时序网格（左上 T1 最早 → 右下 T4 最新），给本机小模型看连续的动作。只在内存里，不存盘
  function streamGrid(id) {
    if (!eng) return null;
    const ks = eng.keyframes(id).slice(-4);
    if (!ks.length) return null;
    const cw = Math.max(...ks.map((k) => k.w)), ch = Math.max(...ks.map((k) => k.h)), pad = 6;
    const g = RASTER.make(cw * 2 + pad * 3, ch * 2 + pad * 3, [24, 24, 27]);
    ks.forEach((k, i) => {
      const ox = pad + (i % 2) * (cw + pad), oy = pad + Math.floor(i / 2) * (ch + pad);
      for (let y = 0; y < k.h; y++) for (let x = 0; x < k.w; x++) { const s = (y * k.w + x) * 4, d = ((oy + y) * g.w + ox + x) * 4; g.data[d] = k.data[s + 2]; g.data[d + 1] = k.data[s + 1]; g.data[d + 2] = k.data[s]; g.data[d + 3] = 255; }
      RASTER.text(g, ox + 6, oy + 6, "T" + (i + 1), 3, [255, 255, 255], [220, 38, 38]);
    });
    return { img: g, n: ks.length, t: ks.map((k) => k.t), cuts: ks.map((k) => !!k.cut) };
  }
  return {
    start, stop, view, act, since, wait, grayOf, inAd, iconOf, live: () => on, freshWindows, focused, streams, streamGrid, image, screen, hold, held: () => held, taskStart, use, _barLike: barLike, _hangsUnder: hangsUnder, _npDoc: npDoc,
    engine: () => eng, get: (id) => (eng ? eng.get(id) : null), settle: (o2) => (eng ? eng.settle(o2) : Promise.resolve({ changed: false })),
    stats: () => ({ ...stat, avgMs: stat.frames ? Math.round((stat.ms / stat.frames) * 10) / 10 : 0, ocrAvgMs: stat.ocrCalls ? Math.round(stat.ocrMs / stat.ocrCalls) : 0, modelAvgMs: stat.model ? Math.round(stat.modelMs / stat.model) : 0, winAvgMs: stat.winCalls ? Math.round(stat.winMs / stat.winCalls) : 0, fps, entities: eng ? eng.stats().entities : 0, pending: eng ? eng.stats().pending : 0 }),
  };
}

module.exports = { create };
