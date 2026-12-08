// 慧眼 · 屏幕世界模型：把屏幕记成一张「元素表」（每个字块、按钮、输入框、图标都有稳定编号、位置、上面的字、从哪看出来的），
//   不是每一步都从头看一遍——像人一样，只留意「哪里变了」，只把变了的那几块重新看。
//
//   三路看见、合成一张表（视觉为主、端口为辅）：
//     · 认字（Windows 自带 OCR）：屏幕上所有的字和位置——自己画界面的软件（酷狗、新版微信、游戏启动器）也读得出来
//     · 框东西（本地 CV，core/uidetect.js）：像按钮、图标、输入框的那些块
//     · 端口（Windows UI Automation）：软件自己报的控件名字、种类、输入框里的值——有就拿来校名字、补漏，没有也不影响
//   合并规则：字落在一个框里 → 这个框就是「写着这几个字的按钮」；UIA 报的控件和看到的块重合 → 给它补上名字和种类；
//            UIA 报了但看不出来的（被挡住的不算）→ 也记一笔
//   编号稳定：同一个东西换一张截图还是同一个编号（位置差不多 / 字一样），大模型说「点 12 号」不会点错
//
//   找东西（resolve）：按 sight-relate.js 拆出来的条件打分——字像不像、种类对不对、在不在要的区域、和锚点的位置关系、第几个——
//   拿得准就直接给坐标（不用看图模型）；拿不准就说清楚「在哪一小块里、有哪几个候选」，交给 sight-gaze.js 让看图模型只看那一小块
"use strict";
const FRAME = require("./sight-frame");
const TXT = require("./sight-text");
const RELATE = require("./sight-relate");

