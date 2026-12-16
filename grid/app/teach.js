// 看我做一遍：老师自己操作一遍电脑，捞小智记下来，以后一句话照着做
//   · 只记点了哪儿（点的那一小块长什么样、上面写的什么）、按了哪些快捷键 / 功能键、滚了滚轮、两步之间等了多久
//   · 打的字一个都不记（钩子只告诉「打了一个字」，不说是什么）：中间打字的那几步，到时候照做会跳过
//   · 学的时候每秒存一张屏幕（只在内存里、只留最近两张），点下去那一刻用点之前那张，看清点的是什么
//   create({ watchUser(fn) → off, grab, raster, labelOf: async (图, 点) → 字, now, sleep })
"use strict";

const KEYN = { 8: "backspace", 9: "tab", 13: "enter", 27: "esc", 32: "space", 33: "pageup", 34: "pagedown", 35: "end", 36: "home", 37: "left", 38: "up", 39: "right", 40: "down", 45: "insert", 46: "delete" };
for (let i = 1; i <= 12; i++) KEYN[111 + i] = "f" + i;
for (let i = 65; i <= 90; i++) KEYN[i] = String.fromCharCode(i + 32);
for (let i = 48; i <= 57; i++) KEYN[i] = String(i - 48);
// 收不回来的快捷键不学（关窗口、删东西、锁屏）
const BAD = /^(alt\+f4|ctrl\+w|ctrl\+q|shift\+delete|delete|win\+l|ctrl\+shift\+w)$/;

// 点的那一小块的「样子」：以点为中心、屏幕宽 1/20 × 高 1/22 的一块，取 48×24 个点的灰度（和截图大小无关：大图小图都能比）
function tplAt(im, x, y) {
  if (!im || !im.data) return null;
  const out = Buffer.alloc(48 * 24), rw = 0.05, rh = 0.045;
  for (let j = 0; j < 24; j++) for (let i = 0; i < 48; i++) {
    const px = Math.max(0, Math.min(im.w - 1, Math.round((x - rw / 2 + (rw * i) / 47) * im.w))), py = Math.max(0, Math.min(im.h - 1, Math.round((y - rh / 2 + (rh * j) / 23) * im.h))), k = (py * im.w + px) * 4;
    out[j * 48 + i] = (im.data[k] + im.data[k + 1] + im.data[k + 2]) / 3;
  }
  return out.toString("base64");
}
function tplDiff(a, b) {
  if (!a || !b) return 1; const x = Buffer.from(a, "base64"), y = Buffer.from(b, "base64"); if (x.length !== y.length) return 1;
  let d = 0; for (let i = 0; i < x.length; i++) d += Math.abs(x[i] - y[i]); return d / x.length / 255;
}

function create(o = {}) {
  const now = o.now || Date.now;
  let on = false, rec = [], off = null, frames = [], tick = null, lastAt = 0, onStep = null, cancelled = false, typing = false;
  const push = (st) => {
    const t = now();
    if (rec.length && t - lastAt > 1500) rec.push({ act: "wait", s: Math.min(3, Math.round((t - lastAt) / 100) / 10) });
    rec.push(st); lastAt = t;
    try { onStep && onStep(rec.filter((x) => x.act !== "wait").length); } catch (e) {}
  };
  function onEv(e) {
    if (!on || !e) return;
    if (e.k === "brake") { cancelled = true; return; }
    if (e.k === "d" && (e.b === 0 || e.b === 2) && e.x != null) {
      typing = false;
      // 用点之前的那张屏幕（点下去菜单可能就变了）；没有就现截
      const f = frames.length ? frames[frames.length - 1] : null;
      const st = { act: "click", pos: { x: +e.x, y: +e.y }, ...(e.b === 2 ? { right: true } : {}), _im: f && now() - f.t < 2500 ? f.im : null };
      // 双击：同一个地方 400 毫秒内又点一下
      const p = rec[rec.length - 1];
      if (p && p.act === "click" && !p.double && now() - lastAt < 400 && Math.abs(p.pos.x - st.pos.x) < 0.01 && Math.abs(p.pos.y - st.pos.y) < 0.01) { p.double = true; lastAt = now(); return; }
      push(st);
      if (!st._im && o.grab) Promise.resolve(o.grab()).then((im) => { st._im = im; }).catch(() => {});
      return;
    }
    if (e.k === "w") { typing = false; const dir = (e.d || 0) > 0 ? "up" : "down", p = rec[rec.length - 1]; if (p && p.act === "scroll" && p.dir === dir && now() - lastAt < 1500) { lastAt = now(); return; } push({ act: "scroll", dir }); return; }
    if (e.k === "kd") {
      if (e.p) { if (!typing) { typing = true; push({ act: "typed" }); } else lastAt = now(); return; }   // 打字：只记「这里打了字」
      typing = false;
      const name = KEYN[e.vk]; if (!name) return;
      const combo = [...(e.mods || []).map((m) => String(m).toLowerCase()), name].join("+");
      if (combo === "esc" || BAD.test(combo)) return;
      push({ act: "key", keys: combo });
    }
  }
  return {
    get on() { return on; },
    count: () => rec.filter((x) => x.act !== "wait").length,
    start(x = {}) {
      if (on) return;
      on = true; rec = []; frames = []; cancelled = false; typing = false; lastAt = now(); onStep = x.onStep || null;
      off = o.watchUser ? o.watchUser(onEv) : null;
      // 每秒存一张屏幕（只在内存里、只留两张）：点下去那一刻用点之前的样子
      const grabOne = () => { if (!on || !o.grab) return; Promise.resolve(o.grab()).then((im) => { if (on && im) { frames.push({ t: now(), im }); if (frames.length > 2) frames.shift(); } }).catch(() => {}); };
      grabOne(); tick = setInterval(grabOne, 1000); if (tick.unref) tick.unref();
    },
    get cancelled() { return cancelled; },
    // 学完：把点的每一处认一下是什么（问看图模型），只留能照着做的步骤
    async stop() {
      if (!on) return { steps: [], typed: 0 };
      on = false; clearInterval(tick); tick = null; try { off && off(); } catch (e) {} off = null; frames = [];
      while (rec.length && rec[rec.length - 1].act === "wait") rec.pop();
      // 最后那一下多半是点灵动条 / 说「好了」前顺手点的？不管：老师说好了才停，最后一步照样留着
      const typed = rec.filter((x) => x.act === "typed").length;
      const steps = [];
      for (const st of rec) {
        if (st.act === "typed") continue;
        if (st.act === "click") {
          const im = st._im; let label = "";
          if (im && o.labelOf) { try { label = String((await o.labelOf(im, st.pos)) || "").replace(/[「」"'\s]/g, "").slice(0, 16); } catch (e) {} }
          if (/^(无|没有|不知道|看不清|空白)/.test(label)) label = "";
          steps.push({ act: "click", pos: st.pos, ...(label ? { label } : {}), ...(im ? { tpl: tplAt(im, st.pos.x, st.pos.y) } : {}), ...(st.double ? { double: true } : {}), ...(st.right ? { right: true } : {}) });
        } else steps.push(st);
      }
      rec = [];
      return { steps, typed };
    },
    cancel() { if (!on) return; on = false; clearInterval(tick); tick = null; try { off && off(); } catch (e) {} off = null; rec = []; frames = []; },
  };
}

module.exports = { create, tplAt, tplDiff, KEYN };
