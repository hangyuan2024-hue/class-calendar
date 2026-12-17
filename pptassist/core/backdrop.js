// 捞捞 · 形象站的那一块，PPT 页面上原来是什么样：把背景（纯色、渐变、图片）和压在下面的图片、色块按顺序列出来，
//   界面画视频时先照着画一遍再画人——视频放进 PPT 以后和页面严丝合缝，看不出四四方方的一块。
//   以前只认纯色：渐变、图片背景都当成白色，形象后面就是一块白板。
//   另外挑一边站：哪边挡住的字少就站哪边（side: "auto"）。
//   全部用 0～1 的页面坐标；认不得的（图案填充、艺术字……）跳过，不猜。
"use strict";
const path = require("path");

// ---------- 最小的 XML → 树（PPT 里的 XML 很规矩，够用了）----------
function parse(xml) {
  const root = { n: "#", a: {}, c: [], t: "" }, st = [root], re = /<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|<[!?][^>]*>|([^<]+)/g;
  let m;
  while ((m = re.exec(String(xml || "")))) {
    if (m[5] != null) { st[st.length - 1].t += m[5]; continue; }
    if (!m[2]) continue;
    if (m[1]) { if (st.length > 1) st.pop(); continue; }
    const a = {}; for (const q of (m[3] || "").matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) a[q[1]] = q[2] != null ? q[2] : q[3];
    const e = { n: m[2], a, c: [], t: "" }; st[st.length - 1].c.push(e); if (!m[4]) st.push(e);
  }
  return root;
}
const kid = (e, ...ns) => { for (const n of ns) { e = e && e.c.find((x) => x.n === n); } return e || null; };
const deep = (e, n) => { if (!e) return null; for (const x of e.c) { if (x.n === n) return x; const r = deep(x, n); if (r) return r; } return null; };
const all = (e, n, out = []) => { if (e) for (const x of e.c) { if (x.n === n) out.push(x); all(x, n, out); } return out; };
const txOf = (e) => { const tb = e.n === "p:sp" && kid(e, "p:txBody"); if (!tb) return { paras: [] }; const ps = all(tb, "a:p"), sz = all(tb, "a:rPr").map((r) => +r.a.sz || 0), pp = ps.length && kid(ps[0], "a:pPr"), bp = kid(tb, "a:bodyPr"); return { paras: ps.map(textOf), sz: Math.max(0, ...sz) / 100, algn: pp ? pp.a.algn : "", anchor: bp ? bp.a.anchor : "" }; };
const textOf = (e) => (e ? e.c.map((x) => (x.n === "a:t" ? x.t : textOf(x))).join("") : "");

// ---------- 颜色 ----------
const clamp = (v) => Math.max(0, Math.min(1, v));
const toLin = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)), toS = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
function hsl([r, g, b]) { const x = Math.max(r, g, b), n = Math.min(r, g, b), l = (x + n) / 2, d = x - n; if (!d) return [0, 0, l]; const s = l > 0.5 ? d / (2 - x - n) : d / (x + n); const h = x === r ? (g - b) / d + (g < b ? 6 : 0) : x === g ? (b - r) / d + 2 : (r - g) / d + 4; return [h / 6, s, l]; }
function rgb([h, s, l]) { if (!s) return [l, l, l]; const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q, f = (t) => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; }; return [f(h + 1 / 3), f(h), f(h - 1 / 3)]; }
const PRST = { white: "FFFFFF", black: "000000", red: "FF0000", green: "008000", blue: "0000FF", yellow: "FFFF00", gray: "808080", lightGray: "D3D3D3", orange: "FFA500" };
function colorOf(e, th, ph) {
  const x = e && e.c.find((q) => /^a:(srgbClr|schemeClr|sysClr|prstClr)$/.test(q.n)); if (!x) return null;
  let hex = null, al = 1;
  if (x.n === "a:srgbClr") hex = x.a.val;
  else if (x.n === "a:sysClr") hex = x.a.lastClr || (/window$/i.test(x.a.val || "") ? "FFFFFF" : "000000");
  else if (x.n === "a:prstClr") hex = PRST[x.a.val] || null;
  else if (x.a.val === "phClr") { if (!ph) return null; hex = ph.hex; al = ph.a; }
  else hex = th.clr[th.map[x.a.val] || x.a.val] || null;
  if (!/^[0-9a-f]{6}$/i.test(hex || "")) return null;
  let c = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  for (const m of x.c) {
    const v = (+m.a.val || 0) / 100000;
    if (m.n === "a:alpha") al *= v;
    else if (/^a:(lumMod|lumOff|satMod|satOff)$/.test(m.n)) { const h = hsl(c); if (m.n === "a:lumMod") h[2] = clamp(h[2] * v); else if (m.n === "a:lumOff") h[2] = clamp(h[2] + v); else if (m.n === "a:satMod") h[1] = clamp(h[1] * v); else h[1] = clamp(h[1] + v); c = rgb(h); }
    else if (m.n === "a:tint") c = c.map((q) => clamp(toS(toLin(q) * v + (1 - v))));
    else if (m.n === "a:shade") c = c.map((q) => clamp(toS(toLin(q) * v)));
  }
  return { hex: c.map((q) => Math.round(clamp(q) * 255).toString(16).padStart(2, "0")).join(""), a: clamp(al) };
}
const css = (c) => (c.a >= 0.999 ? "#" + c.hex : `rgba(${parseInt(c.hex.slice(0, 2), 16)},${parseInt(c.hex.slice(2, 4), 16)},${parseInt(c.hex.slice(4, 6), 16)},${+c.a.toFixed(3)})`);