const UIA_KIND = { 按钮: "button", 输入框: "input", 下拉框: "combo", 链接: "link", 列表项: "item", 菜单: "menu", 标签页: "tab", 勾选框: "check", 单选: "radio", 树节点: "item", 数据项: "item", 滑块: "slider", 文档: "doc", 菜单栏: "menubar" };
const CLICKY = new Set(["button", "input", "combo", "link", "item", "menu", "tab", "check", "radio", "icon", "toggle", "slider"]);
// 要的种类 vs 看到的种类：合不合得上（1 正好 / 0.85 差不多 / 0.6 不太像）
function kindFit(want, got, iconish) {
  if (!want) return 1;
  if (want === got) return 1;
  const fam = { button: ["icon", "item", "tab", "menu", "link", "toggle"], icon: ["button"], input: ["combo", "bar"], item: ["text", "link", "button"], tab: ["button", "item", "text"], menu: ["item", "button", "text"], link: ["text", "item"], check: ["button"], radio: ["button"], combo: ["input", "button"] };
  if ((fam[want] || []).includes(got)) return 0.85;
  if (got === "text" && want !== "input") return 0.85;      // 按钮上的字本身：点字也是点按钮
  return 0.55;
}
const cx = (b) => b.x + b.w / 2, cy = (b) => b.y + b.h / 2;
const area = (b) => Math.max(0, b.w) * Math.max(0, b.h);
function inter(a, b) { const x0 = Math.max(a.x, b.x), y0 = Math.max(a.y, b.y), x1 = Math.min(a.x + a.w, b.x + b.w), y1 = Math.min(a.y + a.h, b.y + b.h); return x1 > x0 && y1 > y0 ? (x1 - x0) * (y1 - y0) : 0; }
const iou = (a, b) => { const i = inter(a, b); return i ? i / (area(a) + area(b) - i) : 0; };
const covers = (a, b) => { const i = inter(a, b); return i ? i / Math.max(1, area(b)) : 0; };   // b 有多少落在 a 里
const inside = (b, r) => cx(b) >= r.x && cx(b) <= r.x + r.w && cy(b) >= r.y && cy(b) <= r.y + r.h;
const vOverlap = (a, b) => { const y0 = Math.max(a.y, b.y), y1 = Math.min(a.y + a.h, b.y + b.h); return y1 > y0 ? (y1 - y0) / Math.min(a.h, b.h) : 0; };
const hOverlap = (a, b) => { const x0 = Math.max(a.x, b.x), x1 = Math.min(a.x + a.w, b.x + b.w); return x1 > x0 ? (x1 - x0) / Math.min(a.w, b.w) : 0; };
function isect(a, b) { const x0 = Math.max(a.x, b.x), y0 = Math.max(a.y, b.y), x1 = Math.min(a.x + a.w, b.x + b.w), y1 = Math.min(a.y + a.h, b.y + b.h); return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null; }
function mergeRects(rs) {
  const out = rs.map((r) => ({ ...r }));
  for (let again = true; again;) {
    again = false;
    for (let i = 0; i < out.length && !again; i++) for (let j = i + 1; j < out.length; j++) {
      if (inter(out[i], out[j]) > 0) { const a = out[i], b = out[j], x0 = Math.min(a.x, b.x), y0 = Math.min(a.y, b.y); out[i] = { x: x0, y: y0, w: Math.max(a.x + a.w, b.x + b.w) - x0, h: Math.max(a.y + a.h, b.y + b.h) - y0 }; out.splice(j, 1); again = true; break; }
    }
  }
  return out;
}
// 在窗口的哪一片：顶部栏 / 底部栏 / 左侧栏 / 右侧栏 / 主区域（pc_see 和大脑 core/brain.js 都按这个分）
const ZONES = ["顶部栏", "左侧栏", "主区域", "右侧栏", "底部栏"];
function ZONE(e, base) { const fx = (cx(e.box) - base.x) / base.w, fy = (cy(e.box) - base.y) / base.h; return fy < 0.12 ? "顶部栏" : fy > 0.88 ? "底部栏" : fx < 0.2 ? "左侧栏" : fx > 0.8 ? "右侧栏" : "主区域"; }
const HEADER = /^(#|序号|标题|歌曲|歌名|歌手|时长|专辑|名称|名字|大小|修改日期|日期|类型|操作|状态|作者|时间|来源|热度|播放量)$/;

function create(o = {}) {
  const now = o.now || (() => Date.now());
  let F = null, W = 0, H = 0, gen = 0, nextId = 1, mask = [], win = null, title = "", lastUiaAt = 0;
  const els = new Map();
  let reported = new Map();   // describe 上次报给大模型的：编号 → 字（下次只报变化）
  const stat = { updates: 0, full: 0, partial: 0, same: 0, ocrPx: 0, ocrCalls: 0, cvCalls: 0, uiaCalls: 0, minted: 0, last: null };

  const label = (e) => e.name || e.text || e.lex || "";
  function add(e, reuse) {
    if (!reuse) stat.minted++;   // 新编号：同一个东西每一眼都换新号，模型手里的 #编号就一直失效（诊断日志看这个数）
    e.id = reuse || nextId++; e.seen = gen; if (!e.born) e.born = gen;
    e.label = label(e); els.set(e.id, e); return e;
  }
  // 新看到的东西 → 找回旧编号（同一个东西）
  function matchOld(e, pool) {
    let best = null, bs = 0;
    for (const o2 of pool) {
      if (o2.taken) continue;
      const fam = (o2.kind === "text") === (e.kind === "text");
      const ov = iou(e.box, o2.box);
      const sameTxt = e.text && o2.text && TXT.norm(e.text) === TXT.norm(o2.text);
      const close = Math.hypot(cx(e.box) - cx(o2.box), cy(e.box) - cy(o2.box)) < Math.max(24, Math.min(e.box.h, o2.box.h));
      const s = (fam ? ov : ov * 0.5) + (sameTxt && close ? 0.6 : 0) + (sameTxt ? 0.1 : 0);
      if (s > bs) { bs = s; best = o2; }
    }
    if (best && bs >= 0.5) { best.taken = true; return best; }
    return null;
  }

  // ---------------- 更新 ----------------
  // inp：{ F 指纹, frame 截图(BGRA，CV 和图标词典要用), ocr(rect)→[{text,x,y,w,h,conf}], cv(frame,rect)→[{x,y,w,h,kind,score}] 像素,
  //        uia()→{window, items:[{type,name,value,x,y,w,h(0~1),cover}]}, win 要操作的窗口矩形(像素), title, full 强制从头看, mask 不看的区域 }
  async function update(inp = {}) {
    const t0 = now(); gen++; stat.updates++;
    const st = { gen, mode: "same", regions: 0, dirty: 0, ocrPx: 0, ocrMs: 0, cvMs: 0, uiaMs: 0, ms: 0, added: 0, removed: 0 };
    if (inp.mask) mask = inp.mask;
    if (inp.win !== undefined) win = inp.win;
    if (inp.title !== undefined) title = inp.title || "";
    const NF = inp.F;
    const sizeChanged = !NF || !F || NF.w !== W || NF.h !== H;
    const dirty = !sizeChanged ? FRAME.diff(F, NF, mask) : null;
    const full = !!inp.full || sizeChanged || dirty == null || FRAME.frac(dirty, NF) > (o.fullFrac || 0.35);
    if (NF) { F = NF; W = NF.w; H = NF.h; }
    let regions = full ? [{ x: 0, y: 0, w: W, h: H }] : FRAME.rects(dirty, F, 1);
    // 低配电脑：只看要操作的那个窗口（clip）；变了的区域往外扩到整行字（expand），免得一行字被切成半截认
    if (inp.expand && !full) regions = mergeRects(regions.map((r) => inp.expand(r, els)));
    if (inp.clip) regions = regions.map((r) => isect(r, inp.clip)).filter((r) => r && r.w >= 8 && r.h >= 8);
    st.dirty = dirty ? dirty.length : -1;
    const uiaStale = inp.uia && (now() - lastUiaAt > (o.uiaMaxAge || 4000));
    if (!full && !regions.length && !uiaStale) { stat.same++; st.ms = now() - t0; stat.last = st; return st; }
    st.mode = full ? "full" : regions.length ? "partial" : "uia"; st.regions = regions.length;
    if (full) stat.full++; else if (regions.length) stat.partial++;

    // 1. 旧的、落在变了的区域里的视觉元素：拿掉（等下重新看；同一个东西会找回旧编号）
    const gone = [];
    for (const e of [...els.values()]) {
      if (e.src.uia && !e.src.ocr && !e.src.cv) continue;                    // 纯 UIA 的，跟着 UIA 一起刷新
      if ((full && !inp.clip) || regions.some((r) => covers(r, e.box) > 0.4) || (full && inp.clip && covers(inp.clip, e.box) <= 0.4)) { els.delete(e.id); gone.push(e); }
    }
    // 2. 视觉：每块变了的区域认字 + 框东西
    const fresh = [];
    for (const r of regions) {
      if (inp.ocr) {
        const t1 = now();
        let lines = [];
        try { lines = (await inp.ocr(r)) || []; } catch (e) { lines = []; st.ocrErr = String(e.message || e).slice(0, 80); }
        st.ocrMs += now() - t1; st.ocrPx += r.w * r.h; stat.ocrPx += r.w * r.h; stat.ocrCalls++;
        for (const ln of lines) {
          const text = TXT.compact(ln.text); if (!TXT.norm(text) && !/[^\s]/.test(text)) continue;
          const box = { x: ln.x, y: ln.y, w: Math.max(2, ln.w), h: Math.max(2, ln.h) };
          if (mask.some((m) => covers(m, box) > 0.5)) continue;
          fresh.push({ kind: "text", text, box, src: { ocr: ln.conf == null ? 0.9 : ln.conf } });
        }
      }
      if (inp.cv && inp.frame) {
        const t1 = now(); let boxes = [];
        try { boxes = inp.cv(inp.frame, r) || []; } catch (e) { boxes = []; }
        st.cvMs += now() - t1; stat.cvCalls++;
        for (const b of boxes) { const box = { x: b.x, y: b.y, w: b.w, h: b.h }; if (mask.some((m) => covers(m, box) > 0.5)) continue; fresh.push({ kind: b.kind || "button", box, src: { cv: b.score == null ? 0.5 : b.score / 100 } }); }
      }
    }
    // 3. 本地 CV 把字的笔画框成了小块（落在一段字里面的）：不是控件，丢掉
    const texts0 = fresh.filter((e) => e.kind === "text");
    for (let i = fresh.length - 1; i >= 0; i--) { const c = fresh[i]; if (c.kind !== "text" && texts0.some((t) => covers(t.box, c.box) > 0.6 && area(c.box) < area(t.box) * 1.5)) fresh.splice(i, 1); }
    //    字下面紧贴着的一道细线（链接的下划线）：也不是控件
    for (let i = fresh.length - 1; i >= 0; i--) { const c = fresh[i]; if (c.kind === "text") continue; const thin = c.box.h <= 14 && c.box.w >= c.box.h * 1.4; if (thin && texts0.some((t) => c.box.y >= t.box.y + t.box.h * 0.6 && c.box.y <= t.box.y + t.box.h + 4 && Math.min(c.box.x + c.box.w, t.box.x + t.box.w) - Math.max(c.box.x, t.box.x) >= c.box.w * 0.7)) fresh.splice(i, 1); }
    //    字落在框里：这个框就是「写着这几个字」的控件；字块记下属于谁
    const ctrls = fresh.filter((e) => e.kind !== "text");
    for (const t of fresh.filter((e) => e.kind === "text")) {
      let best = null, ba = Infinity;
      for (const c of ctrls) {
        if (covers(c.box, t.box) < 0.7) continue;
        const a = area(c.box);
        if (a > area(t.box) * 30 || c.box.h > t.box.h * 4.5) continue;      // 太大的框是面板，不是这几个字的按钮
        if (a < ba) { ba = a; best = c; }
      }
      if (best) { best.text = best.text ? best.text + " " + t.text : t.text; t.ownerRef = best; if (best.kind === "icon") best.kind = "button"; }
    }
    // 4. 找回旧编号、放进表里。记住它以前写着什么（搜索框打了字以后占位字没了，但它还是那个搜索框——人也是这么记的）
    //    这次新框出来的、和没重看的旧东西几乎重合的（同一个图标两种框法），不重复记
    const keep = [...els.values()].filter((x) => x.kind !== "text");
    //    只算大小差不多的（面积差不到 2.5 倍）：一整条侧栏罩着里面的小图标不算「重复」——不然鼠标移上去、那一块重看以后，侧栏里的图标全没了
    const dup = (x, e) => (covers(x.box, e.box) > 0.7 || covers(e.box, x.box) > 0.7) && Math.max(area(x.box), area(e.box)) <= Math.min(area(x.box), area(e.box)) * 2.5;
    for (let i = fresh.length - 1; i >= 0; i--) { const e = fresh[i]; if (e.kind !== "text" && keep.some((x) => dup(x, e))) fresh.splice(i, 1); }
    for (const e of fresh) {
      const old = matchOld(e, gone);
      if (old) {
        // 图标认出来的名字先不继承：同一个位置的图标可能换了样子（▶ 点完变成 ⏸）。先记着，等 sight.js 重新算长相，长得一样才接着用
        if (e.kind !== "text" && (old.lex || old.sig)) e.prev = { sig: old.sig || null, lex: old.lex || null, dist: old.src.lex, entry: old.lexEntry || null, how: old.how || "lex" };
        const was = [...(old.text && TXT.norm(old.text) !== TXT.norm(e.text || "") ? [old.text] : []), ...(old.was || [])];
        if (was.length) e.was = [...new Set(was)].slice(0, 3);
      }
      add(e, old ? old.id : 0);
    }
    for (const e of fresh) if (e.ownerRef) { e.owner = e.ownerRef.id; delete e.ownerRef; }
    st.added = fresh.filter((e) => e.born === gen).length; st.removed = gone.filter((g) => !g.taken).length;

    // 5. 端口：UIA 报的控件——补名字、补种类、补漏（有变化或者隔一会儿才读一次，读一次几十毫秒）
    if (inp.uia && (full || regions.length || uiaStale)) {
      const t1 = now(); let r = null;
      try { r = await inp.uia(); } catch (e) { r = null; st.uiaErr = String(e.message || e).slice(0, 80); }
      st.uiaMs = now() - t1; lastUiaAt = now(); stat.uiaCalls++;
      if (r && Array.isArray(r.items)) {
        if (r.window) title = r.window;
        // 旧的 UIA 标注全清掉，按这次的重来
        const oldUia = [];
        for (const e of [...els.values()]) {
          if (e.src.uia && !e.src.ocr && !e.src.cv) { els.delete(e.id); oldUia.push(e); continue; }
          if (e.src.uia) { delete e.src.uia; delete e.name; delete e.uiaType; delete e.value; e.label = label(e); }
        }
        const vis = [...els.values()];
        for (const it of r.items) {
          if (it.cover) continue;
          const box = { x: it.x * W, y: it.y * H, w: it.w * W, h: it.h * H };
          if (box.w < 3 || box.h < 3) continue;
          if (mask.some((m) => covers(m, box) > 0.5)) continue;
          const kind = UIA_KIND[it.type] || "button";
          // 和看到的块重合：补上名字（文字块就挂到它所属的控件上）
          let best = null, bs = 0;
          for (const e of vis) {
            const s = e.kind === "text" ? (covers(box, e.box) > 0.8 && area(box) < area(e.box) * 40 ? 0.55 : 0) : Math.max(iou(box, e.box), covers(box, e.box) > 0.85 && covers(e.box, box) > 0.5 ? 0.6 : 0);
            if (s > bs) { bs = s; best = e; }
          }
          if (best && bs >= 0.5 && best.kind !== "text") {
            best.src.uia = true; if (it.name) best.name = it.name; best.uiaType = it.type; if (it.value != null) best.value = it.value;
            if (best.kind === "button" || best.kind === "icon" || best.kind === "bar") best.kind = kind === "button" && best.kind === "icon" ? "icon" : kind;
            best.label = label(best);
          } else {
            const e = { kind, name: it.name || "", box, src: { uia: true }, uiaType: it.type, ...(it.value != null ? { value: it.value } : {}) };
            const old = matchOld(e, oldUia); add(e, old ? old.id : 0);
            if (best && best.kind === "text") best.owner = e.id;
          }
        }
      }
    }
    for (const g of gone) delete g.taken;
    st.ms = now() - t0; stat.last = st;
    return st;
  }

  // ---------------- 查 ----------------
  const visible = () => [...els.values()].filter((e) => !mask.some((m) => covers(m, e.box) > 0.5));
  function list(scope) {
    const r = scope || null;
    return visible().filter((e) => !r || inside(e.box, r)).sort((a, b) => (Math.abs(cy(a.box) - cy(b.box)) < Math.min(a.box.h, b.box.h) * 0.5 ? cx(a.box) - cx(b.box) : cy(a.box) - cy(b.box)));
  }
  // 一段字在不在屏幕上（等「出现 / 消失」用）：返回找到的元素
  function has(text, scope) {
    const out = [];
    for (const e of list(scope)) { const l = e.label || e.value || ""; if (l && (TXT.contains(l, text) || TXT.sim(text, l) >= 0.9 || (e.value && TXT.contains(e.value, text)))) out.push(e); }
    return out;
  }
  // 区域：屏幕 / 窗口的哪一片
  function regionRect(reg, base) {
    const b = base || { x: 0, y: 0, w: W, h: H };
    const f = { "top-left": [0, 0, 0.5, 0.33], "top-right": [0.5, 0, 0.5, 0.33], "bottom-left": [0, 0.67, 0.5, 0.33], "bottom-right": [0.5, 0.67, 0.5, 0.33],
      top: [0, 0, 1, 0.22], bottom: [0, 0.78, 1, 0.22], left: [0, 0, 0.3, 1], right: [0.7, 0, 0.3, 1], center: [0.2, 0.2, 0.6, 0.6] }[reg];
    if (!f) return null;
    return { x: b.x + f[0] * b.w, y: b.y + f[1] * b.h, w: f[2] * b.w, h: f[3] * b.h };
  }
  // 列表：先按纵向位置分行；再找「列对得上、间距差不多」的最长一串行当列表（表头、标题、侧边栏的字都不算进来）
  //   两行算同一个列表：各自的元素左边对齐（差 10 像素以内）的至少 2 列、而且占多的那行的六成；只有一列的行：左边对齐、宽度差不多
  //   找到以后，列表的左右范围以外的东西（和某一行碰巧一样高的侧边栏文字）从行里去掉
  function rows(scope) {
    const SW = scope ? scope.w : W, SH = scope ? scope.h : H;
    const pool = list(scope).filter((e) => e.kind !== "bar" && e.box.h < SH * 0.15 && !(e.kind !== "text" && e.box.w > SW * 0.6) && !(e.kind === "text" && e.owner && els.has(e.owner)));
    pool.sort((a, b) => cy(a.box) - cy(b.box));
    const R = [];
    for (const e of pool) {
      const r = R.find((q) => Math.abs(cy(e.box) - q.cy) <= Math.max(5, 0.4 * Math.min(e.box.h, q.h)));
      if (r) { r.items.push(e); r.y0 = Math.min(r.y0, e.box.y); r.y1 = Math.max(r.y1, e.box.y + e.box.h); r.cy = (r.y0 + r.y1) / 2; r.h = r.y1 - r.y0; }
      else R.push({ items: [e], y0: e.box.y, y1: e.box.y + e.box.h, cy: cy(e.box), h: e.box.h });
    }
    for (const r of R) r.items.sort((a, b) => a.box.x - b.box.x);
    R.sort((a, b) => a.cy - b.cy);
    const match = (a, b) => a.items.filter((e) => b.items.some((f) => Math.abs(f.box.x - e.box.x) <= 10)).length;
    const aligned = (a, b) => {
      const la = a.items.length, lb = b.items.length;
      if (la === 1 && lb === 1) { const p = a.items[0].box, q = b.items[0].box; return Math.abs(p.x - q.x) <= 10 && Math.abs(p.w - q.w) <= Math.max(p.w, q.w) * 0.6 + 20; }
      const m = Math.min(match(a, b), match(b, a));
      return m >= 2 && m >= 0.6 * Math.max(la, lb) - 0.01;
    };
    const textual = (r) => r.items.some((e) => e.kind === "text" || e.kind === "item");
    let best = [], bestScore = 0;
    for (let i = 0; i < R.length; i++) {
      if (!textual(R[i])) continue;
      const chain = [R[i]];
      for (let j = i + 1; j < R.length; j++) {
        const last = chain[chain.length - 1], gap = R[j].cy - last.cy;
        const g0 = chain.length >= 2 ? last.cy - chain[chain.length - 2].cy : null;
        if (g0 != null && gap > g0 * 1.3 + 6) break;                                   // 再往下隔太远：列表到头了
        if (!textual(R[j]) || !aligned(last, R[j])) continue;                          // 中间夹着别的（侧边栏的一项）：跳过它
        if (g0 != null && Math.abs(gap - g0) > Math.max(6, g0 * 0.25)) continue;
        if (gap > SH * 0.2 || Math.abs(R[j].h - last.h) > Math.max(8, last.h * 0.6)) continue;
        chain.push(R[j]);
      }
      const cols = chain.reduce((sum, r) => sum + r.items.length, 0) / chain.length;
      const score = chain.length >= 2 ? chain.length * (1 + 0.3 * Math.min(6, cols)) : 0;
      if (score > bestScore) { bestScore = score; best = chain; }
    }
    if (!best.length) return R.filter(textual).slice(0, 1);
    // 列：各行元素的左边 x 聚成几列，大多数行（六成以上）都有的才算列表自己的列；列表的左右范围就是这些列的范围
    //   （侧边栏的字和某几行碰巧一样高、彼此也对得上，但只出现在一部分行里，不算）
    const colsX = [];
    for (const r of best) for (const e of r.items) { let c = colsX.find((q) => Math.abs(q.x - e.box.x) <= 10); if (!c) colsX.push((c = { x: e.box.x, rows: new Set(), r: 0 })); c.rows.add(r); c.r = Math.max(c.r, e.box.x + e.box.w); }
    const main = colsX.filter((c) => c.rows.size >= Math.max(2, best.length * 0.6));
    const x0 = main.length ? Math.min(...main.map((c) => c.x)) : -Infinity, x1 = main.length ? Math.max(...main.map((c) => c.r)) : Infinity;
    let out = best.map((r) => { const items = r.items.filter((e) => e.box.x >= x0 - 12 && e.box.x + e.box.w <= x1 + 12); return { items, y0: r.y0, y1: r.y1, cy: r.cy, h: r.h, x0: items.length ? Math.min(...items.map((e) => e.box.x)) : 0, x1: items.length ? Math.max(...items.map((e) => e.box.x + e.box.w)) : 0 }; }).filter((r) => r.items.length);
    // 表头不算第一行：字全是「歌曲 歌手 时长」这种；或者明显比下面的行少东西（下面八成的行都有的那一列它没有）
    if (out.length >= 3) {
      const h0 = out[0], rest = out.slice(1), med = rest.map((r) => r.items.length).sort((a, b) => a - b)[rest.length >> 1];
      const words = h0.items.filter((e) => e.kind === "text");
      const missing = main.some((c) => [...c.rows].filter((r) => rest.some((q) => q.y0 === r.y0)).length >= rest.length * 0.8 && !h0.items.some((e) => Math.abs(e.box.x - c.x) <= 10));
      if ((words.length && words.every((e) => HEADER.test(TXT.norm(e.text || "")))) || (h0.items.length < med * 0.75 && missing)) out = rest;
    }
    return out;
  }

  // 字的分：看三个名字（UIA 名、OCR 字、图标词典叫法）取最好的；还试「整句」
  //   noWas：只算现在写着的字（不算以前写着的），看一个候选是不是「只因为以前写着这个字」才像
  function textScore(P, e, noWas) {
    const names = [e.name, e.text, e.lex].filter(Boolean);
    if (e.was && !noWas) for (const w of e.was) names.push({ was: w });
    if (!names.length) return 0;
    let s = 0;
    const ws = [P.quoted, P.target, P.whole && P.whole !== P.target ? P.whole : null, P.literal && P.literal !== P.target ? P.literal : null].filter(Boolean);
    for (const w of ws) for (const n0 of names) {
      const n = typeof n0 === "string" ? n0 : n0.was;
      let v = TXT.sim(w, n);
      if (typeof n0 !== "string") v *= 0.9;                                    // 以前写着的：略打折
      if (w === P.quoted && TXT.norm(w) === TXT.norm(n)) v = 1.02;
      if (P.literal && w !== P.literal && w !== P.quoted) v *= 0.97;          // 去掉了「点 / 打开」这类会连成词的动作：原样的说法略优先（「点赞」按钮 > 「赞」）
      if (n === e.lex) v *= Math.max(0.75, 1 - (e.src.lex || 0));            // 词典认的：越像越可信
      if (w === P.whole && w !== P.target) v *= 0.98;
      if (v > s) s = v;
    }
    return s;
  }
  function geo(rel, a, e) {
    if (!rel || !a) return 1;
    const A = a.box, B = e.box;
    if (e.id === a.id) return 0;
    const dx = cx(B) - cx(A), dy = cy(B) - cy(A), d = Math.hypot(dx, dy), unit = Math.max(40, A.h * 2);
    switch (rel) {
      case "right": return B.x >= A.x + A.w * 0.6 && vOverlap(A, B) > 0.2 ? Math.max(0.55, 1 - (B.x - A.x - A.w) / (unit * 12)) : 0.25;
      case "left": return B.x + B.w <= A.x + A.w * 0.4 && vOverlap(A, B) > 0.2 ? Math.max(0.55, 1 - (A.x - B.x - B.w) / (unit * 12)) : 0.25;
      case "above": return B.y + B.h <= A.y + A.h * 0.5 && (hOverlap(A, B) > 0.2 || Math.abs(dx) < unit * 2) ? Math.max(0.55, 1 - -dy / (unit * 10)) : 0.25;
      case "below": return B.y >= A.y + A.h * 0.5 && (hOverlap(A, B) > 0.2 || Math.abs(dx) < unit * 2) ? Math.max(0.55, 1 - dy / (unit * 10)) : 0.25;
      case "in": return covers(A, B) > 0.7 || (vOverlap(A, B) > 0.5 && Math.abs(dy) < A.h) ? 1 : Math.max(0.3, 1 - d / (unit * 8));
      default: return vOverlap(A, B) > 0.5 ? Math.max(0.6, 1 - Math.abs(dx) / (unit * 15)) : Math.max(0.3, 1 - d / (unit * 6));   // near：同一行最好
    }
  }

  // 找：返回 { best, cands, confident, margin, need（拿不准时让看图模型看哪一块、挑哪几个）, why }
  function resolve(query, opt = {}) {
    const P = typeof query === "string" ? RELATE.parse(query) : query;
    const base = opt.scope || win || null;
    const area0 = P.region ? regionRect(P.region, base) : null;
    let pool = list(P.scope === "desktop" || P.scope === "taskbar" ? null : base);
    if (P.scope === "taskbar") pool = pool.filter((e) => cy(e.box) > H * 0.9);
    // 锚点：先把「搜索框右边的放大镜」里的「搜索框」找到
    let anchor = null, anchorWhy = "";
    if (P.anchor) {
      const ar = resolve(P.anchor, { ...opt, depth: (opt.depth || 0) + 1 });
      if (ar.best && ar.best.score >= 0.6) anchor = ar.best.el; else anchorWhy = "锚点「" + (P.anchor.target || P.anchor.raw) + "」没认出来";
    }
    // 第几个
    if (P.ordinal != null) return ordinal(P, pool, anchor, area0, base);
    const hasText = !!TXT.norm(P.target) || !!P.quoted;
    const scored = [];
    for (const e of pool) {
      let t = hasText ? textScore(P, e) : (P.kind ? 0.9 : 0);
      if (hasText && t < 0.45) continue;
      const k = kindFit(P.kind, e.kind, P.iconish);
      const g = anchor ? geo(P.rel, anchor, e) : (P.anchor ? 0.85 : 1);
      const r = area0 ? (inside(e.box, area0) ? 1 : 0.45) : 1;
      let s = t * k * g * r;
      if (CLICKY.has(e.kind) && e.kind !== "text") s += 0.03;               // 一样像：能点的控件优先于纯文字
      if (e.kind === "text" && e.owner && els.has(e.owner)) s -= 0.04;        // 字有主人：让给主人
      if (e.cover) s *= 0.3;
      if (e.tipOf && e.tipOf !== e.id && els.has(e.tipOf)) s *= 0.4;         // 鼠标移上去冒出的提示：是那个图标的名字条，不是要点的东西
      scored.push({ el: e, score: Math.round(s * 1000) / 1000, t, k, g, r });
    }
    // 字对不上任何东西，但要的是一种控件（「搜索框」里已经打了别的字）：这一片里这种控件只有一个，就是它
    if (!scored.length && hasText && P.kind && P.kind !== "button" && P.kind !== "icon") {
      const same = pool.filter((e) => kindFit(P.kind, e.kind) >= 0.99 && (!area0 || inside(e.box, area0)) && !e.cover);
      if (same.length === 1) scored.push({ el: same[0], score: 0.8, t: 0, k: 1, g: 1, r: 1, only: true });
    }
    scored.sort((a, b) => b.score - a.score);
    // 主人和它身上的字算一个候选（别因为两个都像就觉得拿不准）
    const cands = [];
    for (const c of scored) { if (cands.some((x) => x.el.id === c.el.owner || c.el.id === x.el.owner)) continue; cands.push(c); if (cands.length >= 8) break; }
    const best = cands[0] || null, second = cands[1] || null;
    const margin = best ? best.score - (second ? second.score : 0) : 0;
    // 第二个只是「以前写着这个字」（列表重新排了序，原来「稻香」那个位置现在写着「告白气球」），而第一个现在就写着它：不算拿不准
    const onlyWas = (c) => !!(c && hasText && c.el.was && textScore(P, c.el, true) < 0.9);
    const confident = !!best && best.score >= (opt.minScore || 0.78) && (margin >= 0.12 || best.score >= 0.97 && (!second || second.score < 0.9 || (onlyWas(second) && !onlyWas(best))));
    let need = null;
    if (!confident) {
      // 交给看图模型：看哪一块（锚点附近 / 要的区域 / 候选凑在一起的那片 / 窗口）、挑哪几个（候选 + 那块里没名字的图标）
      let zone = area0 || null;
      if (anchor) { const A = anchor.box, pad = Math.max(120, A.h * 6); zone = P.rel === "right" ? { x: A.x, y: A.y - A.h * 2, w: pad * 4, h: A.h * 5 } : P.rel === "left" ? { x: A.x - pad * 4, y: A.y - A.h * 2, w: pad * 4 + A.w, h: A.h * 5 } : { x: A.x - pad, y: A.y - pad, w: A.w + pad * 2, h: A.h + pad * 2 }; }
      if (!zone && cands.length) { const top = cands.slice(0, 5).map((c) => c.el.box); const x0 = Math.min(...top.map((b) => b.x)), y0 = Math.min(...top.map((b) => b.y)), x1 = Math.max(...top.map((b) => b.x + b.w)), y1 = Math.max(...top.map((b) => b.y + b.h)); zone = { x: x0 - 40, y: y0 - 40, w: x1 - x0 + 80, h: y1 - y0 + 80 }; }
      zone = clip(zone || base || { x: 0, y: 0, w: W, h: H });
      const icons = pool.filter((e) => inside(e.box, zone) && e.kind !== "text" && !e.label && (P.iconish || P.kind === "icon" || P.kind === "button" || !hasText));
      const marks = [...cands.filter((c) => inside(c.el.box, zone)).map((c) => c.el), ...icons].filter((e, i, a) => a.indexOf(e) === i).slice(0, 12);
      need = { zone, marks };
    }
    return { best, cands, confident, margin: Math.round(margin * 1000) / 1000, need, P, why: anchorWhy || (best ? (best.only ? `这一片只有这一个${{ input: "输入框", combo: "下拉框", check: "勾选框", tab: "标签页", link: "链接" }[P.kind] || P.kind}` : `字 ${best.t.toFixed(2)} 种类 ${best.k} 位置 ${best.g.toFixed(2)} 区域 ${best.r}`) : "屏幕上没有像的") };
  }
  function clip(r) { const x = Math.max(0, Math.min(W - 1, r.x)), y = Math.max(0, Math.min(H - 1, r.y)); return { x, y, w: Math.max(1, Math.min(W - x, r.w - (x - r.x))), h: Math.max(1, Math.min(H - y, r.h - (y - r.y))) }; }

  // 第几个：先认出「一类东西」（列表的行 / 某种控件 / 写着某段字的），按阅读顺序数
  function ordinal(P, pool, anchor, area0, base) {
    const zone = anchor && P.rel === "in" ? { x: anchor.box.x - 10, y: anchor.box.y - 10, w: Math.max(anchor.box.w + 20, (base || { w: W }).w * 0.5), h: H } : area0 || base || null;
    const hasText = !!TXT.norm(P.target);
    const kindGroup = P.group && /^(按钮|图标|输入框|菜单项?|标签页?|链接)$/.test(P.group);
    let seq = [], unit = "";
    if (kindGroup || (!P.group && !hasText && P.kind)) {
      const want = P.kind || { 按钮: "button", 图标: "icon", 输入框: "input", 菜单: "menu", 菜单项: "menu", 标签: "tab", 标签页: "tab", 链接: "link" }[P.group];
      seq = list(zone).filter((e) => kindFit(want, e.kind) >= 0.99 && !e.cover).map((e) => ({ el: e })); unit = "个" + (P.group || want);
    } else if (hasText && !P.group) {
      // 数「写着某段字的」：只数现在写着的；一个都没有，才数以前写着的（搜索框打了字以后占位字没了）。
      // 列表重新排了序，原来写「稻香」的那一格现在写着「晴天」：它不能还算一个「稻香」，不然「第二个稻香」会点到晴天
      const all = list(zone).map((e) => ({ el: e, t: textScore(P, e) })).filter((c) => c.t >= 0.8 && !(c.el.kind === "text" && c.el.owner && els.has(c.el.owner)));
      const now = all.filter((c) => !c.el.was || textScore(P, c.el, true) >= 0.8);
      seq = now.length ? now : all; unit = "个「" + P.target + "」";
    } else {
      const rs = rows(zone);
      seq = rs.map((r) => ({ row: r })); unit = "行";
    }
    const n = P.ordinal === -1 ? seq.length : P.ordinal;
    const pick = seq[n - 1];
    if (!pick) return { best: null, cands: [], confident: false, margin: 0, need: null, P, why: `只数到 ${seq.length} ${unit}，没有第 ${P.ordinal === -1 ? "最后" : P.ordinal} 个` };
    if (pick.el) return { best: { el: pick.el, score: 0.95, t: 1, k: 1, g: 1, r: 1 }, cands: [{ el: pick.el, score: 0.95 }], confident: true, margin: 0.5, need: null, P, why: `第 ${n} ${unit}（共 ${seq.length}）` };
    // 列表的第 n 行：要点行里的某个东西（「播放按钮」）→ 在这一行里找；没说点什么 → 点这一行的主要文字
    const row = pick.row, rowBox = { x: Math.max(0, row.x0 - 8), y: row.y0 - 4, w: row.x1 - row.x0 + 16, h: row.h + 8 };
    const rowEls = row.items;
    if (hasText) {
      const sc = rowEls.map((e) => ({ el: e, score: textScore(P, e) * kindFit(P.kind, e.kind, P.iconish) })).filter((c) => c.score >= 0.6).sort((a, b) => b.score - a.score);
      if (sc.length && (sc.length === 1 || sc[0].score - sc[1].score >= 0.1)) return { best: sc[0], cands: sc, confident: true, margin: 0.3, need: null, P, row: rowBox, why: `第 ${n} 行里的「${P.target}」` };
      // 行里没写这个字（图标按钮）：让看图模型只看这一行（很小一块，几十个 token）
      const icons = rowEls.filter((e) => e.kind !== "text").slice(0, 10);
      return { best: null, cands: sc, confident: false, margin: 0, need: { zone: clip({ x: rowBox.x, y: rowBox.y - 6, w: (base ? base.x + base.w : W) - rowBox.x, h: rowBox.h + 12 }), marks: icons }, P, row: rowBox, why: `第 ${n} 行里没写「${P.target}」，要看图认图标` };
    }
    // 这一行「本身」：从左往右第一段像名字的字（跳过序号「1」「01」、时长「04:29」、日期这种）——歌名、文件名、联系人名一般都在这
    const texts = rowEls.filter((e) => (e.kind === "text" || e.kind === "item") && e.label).sort((a, b) => a.box.x - b.box.x);
    const main = texts.find((e) => !/^[#\d\s.:：\/-]+$/.test(TXT.norm(e.label) || e.label)) || texts[0] || rowEls[0];
    return { best: { el: main, score: 0.93, t: 1, k: 1, g: 1, r: 1 }, cands: [{ el: main, score: 0.93 }], confident: true, margin: 0.5, need: null, P, row: rowBox, why: `第 ${n} 行（共 ${seq.length} 行）` };
  }

  // ---------------- 说给大模型听：屏幕上有什么（只报变化） ----------------
  //   分区：顶部栏 / 左侧栏 / 主区域 / 右侧栏 / 底部栏；每个元素「编号 [种类] 字 @x,y」（坐标按屏幕 0～1000）
  function describe(opt = {}) {
    const base = opt.scope || win || { x: 0, y: 0, w: W, h: H };
    const all = list(base).filter((e) => !(e.kind === "text" && e.owner && els.has(e.owner)) && (e.label || CLICKY.has(e.kind)));
    const zoneOf = (e) => ZONE(e, base);
    const KN = { text: "字", button: "按钮", input: "输入框", icon: "图标", item: "列表项", tab: "标签", menu: "菜单", link: "链接", check: "勾选", radio: "单选", combo: "下拉", slider: "滑块", bar: "条", doc: "文档", menubar: "菜单栏", toggle: "开关" };
    // 一个东西后面附的小注：灰字 / 蓝字（同一列里有的灰有的不灰才说）、像是关闭、经验说点了会怎样（opt.note）
    const tag = (e) => {
      const t = [];
      if (e.toneNote && e.tone === "gray") t.push("灰字"); else if (e.toneNote && e.tone === "color") t.push((e.hue || "彩色") + "字");
      if (e.closeGuess) t.push("像是关闭");
      if (opt.note) { const n = opt.note(e); if (n) t.push(n); }
      return t.length ? "（" + t.join("，") + "）" : "";
    };
    const fmt = (e) => `${e.id} [${KN[e.kind] || e.kind}]${e.label ? " " + String(e.label).slice(0, 30) : ""}${e.value ? "（值：" + String(e.value).slice(0, 20) + "）" : ""}${tag(e)} @${Math.round(cx(e.box) / W * 1000)},${Math.round(cy(e.box) / H * 1000)}`;
    const zones = {}, ov = opt.overlay || null;
    // 弹窗挡着：先说弹窗（里面的东西带编号），背后被挡着的只列字、不给编号（点了也没用），没被挡着的（侧边栏、播放条）照常
    const pan = ov ? all.filter((e) => e.inPanel) : [], back = ov ? all.filter((e) => e.blocked) : [];
    for (const e of all) if (!ov || (!e.inPanel && !e.blocked)) (zones[zoneOf(e)] = zones[zoneOf(e)] || []).push(e);
    const max = opt.max || 80;
    let n = 0; const lines = [];
    if (title) lines.push("窗口：" + title);
    if (ov) {
      lines.push(`⚠ 有个弹窗挡着（背后${ov.mode === "light" ? "变白" : "变暗"}了）${ov.say ? "：「" + String(ov.say).slice(0, 24) + "」" : ""}——背后的东西现在点不了，先处理弹窗：看清它说什么，不要就关掉${ov.close ? `（关闭是 ${ov.close} 号）` : "（或者按 Esc）"}`);
      if (pan.length) { lines.push("弹窗里：" + pan.slice(0, 20).map(fmt).join("；")); n += Math.min(20, pan.length); }
      const bt = back.filter((e) => e.label).map((e) => String(e.label).slice(0, 12));
      if (bt.length) lines.push(`背后（被挡着，没编号）：${bt.slice(0, 10).join("、")}${bt.length > 10 ? `……一共 ${back.length} 个` : ""}`);
    }
    for (const z of ["顶部栏", "左侧栏", "主区域", "右侧栏", "底部栏"]) {
      if (!zones[z]) continue;
      const part = zones[z].slice(0, Math.max(4, Math.round((max * zones[z].length) / Math.max(1, all.length))));
      n += part.length;
      lines.push(`${z}：` + part.map(fmt).join("；") + (zones[z].length > part.length ? `；……还有 ${zones[z].length - part.length} 个` : ""));
    }
    // 和上次报的比：新出现的、不见了的
    const nowMap = new Map(all.map((e) => [e.id, e.label || e.kind]));
    let diffTxt = "";
    if (opt.diff && reported.size) {
      const add = all.filter((e) => !reported.has(e.id) || reported.get(e.id) !== (e.label || e.kind)).slice(0, 12).map((e) => e.label || "[" + (KN[e.kind] || e.kind) + "]");
      const del = [...reported.entries()].filter(([id]) => !nowMap.has(id)).slice(0, 12).map(([, l]) => l);
      diffTxt = add.length || del.length ? `变化：新出现 ${add.length ? add.join("、") : "无"}；不见了 ${del.length ? del.join("、") : "无"}` : "变化：和上次一样";
    }
    reported = nowMap;
    return { text: lines.join("\n") + (diffTxt ? "\n" + diffTxt : ""), count: all.length, shown: n, diff: diffTxt };
  }

  return {
    update, resolve, rows, has, list, describe, regionRect,
    get: (id) => els.get(+id) || null,
    size: () => ({ w: W, h: H }), hashes: () => F, setWin: (r, t) => { win = r; if (t != null) title = t; }, win: () => win, title: () => title,
    setMask: (m) => { mask = m || []; }, stats: () => ({ ...stat, elements: els.size }), tune: (t) => Object.assign(o, t || {}),
    // 看图模型认出一个图标叫什么：记在这个元素上（图标词典 sight-lexicon.js 另外存长期的）
    put: (e) => add(e),   // 看出来、但不是框出来的东西（没有边线的输入框、滑块）
    drop: (id) => els.delete(+id),   // 看出来的东西挪走了（滑块的拖动点换了地方）：老的那个去掉
    // 视频流说这一块是整块挪过来的（m：挪到的地方 + 挪了多少）：原来在那儿的东西跟着挪，编号、名字都不变
    shift: (m) => {
      if (!m || !(m.dx || m.dy)) return 0;
      const sx = m.x - m.dx, sy = m.y - m.dy; let n = 0;
      for (const e of els.values()) {
        const b = e.box, c = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
        if (c.x < sx || c.x > sx + m.w || c.y < sy || c.y > sy + m.h) continue;
        e.box = { ...b, x: b.x + m.dx, y: b.y + m.dy }; n++;
      }
      if (win && win.x >= sx - 2 && win.y >= sy - 2 && win.x + win.w <= sx + m.w + 2 && win.y + win.h <= sy + m.h + 2) win = { ...win, x: win.x + m.dx, y: win.y + m.dy };
      return n;
    },
    name: (id, name, how = "vlm", dist = 0.05) => { const e = els.get(+id); if (e) { e.lex = name; e.src.lex = dist; e.label = label(e); e.how = how; } return e; },
    _els: els,
  };
}

module.exports = { create, kindFit, iou, inside, covers, cx, cy, isect, mergeRects, zoneOf: ZONE, ZONES };
