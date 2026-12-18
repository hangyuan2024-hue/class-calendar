// 捞捞体育教练 · 判断动作的核心（纯计算：不碰摄像头、不碰界面、不联网）
//   捞小智（Electron）、网页、手机 App（WebView）、微信小程序（VisionKit）共用这一份，小程序里 require 就能用。
//   用法：const s = SportCore.create("squat", { target: 15 });
//         每一帧：const r = s.push({ t: 毫秒, pts: SportCore.fromMediaPipe(landmarks, 宽, 高), w: 宽, h: 高 });
//         r.say = 这一刻该说的一句话（没有就是空）；r.bad = 要标红的身体部位；练完 s.report()。
//   思路：关键点 → 平滑 → 角度 → 先看站位（全身、朝向、起始姿势）→ 一个动作从开始到回来算一次 → 边做边查不规范的地方。
//   阈值是拿真人视频（对的和故意做错的）标出来的，见 test/sport.test.js。身体比例都用躯干长度归一，离镜头远近不影响。
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.SportCore = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const DEG = 180 / Math.PI;
  // ---------- 关键点：统一成这 19 个名字，坐标是像素，v 是可信度 0～1 ----------
  const JOINTS = ["nose", "earL", "earR", "shL", "shR", "elL", "elR", "wrL", "wrR", "hipL", "hipR", "knL", "knR", "anL", "anR", "heL", "heR", "toL", "toR"];
  const MP = [0, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32];       // MediaPipe 33 点
  const VK = [0, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 21, 22, 19, 20];            // 微信 VisionKit 23 点（0～16 同 COCO，19/20 脚尖，21/22 脚跟）
  const BONES = [["earL", "shL"], ["earR", "shR"], ["shL", "shR"], ["shL", "elL"], ["elL", "wrL"], ["shR", "elR"], ["elR", "wrR"], ["shL", "hipL"], ["shR", "hipR"], ["hipL", "hipR"],
    ["hipL", "knL"], ["knL", "anL"], ["hipR", "knR"], ["knR", "anR"], ["anL", "toL"], ["anR", "toR"], ["heL", "toL"], ["heR", "toR"]];
  function pick(list, map, w, h, vis) {
    if (!list || list.length < 17) return null;
    const o = {};
    for (let i = 0; i < JOINTS.length; i++) {
      const p = list[map[i]];
      o[JOINTS[i]] = p && isFinite(p.x) && isFinite(p.y) ? { x: p.x * w, y: p.y * h, v: vis(p, map[i]) } : { x: 0, y: 0, v: 0 };
    }
    return o;
  }
  const fromMediaPipe = (lm, w, h) => pick(lm, MP, w, h, (p) => (p.visibility == null ? 1 : p.visibility));
  // 小程序：anchor.points 是 0～1；有的手机脚尖脚跟给的是负数，当没看到。confidence 是每个点的可信度（数组）
  const fromVK = (anchor, w, h) => { const c = (anchor && anchor.confidence) || []; return pick(anchor && anchor.points, VK, w, h, (p, i) => (p.x < -0.2 || p.y < -0.2 ? 0 : c.length > i ? c[i] : anchor.score == null ? 1 : anchor.score)); };

  // ---------- 几何 ----------
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, v: Math.min(a.v, b.v) });
  function angle(a, b, c) {
    const x1 = a.x - b.x, y1 = a.y - b.y, x2 = c.x - b.x, y2 = c.y - b.y, n = Math.hypot(x1, y1) * Math.hypot(x2, y2);
    return n < 1e-6 ? 180 : Math.acos(Math.max(-1, Math.min(1, (x1 * x2 + y1 * y2) / n))) * DEG;
  }
  const fromDown = (a, b) => Math.atan2(Math.abs(b.x - a.x), b.y - a.y) * DEG;        // a→b 和「竖直向下」的夹角：垂着 0，平举 90，举过头 180
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

  // One Euro 滤波：不动时稳，动得快时跟得上
  function Euro(minCut, beta) {
    let x = null, dx = 0, t0 = 0;
    const al = (cut, dt) => { const r = 2 * Math.PI * cut * dt; return r / (r + 1); };
    return (v, t) => {
      if (x == null || t - t0 > 800) { x = v; dx = 0; t0 = t; return v; }
      const dt = Math.max(1e-3, (t - t0) / 1000); t0 = t;
      dx += al(1, dt) * ((v - x) / dt - dx);
      x += al(minCut + beta * Math.abs(dx), dt) * (v - x);
      return x;
    };
  }

  // ---------- 每一帧的身体特征 ----------
  function features(p, mem) {
    const f = { p };
    const sh = (f.sh = mid(p.shL, p.shR)), hip = (f.hip = mid(p.hipL, p.hipR));
    const T = (f.T = Math.max(1, dist(sh, hip)));
    // 朝向：两肩的距离 / 躯干长。正对 0.6 以上，侧对 0.3 以下
    const r = dist(p.shL, p.shR) / T;
    mem.ratio = mem.ratio == null ? r : mem.ratio + 0.2 * (r - mem.ratio);
    if (mem.front == null) mem.front = mem.ratio > 0.46;
    else if (mem.front && mem.ratio < 0.4) mem.front = false;
    else if (!mem.front && mem.ratio > 0.52) mem.front = true;
    f.front = mem.front;
    // 侧对的时候看靠近镜头那一边（可信度高的）
    const vis = (s) => p["sh" + s].v + p["el" + s].v + p["hip" + s].v + p["kn" + s].v + p["an" + s].v;
    const d = vis("L") - vis("R"); mem.side = mem.side || (d >= 0 ? "L" : "R");
    if (d > 0.6) mem.side = "L"; else if (d < -0.6) mem.side = "R";
    const S = (f.S = mem.side);
    f.n = { ear: p["ear" + S], sh: p["sh" + S], el: p["el" + S], wr: p["wr" + S], hip: p["hip" + S], kn: p["kn" + S], an: p["an" + S], he: p["he" + S], to: p["to" + S] };
    const n = f.n;
    // 脸朝哪边（侧对时）：鼻子在肩的哪一边、脚尖在脚跟的哪一边
    const fc = (p.nose.x - sh.x) / T + (n.to.v > 0.3 && n.he.v > 0.3 ? (n.to.x - n.he.x) / T : 0);
    mem.face = mem.face == null ? fc : mem.face + 0.15 * (fc - mem.face);
    f.dir = mem.face >= 0 ? 1 : -1;
    f.lean = Math.atan2(sh.x - hip.x, hip.y - sh.y) * DEG;     // 躯干偏离竖直（带方向）：站直 0，平躺 ±90
    f.fwd = f.lean * f.dir;                                      // 往前倾是正的
    f.tilt = Math.abs(f.lean);
    f.rise = Math.atan2(hip.y - sh.y, Math.abs(sh.x - hip.x)) * DEG;   // 上身离地的角度：躺平 0，坐直 90
    f.kL = angle(p.hipL, p.knL, p.anL); f.kR = angle(p.hipR, p.knR, p.anR); f.k = S === "L" ? f.kL : f.kR;
    f.eL = angle(p.shL, p.elL, p.wrL); f.eR = angle(p.shR, p.elR, p.wrR); f.e = S === "L" ? f.eL : f.eR;
    f.aL = fromDown(p.shL, p.elL); f.aR = fromDown(p.shR, p.elR);
    f.hL = fromDown(p.shL, p.wrL); f.hR = fromDown(p.shR, p.wrR);
    f.anW = Math.abs(p.anL.x - p.anR.x); f.knW = Math.abs(p.knL.x - p.knR.x); f.shW = dist(p.shL, p.shR);
    f.hipH = (p.anL.y + p.anR.y) / 2 - hip.y;                    // 髋离脚踝多高
    // 髋偏离「肩—脚踝」（跪姿俯卧撑是「肩—膝」）这条线多少：往上拱是正的，往下塌是负的（单位：躯干长）
    const off = (a, b) => { const L = Math.max(1, dist(a, b)), up = ((b.x - a.x) * (n.hip.y - a.y) - (b.y - a.y) * (n.hip.x - a.x)) / L; return (b.x >= a.x ? -up : up) / T; };
    f.bodyA = off(n.sh, n.an); f.bodyK = off(n.sh, n.kn);
    f.body = f.k < 125 ? f.bodyK : f.bodyA;
    f.shin = fromDown(n.kn, n.an);                               // 小腿偏离竖直
    // 前后腿（弓步）：脸朝的方向上更靠前的脚
    const lf = (p.anL.x - p.anR.x) * f.dir >= 0; f.F = lf ? "L" : "R";
    f.kf = lf ? f.kL : f.kR; f.kb = lf ? f.kR : f.kL;
    return f;
  }

  // ---------- 动作库 ----------
  //   view：要怎么对着镜头；need：必须拍到的部位；start：起始姿势（返回要说的话 = 还没准备好）；gone：练的时候离开了姿势
  //   m：做到几成（0 = 起始，1 = 到位）；full：几成算到位；checks：边做边查（at：m 的范围；rest：起始时查；peak：做完一次看最到位那一下；rep：整次一起看）
  const LEG = ["hip", "kn", "an"], ARM = ["sh", "el", "wr"];
  const side = (f, a) => a.map((x) => x + f.S);
  const both = (...a) => a.reduce((o, x) => o.concat(x + "L", x + "R"), []);
  const SAG = { id: "sag", name: "塌腰", say: "腰别塌，收紧肚子和屁股", tip: "肚子往里收、屁股夹紧，从肩到脚踝保持一条直线。腰塌着撑，力都压在腰椎上。", sev: 3, hold: 350, test: (f) => f.body < -0.07, part: () => both("sh", "hip", "kn") };
  const PIKE = { id: "pike", name: "屁股撅太高", say: "屁股放低，身体成一条直线", tip: "屁股往下放到和肩、脚踝一条线。撅着做腹部就不出力了。", sev: 2, hold: 350, test: (f) => f.body > 0.3, part: () => both("sh", "hip", "kn") };
  const lying = (f) => Math.abs(90 - f.tilt) < 42;
  const EX = {
    squat: {
      name: "深蹲", kind: "rep", view: "any", need: ["sh", ...LEG], secs: "大腿、臀", how: "正对或侧对镜头都行：侧对看得出蹲多深、上身倾不倾，正对看得出膝盖扣不扣",
      points: ["两脚和肩同宽，脚尖微微朝外", "屁股往后往下坐，蹲到大腿接近平行地面", "膝盖对着脚尖方向，脚跟一直踩实"],
      start: (f, m) => (f.tilt > 35 ? "站直，准备深蹲" : Math.min(f.kL, f.kR) < 145 && f.hipH < 0.9 * (m.leg || 0) ? "先站直" : ""), gone: (f) => f.tilt > 80,
      m: (f, m) => (f.front ? (1 - f.hipH / Math.max(1, m.leg)) / 0.42 : (170 - f.k) / 80), full: 0.85,
      shallow: { name: "蹲得不够低", say: "再蹲低一点，大腿蹲平", tip: "蹲到大腿接近和地面平行。蹲不下去可以脚分开一点，或者先坐椅子练。", part: () => both("hip", "kn") },
      checks: [
        { id: "valgus", name: "膝盖往里扣", say: "膝盖往外打开，对准脚尖", tip: "起身时最容易内扣，想着用膝盖把地面往两边撑开。长期内扣膝盖容易受伤。", sev: 3, hold: 200, at: [0.5, 9], test: (f) => f.front && f.anW > 0.7 * f.shW && f.knW < 0.8 * f.anW, part: () => both("kn", "an") },
        { id: "lean", name: "上身趴太低", say: "挺胸，上身别趴下去", tip: "眼睛看前方，胸口朝前，上身和小腿大致平行。", sev: 2, hold: 250, at: [0.4, 9], test: (f) => !f.front && f.fwd > 52, part: () => both("sh", "hip") },
        { id: "heel", name: "脚跟离地", say: "脚跟踩实，重心往后", tip: "重心放在脚中间偏后，屁股先往后坐。踝关节紧可以脚跟垫一片薄杠铃片或书。", sev: 2, hold: 250, at: [0.4, 9], test: (f, m) => !f.front && f.n.he.v > 0.5 && f.n.to.v > 0.5 && m.foot != null && (f.n.to.y - f.n.he.y) / f.T - m.foot > 0.11, part: (f) => ["an" + f.S, "he" + f.S, "to" + f.S] },
        { id: "narrow", name: "两脚太窄", say: "两脚分开，和肩同宽", tip: "站得太窄蹲不深，膝盖也不稳。", sev: 1, hold: 700, rest: true, test: (f) => f.front && f.anW < 0.68 * f.shW, part: () => both("an") },
        { id: "wide", name: "两脚太宽", say: "两脚收近一点", tip: "普通深蹲脚比肩略宽就够了。", sev: 1, hold: 700, rest: true, test: (f) => f.front && f.anW > 2.15 * f.shW, part: () => both("an") },
        { id: "fast", name: "下得太快", say: "慢一点，控制着往下蹲", tip: "用两秒左右往下蹲，别直接掉下去。", sev: 1, rep: (r) => r.down < 350 },
      ],
      frame(f, m) { if (f.kL > 160 && f.kR > 160 && f.tilt < 20) { m.leg = Math.max(f.hipH, (m.leg || 0) * 0.998); const b = (f.n.to.y - f.n.he.y) / f.T; m.foot = m.foot == null ? b : m.foot + 0.1 * (b - m.foot); } else if (!m.leg) m.leg = Math.max(f.hipH, 1.4 * f.T); },
    },
    pushup: {
      name: "俯卧撑", kind: "rep", view: "side", need: ["sh", "el", "wr", "hip", "kn"], secs: "胸、手臂", how: "侧对镜头，手机或摄像头放低一点，离身体两三米；做不了标准的可以膝盖着地",
      points: ["手在肩膀下方，比肩略宽", "从头到脚一条直线，肚子收紧", "胸口往下，手肘弯到九十度再撑起来"],
      start: (f) => (!lying(f) || f.n.wr.y < f.n.sh.y + 0.25 * f.T ? "侧对镜头，俯身撑好" : f.e < 138 ? "手臂撑直，准备开始" : ""), gone: (f) => !lying(f),
      m: (f) => (160 - f.e) / 70, full: 0.83,
      shallow: { name: "下得不够低", say: "再往下一点，手肘弯到九十度", tip: "胸口离地面一个拳头左右。力量不够就膝盖着地做，做到位比做得多有用。", part: (f) => side(f, ARM) },
      checks: [SAG, PIKE, { id: "fast", name: "做得太快", say: "慢一点，别靠惯性", tip: "下去两秒、起来一秒。", sev: 1, rep: (r) => r.down < 250 }],
    },
    plank: {
      name: "平板支撑", kind: "hold", view: "side", need: ["sh", "el", "hip", "kn"], secs: "腹部、核心", how: "侧对镜头，摄像头放低，全身都拍进来",
      points: ["手肘在肩膀正下方", "肩、髋、脚踝一条直线", "眼睛看地面，正常呼吸别憋气"],
      start: (f) => (!lying(f) || f.n.el.y < f.n.sh.y + 0.2 * f.T ? "侧对镜头，用手肘撑起来" : ""), gone: (f) => !lying(f),
      checks: [SAG, PIKE, { id: "elbow", name: "手肘太靠前", say: "手肘收到肩膀正下方", tip: "手肘离肩太远，肩膀会很累。", sev: 1, hold: 900, test: (f) => f.body > -0.07 && f.body < 0.3 && Math.abs(f.n.el.x - f.n.sh.x) > 0.75 * Math.max(1, f.n.el.y - f.n.sh.y), part: (f) => ["sh" + f.S, "el" + f.S] }],
    },
    situp: {
      name: "仰卧起坐", kind: "rep", view: "side", need: ["sh", "hip", "kn"], secs: "腹部", how: "侧对镜头躺下，全身都拍进来",
      points: ["膝盖弯起来，脚踩实", "用肚子的力量把上身卷起来", "慢慢躺回去，肩膀碰到垫子再起"],
      start: (f) => (f.rise > 28 ? "侧对镜头，躺平准备" : ""), gone: (f) => f.rise > 84 && f.k > 150,
      m: (f) => (f.rise - 12) / 45, full: 0.84,
      shallow: { name: "起得不够高", say: "再起来一点，手肘去碰膝盖", tip: "上身要离开地面、手肘碰到或超过膝盖才算完整的一个。", part: () => both("sh", "hip") },
      checks: [
        { id: "legs", name: "腿太直", say: "膝盖弯起来，脚踩实", tip: "直着腿做会用大腿根发力，腰也容易疼；膝盖弯到九十度左右。", sev: 2, hold: 700, test: (f) => f.k > 132, part: (f) => side(f, LEG) },
        { id: "drop", name: "躺得太快", say: "慢慢躺下去，别摔下去", tip: "往回躺的时候也要收着肚子，用一秒以上。", sev: 1, rep: (r) => r.up < 320 },
      ],
    },
    lunge: {
      name: "弓步蹲", kind: "rep", view: "side", need: ["sh", ...LEG], far: true, secs: "大腿、臀", how: "侧对镜头，前后脚都拍进来；做几个换另一条腿",
      points: ["一大步迈出去，前后脚站稳", "身体直直往下，两个膝盖都弯到九十度左右", "上身竖直，前脚膝盖别冲过脚尖太多"],
      start: (f) => (f.tilt > 30 ? "站直，侧对镜头" : ""), gone: (f) => f.tilt > 75,
      m: (f) => (f.anW < 0.55 * f.T ? 0 : (165 - Math.min(f.kL, f.kR)) / 70), full: 0.82,
      track: (f) => ({ low: -f.hipH / f.T }), valid: (r) => r.max.low - r.from.low > 0.1,   // 换腿、走回原位时膝盖也会弯一下：髋没往下沉的不算
      shallow: { name: "蹲得不够低", say: "再往下蹲，后腿膝盖接近地面", tip: "后腿膝盖快碰到地面再起来。", part: () => both("kn") },
      checks: [
        { id: "lean", name: "上身前倾", say: "上身直起来，别往前趴", tip: "想着头顶有根绳子往上拉，身体直上直下。", sev: 2, hold: 250, at: [0.55, 9], test: (f) => f.fwd > 18, part: () => both("sh", "hip") },
        { id: "knee", name: "膝盖冲过脚尖", say: "前脚膝盖往后收，步子迈大一点", tip: "步子太小膝盖就会往前冲；前面小腿尽量竖直。", sev: 2, hold: 250, at: [0.6, 9], test: (f) => f.kf < 125 && (f.p["kn" + f.F].x - f.p["an" + f.F].x) * f.dir > 0.42 * f.T, part: (f) => ["kn" + f.F, "an" + f.F] },
        { id: "front", name: "前腿没弯", say: "步子收一点，前腿也弯到九十度", tip: "步子太大前腿弯不下去，重量都压在后腿膝盖上。", sev: 2, hold: 250, at: [0.8, 9], test: (f) => f.kf > 132, part: (f) => ["hip" + f.F, "kn" + f.F, "an" + f.F] },
      ],
    },
    jack: {
      name: "开合跳", kind: "rep", fast: true, view: "front", need: ["sh", "wr", "hip", "an"], secs: "全身热身", how: "正对镜头，离远一点，手举起来也要在画面里",
      points: ["跳起来双脚分开、双手举过头顶", "再跳回并拢、手放下", "脚掌轻轻落地，膝盖微弯"],
      start: (f) => (f.tilt > 25 ? "正对镜头站好" : f.hL > 70 && f.hR > 70 ? "手先放下来" : ""), gone: (f) => f.tilt > 60,
      m: (f) => ((f.hL + f.hR) / 2 - 35) / 115, full: 0.86,
      shallow: { name: "手没举过头", say: "手举过头顶", tip: "手臂从身体两侧一直举到头顶。", part: () => both("sh", "el", "wr") },
      checks: [{ id: "feet", name: "腿没跳开", say: "腿再跳开一点", tip: "脚跳开到比肩宽。", sev: 2, rep: (r) => r.max.feet < 1.25, part: () => both("hip", "kn", "an") }],
      track: (f) => ({ feet: f.anW / f.shW }),
    },
    highknee: {
      name: "高抬腿", kind: "rep", fast: true, legs: true, view: "any", need: ["sh", "hip", "kn"], secs: "心肺、大腿", how: "正对或侧对镜头，全身拍进来；每抬一次腿算一个",
      points: ["大腿抬到和地面平行", "上身挺直，别往后仰", "前脚掌落地，手臂跟着摆"],
      start: (f) => (f.tilt > 25 ? "站直，准备抬腿" : ""), gone: (f) => f.tilt > 60,
      m: (f, m, s) => (0.95 - (f.p["kn" + s].y - f.p["hip" + s].y) / Math.max(1, m["th" + s] || 0.8 * f.T)) / 0.78, full: 0.82,
      shallow: { name: "腿抬得不够高", say: "膝盖抬高，大腿抬平", tip: "宁可慢一点，每一下都把大腿抬到和地面平行。", part: () => both("hip", "kn") },
      checks: [{ id: "back", name: "身体往后仰", say: "上身挺直，别往后仰", tip: "收紧肚子，身体稍微往前一点点。", sev: 2, hold: 500, test: (f) => !f.front && f.fwd < -14, part: () => both("sh", "hip") }],
      frame(f, m) { for (const s of ["L", "R"]) m["th" + s] = Math.max(dist(f.p["hip" + s], f.p["kn" + s]), (m["th" + s] || 0.7 * f.T) * 0.998); },
    },
    bridge: {
      name: "臀桥", kind: "rep", view: "side", need: ["sh", "hip", "kn", "an"], secs: "臀、下背", how: "侧对镜头仰面躺下，膝盖弯起来",
      points: ["脚踩在膝盖正下方附近", "夹紧屁股把髋顶起来，肩到膝盖一条直线", "顶上停一下，再慢慢放下"],
      start: (f) => (!lying(f) ? "侧对镜头，仰面躺下" : f.k > 145 ? "膝盖弯起来，脚踩地" : ""), gone: (f) => f.rise > 50,
      m: (f, m) => 1 - f.bodyK / Math.min(-0.16, m.low || -0.25), full: 0.82,
      shallow: { name: "顶得不够高", say: "屁股再顶高，身体成一条直线", tip: "顶到肩、髋、膝盖一条直线，屁股夹紧。", part: () => both("sh", "hip", "kn") },
      checks: [
        { id: "arch", name: "腰挺过头", say: "别挺过头，收住肚子", tip: "顶到一条直线就够了，再往上是在折腰。", sev: 3, hold: 250, at: [0.8, 99], test: (f) => f.bodyK > 0.12, part: () => both("sh", "hip") },
        { id: "far", name: "脚放太远", say: "脚往回收一点", tip: "顶起来时小腿竖直最好，太远会变成大腿后侧在用力。", sev: 1, hold: 300, at: [0.75, 99], test: (f) => f.k > 118, part: (f) => ["kn" + f.S, "an" + f.S] },
      ],
      frame(f, m) { if (lying(f)) m.low = Math.max(-0.5, Math.min(f.bodyK, (m.low || -0.2) * 0.999)); },
    },
    wallsit: {
      name: "靠墙静蹲", kind: "hold", view: "side", need: ["sh", ...LEG], secs: "大腿", how: "侧对镜头，后背靠墙",
      points: ["后背贴墙，大腿坐平", "小腿竖直，膝盖在脚踝正上方", "手别撑在腿上"],
      start: (f) => (f.tilt > 30 ? "后背靠墙站好，侧对镜头" : f.k > 140 ? "贴着墙往下坐" : ""), gone: (f) => f.k > 150 || f.tilt > 45,
      checks: [
        { id: "high", name: "坐得太高", say: "再往下坐，大腿坐平", tip: "大腿和地面平行最有效，坚持不住可以稍高一点、时间短一点。", sev: 2, hold: 600, test: (f) => f.k > 112, part: (f) => side(f, LEG) },
        { id: "low", name: "坐得太低", say: "往上一点，别低过膝盖", tip: "低过膝盖时膝盖压力最大。", sev: 2, hold: 600, test: (f) => f.k < 72, part: (f) => side(f, LEG) },
        { id: "back", name: "后背离开墙", say: "后背贴紧墙", tip: "整个后背都贴着墙，肚子收住。", sev: 2, hold: 600, test: (f) => f.tilt > 14, part: () => both("sh", "hip") },
        { id: "shin", name: "脚离墙太近", say: "脚往前挪，小腿竖直", tip: "膝盖在脚踝正上方，别超过脚尖。", sev: 2, hold: 600, test: (f) => f.k <= 112 && f.shin > 20, part: (f) => ["kn" + f.S, "an" + f.S] },
      ],
    },
    raise: {
      name: "侧平举", kind: "rep", view: "front", need: ["sh", "el", "wr", "hip"], secs: "肩膀", how: "正对镜头，上半身和两只手都拍进来；可以拿水瓶当哑铃",
      points: ["手肘微弯，从身体两侧抬起", "抬到和肩膀一样高就停", "慢慢放下，身体别晃"],
      start: (f) => (f.tilt > 20 ? "正对镜头站好" : f.aL > 45 || f.aR > 45 ? "手先放下来" : ""), gone: (f) => f.tilt > 50,
      m: (f) => ((f.aL + f.aR) / 2 - 18) / 65, full: 0.84,
      shallow: { name: "抬得不够高", say: "再抬高，抬到肩膀平", tip: "手臂抬到和地面平行；抬不动就换轻一点的重量。", part: () => both("sh", "el", "wr") },
      checks: [
        { id: "over", name: "抬过肩膀", say: "抬到肩膀平就行，别再高了", tip: "抬过肩膀变成耸肩，脖子会酸。", sev: 2, hold: 200, at: [0.9, 99], test: (f) => Math.max(f.aL, f.aR) > 108, part: () => both("sh", "el") },
        { id: "uneven", name: "两边不一样高", say: "两只手抬一样高", tip: "对着镜头看一下，弱的那边先发力。", sev: 2, hold: 250, at: [0.6, 99], test: (f) => Math.abs(f.aL - f.aR) > 20, part: (f) => (f.aL < f.aR ? ["shL", "elL", "wrL"] : ["shR", "elR", "wrR"]) },
        { id: "bend", name: "手肘弯太多", say: "手臂伸直一点", tip: "手肘只要微微弯，像抱着一个大桶。", sev: 1, hold: 350, at: [0.6, 99], test: (f) => Math.min(f.eL, f.eR) < 128, part: (f) => (f.eL < f.eR ? ["shL", "elL", "wrL"] : ["shR", "elR", "wrR"]) },
        { id: "sway", name: "身体晃着借力", say: "身体站稳，别晃", tip: "靠肩膀发力，晃起来说明重量太重了。", sev: 2, hold: 250, at: [0.2, 99], test: (f) => f.tilt > 11, part: () => both("sh", "hip") },
      ],
    },
  };
  for (const k of Object.keys(EX)) EX[k].id = k;

  const PART = { nose: "头", ear: "头", sh: "肩膀", el: "手肘", wr: "手", hip: "腰", kn: "膝盖", an: "脚" };

  // ---------- 一次练习 ----------
  function create(id, opts) {
    const ex = EX[id]; if (!ex) throw new Error("没有这个动作：" + id);
    const o = Object.assign({ target: 0, gapMs: 2200, sameMs: 7000 }, opts);
    const mem = {}, flt = {}, held = {}, counts = {}, said = {}, live = {};
    let state = "setup", okSince = 0, badSince = 0, t0 = 0, last = 0, lostAt = 0, reps = 0, good = 0, holdMs = 0, upMs = 0, talkAt = -1e9, lastSay = "", prevBad = false, done = false, tenSaid = 0, best = 0, run = 0, cleanAt = 0;
    const list = [];
    const ch = (ex.legs ? ["L", "R"] : [""]).map((s) => ({ s, on: false, peak: 0 }));

    const speak = (t, text, key, force, gap) => {      // 一次只说一句；同一句话隔一会儿才再说
      if (!text) return "";
      if (!force && (t - talkAt < (gap == null ? o.gapMs : gap) || t - (said[key] == null ? -1e9 : said[key]) < o.sameMs)) return "";
      talkAt = t; said[key] = t; lastSay = text; return text;
    };
    const count = (c) => { (counts[c.id] = counts[c.id] || { id: c.id, name: c.name, tip: c.tip, n: 0, ms: 0 }).n++; };

    function setupMsg(f, fr) {
      // 拍没拍全：侧对只看靠近镜头的那边，正对两边都看
      const use = (x) => (f.front || ex.far || ex.view === "front" ? [f.p[x + "L"], f.p[x + "R"]] : [f.n[x]]);
      for (const x of ex.need) for (const q of use(x)) {
        if (q.v < (ex.far ? 0.25 : 0.5) || q.x < -0.02 * fr.w || q.x > 1.02 * fr.w || q.y < -0.02 * fr.h || q.y > 1.03 * fr.h)
          return f.T > 0.42 * fr.h ? "往后退一点，让全身进画面" : `${PART[x]}没拍到，调整一下位置`;
      }
      if (f.T < 0.09 * fr.h && !lying(f)) return "离镜头近一点";
      if (ex.view === "side" && f.front) return "转过去，侧面对着镜头";
      if (ex.view === "front" && !f.front) return "转过来，正面对着镜头";
      return "";
    }

    function push(fr) {
      const t = fr.t, dt = last ? clamp(t - last, 0, 250) : 0; last = t;
      const out = { state, reps, good, holdMs, m: 0, say: "", text: "", bad: [], pts: null, event: "" };
      if (done) { out.state = "done"; return out; }
      if (!fr.pts) {
        if (!lostAt) lostAt = t;
        if (t - lostAt > 900) { if (state === "active") { state = "paused"; okSince = 0; ch.forEach((c) => (c.on = false)); } out.text = "没看到人，站到画面中间"; out.say = speak(t, out.text, "lost", false, 4000); }
        out.state = state; return out;
      }
      lostAt = 0;
      const p = {};
      for (const j of JOINTS) { const q = fr.pts[j]; if (!flt[j]) flt[j] = [Euro(1.6, 2.2 / fr.h * 6), Euro(1.6, 2.2 / fr.h * 6)]; p[j] = q.v > 0.05 ? { x: flt[j][0](q.x, t), y: flt[j][1](q.y, t), v: q.v } : q; }
      const f = features(p, mem); out.pts = p; out.f = f;
      const cam = setupMsg(f, fr);
      if (!cam && ex.frame) ex.frame(f, mem);

      if (state !== "active") {
        const msg = cam || ex.start(f, mem);
        if (msg) { okSince = 0; out.text = msg; out.say = speak(t, msg, "setup:" + msg, false, 3000); }
        else {
          if (!okSince) okSince = t;
          out.text = "保持住…";
          if (t - okSince >= 700) { const first = !t0; if (first) t0 = t; state = "active"; badSince = 0; out.event = "go"; out.text = "开始"; out.say = speak(t, first ? (ex.kind === "hold" ? "开始计时" : "准备好了，开始") : "继续", "go", true); }
        }
        out.state = state; return out;
      }

      // 正在练：离开姿势、走出画面超过 1.5 秒就停下来等
      const gone = cam || (ex.gone(f, mem) ? "gone" : "");
      if (gone) {
        if (!badSince) badSince = t;
        if (t - badSince > 1500) { state = "paused"; okSince = 0; ch.forEach((c) => (c.on = false)); out.state = state; out.text = cam || ex.start(f, mem) || "回到画面里继续"; out.say = speak(t, out.text, "setup:" + out.text, false, 3000); return out; }
        if (cam) { out.state = state; out.text = cam; return out; }
      } else badSince = 0;

      // ---- 边做边查 ----
      const m = ex.kind === "hold" ? 1 : Math.max(...ch.map((c) => (c.v = ex.m(f, mem, c.s)))); out.m = clamp(m, 0, 1.2);
      const moving = ch.some((c) => c.on);
      let cue = null;
      for (const c of ex.checks) {
        if (!c.test) continue;
        const in_ = c.rest ? !moving && m < 0.2 : c.at ? m >= c.at[0] && m <= c.at[1] : true;
        if (in_ && c.test(f, mem)) {
          if (held[c.id] == null) held[c.id] = t;
          if (t - held[c.id] >= c.hold) {
            out.bad = out.bad.concat(c.part(f));
            if (!cue || c.sev > cue.sev) cue = c;
            if (ex.kind === "hold") { if (!live[c.id]) { count(c); live[c.id] = true; } counts[c.id].ms += dt; }
            else if (c.rest) mem.rest = { c, t };                       // 站姿的问题：记到接下来那一个里，数数的时候一起说
            else ch.forEach((x) => { if (x.on) x.faults[c.id] = c; });
          }
        } else { held[c.id] = null; live[c.id] = false; }
      }
      if (cue) { out.text = cue.say; out.cue = cue.id; out.sev = cue.sev; }

      if (ex.kind === "hold") {
        upMs += dt; if (!cue || cue.sev < 2) { holdMs += dt; run += dt; best = Math.max(best, run); } else run = 0;
        out.holdMs = holdMs;
        const ten = Math.floor(holdMs / 10000);
        if (cue) { cleanAt = t; if (cue) { out.say = speak(t, cue.say, cue.id, false, 1500); if (out.say) prevBad = true; } }
        else if (prevBad && t - cleanAt > 900 && t - talkAt > 1500) { prevBad = false; out.say = speak(t, "对，就这样保持", "fixed", true); out.event = "fixed"; }
        else if (ten > tenSaid) { tenSaid = ten; out.say = speak(t, o.target && o.target * 1000 - holdMs < 10500 && o.target > 10 * ten ? `${ten * 10} 秒，还有 ${o.target - ten * 10} 秒` : `${ten * 10} 秒`, "ten" + ten, true); }
        if (o.target && holdMs >= o.target * 1000) { done = true; state = "done"; out.event = "done"; out.say = speak(t, `${o.target} 秒到了，做得好`, "done", true); }
        out.state = state; return out;
      }

      // ---- 计数：过了 0.35 开始算一个，回到 0.15 以下算完 ----
      for (const c of ch) {
        const v = c.v;
        if (!c.on) {
          if (v > 0.35) { c.on = true; c.t = c.low0 || t; c.peak = v; c.pt = t; c.faults = mem.rest && t - mem.rest.t < 1200 ? { [mem.rest.c.id]: mem.rest.c } : {}; c.max = {}; c.from = {}; }
          else if (v < 0.15) c.low0 = t;
        }
        if (!c.on) continue;
        if (v > c.peak) { c.peak = v; c.pt = t; }
        if (v > c.peak - 0.1) c.hold = t;
        if (ex.track) { const k = ex.track(f); for (const i in k) { if (c.max[i] == null) { c.max[i] = k[i]; c.from[i] = k[i]; } c.max[i] = Math.max(c.max[i], k[i]); } }
        if (v >= 0.15) continue;
        c.on = false; c.low0 = t;
        const r = { peak: c.peak, down: c.pt - c.t, up: t - (c.hold || c.pt), ms: t - c.t, max: c.max, from: c.from };
        if (r.ms < (ex.fast ? 180 : 450)) continue;                       // 抖了一下
        if (ex.valid && !ex.valid(r)) continue;
        if (c.peak < 0.5) { if (!ex.fast) { out.text = ex.shallow.say; out.say = speak(t, "幅度太小，这个不算。" + ex.shallow.say, "tiny"); } continue; }
        const fs = Object.values(c.faults);
        if (c.peak < ex.full) { const s = Object.assign({ id: "shallow", sev: 2 }, ex.shallow); fs.push(s); }
        for (const k of ex.checks) if (k.rep && k.rep(r)) fs.push(k);
        fs.sort((a, b) => b.sev - a.sev); fs.forEach(count);
        reps++; const ok = !fs.some((k) => k.sev >= 2); if (ok) good++;
        list.push({ ok, ms: Math.round(r.ms), peak: +c.peak.toFixed(2), faults: fs.map((k) => k.id) });
        out.reps = reps; out.good = good; out.event = "rep"; out.ok = ok; out.repFaults = fs.map((k) => k.id);
        const w = fs[0]; if (w) { out.text = w.say; if (w.part) out.bad = out.bad.concat(w.part(f)); }
        if (o.target && reps >= o.target) { done = true; state = "done"; out.event = "done"; out.say = speak(t, `${reps} 个，完成了${good === reps ? "，个个标准" : ""}`, "done", true); }
        else if (ex.fast) { out.say = w && w.sev >= 2 ? speak(t, w.say, w.id) : ""; if (!out.say && reps % 10 === 0) out.say = speak(t, String(reps), "n" + reps, true); }
        else {
          const tell = w && t - (said[w.id] == null ? -1e9 : said[w.id]) > o.sameMs ? "，" + w.say : "";
          if (tell) said[w.id] = t;
          out.say = speak(t, reps + (tell || (ok && prevBad ? "，对，就是这样" : "")), "n" + reps, true);
        }
        if (ok && prevBad) out.fixed = true;
        prevBad = !ok;
      }
      // 做到一半就该提醒的（塌腰、膝盖内扣）：不等做完
      if (!out.say && cue && cue.sev >= 2) out.say = speak(t, cue.say, cue.id);
      else if (!out.say && cue && cue.rest) out.say = speak(t, cue.say, cue.id, false, 1200);
      out.state = state; return out;
    }

    function report() {
      const faults = Object.values(counts).map((c) => ({ id: c.id, name: c.name, tip: c.tip, n: c.n, secs: Math.round(c.ms / 1000) })).sort((a, b) => b.secs - a.secs || b.n - a.n);
      const r = { ex: ex.id, name: ex.name, kind: ex.kind, secs: t0 ? Math.round((last - t0) / 1000) : 0, faults };
      if (ex.kind === "hold") Object.assign(r, { hold: Math.round(holdMs / 1000), total: Math.round(upMs / 1000), best: Math.round(best / 1000), score: upMs ? Math.round(holdMs / upMs * 100) : 0 });
      else Object.assign(r, { reps, good, list, score: reps ? Math.round(good / reps * 100) : 0 });
      return r;
    }
    return { push, report, ex, finish() { done = true; state = "done"; return report(); } };
  }

  return { JOINTS, BONES, EXERCISES: EX, create, features, fromMediaPipe, fromVK, angle };
});
