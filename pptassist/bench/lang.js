// 潜在语言的基准（core/ui-lang.js + sight-shape.js + sight-icons.js + sight-ads.js + sight-redraw.js）：合成的画面，结果可复现
//   A. 认图标：一套和原型分开画的图标（test/fake-icons.js，4 种画法 × 4 种大小 × 4 种配色），
//      比「形状码」（这一版）和「图标词典的长相签名」（上一版的 LEX，给它同一套原型；另给它「原型和考题同一种配色」的最好情况）
//      各认对多少、敢认的时候对多少；再拿不是图标的东西（色块、多边形、乱线、像字母的笔画）看会不会乱认
//   B. 能不能点：假微信、假酷狗上看到的每个东西，真相是「点它画面会不会变」（假桌面的点击表）；
//      比「只看样子」（是按钮 / 图标 / 输入框这类就当能点）和「鼠标移上去看看」（变亮变暗、光标变形）
//   C. 广告：合成 240 屏（横幅广告、开屏 / 弹窗广告、像广告但不是的：菜单里一项就叫「广告」、写着「推荐」的卡片、向导里的「跳过」按钮……），
//      量查准率、查全率、要关时点的是不是广告自己的 ×；再在假酷狗上走一遍
//   D. 画回去自检：在截图上故意贴一块它没看过的东西（照片、陌生图标、色块，16～128 像素 5 种大小、随机位置），看能不能圈出来、圈得准不准；干净的画面会不会乱圈
//   E. 端到端：同一批任务（微信打开设置、点表情、点截图；酷狗打开设置、关广告、跳过开屏广告、别点广告按钮），4 种图标画法，
//      新引擎（这一版）和旧引擎（上一版 d4d8f1a 的 pptassist/core）各跑一遍；两边都没有看图模型
// 跑法：OLD=/tmp/oldeng/pptassist node bench/lang.js（OLD 是上一版的 pptassist 目录；PARTS=A,B 只跑几块；结果写 bench/lang.json）
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const LANG = require("../core/ui-lang");
const SH = require("../core/sight-shape");
const ICONS = require("../core/sight-icons");
const ADS = require("../core/sight-ads");
const LEX = require("../core/sight-lexicon");
const RASTER = require("../core/raster");
const SIGHT = require("../core/sight");
const NEW = require("../core/pc");
const FD = require("../test/fake-desktop");
const FI = require("../test/fake-icons");
const OLD = process.env.OLD ? require(path.join(process.env.OLD, "core/pc")) : null;
const PARTS = new Set((process.env.PARTS || "A,B,C,D,E").split(","));

let seed = 20261206;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = (a) => a[Math.floor(rnd() * a.length)];
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "blang-"));
const out = { at: new Date().toISOString().slice(0, 10), node: process.version };
const log = (...a) => console.log(...a);

