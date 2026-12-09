// 让"操作电脑"的鼠标键盘像人在动(core/pc.js 用)：
//   机器点按的毛病——光标瞬移到目标、按下立刻松开、输入一瞬间全出来、每次分毫不差——是最容易被软件识破的几点。
//   这里把"点到 (x,y)""打一段字"展开成一串带轨迹、带停顿、带抖动的小动作：
//     · 鼠标沿一条带点弧度的曲线、缓动着过去(慢-快-慢),每一小步之间歇几毫秒,落点有一两像素的抖
//     · 到了先停一下(settle)再按下,按住几十毫秒再松开;双击两下之间也有间隔
//     · 打字一个字一个字出,间隔有快有慢,偶尔多停一下(像在看)
//   坐标都是 0~1 的比例(对应主屏幕);输出的小动作交给输入后端(SendInput / 以后换驱动)执行,后端只认 move/down/up/key/wheel/text/sleep。
//   纯函数,随机数可注入(测试用固定序列);全部关掉(humanize:false)就退回原来的瞬移点按。
"use strict";

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);   // ease-in-out,起步和收尾都慢

function create(opt = {}) {
  const rnd = opt.rng || Math.random;
  const on = opt.humanize !== false;
  const R = (a, b) => a + (b - a) * rnd();
  const jig = (v, amt) => clamp01(v + (rnd() - 0.5) * 2 * amt);
  let cur = opt.start ? { ...opt.start } : { x: 0.5, y: 0.5 };   // 记着光标现在大概在哪(瞬移时也更新)

  // 从现在的位置到 (x,y) 的一串 move(+ 之间的 sleep)。aspect:屏幕宽高比,让竖直方向的抖动、弧度按真实像素算,不被拉扁
  function pathTo(x, y, o = {}) {
    x = clamp01(x); y = clamp01(y);
    const ev = [];
    const ar = o.aspect || 16 / 9;
    const dx = x - cur.x, dy = (y - cur.y) * ar, d = Math.hypot(dx, dy);
    if (d < 1e-4) { ev.push({ t: "move", x, y }); cur = { x, y }; return ev; }
    // 不拟人也要「走过去」：光标一下跳到目标，人眼跟不上、像没等光标到就点了，软件也收不到中途的移动。
    //   不拟人 = 直线、缓入缓出、不抖不绕、用时只看距离（60 毫秒 + 每一屏宽 220 毫秒；以前 120 + 420，走半屏要三分之一秒）
    if (!on) {
      const n = Math.max(3, Math.min(12, Math.round(d * 20) + 3)) * (o.slow ? 2 : 1), total = (60 + d * 220) * (o.slow ? 2 : 1), sx = cur.x, sy = cur.y;
      for (let i = 1; i <= n; i++) { const t = ease(i / n); ev.push({ t: "move", x: i === n ? x : clamp01(sx + (x - sx) * t), y: i === n ? y : clamp01(sy + (y - sy) * t) }); if (i < n) ev.push({ t: "sleep", ms: Math.round(total / n) }); }
      cur = { x, y }; return ev;
    }
    const steps = Math.max(6, Math.min(42, Math.round(d * 46) + 5)) * (o.slow ? 2 : 1);
    // 二次贝塞尔:控制点在中点往垂直方向偏一点(走一条浅弧,不是直线)
    const mx = (cur.x + x) / 2, my = (cur.y + y) / 2, nx = -dy / d / ar, ny = dx / d, bend = (rnd() - 0.5) * d * R(0.08, 0.2);
    const cx = mx + nx * bend, cy = my + ny * bend;
    // 长距离偶尔冲过一点点再拉回来(人常这样)
    const over = d > 0.25 && rnd() < 0.5 ? R(0.01, 0.03) : 0;
    const fx = x + dx / d * over, fy = y + dy / d / ar * over;
    const total = (R(90, 150) + d * R(260, 420)) * (o.slow ? 2 : 1);   // 走完总共多少毫秒（slow：拖东西时慢一倍）
    for (let i = 1; i <= steps; i++) {
      const t = ease(i / steps);
      let px = (1 - t) * (1 - t) * cur.x + 2 * (1 - t) * t * cx + t * t * fx;
      let py = (1 - t) * (1 - t) * cur.y + 2 * (1 - t) * t * cy + t * t * fy;
      if (i < steps) { px = jig(px, 0.0015); py = jig(py, 0.0015); }
      else { px = x; py = y; }   // 最后一步落在正点上
      ev.push({ t: "move", x: clamp01(px), y: clamp01(py) });
      if (i < steps) ev.push({ t: "sleep", ms: Math.round(total / steps * R(0.6, 1.4)) });
    }
    if (over) { ev.push({ t: "sleep", ms: Math.round(R(18, 45)) }, { t: "move", x, y });   // 冲过了再拉回来
    }
    cur = { x, y };
    return ev;
  }

  function moveTo(x, y, o) { return pathTo(x, y, o); }

  function click(x, y, o = {}) {
    const b = o.b || 0, ev = pathTo(x, y, o);
    // 到了先停一下再按：软件要先收到「鼠标在我上面了」，人眼也要看得见「到了」
    ev.push({ t: "sleep", ms: on ? Math.round(R(90, 170)) : 60 });   // 不拟人：60 毫秒（软件按「鼠标移上来」「按下」的先后处理，停太久只是白等）
    if (!on) { for (let i = 0; i < (o.double ? 2 : 1); i++) { if (i) ev.push({ t: "sleep", ms: 90 }); ev.push({ t: "down", b, x, y }, { t: "sleep", ms: 40 }, { t: "up", b, x, y }); } return ev; }
    // 落点像人一样差一两个像素；但双击的两下按在同一点——Windows 要第二下落在第一下周围 ±2 像素（SM_CXDOUBLECLK）里才认双击，
    //   以前每一下各抖一次，两下能差到将近 4 像素，酷狗这类认系统双击的软件就只收到两次单击
    const jx = jig(x, 0.001), jy = jig(y, 0.001);
    const hit = () => { ev.push({ t: "down", b, x: jx, y: jy }, { t: "sleep", ms: Math.round(R(45, 110)) }, { t: "up", b, x: jx, y: jy }); };
    hit();
    if (o.double) { ev.push({ t: "sleep", ms: Math.round(R(80, 150)) }); hit(); }
    return ev;
  }

  // 拖：走到起点、停一下、按下、按住一会儿（软件先认出「按住了」）、先挪一小步越过拖动门槛（Windows 要按住挪过几像素才算拖）、
  //   带着走到终点、停一下（让放下的地方亮起来）、松开。slow：按住久一点、走慢一倍（挑剔的软件，见 core/pc.js 的 dragChecked）
  function drag(x0, y0, x1, y1, o = {}) {
    const b = o.b || 0, k = o.slow ? 2 : 1, ar = o.aspect || 16 / 9;
    const ev = pathTo(x0, y0, o);
    ev.push({ t: "sleep", ms: on ? Math.round(R(90, 160)) : 120 }, { t: "down", b, x: x0, y: y0 }, { t: "sleep", ms: 90 * k });
    const dx = x1 - x0, dy = (y1 - y0) * ar, d = Math.hypot(dx, dy) || 1, step = Math.min(0.006, d / 3);
    const nx = clamp01(x0 + (dx / d) * step), ny = clamp01(y0 + (dy / d / ar) * step);
    ev.push({ t: "move", x: nx, y: ny }, { t: "sleep", ms: 40 * k });
    cur = { x: nx, y: ny };
    ev.push(...pathTo(x1, y1, { ...o, slow: o.slow }));
    ev.push({ t: "sleep", ms: 140 * k }, { t: "up", b, x: x1, y: y1 });
    return ev;
  }

  function scroll(x, y, d, o = {}) {
    const ev = pathTo(x, y, o);
    if (!on) { ev.push({ t: "wheel", d }); return ev; }
    // 一下滚到位不像人:拆成几段,每段一格多一点,之间歇一下
    const steps = Math.max(1, Math.min(8, Math.round(Math.abs(d) / 120)));
    const per = d / steps;
    for (let i = 0; i < steps; i++) ev.push({ t: "wheel", d: Math.round(per * R(0.8, 1.2)) }, { t: "sleep", ms: Math.round(R(30, 90)) });
    return ev;
  }

  function keys(vks) {
    const ev = [];
    for (const v of vks) { ev.push({ t: "key", vk: v, down: true }); if (on) ev.push({ t: "sleep", ms: Math.round(R(18, 55)) }); }
    for (const v of [...vks].reverse()) ev.push({ t: "key", vk: v, down: false });
    return ev;
  }

  // 打字:一个字一个字,间隔有快有慢,偶尔停一下(像在想/看);太长了(>60)就整段送,免得太慢
  function type(s, o = {}) {
    s = String(s || "");
    // 太长了（>60）不一个字一个字慢慢打；但也不一下子整段送（有的软件一次收太多会丢字、错位）：8 个字一批，批之间歇一下
    if (!on || s.length > (o.maxPerChar || 60)) { const ch = [...s], ev = []; for (let i = 0; i < ch.length; i += 8) { ev.push({ t: "text", s: ch.slice(i, i + 8).join("") }); if (i + 8 < ch.length) ev.push({ t: "sleep", ms: 25 }); } return ev.length ? ev : [{ t: "text", s }]; }
    const ev = [];
    for (const ch of s) {
      ev.push({ t: "text", s: ch });
      let ms = R(40, 130);
      if (/\s/.test(ch)) ms += R(20, 80);
      if (rnd() < 0.06) ms += R(150, 400);
      ev.push({ t: "sleep", ms: Math.round(ms) });
    }
    return ev;
  }

  return { moveTo, click, drag, scroll, keys, type, current: () => ({ ...cur }), setCurrent: (p) => { cur = { ...p }; }, on };
}

module.exports = { create, ease };
