// 实时模式的「屏幕记忆」：世界之眼一直看着屏幕，这里每秒记一下「刚才新冒出来的」东西（弹窗、菜单、对话框）和一排一排的列表，
//   老师说「点刚才弹出来的那个」「关掉这个弹窗」「点第二个」时直接在记住的里面找、直接点——不现截图、不问大模型
//   只记在内存里（位置和上面的字），关了实时模式就清掉；不存盘、不上传
"use strict";

const KEEP = 30000;   // 弹出来的东西记 30 秒
const CLOSE_RE = /^(关闭|关掉|关|取消|不了|暂不|以后再说|稍后|稍后再说|我知道了|知道了|不再提示|跳过|忽略|close|cancel|skip|not now|later|×|x|✕|✖)$/i;
const OK_RE = /^(确定|确认|好的|好|是|允许|同意|继续|下一步|完成|保存|打开|ok|yes|allow|continue|next|done|save|open)$/i;

const txt = (e) => String((e && ((e.text && e.text.value) || e.name)) || "").trim();
const inside = (a, b) => a.x >= b.x - 2 && a.y >= b.y - 2 && a.x + a.w <= b.x + b.w + 2 && a.y + a.h <= b.y + b.h + 2;
const area = (b) => Math.max(0, b.w) * Math.max(0, b.h);