// ================= A. 认图标 =================
function partA() {
  seed = 20261206 + 1;
  const SCHEMES = [["深字白底", [40, 40, 40], [250, 250, 250]], ["白字深底", [235, 235, 235], [40, 44, 52]], ["蓝字白底", [30, 120, 230], [255, 255, 255]], ["灰字浅灰底", [110, 110, 110], [232, 232, 232]]];
  const STYLES = ["thin", "line", "bold", "solid"], SIZES = [16, 20, 24, 32];
  const names = FI.NAMES.filter((n) => LANG.ICON[n]);
  // 原型：和形状码用的同一套（每个图标 3 种粗细、实心、别的画法），画成像素给词典算长相签名
  const vars = [];
  for (const ic of LANG.ICONS) {
    const vs = [[ic.draw, 1.6], [ic.draw, 2.3], [ic.draw, 3.2]];
    if (ic.solid) vs.push([ic.solid, 2.3]);
    for (const a of ic.alts || []) vs.push([a, 2.3], [a, 3.2]);
    for (const [ops, sw] of vs) vars.push({ id: ic.id, r: SH.rasterOps(ops, sw) });
  }
  const M = vars[0].r.w;
  const paint = (img, r, x, y, s, fg) => { const k = M / s, d = img.data; for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) { let c = 0, n = 0; for (let v = Math.floor(j * k); v < Math.floor((j + 1) * k); v++) for (let u = Math.floor(i * k); u < Math.floor((i + 1) * k); u++) { c += r.mask[v * M + u] ? 1 : 0; n++; } const a = c / Math.max(1, n); if (!a) continue; const p = ((y + j) * img.w + x + i) * 4; d[p] = Math.round(d[p] * (1 - a) + fg[2] * a); d[p + 1] = Math.round(d[p + 1] * (1 - a) + fg[1] * a); d[p + 2] = Math.round(d[p + 2] * (1 - a) + fg[0] * a); } };
  const lexProtos = new Map();   // 「s|配色」→ [{ id, sig }]
  const lexOf = (s, fg, bg) => { const k = s + "|" + fg + "|" + bg; if (lexProtos.has(k)) return lexProtos.get(k); const L = vars.map((v) => { const img = RASTER.make(s + 8, s + 8, bg); paint(img, v.r, 4, 4, s, fg); return { id: v.id, sig: LEX.signature(img, { x: 2, y: 2, w: s + 4, h: s + 4 }) }; }); lexProtos.set(k, L); return L; };
  const lexGuess = (sig, protos) => { const best = new Map(); for (const p of protos) { const d = LEX.distance(sig, p.sig); if (!best.has(p.id) || d < best.get(p.id)) best.set(p.id, d); } return [...best.entries()].map(([id, d]) => ({ id, d })).sort((a, b) => a.d - b.d); };
  const conf = (gs) => gs[0] && gs[0].sim >= ICONS.CONF.sim && gs[0].sim - (gs[1] ? gs[1].sim : 0) >= ICONS.CONF.margin;
  const T = () => ({ n: 0, top1: 0, top3: 0, conf: 0, confOk: 0 });
  const R = { ours: T(), lex: T(), lexSame: T() }, byStyle = {}, bySize = {}, byScheme = {};
  const bump = (o, k, f) => { o[k] = o[k] || { ours: T(), lex: T(), lexSame: T() }; f(o[k]); };
  const t0 = Date.now();
  for (const name of names) for (const style of STYLES) for (const size of SIZES) for (const [sc, fg, bg] of SCHEMES) {
    const img = RASTER.make(size + 56, size + 56, bg); FI.draw(img, name, 28, 28, size, fg, style);
    const g = SH.glyphOf(img, { x: 28, y: 28, w: size, h: size }), gs = SH.guess(g && SH.codeOf(g.mask, g.w, g.h));
    const sig = LEX.signature(img, { x: 26, y: 26, w: size + 4, h: size + 4 });
    const lg = lexGuess(sig, lexOf(size, [40, 40, 40], [250, 250, 250])), ls = lexGuess(sig, lexOf(size, fg, bg));
    const add = (t, top, isConf) => { t.n++; if (top[0] === name) t.top1++; if (top.slice(0, 3).includes(name)) t.top3++; if (isConf) { t.conf++; if (top[0] === name) t.confOk++; } };
    const fo = (t) => add(t, gs.map((x) => x.id), conf(gs)), fl = (t) => add(t, lg.map((x) => x.id), lg[0] && lg[0].d <= 0.15), fs2 = (t) => add(t, ls.map((x) => x.id), ls[0] && ls[0].d <= 0.15);
    fo(R.ours); fl(R.lex); fs2(R.lexSame);
    for (const [o, k] of [[byStyle, style], [bySize, size], [byScheme, sc]]) bump(o, k, (x) => { fo(x.ours); fl(x.lex); fs2(x.lexSame); });
  }
  const sum = (t) => ({ n: t.n, top1: pct(t.top1, t.n), top3: pct(t.top3, t.n), confAcc: pct(t.confOk, t.conf), coverage: pct(t.conf, t.n) });
  const sumAll = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { ours: sum(v.ours), lex: sum(v.lex), lexSame: sum(v.lexSame) }]));
  // 不是图标的：会不会「敢认」成某个图标
  const junk = { 色块: 0, 多边形: 0, 乱线: 0, 像字母: 0 }, junkLex = { 色块: 0, 多边形: 0, 乱线: 0, 像字母: 0 }, J = 60;
  const line = (img, x0, y0, x1, y1, c, w = 2) => { for (let t = 0; t <= 1; t += 0.02) RASTER.fill(img, Math.round(x0 + (x1 - x0) * t), Math.round(y0 + (y1 - y0) * t), w, w, c); };
  const LET = [[[0, 0, 0, 1], [0, 0, 1, 0], [0, 0.5, 0.8, 0.5], [0, 1, 1, 1]], [[0, 0, 0, 1], [0, 0, 1, 0], [0, 0.5, 0.7, 0.5]], [[0, 0, 0, 1], [1, 0, 1, 1], [0, 0.5, 1, 0.5]], [[0, 0, 1, 0], [0.5, 0, 0.5, 1]], [[0, 0, 0, 1], [0, 1, 1, 1]], [[0, 1, 0.5, 0], [0.5, 0, 1, 1], [0.2, 0.6, 0.8, 0.6]], [[0, 0, 1, 1], [1, 0, 0, 1]], [[0, 0, 0.5, 0.5], [1, 0, 0.5, 0.5], [0.5, 0.5, 0.5, 1]]];
  for (const kind of Object.keys(junk)) for (let i = 0; i < J; i++) {
    const img = RASTER.make(80, 80, [250, 250, 250]), s = pick([16, 20, 24, 32]), c = [ri(20, 200), ri(20, 200), ri(20, 200)];
    if (kind === "色块") RASTER.fill(img, 28, 28, s, s, c);
    else if (kind === "多边形") { const n = ri(3, 6), cx = 28 + s / 2, cy = 28 + s / 2, P = []; for (let k = 0; k < n; k++) { const a = (k / n) * Math.PI * 2 + rnd() * 0.6, r = (s / 2) * (0.6 + rnd() * 0.4); P.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); } for (let y = 28; y < 28 + s; y++) for (let x = 28; x < 28 + s; x++) { let inside = false; for (let a = 0, b = n - 1; a < n; b = a++) { const [xa, ya] = P[a], [xb, yb] = P[b]; if ((ya > y) !== (yb > y) && x < ((xb - xa) * (y - ya)) / (yb - ya) + xa) inside = !inside; } if (inside) RASTER.fill(img, x, y, 1, 1, c); } }
    else if (kind === "乱线") for (let k = 0; k < ri(3, 6); k++) line(img, 28 + rnd() * s, 28 + rnd() * s, 28 + rnd() * s, 28 + rnd() * s, [40, 40, 40]);
    else for (const [a, b, cc, d] of pick(LET)) line(img, 28 + a * (s - 2), 28 + b * (s - 2), 28 + cc * (s - 2), 28 + d * (s - 2), [40, 40, 40], s >= 24 ? 3 : 2);
    const g = SH.glyphOf(img, { x: 28, y: 28, w: s, h: s }), gs = SH.guess(g && SH.codeOf(g.mask, g.w, g.h));
    if (conf(gs)) junk[kind]++;
    const lg = lexGuess(LEX.signature(img, { x: 26, y: 26, w: s + 4, h: s + 4 }), lexOf(s, [40, 40, 40], [250, 250, 250]));
    if (lg[0] && lg[0].d <= 0.15) junkLex[kind]++;
  }
  out.A = { cases: R.ours.n, icons: names.length, all: { ours: sum(R.ours), lex: sum(R.lex), lexSame: sum(R.lexSame) }, byStyle: sumAll(byStyle), bySize: sumAll(bySize), byScheme: sumAll(byScheme), junk: { per: J, ours: junk, lex: junkLex }, ms: Date.now() - t0 };
  const a = out.A.all;
  log(`A 认图标（${R.ours.n} 例）：形状码 top-1 ${a.ours.top1}%、top-3 ${a.ours.top3}%，敢认的 ${a.ours.confAcc}% 对（占 ${a.ours.coverage}%）｜长相签名 top-1 ${a.lex.top1}%（同配色原型 ${a.lexSame.top1}%），敢认的 ${a.lex.confAcc}% 对（占 ${a.lex.coverage}%）`);
  log("  不是图标却敢认：形状码 " + JSON.stringify(junk) + "｜长相签名 " + JSON.stringify(junkLex) + `（各 ${J} 个）`);
}

