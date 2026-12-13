// GCA v1.0 · 定位（gca-ground）：把规划里的目标变成屏幕上的一个点。
//   编号 / 字 → 直接用 OCR、控件的框（精确，不用模型）；编号是旧清单的就按字和原来的位置在新清单里接回来，接不回来 = 不见了。
//   没字的图标（desc）→ 本机 2B 看锁定窗口的截图指一个点（Qwen3-VL 原生的 point_2d，0～1000），再在那附近放大裁一小块指第二次，
//   最后吸到最近的字 / 控件框上（指偏几个像素也点得中）。2B 只做「指出在哪」，不做规划。
"use strict";
const RASTER = require("./raster");
const TXT = require("./sight-text");
const SEE = require("./gca-see");

// 这个目标凭的是什么：ocr 屏幕原文 / uia 软件自报的控件 / guess 小模型猜的图标名 / model 小模型指的位置 / memory 记忆里的位置
const basisOf = (e) => (!e ? "model" : e.src === "icon" ? "guess" : e.src === "uia" || (e.uia && !e.text) ? "uia" : "ocr");
const center = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
const inside = (p, b, m = 0) => p.x >= b.x - m && p.x <= b.x + b.w + m && p.y >= b.y - m && p.y <= b.y + b.h + m;

// 要找的字只是一长段里的一截（「搜索」在「搜索音乐、歌手、歌词」里）：点那一截字，不点整段中间
function subBox(el, want) {
  const w = TXT.norm(want), t = TXT.norm(el.text);
  if (!el.words || el.words.length < 2 || !w || t.length < w.length * 2) return el.box;
  for (let i = 0; i < el.words.length; i++) { let s = ""; for (let j = i; j < el.words.length; j++) { s += TXT.norm(el.words[j].t); if (s.includes(w)) { const ws = el.words.slice(i, j + 1), x0 = Math.min(...ws.map((q) => q.box.x)), y0 = Math.min(...ws.map((q) => q.box.y)), x1 = Math.max(...ws.map((q) => q.box.x + q.box.w)), y1 = Math.max(...ws.map((q) => q.box.y + q.box.h)); return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }; } if (s.length > w.length + 4) break; } }
  return el.box;
}

// 旧清单里的东西在新清单里是哪个：同样的字、离原来的位置最近（列表滚了一点也接得回来）
function carry(el, cur) {
  if (!el || !cur) return null;
  if (cur.byId.get(el.id) === el) return el;
  const c0 = center(el.box);
  const same = cur.els.filter((e) => TXT.sim(el.text, e.text) >= 0.9 && (!el.role || !e.role || e.role === el.role));
  if (!same.length) return null;
  same.sort((a, b) => { const ca = center(a.box), cb = center(b.box); return Math.hypot(ca.x - c0.x, ca.y - c0.y) - Math.hypot(cb.x - c0.x, cb.y - c0.y); });
  const best = same[0], cb = center(best.box);
  // 同名的好几个，挪得又远：不敢认（多半整页换了）
  if (same.length > 1 && Math.hypot(cb.x - c0.x, cb.y - c0.y) > Math.max(60, el.box.h * 3)) return null;
  return best;
}