function create(o = {}) {
  const now = o.now || Date.now;
  let pops = [];      // [{ id, box, at, kids:[{label, box}] }] 新的在前
  let lastV = null, since = null;   // 开始看的时候：那以前就在的不算「刚弹出来的」
  // 一排里好几块一样大的（搜索结果、列表的行）：不是弹窗
  const twins = (v, c) => v.entities.some((e) => e !== c && e.kind === c.kind && e.parent === c.parent && e.box && Math.abs(e.box.w - c.box.w) <= c.box.w * 0.1 && Math.abs(e.box.h - c.box.h) <= c.box.h * 0.25);

  // 一个弹窗里能点的东西：按从上到下、从左到右排
  function kidsOf(v, box) {
    return (v.entities || [])
      .filter((e) => (e.kind === "control" || e.kind === "text" || e.kind === "icon") && e.box && inside(e.box, box) && area(e.box) < area(box) * 0.6)
      .map((e) => ({ id: e.id, label: txt(e), kind: e.kind, box: { ...e.box } }))
      .sort((a, b) => (Math.abs(a.box.y - b.box.y) > 8 ? a.box.y - b.box.y : a.box.x - b.box.x));
  }
  // 看一眼：新冒出来、浮在上面、里面有字或按钮的那一块记下来
  function look() {
    let v = null; try { v = o.view ? o.view() : null; } catch (e) { v = null; }
    if (!v || !Array.isArray(v.entities)) return null;
    lastV = v;
    const t = now(); if (since == null) since = t;
    const scr = v.screen || { w: 1920, h: 1080 }, full = scr.w * scr.h;
    const fresh = v.entities.filter((e) => (e.kind === "panel" || e.kind === "window") && e.box && e.born != null && t - e.born <= KEEP && !(e.state && e.state.minimized)
      && area(e.box) >= full * 0.005 && area(e.box) <= full * 0.6 && e !== v.win
      && e.born >= since - 1500 && !twins(v, e));
    // 世界之眼判断出的「罩在上面的那块」最可信
    if (v.overlay && v.overlay.w) fresh.unshift({ id: "ov", box: v.overlay, born: t, kind: "panel" });
    for (const e of fresh) {
      const kids = kidsOf(v, e.box);
      if (!kids.length) continue;
      const old = pops.find((p) => p.id === e.id || (Math.abs(p.box.x - e.box.x) <= 6 && Math.abs(p.box.y - e.box.y) <= 6 && Math.abs(p.box.w - e.box.w) <= 10));
      if (old) { old.box = { ...e.box }; old.kids = kids; old.seen = t; }
      else pops.unshift({ id: e.id, box: { ...e.box }, at: e.born || t, seen: t, kids });
    }
    // 已经不在屏幕上的（关掉了）、太久的扔掉
    pops = pops.filter((p) => t - p.at <= KEEP && t - p.seen <= 2500).sort((a, b) => b.at - a.at).slice(0, 6);
    return v;
  }
  // 一排一排一样的东西（搜索结果、文件列表、选项）：从上到下第几个
  function rows(v) {
    const ents = (v.entities || []).filter((e) => e.box && e !== v.win);
    const scope = v.win ? v.win.box : null;
    const cand = ents.filter((e) => e.kind === "panel" && (!scope || inside(e.box, scope)) && area(e.box) >= 2000);
    let best = [];
    for (const c of cand) {
      const tw = cand.filter((e) => e.parent === c.parent && Math.abs(e.box.w - c.box.w) <= c.box.w * 0.1 && Math.abs(e.box.x - c.box.x) <= 12);
      if (tw.length >= 3 && tw.length > best.length) best = tw;
    }
    if (best.length) return best.slice().sort((a, b) => a.box.y - b.box.y).map((p) => { const k = kidsOf(v, p.box).filter((x) => x.label); return { label: (k[0] && k[0].label) || "", box: k[0] ? k[0].box : p.box }; });
    // 没有一块一块的：同一列左对齐、行距差不多的一串字（菜单、列表）
    const texts = ents.filter((e) => e.kind === "text" && txt(e) && (!scope || inside(e.box, scope)));
    const cols = new Map();
    for (const e of texts) { const k = Math.round(e.box.x / 10); if (!cols.has(k)) cols.set(k, []); cols.get(k).push(e); }
    let col = [];
    for (const arr of cols.values()) if (arr.length >= 3 && arr.length > col.length) col = arr;
    return col.sort((a, b) => a.box.y - b.box.y).map((e) => ({ label: txt(e), box: { ...e.box } }));
  }

  const center = (b, v) => { const s = (v && v.screen) || { w: 1920, h: 1080 }; return { x: (b.x + b.w / 2) / s.w, y: (b.y + b.h / 2) / s.h }; };
  let io = {};
  async function click(b, v) { const p = center(b, v); await io.click(p.x, p.y, b); }

  // 认得的说法：close（关掉弹窗）、pop（点刚弹出来的那个）、nth（第几个）
  async function run(a, io2 = {}) {
    io = { click: io2.click || o.click, keys: io2.keys || o.keys };
    const v = look() || lastV;
    if (!v) throw new Error("眼睛还没睁开，稍等一下再说");
    if (a.what === "close" || a.what === "pop") {
      const p = pops[0];
      if (!p) { if (a.what === "close") { await io.keys("esc"); return "按了 Esc"; } throw new Error("刚才没看到弹出来的东西"); }
      if (a.what === "close") {
        const btn = p.kids.find((k) => CLOSE_RE.test(k.label)) || p.kids.filter((k) => k.kind === "icon" && k.box.y - p.box.y < 48 && p.box.x + p.box.w - (k.box.x + k.box.w) < 48)[0];
        if (btn) { await click(btn.box, v); pops.shift(); return "关掉了" + (btn.label ? "（点了「" + btn.label + "」）" : ""); }
        await io.keys("esc"); pops.shift(); return "关掉了（按了 Esc）";
      }
      // 「点它」：只有一个主按钮就点按钮，不然点这一块正中间
      const oks = p.kids.filter((k) => OK_RE.test(k.label));
      const btn = oks.length === 1 ? oks[0] : p.kids.filter((k) => k.kind === "control").length === 1 ? p.kids.find((k) => k.kind === "control") : null;
      await click(btn ? btn.box : p.box, v);
      return "点了" + (btn && btn.label ? "「" + btn.label + "」" : "弹出来的那个");
    }
    if (a.what === "nth") {
      // 有刚弹出来的菜单 / 下拉框：第几个就在它里面数；没有就数窗口里的列表
      const inPop = pops[0] ? pops[0].kids.filter((k) => k.label && !CLOSE_RE.test(k.label)) : [];
      const list = inPop.length >= 2 ? inPop : rows(v);
      const n = a.n === -1 ? list.length : a.n;
      const it = list[n - 1];
      if (!it) throw new Error(list.length ? `只看到 ${list.length} 个` : "没看出一排一排的东西");
      await click(it.box, v);
      return `点了第 ${n} 个` + (it.label ? "「" + it.label.slice(0, 12) + "」" : "");
    }
    throw new Error("不认识");
  }
  return { look, run, pops: () => pops.map((p) => ({ box: p.box, at: p.at, labels: p.kids.map((k) => k.label).filter(Boolean).slice(0, 8) })), clear: () => { pops = []; lastV = null; since = null; } };
}

module.exports = { create };
