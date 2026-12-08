// 慧眼 · 总入口（core/pc.js 用它）：截屏 → 只看变了的地方 → 认字 + 框东西 + 端口 → 世界模型 → 找东西 / 等画面稳 / 说给大模型听
//   ┌──────────── 每一步 ────────────┐
//   │ 视频流（sight-stream.js）：画面一变驱动就推一帧——哪几块变了   │
//   │   ↓ 手里一直是「现在」的方块指纹；要看时只同步变过的那几行像素 │
//   │ 只对变了的几块：认字（Windows 自带 OCR）、框东西（本地 CV）     │
//   │   + 端口（UI Automation 一次取回所有控件，有就用）             │
//   │   ↓ 合成世界模型（元素表，编号稳定）                           │
//   │ 找「第二首歌的播放按钮」：按字、种类、位置关系、第几个打分       │
//   │   拿得准 → 直接给坐标（不用看图模型）                          │
//   │   拿不准 → 只把那一小块（标好号）给看图模型看一眼               │
//   │   认出来的图标记进图标词典，下次本机直接认                      │
//   └──────────────────────────────┘
//   所有新本事都是「检测到才用」：Windows 小程序没编译成、OCR 没装中文语言包……就退回 core/pc.js 原来的做法
"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");
const FRAME = require("./sight-frame");
const STREAM = require("./sight-stream"); // 视网膜：屏幕是一条流进来的视频流
const WORLD = require("./sight-world");
const RELATE = require("./sight-relate");
const TXT = require("./sight-text");
const LEX = require("./sight-lexicon");
const GAZE = require("./sight-gaze");
const GOV = require("./sight-governor");
const SKILLS = require("./sight-skills");
const UIDETECT = require("./uidetect");
const RASTER = require("./raster");
const EXP = require("./exp");
const SCENE = require("./sight-scene");
const STRUCT = require("./sight-struct");
const ICONS = require("./sight-icons");   // 图标是什么意思（形状像、软件自己说的名字、学到的）
const ADS = require("./sight-ads");       // 广告
const REDRAW = require("./sight-redraw"); // 画出它理解的界面，再和真的比
const ROLES = require("./sight-roles");    // 每个东西在界面里是干什么的（角色、一组、选中 / 灰掉、颜色算哪一类）
const LANG = require("./ui-lang");        // 电脑的潜在语言

const KN = { text: "字", button: "按钮", input: "输入框", icon: "图标", item: "列表项", tab: "标签页", menu: "菜单", link: "链接", check: "勾选框", radio: "单选", combo: "下拉框", slider: "滑块", bar: "条", doc: "文档", menubar: "菜单栏", toggle: "开关" };