// ---------- 填充 → 画法 ----------
const FILLS = ["a:noFill", "a:solidFill", "a:gradFill", "a:blipFill", "a:pattFill", "a:grpFill", "p:blipFill"];
async function fillOf(e, th, res, ph) {
  const f = e && (FILLS.includes(e.n) ? e : e.c.find((x) => FILLS.includes(x.n))); if (!f) return null;
  if (f.n === "a:solidFill") { const c = colorOf(f, th, ph); return c ? { t: "solid", color: css(c) } : null; }
  if (f.n === "a:gradFill") {
    const gs = kid(f, "a:gsLst"); if (!gs) return null;
    const stops = gs.c.map((g) => { const c = colorOf(g, th, ph); return c && [clamp((+g.a.pos || 0) / 100000), css(c)]; }).filter(Boolean).sort((a, b) => a[0] - b[0]);
    if (!stops.length) return null;
    const lin = kid(f, "a:lin"), pa = kid(f, "a:path");
    return pa ? { t: "radial", stops } : { t: "linear", stops, angle: lin ? (+lin.a.ang || 0) / 60000 : 90, scaled: !!(lin && lin.a.scaled === "1") };
  }
  if (f.n === "a:blipFill" || f.n === "p:blipFill") {
    const b = kid(f, "a:blip"), img = b && b.a["r:embed"] ? await res(b.a["r:embed"]) : null; if (!img) return null;
    const pct = (r) => { const q = (r && r.a) || {}; return ["l", "t", "r", "b"].map((k) => (+q[k] || 0) / 100000); };
    const am = kid(b, "a:alphaModFix");
    return { t: "img", url: img, src: pct(kid(f, "a:srcRect")), dst: pct(kid(f, "a:stretch", "a:fillRect")), tile: !!kid(f, "a:tile"), a: am ? clamp((+am.a.amt || 0) / 100000) : 1 };
  }
  return null;
}

// 形象（视频）在页面上占哪一块（0～1）。和写进 PPT 时（pptx.js）用的是同一个函数
const AR = 9 / 16;
function avatarRect(size, side, scale) {
  const h = scale || 0.6, w = (size.cy * h * AR) / size.cx, m = 0.012;
  return { x: side === "left" ? m : 1 - w - m, y: 1 - h, w, h };
}
const answerRect = (size) => { const h = 0.86, w = (size.cy * h * AR) / size.cx; return { x: 1 - w - 0.06, y: 1 - h - 0.04, w, h }; };
const cross = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