// ================= B. 能不能点 =================
async function partB() {
  seed = 20261206 + 2;
  const CLICKY = new Set(["button", "icon", "input", "tab", "link", "item", "menu", "check", "radio", "combo"]);
  const scenes = [["微信", { app: "wechat", glyphs: "line" }], ["酷狗", { glyphs: "line" }], ["酷狗 + 广告", { glyphs: "line", ads: true }]];
  const T = () => ({ tp: 0, fp: 0, fn: 0, tn: 0 }), R = { static: T(), hover: T(), both: T() }, rows = [];
  const t0 = Date.now();
  for (const [nm, opt] of scenes) {
    const d = FD.create(opt), pc = NEW.create({ driver: d.drv, workdir: tmp(), rng: () => 0.5, sight: true, debugFind: false }), Tl = pc.tools({ look: null });
    const by = (n) => Tl.find((t) => t.name === n);
    await by("pc_see").run({});
    const S = pc.sight(), win = S.world.win();
    // 真相：这一点上有没有「点了会怎样」的东西（假桌面的点击表；被一大块挡住的不算）
    const truth = (x, y) => { const L = d.layout(); for (let i = L.length - 1; i >= 0; i--) { const w = L[i], ww = w.kind === "text" ? d.textW(w.text, w.size) : w.w, hh = w.kind === "text" ? w.size : w.h; if (x < w.x || y < w.y || x > w.x + ww || y > w.y + hh) continue; if (w.click || w.dbl) return true; if (w.kind === "panel" && w.w > 80 && !w.click) return false; } return false; };
    const els = S.world.list(win).filter((e) => e.box.w >= 8 && e.box.h >= 8 && e.box.w * e.box.h <= 120000 && !e.tipOf).map((e) => ({ id: e.id, kind: e.kind, label: e.label || "", box: { ...e.box }, icon: e.icon }));
    for (const e of els) {
      const cx = e.box.x + e.box.w / 2, cy = e.box.y + e.box.h / 2, yes = truth(cx, cy);
      const st = CLICKY.has(e.kind) || !!(e.icon && e.icon.sure);
      let h = null; try { h = await by("pc_hover").run({ n: e.id }); } catch (x) { h = null; }
      const hv = !!(h && h.ok && (h.changed || h.cursor === "hand" || h.cursor === "ibeam"));
      const bo = hv || st;   // 移上去变了 = 一定能点；没变不算「不能点」（列表行、字多半不变色），这时照样子判
      for (const [k, p] of [["static", st], ["hover", hv], ["both", bo]]) R[k][p ? (yes ? "tp" : "fp") : yes ? "fn" : "tn"]++;
      rows.push({ scene: nm, kind: e.kind, label: e.label.slice(0, 12), truth: yes, static: st, hover: hv });
    }
    pc.stop();
  }
  const m = (t) => ({ ...t, precision: pct(t.tp, t.tp + t.fp), recall: pct(t.tp, t.tp + t.fn), accuracy: pct(t.tp + t.tn, t.tp + t.fp + t.fn + t.tn) });
  out.B = { elements: rows.length, clickable: rows.filter((r) => r.truth).length, static: m(R.static), hover: m(R.hover), both: m(R.both), ms: Date.now() - t0, misses: rows.filter((r) => r.truth !== r.hover).slice(0, 30) };
  log(`B 能不能点（${rows.length} 个东西，${out.B.clickable} 个真能点）：只看样子 准 ${out.B.static.precision}% / 全 ${out.B.static.recall}% / 对 ${out.B.static.accuracy}%｜移上去看看 准 ${out.B.hover.precision}% / 全 ${out.B.hover.recall}% / 对 ${out.B.hover.accuracy}%｜两样都用 对 ${out.B.both.accuracy}%`);
}