// 24 位 BMP（没有 LgEye 时，JS 自己把要认的那块写成图片交给 Windows OCR）
function bmp24(img) {
  const rowLen = Math.ceil((img.w * 3) / 4) * 4, size = 54 + rowLen * img.h, b = Buffer.alloc(size);
  b.write("BM", 0); b.writeUInt32LE(size, 2); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14);
  b.writeInt32LE(img.w, 18); b.writeInt32LE(img.h, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28); b.writeUInt32LE(rowLen * img.h, 34);
  for (let y = 0; y < img.h; y++) {
    const o = 54 + (img.h - 1 - y) * rowLen;
    for (let x = 0; x < img.w; x++) { const i = (y * img.w + x) * 4, j = o + x * 3; b[j] = img.data[i]; b[j + 1] = img.data[i + 1]; b[j + 2] = img.data[i + 2]; }
  }
  return b;
}
// OCR 的一行 → 按字间距切成几段：Windows OCR 会把同一行里挨得近的几个按钮（「播放全部  下载  批量操作」）、
//   列表的几列（「晴天  周杰伦  叶惠美  04:29」）连成一行；按词和词之间的空隙切开，每段是一个东西
function segments(lines, r, k) {
  const out = [];
  for (const ln of lines || []) {
    const ws = (ln.ws || []).map((a) => ({ t: String(a[0] == null ? "" : a[0]), x: r.x + a[1] / k, y: r.y + a[2] / k, w: a[3] / k, h: a[4] / k })).filter((w) => w.w > 0 && w.h > 0 && w.t);
    if (!ws.length) { if (ln.t) out.push({ text: String(ln.t), x: r.x + ln.x / k, y: r.y + ln.y / k, w: ln.w / k, h: ln.h / k }); continue; }
    ws.sort((a, b) => a.x - b.x);
    const hs = ws.map((w) => w.h).sort((a, b) => a - b), mh = hs[hs.length >> 1];
    let cur = [];
    const flush = () => {
      if (!cur.length) return;
      const x0 = Math.min(...cur.map((w) => w.x)), y0 = Math.min(...cur.map((w) => w.y)), x1 = Math.max(...cur.map((w) => w.x + w.w)), y1 = Math.max(...cur.map((w) => w.y + w.h));
      let text = "";
      for (const w of cur) text += (text && !(TXT.CJK.test(text.slice(-1)) && TXT.CJK.test(w.t[0])) ? " " : "") + w.t;
      out.push({ text, x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
      cur = [];
    };
    for (let i = 0; i < ws.length; i++) {
      if (i && ws[i].x - (ws[i - 1].x + ws[i - 1].w) > Math.max(6, mh * 0.9)) flush();
      cur.push(ws[i]);
    }
    flush();
  }
  return out;
}
const clipR = (r, W, H) => { const x = Math.max(0, Math.round(r.x)), y = Math.max(0, Math.round(r.y)); return { x, y, w: Math.max(1, Math.min(W - x, Math.round(r.w + Math.min(0, r.x)))), h: Math.max(1, Math.min(H - y, Math.round(r.h + Math.min(0, r.y)))) }; };

function create(o = {}) {
  const drv = o.driver || {};
  const log = o.log || (() => {});
  const now = o.now || (() => Date.now());
  const sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const dir = typeof o.dir === "function" ? o.dir : () => o.dir || null;
  const tmp = typeof o.tmp === "function" ? o.tmp : () => o.tmp || os.tmpdir();
  const fileIn = (name) => { const d = dir(); return d ? path.join(d, name) : null; };
  const world = WORLD.create({ now });
  const gov = GOV.create(o.governor || {});
  const lex = LEX.create({ file: () => fileIn("图标词典.json"), now });
  const skills = SKILLS.create({ file: () => fileIn("技能.json"), now });
  const gaze = GAZE.create({ log, now, encode: o.encode, debug: o.debug, budget: o.budget });
  const exp = EXP.create({ dir: () => fileIn("经验"), now, log });   // 经验库：边做边学（core/exp.js）
  const retina = STREAM.create({ driver: drv, log, now, idleMs: o.streamIdleMs });
  let movedSeq = 0;
  let caps = null, capsP = null, frame = null, app = "", title = "", perceiving = null, lastSt = null, ocrSeq = 0, scene = 0;
  const nothere = new Map();   // 刚找过没有的：画面没变之前再找，直接说没有（不再让看图模型看一遍）
  const health = { settles: 0, settleMs: 0, settlePolls: 0, settleMax: 0, uiaCalls: 0, uiaMs: 0, uiaSkips: 0, hungSkips: 0, quickSame: 0, perceives: 0, ovSeen: 0, ovClosed: 0, ovKnown: 0 };
  // 场面（sight-scene.js）：上一眼的亮度格子；现在挡着的弹窗；弹窗出来以前那一眼（判断关没关）；弹窗是从哪一屏弹出来的（关掉回没回去）
  let luma = null, overlay = null, ovBase = null, ovFrom = null;

  // ---------- 读控件（UI Automation）：对软件很重，按软件管着 ----------
  //   读一次控件，软件自己要把整棵界面树交出来；内嵌网页内核的软件被读一次还会打开它整套无障碍功能，越来越慢。
  //   酷狗这类自己画界面的软件读不出东西，以前还每变一次画面就读一遍，读不动就另开线程再读——容易把它拖到卡死。
  //   现在：读不出、读得慢、超时的软件记下来（存在「读控件.json」，两周后再试），以后只用眼睛看；
  //   窗口没响应时不读（不往卡住的软件上再压）；同一时间只读一次；可以整个关掉（排查用）
  const UIA_OFF = o.uiaOffApps === undefined ? /^(kugou|kgmusic|cloudmusic|qqmusic|kwmusic)$/i : o.uiaOffApps;   // 已知读控件没用、还容易拖慢的
  let uiaApps = null, uiaOn = o.uia !== false, uiaBusy = false, curHwnd = 0;
  const uiaWin = new Map();   // 窗口编号 → { app, empty, slow, off }
  function uiaLoad() { if (uiaApps) return uiaApps; let j = {}; try { const f = fileIn("读控件.json"); if (f && fs.existsSync(f)) j = JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) {} uiaApps = j && typeof j === "object" && !Array.isArray(j) ? j : {}; return uiaApps; }
  function uiaSave() { try { const f = fileIn("读控件.json"); if (f) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(uiaApps || {}, null, 1)); } } catch (e) {} }
  function appOff(a) {
    if (!a) return null;
    if (UIA_OFF && UIA_OFF.test(a)) return "这类软件读控件没用、还容易拖慢它";
    const m = uiaLoad()[String(a).toLowerCase()];
    return m && m.off && now() - (m.at || 0) < 14 * 86400e3 ? m.why || "以前读不出" : null;
  }
  function uiaOff(s, why) {
    if (s.off) return; s.off = why;
    log(`慧眼：「${s.app || "这个窗口"}」${why}，以后只用眼睛看，不再读控件`);
    if (s.app) { uiaLoad()[String(s.app).toLowerCase()] = { off: true, why, at: now() }; uiaSave(); }
  }
  async function uiaState(hw) {
    let s = uiaWin.get(hw);
    if (s) return s;
    let a = "";
    if (drv.windows && hw) { try { const w = ((await drv.windows()) || []).find((x) => +x.id === +hw); a = (w && w.app) || ""; } catch (e) {} }
    s = { app: a, empty: 0, slow: 0, off: appOff(a) };
    if (s.off) log(`慧眼：「${a}」不读控件（${s.off}），只用眼睛看`);
    uiaWin.set(hw, s); if (uiaWin.size > 200) uiaWin.delete(uiaWin.keys().next().value);
    return s;
  }
  // 窗口没响应吗（驱动没有这个本事就当它好好的）
  async function hung(hw) { if (!drv.alive) return false; try { return (await drv.alive(hw || 0, 250)) === 0; } catch (e) { return false; } }
  async function uiaRead() {
    if (!uiaOn || uiaBusy) { health.uiaSkips++; return null; }
    const hw = curHwnd, s = await uiaState(hw);
    if (s.app) app = s.app;
    if (s.off) { health.uiaSkips++; return null; }
    if (await hung(hw)) { health.hungSkips++; return null; }
    uiaBusy = true; const t0 = now(); let r = null;
    try { r = await drv.uiFast({ hwnd: 0, max: 300, scopes: 1 }); } finally { uiaBusy = false; }
    const ms = now() - t0; health.uiaCalls++; health.uiaMs += ms;
    if (r && r.app) { app = r.app; if (!s.app) s.app = r.app; const why = appOff(r.app); if (why) uiaOff(s, why); }
    if (r && r.window) title = r.window;
    const n = r && Array.isArray(r.items) ? r.items.length : 0;
    if (r && r.timeout) uiaOff(s, "读控件超时");
    else if (ms > 1500) { if (++s.slow >= 2) uiaOff(s, "读控件太慢"); }
    else if (!n) { if (++s.empty >= 2) uiaOff(s, "读不出控件"); }
    else s.empty = 0;
    return r;
  }
  // core/pc.js 用老办法读按钮之前问一声：这个窗口能读吗
  async function uiaAllowed() {
    if (!uiaOn) return false;
    let hw = curHwnd;
    if (drv.winRect) { try { const r = await drv.winRect(0); if (r && r.id) hw = curHwnd = r.id; } catch (e) {} }
    const s = await uiaState(hw);
    return !s.off && !(await hung(hw));
  }
  const stat = { finds: 0, local: 0, gazed: 0, glanced: 0, fallback: 0, ms: 0 };

  // ---------- 这台电脑有哪些本事 ----------
  async function getCaps() {
    if (caps) return caps;
    if (!capsP) capsP = (async () => {
      let c = {};
      if (drv.caps) { try { c = (await drv.caps()) || {}; } catch (e) { c = { err: String(e.message || e) }; } }
      caps = {
        eye: !!(c.eye && drv.stream),                                      // 视频流（LgRetina：桌面复制，拿不到退回普通截屏）+ 快速读控件
        ocr: !!(c.ocr && (drv.ocr || drv.ocrFile)),                        // Windows 自带 OCR
        uia: !!(c.eye && drv.uiFast),
        max: +c.max > 0 ? +c.max : 4096, lang: c.lang || "", err: c.err || "",
        grab: !!drv.grab,
      };
      if (o.force) { caps.ocr = caps.ocr || !!(drv.ocr || drv.ocrFile); caps.eye = caps.eye || !!drv.stream; caps.uia = caps.uia || !!drv.uiFast; }
      log(`慧眼：视频流 ${caps.eye ? "有" : "没有（隔一会儿截一张顶上）"}，认字 ${caps.ocr ? "有（" + caps.lang + "）" : "没有"}，快速读控件 ${caps.uia ? "有" : "没有"}${caps.err ? "（" + String(caps.err).slice(0, 120) + "）" : ""}`);
      return caps;
    })();
    return capsP;
  }
  // 能用慧眼找东西：至少要能认字或快速读控件，还要看得到屏幕
  async function ready() { const c = await getCaps(); return !!((c.ocr || c.uia) && (c.eye || c.grab)); }
  const native = () => !!(caps && caps.eye) && retina.kind() !== "poll";   // 真的视频流（不是隔一会儿截一张）
  const canSettle = native;

  // ---------- 看屏幕：视频流里拿现在的样子（只同步变过的行），指纹现成的 ----------
  async function capture() {
    const t0 = now();
    const r = await retina.frame();
    gov.record("cap", now() - t0);
    return { img: r.img, F: r.F };
  }
  let winRaw = null;
  // 现在的方块指纹：手里一直有，不用截
  const getHashes = () => retina.hashes();
  // 要操作的窗口（像素）、不看的区域（「捞小智正在操作电脑」提示条）
  async function winPx(W, H) {
    if (!drv.winRect) return null;
    let r = null; try { r = await drv.winRect(0); } catch (e) { return null; }
    if (r && !r.self) winRaw = r;   // 留着：窗口是不是最大化、在屏幕哪块（pc_see 说窗口现在的样子，不再多问一次）
    if (r && r.id && !r.self) curHwnd = r.id;
    if (!r || r.self) return null;
    title = r.title || title;
    const px = [r.fx, r.fy, r.fw, r.fh].every((v) => Number.isFinite(+v)) ? { x: r.fx * W, y: r.fy * H, w: r.fw * W, h: r.fh * H } : { x: +r.x, y: +r.y, w: +r.w, h: +r.h };
    if (!(px.w > 80 && px.h > 60)) return null;
    const c = clipR(px, W, H);
    return c.w * c.h >= W * H * 0.97 ? null : c;   // 全屏窗口：就是整屏
  }
  async function maskPx(W, H) {
    let m = []; try { m = (drv.mask && (await drv.mask())) || []; } catch (e) { m = []; }
    return m.map((r) => ({ x: r.x * W, y: r.y * H, w: r.w * W, h: r.h * H }));
  }

  // ---------- 认字 ----------
  async function ocrRect(r) {
    const area = Math.max(1, r.w * r.h);
    let k = Math.round(Math.min(2, Math.max(1, Math.sqrt(1.0e6 / area))) * 4) / 4;   // 小块放大认（小字认得准），大块原样
    k = Math.min(k, (caps.max - 8) / Math.max(r.w, r.h));
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        let res;
        if (native() && drv.ocr) res = await drv.ocr({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) }, Math.round(k * 100) / 100);
        else {
          let im = RASTER.crop(frame, r.x, r.y, r.w, r.h); if (k !== 1) im = RASTER.scale(im, im.w * k, im.h * k);
          const f = path.join(tmp(), `lgocr-${process.pid}-${ocrSeq++ % 2}.bmp`);
          fs.writeFileSync(f, bmp24(im));
          res = await drv.ocrFile(f);
        }
        return segments((res && res.lines) || [], r, k);
      } catch (e) {
        if (attempt || k * Math.max(r.w, r.h) <= 1800) throw e;
        k = 1800 / Math.max(r.w, r.h);                                   // 图太大认不了：缩小再认一次
      }
    }
    return [];
  }
  // ---------- 框东西：在变了的区域周围多留一圈上下文再框（只留中心落在变了的区域里的） ----------
  function cvRect(img, r) {
    const W = img.w, H = img.h, plan = gov.plan();
    const whole = r.w * r.h > W * H * 0.6;
    const ctx = whole ? { x: 0, y: 0, w: W, h: H } : clipR({ x: r.x - Math.max(160, r.w * 0.5), y: r.y - Math.max(100, r.h * 0.5), w: r.w + 2 * Math.max(160, r.w * 0.5), h: r.h + 2 * Math.max(100, r.h * 0.5) }, W, H);
    const sub = whole ? img : RASTER.crop(img, ctx.x, ctx.y, ctx.w, ctx.h);
    const toPx = (b) => ({ x: ctx.x + b.x * ctx.w, y: ctx.y + b.y * ctx.h, w: b.w * ctx.w, h: b.h * ctx.h, kind: b.kind, score: Math.min(100, b.score * 50) });
    const inR = (b) => { const cx = b.x + b.w / 2, cy = b.y + b.h / 2; return cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h; };
    const flat = UIDETECT.detect(sub, { max: 120, workWidth: Math.min(plan.cvWorkWidth, ctx.w) }).map(toPx).filter(inR);   // 有底色的：按钮、输入框、卡片
    for (const b of flat) if (b.kind === "input" && saturated(img, b)) b.kind = "button";   // 扁长、但底色是鲜艳的（橙色「播放全部」）：是按钮不是输入框
    const thin = UIDETECT.glyphs(sub, { workWidth: Math.min(plan.glyphWidth || 1600, ctx.w) }).map(toPx).filter(inR)        // 只有笔画的小图标
      .filter((g) => !flat.some((f) => WORLD.iou(f, g) > 0.5));
    return [...flat, ...thin];
  }
  // 框中间一条的平均颜色鲜不鲜艳（输入框一般是白的 / 浅灰 / 深色模式的深灰）
  function saturated(img, b) {
    let r = 0, g = 0, bl = 0, n = 0;
    const y = Math.round(b.y + b.h / 2), x0 = Math.round(b.x + 3), x1 = Math.round(b.x + b.w - 3);
    for (let x = x0; x < x1; x += 3) { const i = (y * img.w + x) * 4; bl += img.data[i]; g += img.data[i + 1]; r += img.data[i + 2]; n++; }
    if (!n) return false;
    r /= n; g /= n; bl /= n;
    return Math.max(r, g, bl) - Math.min(r, g, bl) > 80;
  }
  // 变了的区域往外扩到整行字：和它相交的旧字块整块算进来（不然一行字被切一半，认出来是半截）
  function expand(r, els) {
    let x0 = r.x, y0 = r.y, x1 = r.x + r.w, y1 = r.y + r.h;
    for (const e of els.values()) {
      if (e.kind !== "text") continue;
      const b = e.box;
      if (b.x < x1 && b.x + b.w > x0 && b.y < y1 && b.y + b.h > y0) { x0 = Math.min(x0, b.x - 6); y0 = Math.min(y0, b.y - 4); x1 = Math.max(x1, b.x + b.w + 6); y1 = Math.max(y1, b.y + b.h + 4); }
    }
    return clipR({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, frame.w, frame.h);
  }
  // 没有边线的输入框（真微信的搜索框：浅灰底上更灰一点的圆角框）：边缘差太小，框不出来。
  //   人是这么认的：一行灰色的提示字，落在一条颜色均匀、又和外面不一样的扁长底色里。从提示字往左右、上下各扫一行像素，
  //   找到底色到哪为止；扁长、高矮像个框，就当成一个输入框（提示字是它的字）。只扫几百个像素，不多认一遍图
  function fieldPass() {
    const img = frame; if (!img || !img.data) return;
    const W = img.w, H = img.h, d = img.data, px = (x, y) => (Math.round(y) * W + Math.round(x)) * 4;
    const diff = (i, j) => Math.abs(d[i] - d[j]) + Math.abs(d[i + 1] - d[j + 1]) + Math.abs(d[i + 2] - d[j + 2]);
    const all = world.list(), inputs = all.filter((q) => q.kind === "input");
    for (const e of all) {
      if (e.kind !== "text" || e.tone !== "gray" || !e.text || e.text.length > 12 || e.owner) continue;
      const b = e.box, cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      if (inputs.some((q) => cx >= q.box.x && cx <= q.box.x + q.box.w && cy >= q.box.y && cy <= q.box.y + q.box.h)) continue;
      const fx = b.x + b.w + 4, ry = b.y - 3; if (fx >= W - 2 || ry < 2 || b.y + b.h + 3 >= H - 2) continue;
      const f0 = px(fx, cy), same = (x, y) => diff(px(x, y), f0) <= 6;
      if (!same(fx, ry)) continue;                                                              // 字上面一行不是同一种底色：不在框里
      let xr = fx; while (xr < W - 1 && xr - fx < 900 && same(xr + 1, ry)) xr++;
      let xl = b.x; while (xl > 0 && b.x - xl < 400 && same(xl - 1, ry)) xl--;
      let yt = ry; while (yt > 0 && ry - yt < 40 && same(fx, yt - 1)) yt--;
      let yb = cy; while (yb < H - 1 && yb - cy < 40 && same(fx, yb + 1)) yb++;
      const w = xr - xl + 1, h = yb - yt + 1;
      if (h < b.h + 6 || h > 56 || w < h * 3 || w > W * 0.6) continue;                            // 不像框：太高、太窄、太宽（整块面板）
      // 一座「岛」：四边外面是同一种底色、又和框里的不一样（列表里选中的那一行：左边是侧栏、上下是别的行，不算）；框里只有这一行提示字
      const sides = [px(Math.min(W - 1, xr + 3), cy), px(Math.max(0, xl - 3), cy), px(fx, Math.max(0, yt - 3)), px(fx, Math.min(H - 1, yb + 3))];
      if (sides.some((q) => diff(q, f0) < 8) || sides.some((q) => diff(q, sides[0]) > 12)) continue;
      if (all.some((q) => q !== e && q.kind === "text" && q.box.x + q.box.w / 2 >= xl && q.box.x + q.box.w / 2 <= xr && q.box.y + q.box.h / 2 >= yt && q.box.y + q.box.h / 2 <= yb)) continue;
      const box = { x: xl, y: yt, w, h };
      const inp = world.put({ kind: "input", text: e.text, box, src: { cv: 0.55 }, field: true });
      e.owner = inp.id; inputs.push(inp);
    }
  }
  // 滑块（进度条、音量条）：一眼就看得出的形状——横着一长条、三到十个像素粗、浮在一种底色上（上下同一种底色、都和它明显不一样）；
  //   常常是两截颜色（放过的 / 没放的），中间一个比条粗的圆点（拖动点）。只有一种颜色、又没有拖动点的不算（分隔线、标签下面那道线）。
  //   认出来：条记成 slider（value 是拖动点在条上的位置），拖动点记成一个图标「拖动点」——拖它、或者点条上某一处（#条@0.8）都行
  //   只看变了的那几行方块（第一次整屏看一遍，七八毫秒；以后画面没变就不看）
  let barF = null;
  function barPass(F) {
    const img = frame; if (!img || !img.data) return;
    const W = img.w, H = img.h, d = img.data, at = (x, y) => (y * W + x) * 4;
    const diff = (i, j) => Math.abs(d[i] - d[j]) + Math.abs(d[i + 1] - d[j + 1]) + Math.abs(d[i + 2] - d[j + 2]);
    let rows = null;
    if (barF && F && barF.w === F.w && barF.h === F.h && barF.tile === F.tile) {
      const ch = FRAME.diff(barF, F);
      if (!ch.length) { barF = F; return; }
      rows = new Set(); for (const i of ch) rows.add((i / F.cols) | 0);
    }
    barF = F || null;
    const all = world.list(), had = all.filter((q) => q.kind === "slider");
    const segs = [];
    for (let y = 3; y < H - 3; y += 2) {
      if (rows && !rows.has((y / F.tile) | 0)) continue;
      let x = 0;
      while (x < W - 1) {
        const c0 = at(x, y); let x1 = x;
        while (x1 < W - 1 && diff(at(x1 + 1, y), c0) <= 12) x1++;
        if (x1 - x + 1 >= 40) {
          const mx = (x + x1) >> 1, c = at(mx, y);
          let t = y, b = y; while (t > 0 && y - t < 12 && diff(at(mx, t - 1), c) <= 12) t--; while (b < H - 1 && b - y < 12 && diff(at(mx, b + 1), c) <= 12) b++;
          const th = b - t + 1;
          //   一座「岛」：上下是同一种底色、又和条明显不一样（框的边线一边是框里、一边是框外，不算）
          if (th >= 3 && th <= 10 && t >= 3 && b < H - 3 && diff(at(mx, t - 3), c) >= 40 && diff(at(mx, b + 3), c) >= 40 && diff(at(mx, t - 3), at(mx, b + 3)) <= 24 && !segs.some((q) => q.t === t && q.x0 === x)) segs.push({ x0: x, x1, t, b, c, bg: at(mx, t - 3) });
        }
        x = x1 + 1;
      }
    }
    // 同一条上相邻的几截（颜色可以不一样、中间可以隔一个拖动点）拼成一条
    segs.sort((p, q) => p.t - q.t || p.x0 - q.x0);
    const bars = [];
    for (const g of segs) {
      const B = bars.find((q) => Math.abs(q.t - g.t) <= 2 && Math.abs(q.b - g.b) <= 2 && g.x0 - q.x1 <= 30 && g.x0 >= q.x0);
      if (B) { B.x1 = Math.max(B.x1, g.x1); B.parts.push(g); } else bars.push({ x0: g.x0, x1: g.x1, t: g.t, b: g.b, parts: [g] });
    }
    for (const B of bars) {
      // 往两头接着走到底色为止：放过的那一截、拖动点太短，单独不算一截，但都是这条的
      const ym = (B.t + B.b) >> 1, bg0 = B.parts[0].bg;
      while (B.x0 > 0 && B.parts[0].x0 - B.x0 < 400 && diff(at(B.x0 - 1, ym), bg0) >= 40) B.x0--;
      while (B.x1 < W - 1 && B.x1 - B.parts[B.parts.length - 1].x1 < 400 && diff(at(B.x1 + 1, ym), bg0) >= 40) B.x1++;
      const len = B.x1 - B.x0 + 1; if (len < 80 || len > W * 0.9) continue;
      // 拖动点：条上（或两截中间）比条粗、上下都冒出去的那一小块
      const yu = Math.max(0, B.t - 1), yd = Math.min(H - 1, B.b + 1), bg = B.parts[0].bg;   // 比条粗：条的上下边外面一个像素也是它
      let k0 = -1, k1 = -1;
      for (let x = Math.max(0, B.x0 - 8); x <= Math.min(W - 1, B.x1 + 8); x++) {
        const out = diff(at(x, yu), bg) >= 40 && diff(at(x, yd), bg) >= 40;
        if (out && k0 < 0) k0 = x; if (out) k1 = x; else if (k0 >= 0 && x - k1 > 2) break;
      }
      const knob = k0 >= 0 && k1 - k0 + 1 >= 5 && k1 - k0 + 1 <= 32 ? { x0: k0, x1: k1 } : null;
      const colors = new Set(); for (let x = B.x0; x <= B.x1; x += 4) { const i = at(x, ym); colors.add([d[i] >> 4, d[i + 1] >> 4, d[i + 2] >> 4].join(",")); }
      if (!knob && colors.size < 2) continue;
      const pos = knob ? ((knob.x0 + knob.x1) / 2 - B.x0) / len : (B.parts[0].x1 - B.x0 + 1) / len;
      const box = { x: B.x0, y: B.t, w: len, h: B.b - B.t + 1 }, value = Math.round(Math.max(0, Math.min(1, pos)) * 100) + "%";
      const band = (q) => Math.abs(q.box.y + q.box.h / 2 - (B.t + B.b) / 2) <= 12 && q.box.x < B.x1 + 8 && q.box.x + q.box.w > B.x0 - 8;
      const old = had.find(band);
      if (old) { old.box = box; old.value = value; } else world.put({ kind: "slider", box, src: { cv: 0.5 }, value });
      for (const q of all) if (q.knob && band(q) && !(knob && q.box.x <= knob.x1 && q.box.x + q.box.w >= knob.x0)) world.drop(q.id);   // 拖动点换了地方：老的去掉
      if (knob) {
        const kx = (knob.x0 + knob.x1) >> 1; let kt = B.t, kb = B.b;
        while (kt > 0 && B.t - kt < 20 && diff(at(kx, kt - 1), bg) >= 40) kt--;
        while (kb < H - 1 && kb - B.b < 20 && diff(at(kx, kb + 1), bg) >= 40) kb++;
        const kbox = { x: knob.x0, y: kt, w: knob.x1 - knob.x0 + 1, h: kb - kt + 1 };
        const same = all.find((q) => q.kind !== "text" && Math.abs(q.box.x + q.box.w / 2 - (kbox.x + kbox.w / 2)) <= kbox.w && Math.abs(q.box.y + q.box.h / 2 - (kbox.y + kbox.h / 2)) <= kbox.h);   // 框出来过的就是它，起个名字
        if (same) { if (!same.label) world.name(same.id, "拖动点", "cv"); same.knob = true; }
        else world.put({ kind: "icon", name: "拖动点", box: kbox, src: { cv: 0.5 }, knob: true });
      }
    }
  }
  // 没写字的小图标：查图标词典（本机，几十微秒一个）
  function lexPass() {
    for (const e of world.list()) {
      if (e.kind === "text" || e.sigDone) continue;
      e.sigDone = true;
      const prev = e.prev; delete e.prev;
      if (e.box.w < 10 || e.box.h < 10 || e.box.w > 96 || e.box.h > 96) continue;
      try { e.sig = LEX.signature(frame, e.box); } catch (x) { continue; }
      // 重新框出来的老图标：长得和原来一样，接着用原来认出的名字；换了样子（▶ 变 ⏸）就重新认
      if (prev && prev.sig && LEX.distance(e.sig, prev.sig) < 0.1) { if (prev.lex && !e.label) { world.name(e.id, prev.lex, prev.how, prev.dist); e.lexEntry = prev.entry; } continue; }
      if (e.label) continue;
      const hit = lex.lookup(e.sig, app);
      if (hit) { world.name(e.id, hit.label, "lex", hit.dist); e.lexEntry = hit.entry; }
    }
  }

  // 图标是什么意思、每个东西长什么样（sight-icons.js）：每个东西只算一次；鼠标移上去看到提示、点过、老师判过以后用 rejudge 重算
  const LANG_ON = o.lang !== false;   // 潜在语言可以整个关掉（排查、对比用）：关掉后只算形状（画回去对照要用），不认意思、不起名字
  function judgeEl(e) {
    if (!e || !LANG_ON || !e.shape || !e.shape.code || e.text) { if (e) e.icon = null; return null; }
    let j = null; try { j = ICONS.judge(e, e.shape, { app, win: world.win(), exp, overlay: ovInfo() }); } catch (x) { j = null; }
    e.icon = j;
    // 认出来了、还没名字（也不是看图模型认过的）：起个名字——找「设置」就能找到这个齿轮
    if (j && j.sure && (!e.label || (e.how && String(e.how).startsWith("icon:")))) world.name(e.id, ICONS.nameOf(j), "icon:" + j.src, Math.max(0.01, 1 - j.p));
    return j;
  }
  function langPass() {
    if (!frame) return;
    for (const e of world.list()) {
      if (e.kind === "text") continue;
      // 上一次没抠出笔画（鼠标正停在上面、底色变了；正在动画）：换一眼再试，最多四次
      const again = e.box.w <= 96 && e.box.h <= 96 && (!e.shape || !e.shape.code) && (e.shapeTry || 0) < 4 && e.shapeScene !== scene;
      if (e.shapeDone && !again) continue;
      e.shapeDone = true; e.shapeTry = (e.shapeTry || 0) + 1; e.shapeScene = scene;
      let sh = null; try { sh = ICONS.shapeOf(frame, e); } catch (x) { sh = null; }
      if (sh || !e.shape || !e.shape.code) e.shape = sh;
      judgeEl(e);
    }
  }
  // 鼠标移上去冒出来的提示：它是那个图标的「名字条」，不是一个能点的东西——标上 tipOf，找「表情」时不和图标本身抢
  //   提示还挂在屏幕上的时候每看一遍都重新标（提示那块重新框过也一样）；提示没了就忘掉
  let tips = [];
  function noteTip(el, texts) {
    if (!el || !texts || !texts.length) return;
    tips = tips.filter((t) => t.of !== el.id).concat([{ of: el.id, items: texts.map((e) => ({ box: { ...e.box }, text: String(e.label || e.text || "") })) }]).slice(-4);
    applyTips();
  }
  function applyTips() {
    if (!tips.length) return;
    const near = (a, b) => Math.abs(a.x - b.x) <= 6 && Math.abs(a.y - b.y) <= 6 && Math.abs(a.w - b.w) <= 10 && Math.abs(a.h - b.h) <= 6;
    tips = tips.filter((t) => {
      const host = world.get(t.of); if (!host) return false;
      let hit = false;
      for (const e of world.list()) {
        if (e.kind !== "text" || e.id === t.of) continue;
        if (!t.items.some((i) => near(i.box, e.box) && TXT.norm(i.text) === TXT.norm(e.label || e.text || ""))) continue;
        e.tipOf = t.of; hit = true;
        const o = e.owner ? world.get(e.owner) : null;               // 提示外面那个小框（提示条本身）也一样
        if (o && o.id !== t.of && o.box.w * o.box.h <= e.box.w * e.box.h * 12) o.tipOf = t.of;
      }
      return hit;
    });
  }
  // 广告（sight-ads.js）：用的时候才算，同一屏只算一次；广告里的东西标上 inAd，关广告的 × 标上 adClose
  let adsMemo = null;
  function adsOf() {
    const xw = world.win(); if (!frame) return [];
    if (adsMemo && adsMemo.scene === scene) return adsMemo.ads;
    let ads = [];
    try { struct(); ads = ADS.find({ els: world.list(xw || undefined), rects: structMemo ? structMemo.panels : [], win: xw, overlay: ovInfo(), img: frame }); } catch (x) { ads = []; }
    for (const e of world.list()) { e.inAd = 0; e.adClose = false; }
    ads.forEach((a, i) => { for (const e of world.list(a.rect)) if (e !== a.close && e !== a.skip) e.inAd = i + 1; if (a.close) a.close.adClose = true; if (a.skip) a.skip.adClose = true; });
    adsMemo = { scene, ads };
    return ads;
  }
  // 潜在语言帮着找：要找的是个意思（设置、搜索、关闭、更多……），屏幕上有这个意思的图标；没有的话，常藏在哪几种图标后面
  function langPick(what) {
    if (!LANG_ON) return null;
    const ms = LANG.meaningsIn(what); if (!ms.length) return null;
    adsOf();
    const pool = world.list(world.win() || undefined).filter((e) => e.icon && !e.inAd && !e.blocked);
    let best = null;
    for (const e of pool) {
      const j = e.icon; let p = 0, why = "";
      if (j.id && j.sure && ms.includes(j.id)) { p = j.p; why = j.how; }
      else if (j.cands) { const c = j.cands.find((q) => ms.includes(q.id)); if (c && c.sim >= 0.42) { p = 0.25 + c.sim * 0.5; why = `形状有点像${LANG.ICON[c.id].say}（${c.sim.toFixed(2)}）`; } }
      if (p > (best ? best.p : 0)) best = { el: e, p, why };
    }
    if (best && best.p >= 0.5) return { hit: { el: best.el, sure: best.p >= 0.68, why: "按图标的意思认出来的：" + best.why } };
    const hides = [];
    for (const m of ms) for (const h of LANG.hidesBehind(m)) for (const e of pool) if (e.icon.id === h && e.icon.sure && !hides.some((x) => x.n === e.id)) hides.push({ n: e.id, id: h, cn: ICONS.nameOf(e.icon), for: m });
    return hides.length ? { hides: hides.slice(0, 3) } : null;
  }
  // 装着这个图标的输入框（图标在框里，或者紧挨着框的一头、上下对得齐）；点框里离图标远的那一侧——那里是打字的地方
  function boxOfIcon(ic) {
    if (!ic || !ic.box) return null;
    const c = { x: ic.box.x + ic.box.w / 2, y: ic.box.y + ic.box.h / 2 };
    const ins = world.list(world.win() || undefined).filter((e) => e.kind === "input" && e.box && e.id !== ic.id && e.box.w >= ic.box.w * 2);
    let hit = ins.filter((e) => c.x >= e.box.x - 2 && c.x <= e.box.x + e.box.w + 2 && c.y >= e.box.y - 2 && c.y <= e.box.y + e.box.h + 2);
    if (!hit.length) hit = ins.filter((e) => c.y >= e.box.y - 4 && c.y <= e.box.y + e.box.h + 4 && (Math.abs(c.x - e.box.x) <= ic.box.w * 1.8 || Math.abs(c.x - (e.box.x + e.box.w)) <= ic.box.w * 1.8));
    if (!hit.length) return null;
    const e = hit.sort((p, q) => p.box.w * p.box.h - q.box.w * q.box.h)[0], b = e.box;
    const px = c.x < b.x + b.w / 2 ? b.x + b.w * 0.62 : b.x + b.w * 0.35;
    return { el: e, x: px / W_(), y: (b.y + b.h / 2) / H_() };
  }
  // 画出它理解的这一屏、和截图比（sight-redraw.js）：同一屏只算一次
  let drawMemo = null;
  function redraw(opt = {}) {
    const xw = world.win(); if (!frame || !xw) return null;
    if (!opt.fresh && drawMemo && drawMemo.scene === scene) return drawMemo.r;
    const ads = adsOf(), regions = struct();
    const sc = REDRAW.scene({ img: frame, win: xw, els: world.list(xw), panels: structMemo ? structMemo.panels : [], regions, ads, overlay: ovInfo() });
    const r = { scene: sc, check: REDRAW.compare(frame, sc) };
    drawMemo = { scene, r };
    return r;
  }

  // ---------- 看一遍屏幕（只看变了的地方） ----------
  async function perceive(opt = {}) {
    if (perceiving) return perceiving;
    perceiving = (async () => {
      health.perceives++;
      // 只是隔一会儿看一眼（主动帮忙盯微信）：先只比指纹，画面没变就不截整屏、不写大文件
      if (opt.quick && !opt.full && lastSt && frame && caps && caps.eye) {
        try {
          const F = await getHashes(), F0 = world.hashes();
          const d = F0 && F && F0.w === F.w && F0.h === F.h ? FRAME.diff(F0, F, await maskPx(F.w, F.h)) : null;
          if (d && !d.length) { health.quickSame++; return { ...lastSt, mode: "same", ms: 0, quick: true }; }
        } catch (e) {}
      }
      const c = await getCaps();
      const t0 = now();
      const fr = await capture(), capMs = now() - t0;
      frame = fr.img;
      // 视频流说哪块是整块挪过去的（拖窗口、有的软件滚动）：世界里那块的东西跟着挪——编号不变，等下重认时直接对上
      for (const m of retina.movesSince(movedSeq)) world.shift(m);
      movedSeq = fr.F.seq;
      const W = frame.w, H = frame.h;
      const win = await winPx(W, H), mask = await maskPx(W, H);
      if (curHwnd) { try { const us = await uiaState(curHwnd); if (us.app) app = us.app; } catch (e) {} }   // 软件名（读控件关着也要知道是哪个软件：经验本、图标词典按软件分）
      const plan = gov.plan();
      world.tune({ fullFrac: plan.fullFrac, uiaMaxAge: plan.uiaMaxAge });
      const st = await world.update({
        F: fr.F, frame, win, title, mask, full: !!opt.full, expand,
        clip: plan.ocrScope === "window" && win ? win : null,
        ocr: c.ocr ? ocrRect : null,
        cv: cvRect,
        uia: c.uia && uiaOn && !(uiaWin.get(curHwnd) || {}).off ? uiaRead : null,
      });
      gov.record("ocr", st.ocrMs, st.ocrPx); gov.record("cv", st.cvMs, st.ocrPx); if (st.uiaMs) gov.record("uia", st.uiaMs);
      lexPass();
      try { langPass(); } catch (e) { log("慧眼：认图标出错：" + e.message); }
      try { applyTips(); } catch (e) {}
      const prevScr = app ? exp.screen(app) : null;
      try { sceneStep(frame, world.win(), prevScr); } catch (e) { log("慧眼：看场面出错：" + e.message); }
      try { fieldPass(); } catch (e) {}
      try { barPass(fr.F); } catch (e) {}
      if (app) { try { st.screen = exp.observe({ app, win: world.win(), els: world.list(), overlay: ovInfo() }); } catch (e) {} }
      if (overlay) st.overlay = true;
      st.total = now() - t0; st.capMs = capMs; lastSt = st;
      if (st.mode !== "same") { scene++; nothere.clear(); }
      st.scene = scene;
      return st;
    })();
    try { return await perceiving; } finally { perceiving = null; if (o.onPerceive) { try { o.onPerceive(lastSt, { minted: world.stats().minted, elements: world.stats().elements, src: retina.stats().src }); } catch (e) {} } }   // 看过一眼：告诉「它眼里的样子」可以更新了（它自己排队，不在这里算）
  }

  // ---------- 场面：弹窗挡着没有、字是什么颜色（sight-scene.js） ----------
  function sceneStep(img, win, prevScr) {
    if (!img || !img.data) return;
    const g = SCENE.grid(img);
    if (overlay && overlay.learned) overlay = null;   // 按经验认出来的弹窗：每一眼重新认
    else if (overlay && !SCENE.still(overlay, g, ovBase)) { overlay = null; health.ovClosed++; }
    else if (overlay && SCENE.settlePanel(overlay, g)) overlay.panel = SCENE.refine(img, overlay.panel, g.tile);   // 第二眼：弹窗旁边一直在变的剔出去
    if (!overlay && luma && luma.cols === g.cols && luma.rows === g.rows) {
      const s = SCENE.scrim(luma, g, win || null);
      if (s) { if (s.panel) s.panel = SCENE.refine(img, s.panel, g.tile); overlay = { ...s, at: now() }; ovBase = luma; ovFrom = prevScr; health.ovSeen++; }
    }
    luma = g;
    // 没看到变暗的过程（刚开始看、老师刚接手完），但这正是以前见过的那个弹窗：按记下的位置还原
    if (!overlay && app) {
      const k = exp.knownOverlay({ app, win, els: world.list() });
      if (k) { overlay = { ...k, tiles: [], at: now() }; health.ovKnown++; }
    }
    markScene(img, win);
  }
  function markScene(img, win) {
    const els = world.list();
    const inR = (e, r) => !!r && e.box.x + e.box.w / 2 >= r.x && e.box.x + e.box.w / 2 <= r.x + r.w && e.box.y + e.box.h / 2 >= r.y && e.box.y + e.box.h / 2 <= r.y + r.h;
    for (const e of els) { e.inPanel = !!(overlay && overlay.panel && inR(e, overlay.panel)); e.blocked = !!(overlay && !e.inPanel && inR(e, overlay.rect)); e.closeGuess = false; }
    if (overlay) {
      const pe = els.filter((e) => e.inPanel);
      const c = overlay.panel ? SCENE.closeOf(overlay.panel, pe) : null;
      if (c) c.closeGuess = true;
      overlay.close = c ? c.id : 0;
      // 弹窗说的话：最上面那几行字（标题）
      const tx = pe.filter((e) => e.label && !e.closeGuess && String(e.label).trim().length >= 2).sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
      overlay.texts = tx.map((e) => String(e.label).slice(0, 30)).slice(0, 6);
      if (!overlay.learned || !overlay.say) overlay.say = tx.length ? String(tx[0].label).slice(0, 24) : overlay.say || "";
    }
    SCENE.tones(img, els, win, (e) => e.blocked);   // 罩子底下的被压暗了，颜色不准：留着以前算的
  }
  const ovInfo = () => (overlay ? { rect: overlay.rect, panel: overlay.panel, k: overlay.k, mode: overlay.mode, say: overlay.say || "", texts: overlay.texts || [], close: overlay.close || 0, learned: !!overlay.learned, from: ovFrom } : null);

  // ---------- 找东西 ----------
  const W_ = () => (frame ? frame.w : 1), H_ = () => (frame ? frame.h : 1);
  function relOf(el) { const w = world.win(); if (!w) return null; return { x: Math.round(((el.box.x + el.box.w / 2 - w.x) / w.w) * 1000) / 1000, y: Math.round(((el.box.y + el.box.h / 2 - w.y) / w.h) * 1000) / 1000 }; }
  function pack(el, how, sure, extra = {}) {
    const W = W_(), H = H_(), b = el.box;
    return { found: true, n: el.id, name: el.label || "", kind: el.kind, type: KN[el.kind] || el.kind, x: (b.x + b.w / 2) / W, y: (b.y + b.h / 2) / H,
      box: { x: b.x / W, y: b.y / H, w: b.w / W, h: b.h / H }, how, sure, el, rel: relOf(el), ...extra };
  }
  // hint：做成过的技能里记着上次点的是什么（字、种类、在窗口里的相对位置）——拿不准时用来挑
  function byHint(r, hint) {
    if (!hint || !r.cands.length) return null;
    const sc = r.cands.map((c) => {
      let s = c.score;
      if (hint.label && c.el.label && TXT.sim(hint.label, c.el.label) >= 0.9) s += 0.15;
      if (hint.kind && hint.kind === c.el.kind) s += 0.05;
      const rel = relOf(c.el);
      if (hint.rel && rel) s += 0.2 * Math.max(0, 1 - Math.hypot(hint.rel.x - rel.x, hint.rel.y - rel.y) / 0.25);
      return { c, s };
    }).sort((a, b) => b.s - a.s);
    const a = sc[0], b = sc[1];
    return a.c.score >= 0.6 && (!b || a.s - b.s >= 0.1) ? a.c : null;
  }
  // 同一个名字屏幕上有好几处（聊天对象的名字既是列表里的一行，又是右边聊天框的标题）：
  //   点的是能点的那个——在能滚的列表里的那一行；窗口顶上那一条里的同名字是标题。只剩一个才算数
  function tieBreak(r) {
    const top = r.cands.filter((c) => c.score >= 0.95 && c.el && c.el.box);
    if (top.length < 2 || top.length > 3) return null;
    const regs = (struct() || []).filter((R) => R && R.rect && R.role === "scroll"), w = world.win() || { x: 0, y: 0, w: W_(), h: H_() };
    const inList = (e) => regs.some((R) => e.box.x >= R.rect.x - 2 && e.box.y >= R.rect.y - 2 && e.box.x + e.box.w <= R.rect.x + R.rect.w + 2 && e.box.y + e.box.h <= R.rect.y + R.rect.h + 2);
    const headerish = (e) => e.box.y + e.box.h / 2 - w.y <= Math.max(48, w.h * 0.1);
    const pick = top.filter((c) => inList(c.el) && !headerish(c.el));
    if (pick.length === 1 && top.some((c) => c !== pick[0] && headerish(c.el))) return pick[0];
    return null;
  }
  async function find(look, what, opt = {}) {
    stat.finds++;
    const T0 = now(), P = RELATE.parse(String(what || "").slice(0, 60));
    const st = await perceive();
    // 按编号要：「#12」= 世界模型一直跟着的那一个（挪了地方也还是它，不用再按名字找）；「S1 / T1」= 能滚 / 能打字的那一块
    const id = String(what || "").trim().match(/^#(\d+)$/), rg = String(what || "").trim().match(/^([ST])(\d+)$/i);
    if (id) {
      const e = world.get(+id[1]);
      if (!e || !e.box) return { found: false, why: `#${id[1]} 已经不在屏幕上了（界面变了）`, ms: now() - T0 };
      stat.local++; return pack(e, "按编号", true, { perceiveMs: st.total, tok: 0, ms: now() - T0 });
    }
    if (rg) {
      const r = (structMemo ? structMemo.regions : []).find((q) => q.id === rg[1].toUpperCase() + rg[2]);
      if (!r) return { found: false, why: `${rg[0]} 现在没有这一块`, ms: now() - T0 };
      return pack({ id: 0, label: r.id, kind: r.role === "type" ? "input" : "region", box: r.rect }, "按编号（" + (r.role === "type" ? "能打字的地方" : "能滚的一块") + "）", true, { perceiveMs: st.total, tok: 0, ms: now() - T0 });
    }
    // 「关闭广告 / 关掉广告 / 跳过广告」：先找广告自己的小 × 和「跳过」（别点成窗口的 ×）
    if (!opt.noLang && LANG_ON && /广告/.test(String(what)) && (LANG.meaningsIn(what).includes("close") || /关|跳过|不看/.test(String(what)))) {
      const ads = adsOf(), a = ads.find((q) => q.skip || q.close);
      if (a) { stat.local++; return pack(a.skip || a.close, "广告自己的" + (a.skip ? "「" + String(a.skip.label || "跳过").slice(0, 8) + "」" : "小 ×") + "（" + a.why + "）", true, { perceiveMs: st.total, tok: 0, ms: now() - T0, ad: true }); }
      // 看出有广告、却没认出它自己的 × / 跳过：不能退回去按「关闭」找——那多半是窗口的 ×，点了把整个软件关了
      if (ads.length && !look) return { found: false, ad: true, why: "看出这里有广告，但没认出它自己的关闭按钮（× / 跳过）", perceiveMs: st.total, tok: 0, ms: now() - T0 };
    }
    const key = String(what) + (look ? "|look" : "");
    if (nothere.has(key)) return { ...nothere.get(key), cached: true, ms: now() - T0 };
    const r = world.resolve(P, {});
    const base = { perceiveMs: st.total, tok: 0 };
    let hides = null;
    const miss = (o2) => { if (hides) o2.hides = hides; if (o2.checked === "window") nothere.set(key, o2); return o2; };
    let advice = null;
    if (r.confident) {
      advice = app ? exp.veto({ app, el: r.best.el, win: world.win() }) : null;   // 认得出，但在这个软件里点它老没反应：不急着点，往下换别的办法
      if (!advice) { stat.local++; stat.ms += now() - T0; return pack(r.best.el, "本机认出来的（" + r.why + "）", true, { ...base, ms: now() - T0 }); }
    }
    const h = byHint(r, opt.hint);
    if (h) { stat.local++; return pack(h.el, "按上次做成时记住的位置认出来的", true, { ...base, ms: now() - T0 }); }
    if (!r.confident && !opt.noTie) { const tb = tieBreak(r); if (tb && !(app && exp.veto({ app, el: tb.el, win: world.win() }))) { stat.local++; return pack(tb.el, "两处都叫这个名字：点的是列表里那一行（顶上那个是标题）", true, { ...base, ms: now() - T0 }); } }
    // 要的是框：记得的图标不顶替（以前可能记成了框里的放大镜）
    // 经验：在这个软件里做成过的（或者第一次用这个软件，按同类软件的经验猜）
    const xp = app && !opt.noExp ? exp.pick({ app, what, cands: r.cands, els: world.list(world.win() || undefined), win: world.win(), dist: LEX.distance }) : null;
    if (xp && !(advice && xp.el === r.best.el) && !(P.kind === "input" && xp.el && xp.el.kind !== "input" && xp.el.kind !== "text")) { stat.local++; stat.exp = (stat.exp || 0) + 1; stat.ms += now() - T0; return pack(xp.el, xp.why, !xp.transfer, { ...base, ms: now() - T0, exp: true, transfer: !!xp.transfer, ...(advice ? { advice } : {}) }); }
    // 潜在语言：要找的是「设置」「搜索」「关闭」这种意思，屏幕上有这个意思的图标（形状像、软件自己说过、学过）——不用问看图模型
    const lg = opt.noLang ? null : langPick(what);
    // 要的是框（搜索框、地址栏）：按意思认出来的是框里的图标（放大镜）时，点装着它的那个框里打字的地方——图标本身不顶替框。
    //   真酷狗的搜索框自己不写「搜索」（灰字是一会儿一换的热搜词），框里只有放大镜认得出「搜索」；框里没字时点放大镜什么都不发生，
    //   这就是真机上的「点搜索框点不动」（还会被当成软件不认模拟点击，换一种点法再点一次放大镜）
    if (lg && lg.hit && P.kind === "input" && lg.hit.el.kind !== "input") {
      const bx = boxOfIcon(lg.hit.el);
      if (bx) { stat.local++; stat.lang = (stat.lang || 0) + 1; stat.ms += now() - T0; return pack(bx.el, `要的是框：框里的「${String(lg.hit.el.label || "图标").slice(0, 8)}」认出它是「${String(what).slice(0, 12)}」，点框里打字的地方（不点图标）`, lg.hit.sure, { ...base, ms: now() - T0, lang: true, x: bx.x, y: bx.y }); }
      lg.hit = null;
    }
    if (lg && lg.hit && !(advice && lg.hit.el === r.best.el)) { stat.local++; stat.lang = (stat.lang || 0) + 1; stat.ms += now() - T0; return pack(lg.hit.el, lg.hit.why, lg.hit.sure, { ...base, ms: now() - T0, lang: true }); }
    hides = lg && lg.hides ? lg.hides : null;
    if (!look || opt.noLook) return { found: false, why: advice || r.why, cands: r.cands.length, ...(advice ? { advice } : {}), ...(hides ? { hides } : {}), ...base, ms: now() - T0 };
    // 拿不准：只让看图模型看。先拼「候选拼图」（最便宜），拼图里没有再盯那一小块；连候选都没有就先扫一眼
    let zone = r.need && r.need.zone, marks = r.need ? r.need.marks : [], tok = 0;
    const win = world.win() || { x: 0, y: 0, w: W_(), h: H_() };
    const blank = (e) => e.kind !== "text" && !e.label;
    if (!marks.length) {
      const icons = world.list(win).filter(blank);
      if (icons.length && icons.length <= 16 && (P.iconish || P.kind === "icon" || P.kind === "button" || !TXT.norm(P.target))) { marks = icons; zone = win; }
      else {
        // 「一次盯整个窗口」和「先扫一眼、再盯那一格」哪个省时：按这台电脑量出来的看图成本算
        const tWin = gaze.foveaTokens(win, []), tTwo = gaze.budget("glance") + gaze.foveaTokens({ w: win.w * 0.55, h: win.h * 0.55 }, []);
        if (gaze.cost(tTwo, 2) < gaze.cost(tWin, 1)) {
          const g = await gaze.glance(look, frame, what, win);
          tok += g.tok; stat.glanced++;
          if (!g.zone) return miss({ found: false, why: "看图模型扫了一眼整个窗口，没看到「" + what + "」", checked: "window", tok, ...base, ms: now() - T0 });
          zone = g.zone;
          marks = world.list(zone).filter((e) => blank(e) || (r.cands.some((c) => c.el === e))).slice(0, 16);
        } else zone = win;
      }
    }
    stat.gazed++;
    if (marks.length) {
      // 一模一样的图标（每行一个 ▶）拼图里只放一个
      const groups = [];
      for (const e of marks) { const g = e.sig && groups.find((q) => q.rep.sig && LEX.distance(q.rep.sig, e.sig) < 0.08); if (g) g.all.push(e); else groups.push({ rep: e, all: [e] }); }
      const sh = await gaze.sheet(look, frame, groups.map((g) => g.rep), what);
      tok += sh.tok;
      if (sh.el) {
        const g = groups.find((q) => q.rep === sh.el), el = sh.el;
        const learn = !el.label && el.sig && TXT.norm(P.target) ? { sig: el.sig, label: P.target } : null;
        stat.ms += now() - T0;
        return pack(el, `本机拿不准，把 ${groups.length} 个候选拼成一小张图让看图模型认（${tok} 个视觉 token）` + (g && g.all.length > 1 ? `；一样的图标有 ${g.all.length} 个，点的是第一个` : ""), true, { ...base, tok, ms: now() - T0, learn });
      }
    }
    const f = await gaze.fovea(look, frame, zone || win, marks, what, { noPick: true });
    tok += f.tok; stat.ms += now() - T0;
    if (f.el) {
      const learn = !f.el.label && f.el.sig && TXT.norm(P.target) ? { sig: f.el.sig, label: P.target } : null;
      return pack(f.el, `看图模型在那一小块里框出来、吸到本地框上（${tok} 个视觉 token）`, true, { ...base, tok, ms: now() - T0, learn });
    }
    if (f.box) {
      const W = W_(), H = H_();
      return { found: true, x: (f.box.x + f.box.w / 2) / W, y: (f.box.y + f.box.h / 2) / H, box: { x: f.box.x / W, y: f.box.y / H, w: f.box.w / W, h: f.box.h / H }, sure: false, how: "看图模型在一小块里框出来的（没对上本地框）", ...base, tok, ms: now() - T0 };
    }
    const whole = !zone || (zone.w * zone.h >= win.w * win.h * 0.9);
    return miss({ found: false, why: whole ? "看图模型看了整个窗口，没有「" + what + "」" : r.why || "看了那一小块也没找到", checked: whole ? "window" : "zone", tok, ...base, ms: now() - T0 });
  }
  // 点完以后：画面变了 → 看图模型认的图标记进词典；没变 → 词典里那条记一次错
  function confirm(r) {
    if (!r || !r.found) return;
    if (r.learn && r.learn.sig) {
      lex.learn(r.learn.sig, r.learn.label, app); if (r.n) world.name(r.n, r.learn.label, "vlm");
      for (const e of world.list()) if (!e.label && e.sig) { const hit = lex.lookup(e.sig, app); if (hit) { world.name(e.id, hit.label, "lex", hit.dist); e.lexEntry = hit.entry; } }   // 屏幕上一样的图标一起认上
    }
    if (r.el && r.el.lexEntry) lex.praise(r.el.lexEntry);
  }
  function reject(r) { if (r && r.el && r.el.lexEntry) lex.blame(r.el.lexEntry); }

  // ---------- 等画面稳 ----------
  async function settle(opt = {}) {
    await getCaps();
    const W = (opt.from && opt.from.w) || W_(), H = (opt.from && opt.from.h) || H_();
    const mask = await maskPx(W, H);
    // 一直在动的地方（歌词、进度条、轮播图）记着：同一个窗口里下次直接不等它们
    const w = world.win(), key = `${W}x${H}:${w ? [w.x, w.y, w.w, w.h].map(Math.round).join(",") : "-"}`;
    if (key !== animKey) { animKey = key; animTiles = []; }
    const r = await retina.settle({ ...gov.plan().settle, ...opt, mask, anim: opt.anim || animTiles });
    if (r && Array.isArray(r.anim)) animTiles = r.anim.slice(0, 600);
    health.settles++; health.settleMs += r.ms || 0; health.settlePolls += r.polls || 0; if (!r.stable) health.settleMax++;
    return r;
  }
  let animTiles = [], animKey = "";

  // ---------- 说给大模型听 ----------
  function items() {
    const W = W_(), H = H_();
    return world.list().filter((e) => !(e.kind === "text" && e.owner && world.get(e.owner))).map((e) => ({ n: e.id, type: KN[e.kind] || e.kind, name: e.label || "", ...(e.value ? { value: e.value } : {}), x: e.box.x / W, y: e.box.y / H, w: e.box.w / W, h: e.box.h / H, scope: "window" }));
  }
  // 角色：同一屏只算一次（用已经看出来的，不再看图）；能滚的块用结构里的（pc_see 本来就要算结构）
  let rolesMemo = null;
  function roles(opt = {}) {
    const xw = world.win(); if (!frame) return null;
    const key = scene + "|" + (structMemo ? structMemo.key : "");
    if (!opt.fresh && rolesMemo && rolesMemo.key === key) return rolesMemo.r;
    let regs = []; try { regs = opt.struct === false ? (structMemo ? structMemo.regions : []) : struct(); } catch (e) { regs = []; }
    const t0 = now(), r = ROLES.annotate({ els: world.list(xw || undefined), win: xw, regions: regs, W: W_(), H: H_() });
    r.ms = now() - t0; health.rolesMs = (health.rolesMs || 0) + r.ms;
    rolesMemo = { key: scene + "|" + (structMemo ? structMemo.key : ""), r };
    return r;
  }
  async function see(opt = {}) {
    const st = await perceive({ full: !!opt.full });
    try { roles(); } catch (e) {}
    const scope = opt.scope === "screen" ? { x: 0, y: 0, w: W_(), h: H_() } : undefined;
    const ov = ovInfo(), xw = world.win();
    const ads = adsOf();
    let d = world.describe({ diff: opt.diff !== false, scope, max: opt.max || 80, overlay: ov,
      note: (e) => {
        const t = [];
        if (app) { try { const h = exp.hint({ app, el: e, win: xw }); if (h) t.push(h); } catch (x) {} }
        if (e.icon && !e.text) { const n = ICONS.noteOf(e.icon); if (n) t.push(n); }
        if (e.roleTag) t.unshift(e.roleTag);
        if (e.inAd) t.push("广告里的，别点"); else if (e.adClose) t.push("关广告用的");
        return t.join("，");
      } });
    if (ads.length && !opt.find) d = { ...d, text: d.text + "\n" + ADS.say(ads, (el) => el.id) };
    if (opt.find) {
      const hit = world.has(opt.find, scope);
      d = { ...d, text: hit.length ? `有「${opt.find}」的：` + hit.slice(0, 12).map((e) => `${e.id} [${KN[e.kind] || e.kind}] ${String(e.label || e.value || "").slice(0, 30)} @${Math.round(((e.box.x + e.box.w / 2) / W_()) * 1000)},${Math.round(((e.box.y + e.box.h / 2) / H_()) * 1000)}`).join("；") : `屏幕上没认出「${opt.find}」`, count: hit.length };
    }
    let sr = [];
    if (!ov && !opt.find && opt.struct !== false) { try { sr = struct(); const sd = STRUCT.describe(sr, xw); if (sd) d = { ...d, text: d.text + "\n" + sd }; } catch (e) { log("慧眼：看结构出错：" + e.message); } }
    // 画回去对照：画得不太像、或者有一块画不出来，就告诉大模型（这几块它没看懂，可以摸一摸、问看图模型）
    let chk = null;
    if (!opt.find && opt.check !== false && xw) { try { chk = redraw().check; if (chk && (chk.score < 0.9 || chk.misses.some((m) => m.cells >= 6))) d = { ...d, text: d.text + "\n" + REDRAW.say(chk, xw) }; } catch (e) { log("慧眼：画回去对照出错：" + e.message); } }
    return { ...d, ms: st.total, mode: st.mode, items: items(), ...(ov ? { overlay: ov } : {}), ...(chk ? { drawn: { score: chk.score, misses: chk.misses.slice(0, 4) } } : {}), ...(ads.length ? { ads: ads.map((a) => ({ kind: a.kind, rect: a.rect, close: a.close ? a.close.id : null, skip: a.skip ? a.skip.id : null })) } : {}), ...(sr.length ? { struct: sr.map((r) => ({ id: r.id, role: r.role, rect: r.rect, conf: r.conf, how: r.how, more: r.more || null, end: r.end || null })) } : {}) };
  }
  async function has(text, opt = {}) { await perceive(); return world.has(text, opt.scope).length > 0; }
  // ---------- 结构：哪块能滚、哪块能打字（sight-struct.js 看出来的 + 经验本里摸过、老师做过、用成过的）----------
  //   画面没变就不重算；弹窗挡着时背后的结构用不上，不报
  let structMemo = null;
  function struct(opt = {}) {
    const xw = world.win(); if (!frame || !xw) return [];
    const key = scene + "|" + (app || "") + "|" + ((app && exp.screen(app)) || "") + "|" + (opt.learnedOnly ? 1 : 0);
    if (!opt.fresh && structMemo && structMemo.key === key) return structMemo.regions;
    const cands = STRUCT.passive({ img: frame, win: xw, els: world.list() });
    let learned = []; try { learned = app ? exp.structOf({ app, win: xw }) : []; } catch (e) {}
    const regions = STRUCT.merge(cands, learned);
    structMemo = { key, regions, panels: cands.panels };
    return regions;
  }

  return {
    ready, caps: getCaps, canSettle, perceive, find, confirm, reject, settle, hashes: getHashes, see, has, items,
    uiaAllowed, hung, setUia: (v) => { uiaOn = !!v; }, uiaOn: () => uiaOn, exp, screen: () => (app ? exp.screen(app) : null),
    overlay: ovInfo, struct, structPanels: () => (structMemo ? structMemo.panels : []), structCached: () => (structMemo ? structMemo.regions : []), roles, winRaw: () => winRaw, adsCached: () => (adsMemo ? adsMemo.ads : []), ads: adsOf, redraw, rejudge: judgeEl, langPick, noteTip,
    health: () => ({ ...health, gov: gov.metrics(), uiaOff: [...uiaWin.values()].filter((x) => x.off).map((x) => ({ app: x.app, why: x.off })), anim: animTiles.length, stream: retina.stats() }),
    world, lex, skills, gaze, gov, stream: retina,
    frame: () => frame, app: () => app, scene: () => scene,
    stats: () => ({ ...stat, world: world.stats(), gaze: gaze.info(), gov: gov.metrics(), plan: gov.plan(), last: lastSt, caps, stream: retina.stats() }),
    flush: () => { lex.flush(); skills.flush(); exp.flush(); },
    close: () => retina.stop(),
  };
}

module.exports = { create, segments, bmp24, KN };
