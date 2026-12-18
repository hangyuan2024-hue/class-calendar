// 捞捞体育教练 · 示范小人：每个动作的标准姿势（几个关键姿势之间平滑过渡），画火柴人示范；测试也用它造「做对的」和「做错的」动作
//   角度：从关节往外，0 = 竖直向下，90 = 朝右，180 = 朝上。长度以躯干为 1。
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.SportFigure = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const L = { torso: 1, thigh: 0.85, shin: 0.82, up: 0.58, fore: 0.52, foot: 0.3, head: 0.34, sw: 0.36, hw: 0.2 };
  const S0 = { to: 180, hd: 180, uaL: 0, faL: 0, uaR: 0, faR: 0, thL: 0, shL: 0, thR: 0, shR: 0, ftL: 90, ftR: 90, kL: 1, kR: 1, lift: 0 };   // kL/kR：正面看大腿朝镜头抬起来时画短一点
  const two = (o) => { const r = {}; for (const k in o) { if (/^(ua|fa|th|sh|ft|k)$/.test(k)) { r[k + "L"] = o[k]; r[k + "R"] = o[k]; } else r[k] = o[k]; } return r; };
  const mir = (o) => { const r = {}; for (const k in o) { if (/^(ua|fa|th|sh)$/.test(k)) { r[k + "L"] = o[k]; r[k + "R"] = -o[k]; } else if (k === "k") { r.kL = r.kR = o[k]; } else r[k] = o[k]; } return r; };   // 正面：左边朝右，右边朝左
  // pin：哪个点踩在原地不动；keys：[到这个姿势用几毫秒, 停几毫秒, 姿势]
  const MOVES = {
    squat: { front: false, pin: "an", keys: [[1200, 300, two({ to: 178, hd: 178, ua: 8, fa: 12 })], [1500, 400, two({ to: 143, hd: 165, ua: 88, fa: 90, th: 82, sh: -25 })]] },
    pushup: { front: false, pin: "to", keys: [[900, 300, two({ to: 110, hd: 108, ua: 2, fa: 0, th: -70, sh: -70, ft: 10 })], [1200, 250, two({ to: 96, hd: 100, ua: -72, fa: 20, th: -84, sh: -84, ft: 10 })]] },
    plank: { front: false, pin: "to", keys: [[900, 1200, two({ to: 98, hd: 98, ua: 0, fa: 90, th: -80, sh: -78, ft: 10 })], [900, 1200, two({ to: 99, hd: 98, ua: 0, fa: 90, th: -79, sh: -78, ft: 10 })]] },
    situp: { front: false, pin: "hip", keys: [[1500, 300, two({ to: -90, hd: -90, ua: -130, fa: -230, th: 140, sh: 38, ft: 90 })], [1000, 300, two({ to: -158, hd: -165, ua: -198, fa: -298, th: 140, sh: 38, ft: 90 })]] },
    lunge: { front: false, pin: "an", keys: [[1200, 250, { to: 180, hd: 180, uaL: 25, faL: 110, uaR: 25, faR: 110, thL: 32, shL: 22, thR: -22, shR: -32, ftL: 90, ftR: 60 }], [1300, 350, { to: 178, hd: 180, uaL: 25, faL: 110, uaR: 25, faR: 110, thL: 85, shL: 2, thR: -6, shR: -88, ftL: 90, ftR: 20 }]] },
    jack: { front: true, pin: "floor", keys: [[420, 90, mir({ ua: 12, fa: 8, th: 2, sh: 2 })], [420, 90, mir({ ua: 152, fa: 170, th: 24, sh: 24 })]] },
    highknee: { front: false, pin: "floor", keys: [[230, 60, { to: 176, hd: 178, uaL: 40, faL: 130, uaR: -30, faR: 50, thL: 92, shL: 5, thR: 0, shR: -4 }], [230, 0, { to: 176, hd: 178, uaL: 5, faL: 90, uaR: 5, faR: 90, thL: 3, shL: -6, thR: 3, shR: -6 }], [230, 60, { to: 176, hd: 178, uaL: -30, faL: 50, uaR: 40, faR: 130, thL: 0, shL: -4, thR: 92, shR: 5 }], [230, 0, { to: 176, hd: 178, uaL: 5, faL: 90, uaR: 5, faR: 90, thL: 3, shL: -6, thR: 3, shR: -6 }]] },
    bridge: { front: false, pin: "sh", keys: [[1300, 350, two({ to: -90, hd: -95, ua: 82, fa: 88, th: 135, sh: 22, ft: 90 })], [1100, 700, two({ to: -66, hd: -95, ua: 80, fa: 88, th: 114, sh: 2, ft: 90 })]] },
    wallsit: { front: false, pin: "an", wall: true, keys: [[900, 1500, two({ to: 180, hd: 180, ua: 4, fa: 6, th: 88, sh: 0 })], [900, 1500, two({ to: 180, hd: 180, ua: 4, fa: 6, th: 86, sh: 0 })]] },
    raise: { front: true, pin: "floor", keys: [[1200, 250, mir({ ua: 10, fa: 6, th: 4, sh: 3 })], [1100, 300, mir({ ua: 86, fa: 92, th: 4, sh: 3 })]] },
  };
  const dir = (p, a, r) => ({ x: p.x + Math.sin(a * Math.PI / 180) * r, y: p.y + Math.cos(a * Math.PI / 180) * r });
  function build(pose, front) {
    const q = Object.assign({}, S0, pose), w = front ? 1 : 0.12, hip = { x: 0, y: 0 }, o = {};
    const sh = dir(hip, q.to, L.torso), ax = { x: Math.cos((q.to - 180) * Math.PI / 180), y: -Math.sin((q.to - 180) * Math.PI / 180) };
    const at = (p, d) => ({ x: p.x + ax.x * d, y: p.y + ax.y * d });
    for (const [s, k] of [["L", 1], ["R", -1]]) {
      o["sh" + s] = at(sh, k * L.sw * w); o["hip" + s] = { x: k * L.hw * w, y: 0 };
      o["el" + s] = dir(o["sh" + s], q["ua" + s], L.up); o["wr" + s] = dir(o["el" + s], q["fa" + s], L.fore);
      o["kn" + s] = dir(o["hip" + s], q["th" + s], L.thigh * q["k" + s]); o["an" + s] = dir(o["kn" + s], q["sh" + s], L.shin);
      const ft = front ? k * 25 : q["ft" + s];
      o["to" + s] = dir(o["an" + s], ft, L.foot * (front ? 0.4 : 1)); o["he" + s] = front ? dir(o["an" + s], 0, 0.06) : dir(o["an" + s], ft - 100, 0.1);
    }
    const head = dir(sh, q.hd, L.head); o.head = head;
    o.nose = front ? head : dir(head, q.hd - 90, 0.14); o.earL = front ? { x: head.x + 0.13, y: head.y } : head; o.earR = front ? { x: head.x - 0.13, y: head.y } : head;
    o.hip = hip; o.sh = sh;
    return o;
  }
  const mix = (a, b, u) => { const r = {}; for (const k in S0) { const x = a[k] == null ? S0[k] : a[k], y = b[k] == null ? S0[k] : b[k]; r[k] = x + (y - x) * u; } return r; };
  const ease = (u) => u * u * (3 - 2 * u);
  const period = (id, keys) => (keys || MOVES[id].keys).reduce((s, k) => s + k[0] + k[1], 0);
  // t 毫秒时的姿势（循环）。over：[第几个关键姿势, 要改的角度] 用来造「做错的」
  function poseAt(id, t, keys) {
    const K = keys || MOVES[id].keys, P = period(id, K); t = ((t % P) + P) % P;
    for (let i = 0; i < K.length; i++) {       // 先停在 i，再走到 i+1
      const n = K[(i + 1) % K.length];
      if (t < K[i][1]) return mix(K[i][2], K[i][2], 0);
      t -= K[i][1];
      if (t < n[0]) return mix(K[i][2], n[2], ease(t / n[0]));
      t -= n[0];
    }
    return mix(K[0][2], K[0][2], 0);
  }
  // 关节坐标；钉住的点在 (0,0) 上方，y 向下
  function joints(id, t, keys) {
    const mv = MOVES[id], o = build(poseAt(id, t, keys), mv.front);
    const low = Math.max(o.anL.y, o.anR.y, o.toL.y, o.toR.y);
    const pin = mv.pin === "floor" ? { x: 0, y: low } : mv.pin === "an" ? { x: id === "lunge" ? (o.anL.x + o.anR.x) / 2 : o.anL.x, y: low } : mv.pin === "to" ? { x: o.toL.x, y: o.toL.y } : mv.pin === "sh" ? o.sh : o.hip;
    for (const k in o) o[k] = { x: o[k].x - pin.x, y: o[k].y - pin.y };
    return o;
  }
  function bounds(id) {
    if (MOVES[id].box) return MOVES[id].box;
    let a = 1e9, b = 1e9, c = -1e9, d = -1e9; const P = period(id);
    for (let i = 0; i < 24; i++) { const o = joints(id, P * i / 24); for (const k in o) { a = Math.min(a, o[k].x); b = Math.min(b, o[k].y); c = Math.max(c, o[k].x); d = Math.max(d, o[k].y); } }
    return (MOVES[id].box = { x: a - 0.2, y: b - 0.22, w: c - a + 0.4, h: d - b + 0.34 });
  }
  // 画到 canvas 的一个框里
  function draw(g, id, t, x, y, w, h, color, dim) {
    const B = bounds(id), k = Math.min(w / B.w, h / B.h), ox = x + (w - B.w * k) / 2 - B.x * k, oy = y + (h - B.h * k) / 2 - B.y * k, o = joints(id, t);
    const P = (n) => [ox + o[n].x * k, oy + o[n].y * k];
    const line = (c, lw, ...ns) => { g.strokeStyle = c; g.lineWidth = lw * k; g.lineCap = g.lineJoin = "round"; g.beginPath(); ns.forEach((n, i) => { const q = P(n); i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]); }); g.stroke(); };
    g.save();
    const fl = oy + (B.y + B.h - 0.05) * k; g.strokeStyle = dim; g.lineWidth = Math.max(1, 0.03 * k); g.beginPath(); g.moveTo(x + w * 0.08, fl); g.lineTo(x + w * 0.92, fl); g.stroke();
    if (MOVES[id].wall) { const wx = ox + (B.x + 0.04) * k; g.beginPath(); g.moveTo(wx, oy + B.y * k); g.lineTo(wx, fl); g.stroke(); }
    line(dim, 0.15, "shR", "elR", "wrR"); line(dim, 0.19, "hipR", "knR", "anR", "toR");
    if (MOVES[id].front) { line(color, 0.15, "shR", "elR", "wrR"); line(color, 0.19, "hipR", "knR", "anR"); g.fillStyle = color; g.beginPath(); ["shL", "shR", "hipR", "hipL"].forEach((n, i) => { const q = P(n); i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]); }); g.fill(); line(color, 0.18, "shL", "shR", "hipR", "hipL", "shL"); }
    if (!MOVES[id].front) line(color, 0.26, "sh", "hip");
    line(color, 0.19, "hipL", "knL", "anL", "toL"); line(color, 0.15, "shL", "elL", "wrL");
    const q = P("head"); g.fillStyle = color; g.beginPath(); g.arc(q[0], q[1], 0.17 * k, 0, 7); g.fill();
    g.restore();
  }
  return { MOVES, joints, draw, period, two, mir };
});