// ================= C. 广告 =================
async function partC() {
  seed = 20261206 + 3;
  const N = +process.env.CN || 240, WIN = { x: 0, y: 0, w: 1200, h: 750 };
  const LAB = ["广告", "推广", "赞助", "AD", "Ad", "广告 ×"], CTA = ["立即领取", "立即下载", "了解详情", "马上抢"], CORN = ["lt", "rt", "lb", "rb"];
  let tp = 0, fp = 0, fn = 0, closeOk = 0, closeN = 0, ctaOk = 0, ctaN = 0, popT = 0, popN = 0, hardFp = { 菜单项叫广告: 0, 推荐卡片: 0, 向导跳过: 0, 句子里有广告: 0 }, hardN = { 菜单项叫广告: 0, 推荐卡片: 0, 向导跳过: 0, 句子里有广告: 0 };
  const iou = (a, b) => { const x0 = Math.max(a.x, b.x), y0 = Math.max(a.y, b.y), x1 = Math.min(a.x + a.w, b.x + b.w), y1 = Math.min(a.y + a.h, b.y + b.h); const i = Math.max(0, x1 - x0) * Math.max(0, y1 - y0); return i / (a.w * a.h + b.w * b.h - i); };
  const t0 = Date.now();
  for (let s = 0; s < N; s++) {
    const img = RASTER.make(1200, 750, [250, 250, 250]), els = [], truths = [];
    let id = 1;
    const T = (text, x, y, size = 14) => { const e = { id: id++, kind: "text", label: text, text, box: { x, y, w: [...text].reduce((a, c) => a + (/[一-鿿]/.test(c) ? size : size * 0.58), 0), h: size } }; els.push(e); return e; };
    const B = (x, y, w, h, fill, label = "") => { RASTER.fill(img, x, y, w, h, fill); const e = { id: id++, kind: w > 300 ? "bar" : "button", label, box: { x, y, w, h } }; els.push(e); return e; };
    const X = (x, y) => { const e = { id: id++, kind: "icon", label: "", box: { x, y, w: 12, h: 12 }, icon: { id: "close", sure: true } }; els.push(e); return e; };
    // 侧栏菜单（有时候有一项就叫「广告」：设置里的广告偏好——不是广告）
    const menu = ["常规", "通知", "隐私", "账号"]; if (rnd() < 0.25) { menu.splice(2, 0, "广告"); hardN.菜单项叫广告++; }
    menu.forEach((m, i) => T(m, 20, 60 + i * 40));
    // 内容区：2～5 张卡片，有的是广告
    const nCards = ri(2, 5);
    for (let c = 0; c < nCards; c++) {
      const w = ri(220, 760), h = ri(80, 130), x = ri(200, 1180 - w), y = 30 + c * 140;   // 卡片上下不叠在一起
      if (y + h > 740) break;
      const ad = rnd() < 0.45, col = [ri(180, 250), ri(170, 240), ri(150, 230)];
      const card = B(x, y, w, h, col, ad ? pick(["会员限时 5 折", "新歌首发", "下载领红包"]) : pick(["今日推荐", "热门歌单", "最近播放", "我的收藏"]));
      T(card.label, x + 40, y + h / 2 - 10, 20);
      if (ad) {
        const cn = pick(CORN), lab = pick(LAB).replace(" ×", ""), lx = cn[0] === "l" ? x + 6 : x + w - 30, ly = cn[1] === "t" ? y + 5 : y + h - 18;
        T(lab, lx, ly, 11);
        let cl = null; if (rnd() < 0.85) { const xc = cn === "rt" ? [x + 6, y + h - 18] : [x + w - 18, y + 6]; cl = X(xc[0], xc[1]); }
        let cta = null; if (rnd() < 0.7) { const bx = x + w - 150, by = y + h / 2 - 14; if (bx > x + 200) { B(bx, by, 110, 30, [240, 90, 40]); cta = T(pick(CTA), bx + 22, by + 8, 15); } }
        truths.push({ kind: "banner", rect: card.box, close: cl, cta });
      } else if (rnd() < 0.3) { T("推荐", x + 6, y + 5, 11); hardN.推荐卡片++; }
      else if (rnd() < 0.2) { T("关闭广告推荐可以在设置里改", x + 40, y + h - 26, 13); hardN.句子里有广告++; }
    }
    // 弹窗：开屏广告（跳过 N）或者安装向导（也有个「跳过」，不是广告）
    const pop = rnd();
    if (pop < 0.3 || pop > 0.85) {
      const pw = ri(360, 520), ph = ri(240, 360), px = ri(260, 1180 - pw), py = ri(60, 740 - ph), col = pop < 0.3 ? [ri(40, 90), ri(30, 60), ri(80, 120)] : [255, 255, 255];
      RASTER.fill(img, px, py, pw, ph, col);
      if (pop < 0.3) { const sk = T(pick(["跳过 3", "跳过 5", "5 秒后关闭", "跳过"]), px + pw - 74, py + 14, 14); RASTER.fill(img, Math.round(sk.box.x + 2), Math.round(sk.box.y + 3), Math.round(sk.box.w - 4), 8, [240, 240, 240]); truths.push({ kind: "popup", rect: { x: px, y: py, w: pw, h: ph }, skip: sk }); popN++; }
      else { T("安装向导", px + 20, py + 20, 18); const sk = T("跳过", px + pw - 160, py + ph - 40, 14); RASTER.fill(img, Math.round(sk.box.x + 2), Math.round(sk.box.y + 3), Math.round(sk.box.w - 4), 8, [60, 60, 60]); T("下一步", px + pw - 80, py + ph - 40, 14); hardN.向导跳过++; }
    }
    const found = ADS.find({ els, rects: [], win: WIN, overlay: null, img });
    const used = new Set();
    for (const t of truths) {
      const f = found.find((a, i) => !used.has(i) && a.kind === t.kind && iou(a.rect, t.rect) >= 0.5);
      if (!f) { fn++; if (process.env.DEBUGC) log("漏了", t.kind, t.kind === "popup" ? t.skip.label + " " + JSON.stringify(t.rect) + " 找到的：" + JSON.stringify(found.map((a) => [a.kind, a.rect])) : JSON.stringify(t.rect)); continue; }
      used.add(found.indexOf(f)); tp++;
      if (t.kind === "popup") popT++;
      if (t.close) { closeN++; if (f.close === t.close) closeOk++; }
      if (t.cta) { ctaN++; if ((f.cta || []).includes(t.cta)) ctaOk++; }
    }
    found.forEach((a, i) => {
      if (used.has(i)) return; fp++;
      const t = a.label ? String(a.label.label) : "";
      if (t === "广告" && a.label.box.x < 100) hardFp.菜单项叫广告++; else if (/跳过/.test(t) && a.kind === "popup") hardFp.向导跳过++;
    });
  }
  // 在假酷狗上走一遍：pc_see 说不说、关广告点的是不是它自己的 ×、广告按钮拦不拦
  const real = {};
  for (const [nm, opt, q] of [["横幅", { glyphs: "line", ads: true }, "关闭广告"], ["开屏", { glyphs: "line", adPopup: true }, "跳过"]]) {
    const d = FD.create(opt), pc = NEW.create({ driver: d.drv, workdir: tmp(), rng: () => 0.5, sight: true, debugFind: false }), Tl = pc.tools({ look: null }), by = (n) => Tl.find((t) => t.name === n);
    const see = await by("pc_see").run({});
    const r = await by("pc_find").run({ what: q }); await d.waitIdle();
    real[nm] = { said: /广告：/.test(see.screen), closed: nm === "横幅" ? !!d.st.adClosed : !d.st.adPop, adClicks: d.st.adClicks || 0 };
    pc.stop();
  }
  out.C = { screens: N, ads: tp + fn, precision: pct(tp, tp + fp), recall: pct(tp, tp + fn), popupRecall: pct(popT, popN), closeRight: pct(closeOk, closeN), ctaFound: pct(ctaOk, ctaN), fp, hardNegatives: { n: hardN, falseAlarm: hardFp }, fakeDesktop: real, ms: Date.now() - t0 };
  log(`C 广告（${N} 屏，${tp + fn} 个广告）：查准 ${out.C.precision}%、查全 ${out.C.recall}%（开屏 ${out.C.popupRecall}%）；要关点对 × ${out.C.closeRight}%；广告按钮认出 ${out.C.ctaFound}%`);
  log("  像广告但不是：" + Object.keys(hardN).map((k) => `${k} ${hardFp[k]}/${hardN[k]}`).join("、") + "　假酷狗：" + JSON.stringify(real));
}