const MIME = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", bmp: "image/bmp", webp: "image/webp", svg: "image/svg+xml" };
// X：pptx.js 的 { open 出来的 d, parseRels, resolve, relsPath }
function create(d, X) {
  const cache = new Map(), imgs = new Map();
  const txt = async (p) => { const f = p && d.zip.file(p); return f ? f.async("string") : null; };
  async function part(p) {
    if (!p) return null; if (cache.has(p)) return cache.get(p);
    const xml = await txt(p); if (xml == null) return null;
    const rels = X.parseRels(await txt(X.relsPath(p)));
    const rel = (re) => { const r = rels.find((q) => re.test(q.type)); return r ? X.resolve(p, r.target) : null; };
    const o = { p, tree: parse(xml), rel, res: async (id) => {
      const r = rels.find((q) => q.id === id); if (!r || /^https?:/i.test(r.target)) return null;
      const f = X.resolve(p, r.target), mime = MIME[path.extname(f).slice(1).toLowerCase()]; if (!mime || !d.zip.file(f)) return null;
      if (!imgs.has(f)) { const b = await d.zip.file(f).async("nodebuffer"); imgs.set(f, b.length > 30e6 ? null : `data:${mime};base64,${b.toString("base64")}`); }
      return imgs.get(f);
    } };
    cache.set(p, o); return o;
  }
  async function chain(slide) {
    const s = slide.part ? await part(slide.part) : null, lay = await part(s ? s.rel(/slideLayout$/) : slide.layoutPart), mas = lay && (await part(lay.rel(/slideMaster$/)));
    const tp = mas && (await part(mas.rel(/theme$/))), cm = mas && deep(mas.tree, "p:clrMap"), cs = tp && deep(tp.tree, "a:clrScheme");
    const clr = {}; if (cs) for (const c of cs.c) { const k = c.c[0]; if (k) clr[c.n.slice(2)] = k.n === "a:srgbClr" ? k.a.val : k.a.lastClr || "000000"; }
    const ov = s && deep(s.tree, "a:overrideClrMapping");
    return { s, lay, mas, th: { clr, map: { bg1: "lt1", tx1: "dk1", bg2: "lt2", tx2: "dk2", ...(cm ? cm.a : {}), ...(ov ? ov.a : {}) }, part: tp } };
  }
  async function bgOf(c) {
    for (const p of [c.s, c.lay, c.mas]) {
      const bg = p && kid(p.tree.c.find((x) => /^p:(sld|sldLayout|sldMaster)$/.test(x.n)), "p:cSld", "p:bg"); if (!bg) continue;
      const pr = kid(bg, "p:bgPr"), ref = kid(bg, "p:bgRef");
      if (pr) { const f = await fillOf(pr, c.th, p.res); if (f) return f; }
      if (ref) {
        const ph = colorOf(ref, c.th), i = +ref.a.idx || 0, ls = c.th.part && deep(c.th.part.tree, i > 1000 ? "a:bgFillStyleLst" : "a:fillStyleLst"), e = ls && ls.c[(i > 1000 ? i - 1001 : i - 1)];
        const f = e && (await fillOf(e, c.th, c.th.part.res, ph)); if (f) return f; if (ph) return { t: "solid", color: css(ph) };
      }
    }
    return { t: "solid", color: "#ffffff" };
  }
  // 一张页面（版式、母版）上的东西，从下往上：{ b: 位置, fill, geom, text, pic }
  async function items(p, c, { ph = true } = {}) {
    const out = [], top = p && p.tree.c.find((x) => /^p:(sld|sldLayout|sldMaster)$/.test(x.n)), tree = top && kid(top, "p:cSld", "p:spTree"); if (!tree) return out;
    const xf = (x) => { const o = kid(x, "a:off"), e = kid(x, "a:ext"); return o && e ? { x: +o.a.x, y: +o.a.y, w: +e.a.cx, h: +e.a.cy, rot: (+x.a.rot || 0) / 60000, fh: x.a.flipH === "1", fv: x.a.flipV === "1" } : null; };
    const inherit = (e) => { const q = deep(e, "p:ph"); if (!q) return null; for (const par of [c.lay, c.mas]) { const t = par && deep(par.tree, "p:spTree"); const hit = t && t.c.find((s) => { const k = deep(s, "p:ph"); return k && ((q.a.idx && k.a.idx === q.a.idx) || (k.a.type || "body") === (q.a.type || "body").replace("ctrTitle", "title")); }); const x = hit && kid(hit, "p:spPr", "a:xfrm"); if (x) return xf(x); } return null; };
    const walk = async (list, T) => {
      for (const e of list) {
        if (e.n === "mc:AlternateContent") { const f = kid(e, "mc:Fallback") || kid(e, "mc:Choice"); if (f) await walk(f.c, T); continue; }
        if (e.n === "p:grpSp") {
          const x = kid(e, "p:grpSpPr", "a:xfrm"), g = x && xf(x), o = x && kid(x, "a:chOff"), k = x && kid(x, "a:chExt");
          let T2 = T; if (g && o && k && +k.a.cx && +k.a.cy) { const sx = g.w / +k.a.cx, sy = g.h / +k.a.cy; T2 = (b) => T({ ...b, x: g.x + (b.x - +o.a.x) * sx, y: g.y + (b.y - +o.a.y) * sy, w: b.w * sx, h: b.h * sy }); }
          await walk(e.c, T2); continue;
        }
        if (!/^p:(sp|pic|graphicFrame)$/.test(e.n)) continue;
        const isPh = !!deep(e, "p:ph"); if (isPh && !ph) continue;   // 版式、母版上的占位符不会显示出来
        const nv = deep(e, "p:cNvPr"); if (nv && nv.a.hidden === "1") continue;
        const sp = kid(e, "p:spPr"), x = e.n === "p:graphicFrame" ? kid(e, "p:xfrm") : kid(sp, "a:xfrm"), b0 = (x && xf(x)) || inherit(e); if (!b0) continue;
        const b1 = T(b0), b = { ...b1, x: b1.x / d.size.cx, y: b1.y / d.size.cy, w: b1.w / d.size.cx, h: b1.h / d.size.cy };
        let fill = null;
        if (e.n === "p:pic") fill = await fillOf(kid(e, "p:blipFill"), c.th, p.res);
        else if (e.n === "p:sp") {
          const has = sp && sp.c.some((q) => FILLS.includes(q.n)); fill = has ? await fillOf(sp, c.th, p.res) : null;
          const ref = !has && kid(e, "p:style", "a:fillRef"); if (ref && +ref.a.idx > 0) { const q = colorOf(ref, c.th); if (q) fill = { t: "solid", color: css(q) }; }
        }
        const gm = sp && kid(sp, "a:prstGeom");
        out.push({ b, fill, geom: gm ? gm.a.prst : sp && kid(sp, "a:custGeom") ? "cust" : "rect", text: textOf(e).trim(), ...txOf(e), kind: e.n.slice(2), name: (nv && nv.a.name) || "" });
      }
    };
    await walk(tree.c, (b) => b); return out;
  }
  const OWN = /^捞捞(讲解|问答|形象)/;
  async function layers(c) {
    const show = (p) => { const r = p && p.tree.c.find((x) => /^p:(sld|sldLayout)$/.test(x.n)); return !(r && r.a.showMasterSp === "0"); };
    const L = [];
    if (show(c.s) && show(c.lay)) L.push(...(await items(c.mas, c, { ph: false })));
    if (show(c.s)) L.push(...(await items(c.lay, c, { ph: false })));
    if (c.s) L.push(...(await items(c.s, c)).filter((q) => !OWN.test(q.name)));
    return L;
  }
  // 哪边挡住的东西少：字、图、表格都算，铺满大半页的底图不算
  async function pickSide(slide, scale) {
    const c = await chain(slide), it = (await items(c.s, c)).filter((q) => !OWN.test(q.name) && (q.text || q.kind !== "sp") && q.b.w * q.b.h < 0.55);
    const cost = (side) => { const r = avatarRect(d.size, side, scale); let s = 0; for (const q of it) { const k = cross(r, textBox(q)); if (k > 0) s += k * (q.kind === "sp" ? 1.5 : 1); } return s / (r.w * r.h); };
    const R = cost("right"), L = cost("left");
    return { side: L < R - 0.03 ? "left" : "right", cover: Math.min(R, L < R - 0.03 ? L : R), right: R, left: L };
  }
  // 文本框往往画得很宽、很高，字只占一截：按每一段的字数、字号估一下真正有字的地方
  function textBox(q) {
    if (q.kind !== "sp" || !q.text) return q.b;
    const pt = q.sz || 20, cw = (pt * 12700) / d.size.cx, lh = (pt * 1.25 * 12700) / d.size.cy, per = Math.max(1, Math.floor(q.b.w / cw));
    let rows = 0, w = 0; for (const s of q.paras) { let n = 0; for (const ch of s) n += ch.charCodeAt(0) > 255 ? 1 : 0.55; rows += Math.max(1, Math.ceil(n / per)); w = Math.max(w, n > per ? q.b.w : n * cw + 0.02); }
    w = Math.min(q.b.w, w); const h = Math.max(0.05, rows * lh + 0.02);
    return { x: q.b.x + (q.algn === "ctr" ? (q.b.w - w) / 2 : q.algn === "r" ? q.b.w - w : 0), y: q.b.y + (q.anchor === "ctr" ? (q.b.h - h) / 2 : q.anchor === "b" ? q.b.h - h : 0), w, h };
  }
  // 那一块的画法：{ rect, aspect: 页面宽高比, ops: [从下往上] }
  async function at(slide, rect) {
    const c = await chain(slide), ops = [{ ...(await bgOf(c)), b: { x: 0, y: 0, w: 1, h: 1 }, geom: "rect" }];
    for (const q of await layers(c)) if (q.fill && q.geom !== "cust" && cross(rect, q.b) > 0) ops.push({ ...q.fill, b: q.b, geom: q.geom });
    return { rect, aspect: d.size.cx / d.size.cy, ops };
  }
  return { at, pickSide };
}
module.exports = { create, avatarRect, answerRect, parse, AR };