// 模型回的点：{"point_2d":[x,y]} / [x,y] / (x,y) / bbox_2d
function parsePoint(text) {
  const s = String(text || "");
  if (/"none"\s*:\s*true|找不到|没有找到|not found/i.test(s)) return null;
  let m = s.match(/point_2d"?\s*[:：]\s*\[\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)/i);
  if (m) return { x: +m[1], y: +m[2] };
  m = s.match(/bbox_2d"?\s*[:：]\s*\[\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
  if (m) return { x: (+m[1] + +m[3]) / 2, y: (+m[2] + +m[4]) / 2 };
  m = s.match(/[[(]\s*(\d{1,4}(?:\.\d+)?)\s*,\s*(\d{1,4}(?:\.\d+)?)\s*[\])]/);
  if (m) return { x: +m[1], y: +m[2] };
  return null;
}

function create(o = {}) {
  const stat = { exact: 0, carried: 0, model: 0, zoom: 0, snapped: 0, miss: 0, modelMs: 0 };
  const now = o.now || Date.now;
  const encode = (im) => { try { const u = o.encode ? o.encode(im) : null; if (u) return u; } catch (e) {} return RASTER.toDataUrl(im); };
  // 2B 在一块图里指点：region 是整屏像素的一块，返回整屏像素的点
  async function point(img, region, desc, maxEdge) {
    const cut = RASTER.crop(img, Math.round(region.x), Math.round(region.y), Math.round(region.w), Math.round(region.h));
    const k = Math.min(1, maxEdge / Math.max(cut.w, cut.h)), sent = k < 1 ? RASTER.scale(cut, Math.max(8, Math.round(cut.w * k)), Math.max(8, Math.round(cut.h * k))) : cut;
    const prompt = `图是电脑软件窗口的一部分。指出「${desc}」在图上的位置。只回一行 JSON：{"point_2d":[x,y]}，x、y 按图的宽、高换算成 0～1000；图上没有就回 {"none":true}`;
    const t0 = now(); let text = "";
    try { text = String((await o.vlm([encode(sent)], prompt, { temperature: 0, maxTokens: 32, gui: true, region })) || ""); } finally { stat.modelMs += now() - t0; }
    const p = parsePoint(text); if (!p) return null;
    return { x: region.x + (Math.max(0, Math.min(1000, p.x)) / 1000) * region.w, y: region.y + (Math.max(0, Math.min(1000, p.y)) / 1000) * region.h };
  }
  // 指到的点吸到字 / 控件框上：点在哪个框里就用那个框的中心；附近 20 像素内有就吸过去；都没有用原来的点
  function snap(p, S) {
    let best = null, ba = Infinity;
    for (const e of S.els) if (inside(p, e.box, 3)) { const a = e.box.w * e.box.h; if (a < ba) { ba = a; best = e; } }
    if (best) { stat.snapped++; return { ...center(best.box), el: best, snapped: true }; }
    let bd = 20; for (const e of S.els) { const c = center(e.box), d = Math.hypot(c.x - p.x, c.y - p.y); if (d < bd && e.box.w < 120) { bd = d; best = e; } }
    if (best) { stat.snapped++; return { ...center(best.box), el: best, snapped: true }; }
    return { x: p.x, y: p.y, el: null };
  }

  // a：规划里的一下；plan：规划时的那份屏幕；cur：现在的屏幕；img：现在的整屏截图（只有 desc 要）
  async function resolve(a, plan, cur, img, opt = {}) {
    if (a.id != null) {
      const el0 = plan.byId.get(a.id);
      if (!el0) { stat.miss++; return { ok: false, code: "BAD_ID", why: `清单里没有 [${a.id}]` }; }
      const el = plan === cur ? el0 : carry(el0, cur);
      if (!el) { stat.miss++; return { ok: false, code: "GONE", why: `「${String(el0.text).slice(0, 16)}」现在不在屏幕上了` }; }
      if (plan === cur) stat.exact++; else stat.carried++;
      return { ok: true, ...center(el.box), el, how: plan === cur ? "id" : "carry", basis: basisOf(el) };
    }
    if (a.find) {
      let hits = SEE.findText(cur, { text: a.find, near: a.near, nth: a.nth });
      // 同样的字好几处、又没说是哪一处：看这一下要干什么——紧接着要打字 → 只在能打字的地方里找；双击 → 只在列表行里找；
      //   这样还分不清（或者看不出要干什么）→ 不猜，把几处连编号和位置交回去，让规划用编号说
      const strongOf = (hs) => hs.filter((e) => TXT.norm(e.text) === TXT.norm(a.find) || TXT.sim(a.find, e.text) >= 0.95);
      let strong = strongOf(hits);
      if (strong.length > 1 && !a.near && !a.nth) {
        const echo = new Set((opt.echo || []).map((t) => TXT.norm(t)));
        const typing = a.do === "type" || (opt.next && opt.next.do === "type");
        const inputish = (e) => e.role === "输入框" || e.role === "下拉" || (!e.list && (e.zone === "top" || echo.has(TXT.norm(e.text))));
        let pick = null;
        if (typing) pick = strong.filter(inputish);
        else if (a.double) {
          // 双击列表：同一行里好几处算同一项（取最左那个）；好几行都有 → 普通模式取「这行里第一列有字的」那一处（歌名一般在专辑前面），严谨模式不取
          const rows = new Map();
          for (const e of strong.filter((q) => q.list)) { const k = e.list + ":" + e.row; if (!rows.has(k) || e.box.x < rows.get(k).box.x) rows.set(k, e); }
          pick = [...rows.values()];
          if (pick.length > 1 && !opt.strict) {
            const colOf = (e) => cur.els.filter((q) => q.list === e.list && q.row === e.row && !SEE.DYNAMIC.test(TXT.norm(q.text)) && q.box.x < e.box.x - 2).length;
            const m = Math.min(...pick.map(colOf)), first = pick.filter((e) => colOf(e) === m);
            if (first.length === 1) pick = first;
          }
        }
        if (pick && pick.length === 1) { stat.exact++; const el = pick[0], b = subBox(el, a.find); return { ok: true, ...center(b), el, how: "text+intent", basis: basisOf(el), ambiguous: 0 }; }
        const where = (e) => (e.list ? `列表${e.list}第${e.row}行` : { top: "顶部", left: "左侧", main: "主区", bottom: "底部" }[e.zone] || "") + (e.role ? "的" + e.role : "");
        const list = strong.slice(0, 5).map((e) => `[${e.id}]在${where(e)}`).join("、");
        stat.miss++;
        return { ok: false, code: "AMBIGUOUS", ambiguous: strong.length, why: `屏幕上有 ${strong.length} 处「${String(a.find).slice(0, 16)}」：${list}。用编号说是哪一处` };
      }
      if (hits.length) { stat.exact++; const el = hits[0], b = subBox(el, a.find); return { ok: true, ...center(b), el, how: "text", basis: basisOf(el), ambiguous: 0 }; }
      // 记忆里记着它在窗口里的位置（输入框里轮换的提示字这种，字变了位置没变）：那个位置上有东西就点它
      if (a.at && cur.win) { const p = { x: cur.win.x + a.at.fx * cur.win.w, y: cur.win.y + a.at.fy * cur.win.h }; let best = cur.els.filter((e) => inside(p, e.box, 6)).sort((x, y) => x.box.w * x.box.h - y.box.w * y.box.h)[0] || null, bd = best ? -1 : Math.max(40, cur.win.w * 0.03); for (const e of cur.els) { const c = center(e.box), dd = Math.hypot(c.x - p.x, c.y - p.y); if (dd < bd) { bd = dd; best = e; } } if (best) { stat.carried++; return { ok: true, ...center(best.box), el: best, how: "memory-pos", basis: "memory" }; } }
      if (!a.desc) { stat.miss++; return { ok: false, code: "NOT_FOUND", why: `屏幕上没找到「${String(a.find).slice(0, 16)}」` }; }
    }
    if (a.desc) {
      if (!o.vlm) { stat.miss++; return { ok: false, code: "NO_MODEL", why: "没字的图标要本机看图模型来指，模型没开：换成清单里有字的东西" }; }
      if (!img) { stat.miss++; return { ok: false, code: "BLIND", why: "看不见屏幕" }; }
      const W = cur.win, R = { x: Math.max(0, W.x), y: Math.max(0, W.y), w: Math.min(img.w - Math.max(0, W.x), W.w), h: Math.min(img.h - Math.max(0, W.y), W.h) };
      stat.model++;
      let p = await point(img, R, a.desc, o.maxEdge || 1280);
      if (!p) { stat.miss++; return { ok: false, code: "NOT_FOUND", why: `本机模型在窗口里没找到（${String(a.desc).slice(0, 20)}）` }; }
      // 放大再指一次：窗口很大时第一下只是大概，裁一块 360 像素见方的放大看
      const zo = typeof o.zoom === "function" ? o.zoom() : o.zoom;
      if (zo !== false && zo !== 0 && Math.max(R.w, R.h) > 600) {
        const s = 360, Z = { x: Math.max(R.x, Math.min(R.x + R.w - s, p.x - s / 2)), y: Math.max(R.y, Math.min(R.y + R.h - s, p.y - s / 2)), w: Math.min(s, R.w), h: Math.min(s, R.h) };
        try { const p2 = await point(img, Z, a.desc, 720); if (p2 && Math.hypot(p2.x - p.x, p2.y - p.y) < s * 0.5) { p = p2; stat.zoom++; } } catch (e) {}
      }
      const q = snap(p, cur);
      return { ok: true, x: q.x, y: q.y, el: q.el, how: q.snapped ? "model+snap" : "model", basis: "model" };
    }
    return { ok: false, code: "BAD_TARGET", why: "没说点哪" };
  }
  return { resolve, snap, stats: () => ({ ...stat }) };
}

module.exports = { create, parsePoint, carry, subBox };