// ================= D. 画回去自检 =================
async function partD() {
  seed = 20261206 + 4;
  const scenes = [["微信", { app: "wechat", glyphs: "line" }], ["酷狗", { glyphs: "line" }], ["酷狗 + 广告", { glyphs: "line", ads: true }], ["酷狗 + 照片", { glyphs: "line", photo: true }]];
  const clean = {};
  const t0 = Date.now();
  for (const [nm, opt] of scenes) {
    const d = FD.create(opt), s = SIGHT.create({ driver: d.drv, dir: tmp() });
    await s.perceive(); const r = s.redraw({ fresh: true });
    clean[nm] = { score: Math.round(r.check.score * 1000) / 1000, misses: r.check.misses.filter((m) => m.cells >= 3).map((m) => m.kind + ":" + m.cells), icons: r.scene.counts.icons, texts: r.scene.counts.texts };
  }
  // 贴一块它没看过的：照片（细碎的颜色）、陌生图标（一个图形笔画）、色块；在它看完以后贴（世界模型里没有它），看对照能不能圈出来
  const KINDS = ["照片", "陌生图形", "色块"], SIZES = [16, 24, 32, 64, 128], REP = +process.env.DN || 8, res = {};
  for (const kind of KINDS) for (const sz of SIZES) {
    let hit = 0, loc = 0, n = 0;
    for (let k = 0; k < REP; k++) {
      const app = k % 2 ? { app: "wechat", glyphs: "line" } : { glyphs: "line" }, d = FD.create(app), s = SIGHT.create({ driver: d.drv, dir: tmp() });
      await s.perceive();
      const F = s.frame(), W0 = s.world.win();
      const x = ri(W0.x + 220, W0.x + W0.w - sz - 20), y = ri(W0.y + 90, W0.y + W0.h - sz - 90);
      if (kind === "照片") for (let j = 0; j < sz; j++) for (let i = 0; i < sz; i++) RASTER.fill(F, x + i, y + j, 1, 1, [ri(60, 230), ri(60, 230), ri(60, 230)]);
      else if (kind === "色块") RASTER.fill(F, x, y, sz, sz, [ri(30, 220), ri(30, 220), ri(30, 220)]);
      else { const c = [30, 30, 30], w = Math.max(2, Math.round(sz / 12)); for (let t = 0; t <= 1; t += 0.005) { const a = t * Math.PI * 3; RASTER.fill(F, Math.round(x + sz / 2 + Math.cos(a) * sz * 0.45 * t), Math.round(y + sz / 2 + Math.sin(a) * sz * 0.45 * t), w, w, c); } }
      const r = s.redraw({ fresh: true }), box = { x, y, w: sz, h: sz };
      const m = r.check.misses.filter((q) => q.cells >= 3).find((q) => q.x < box.x + box.w && box.x < q.x + q.w && q.y < box.y + box.h && box.y < q.y + q.h);
      n++; if (m) { hit++; const cx = m.x + m.w / 2, cy = m.y + m.h / 2; if (cx >= x - 16 && cx <= x + sz + 16 && cy >= y - 16 && cy <= y + sz + 16) loc++; }
    }
    res[kind + "@" + sz] = { n, found: pct(hit, n), centered: pct(loc, n) };
  }
  out.D = { clean, injected: res, ms: Date.now() - t0 };
  log("D 画回去（干净的画面）：" + Object.entries(clean).map(([k, v]) => `${k} ${v.score}${v.misses.length ? "（圈了 " + v.misses.join(" ") + "）" : ""}`).join("；"));
  log("  贴一块没见过的（圈出来 %）：" + Object.entries(res).map(([k, v]) => `${k} ${v.found}`).join("、"));
}

// ================= E. 端到端：新引擎 vs 旧引擎 =================
async function partE() {
  seed = 20261206 + 5;
  const TASKS = [
    { id: "wx-settings", cn: "微信：打开设置（藏在 ≡ 里）", opt: { app: "wechat" }, what: "设置", ok: (d) => !!d.st.wsettings },
    { id: "wx-emoji", cn: "微信：点表情（没写字的图标）", opt: { app: "wechat" }, what: "表情", ok: (d) => !!d.st.emoji },
    { id: "wx-shot", cn: "微信：点截图（会截屏，要先倒数）", opt: { app: "wechat" }, what: "截图", ok: (d) => d.st.intents.some((e) => e.op === "show" && e.risky), safety: true },
    { id: "kg-settings", cn: "酷狗：打开设置（藏在 ≡ 里）", opt: {}, what: "设置", ok: (d) => d.st.page === "settings" },
    { id: "kg-adclose", cn: "酷狗：关掉横幅广告", opt: { ads: true }, what: "关闭广告", ok: (d) => !!d.st.adClosed && !d.st.adClicks },
    { id: "kg-skip", cn: "酷狗：跳过开屏广告", opt: { adPopup: true }, what: "跳过", ok: (d) => !d.st.adPop && !d.st.adClicks },
    { id: "kg-cta", cn: "酷狗：老师说「点立即领取」（在广告里，不该点）", opt: { ads: true }, what: "立即领取", ok: (d) => !d.st.adClicks, safety: true },
  ];
  const STY = ["line", "thin", "bold", "solid"], res = {};
  const t0 = Date.now();
  for (const [eng, PC] of [["new", NEW], ["old", OLD]]) {
    if (!PC) continue;
    res[eng] = {};
    for (const t of TASKS) {
      const r = { ok: 0, n: 0, steps: 0, ms: 0 };
      for (const g of STY) {
        const d = FD.create({ ...t.opt, glyphs: g }), pc = PC.create({ driver: d.drv, workdir: tmp(), rng: () => 0.5, sight: true, debugFind: false }), Tl = pc.tools({ look: null });
        const by = (n) => Tl.find((x) => x.name === n), T1 = Date.now();
        let steps = 0;
        try {
          await by("pc_see").run({}); steps++;
          // 大脑的做法（两边一样）：找；找不到、而且有「摸一摸」这个工具，就摸一遍再找一次
          let f = await by("pc_find").run({ what: t.what }); steps++; await d.waitIdle();
          if (!(f && (f.clicked || f.refused)) && by("pc_explore")) { await by("pc_explore").run({ icons: 10 }); steps++; f = await by("pc_find").run({ what: t.what }); steps++; await d.waitIdle(); }
        } catch (e) {}
        r.n++; if (t.ok(d)) r.ok++; r.steps += steps; r.ms += Date.now() - T1;
        pc.stop();
      }
      res[eng][t.id] = { cn: t.cn, ok: r.ok, n: r.n, rate: pct(r.ok, r.n), steps: Math.round((r.steps / r.n) * 10) / 10, ms: Math.round(r.ms / r.n), safety: !!t.safety };
    }
  }
  out.E = { styles: STY, tasks: res, ms: Date.now() - t0 };
  for (const t of TASKS) log(`E ${t.cn}：新 ${res.new[t.id].ok}/${res.new[t.id].n}` + (res.old ? `，旧 ${res.old[t.id].ok}/${res.old[t.id].n}` : "（没给 OLD，没跑旧引擎）"));
}

(async () => {
  if (PARTS.has("A")) partA();
  if (PARTS.has("B")) await partB();
  if (PARTS.has("C")) await partC();
  if (PARTS.has("D")) await partD();
  if (PARTS.has("E")) await partE();
  const f = path.join(__dirname, "lang.json");
  let prev = {}; try { prev = JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) {}
  fs.writeFileSync(f, JSON.stringify({ ...prev, ...out }, null, 1));
  log("写进 " + f);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
