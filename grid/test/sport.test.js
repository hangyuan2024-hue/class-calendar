// 体育教练的判断核心（../../sport/core.js）：
//   1. 真人视频（公开数据集 Exercise-Correction 的示范片段，只留关键点数字）：对的不误报，故意做错的抓得到
//   2. 用示范小人（figure.js）给 10 个动作造「做对」「做错」：加抖动、12 / 30 帧、左右镜像，个数和毛病都要对
//   3. 拍不全、朝向不对、没有人、中途走开；微信 VisionKit 的 23 个点换算
"use strict";
const assert = require("assert"), path = require("path");
const C = require(path.join(__dirname, "..", "..", "sport", "core.js")), F = require(path.join(__dirname, "..", "..", "sport", "figure.js"));
const REAL = require("./sport-real.json");
let n = 0; const ok = (m) => { n++; console.log("✓ " + m); };
const ids = (r) => r.faults.map((f) => f.id);

function real(x) {
  const d = REAL[x], s = C.create(x), says = [];
  d.p.forEach((a, i) => { const pts = {}; C.JOINTS.forEach((j, k) => (pts[j] = { x: a[k * 3] / 1000 * d.w, y: a[k * 3 + 1] / 1000 * d.h, v: a[k * 3 + 2] / 100 })); const r = s.push({ t: 1000 + i * 1000 / d.fps, w: d.w, h: d.h, pts }); if (r.say) says.push([i / d.fps, r.say]); });
  return { r: s.report(), says };
}
{
  const { r, says } = real("plank");
  assert.deepStrictEqual(ids(r).sort(), ["pike", "sag"]);
  const at = (re) => (says.find((x) => re.test(x[1])) || [0])[0];
  assert.ok(at(/腰别塌/) > 5 && at(/腰别塌/) < 7, "5 秒左右开始塌腰，1 秒内要说出来：" + at(/腰别塌/)); assert.ok(at(/屁股放低/) > 9 && at(/屁股放低/) < 12);
  ok("真人平板支撑：前 5 秒标准不误报，塌腰、撅屁股都当场说出来");
}
{
  const { r } = real("squat");
  assert.ok(r.reps === 5 && r.good === 4, JSON.stringify([r.reps, r.good])); assert.deepStrictEqual(ids(r).sort(), ["narrow", "valgus"]);
  ok("真人深蹲：5 个都数到，膝盖内扣、两脚太窄抓到，蹲得深的不误报");
}
{
  const { r } = real("lunge");
  assert.deepStrictEqual(r.list.map((x) => x.ok), [true, true, false, true, false], JSON.stringify(r.list)); assert.deepStrictEqual(ids(r).sort(), ["front", "lean"]);
  ok("真人弓步蹲：前后走动不乱数，上身前倾、前腿没弯抓到");
}

// ---------- 造动作 ----------
let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
function run(id, opt) {
  const o = Object.assign({ cycles: 4, fps: 30, noise: 0.012, mirror: false, keys: null, speed: 1, front: null, warp: null, T: 150, w: 960, h: 720 }, opt);
  const s = C.create(id, { target: o.target || 0 }), P = F.period(id, o.keys), K = o.keys || F.MOVES[id].keys;
  const says = [], seen = new Set(); let t = 1000; const total = P * o.cycles / o.speed + (o.keys || 1 ? 1600 : 0);
  for (let i = 0; i * 1000 / o.fps < total; i++) {
    const el = i * 1000 / o.fps, j = F.joints(id, el < 1600 ? 0 : (el - 1600) * o.speed, K), pts = {};
    if (o.warp) o.warp(j, el);
    for (const k of C.JOINTS) { const q = j[k]; let x = o.w / 2 + (q.x - (o.dx || 0)) * o.T, y = o.h * 0.86 + q.y * o.T; if (o.mirror) x = o.w - x; pts[k] = { x: x + rnd() * o.noise * o.T * 2, y: y + rnd() * o.noise * o.T * 2, v: 0.95 }; }
    const r = s.push({ t: t + el, w: o.w, h: o.h, pts }); if (r.say) says.push(r.say); r.bad.forEach((b) => seen.add(b));
  }
  return { r: s.report(), says, bad: seen };
}
const DX = { pushup: 1.3, plank: 1.3, situp: 0, bridge: 1 };
const edit = (id, i, ch) => F.MOVES[id].keys.map((k, j) => (i === "all" || j === i ? [k[0], k[1], Object.assign({}, k[2], ch)] : k));
const per = { highknee: 2 };
for (const id of Object.keys(C.EXERCISES)) {
  const hold = C.EXERCISES[id].kind === "hold";
  for (const v of [{ fps: 30 }, { fps: 12 }, { fps: 30, mirror: true }, { fps: 20, T: 95 }]) {
    const { r, says } = run(id, Object.assign({ dx: DX[id] || 0 }, v)), tag = `${id} ${JSON.stringify(v)} ${JSON.stringify(r)} ${says.join("|")}`;
    if (hold) { assert.ok(r.hold >= 12 && r.score === 100 && !r.faults.length, tag); continue; }
    const want = 4 * (per[id] || 1);
    assert.ok(Math.abs(r.reps - want) <= (per[id] ? 1 : 0) + (v.fps === 12 && C.EXERCISES[id].fast ? 1 : 0), tag); assert.strictEqual(r.good, r.reps, tag); assert.deepStrictEqual(ids(r), [], tag);
  }
}
ok("10 个动作的标准做法：30 / 20 / 12 帧、左右镜像、站得远一点，个数都对、一句都不误报");

const { two, mir } = F;
const BAD = [
  ["squat", "shallow", { keys: edit("squat", 1, two({ to: 160, th: 52, sh: -22 })) }],
  ["squat", "lean", { keys: edit("squat", 1, two({ to: 118 })) }],
  ["squat", "heel", { warp: (j) => { const bent = Math.abs(j.hip.y) < 1.2; if (bent) { j.heL.y -= 0.22; j.heR.y -= 0.22; } } }],
  ["pushup", "shallow", { keys: edit("pushup", 1, two({ ua: -50, fa: 16 })) }],
  ["pushup", "sag", { keys: edit("pushup", "all", two({ th: -98, sh: -72 })).map((k, i) => [k[0], k[1], Object.assign({}, k[2], { to: i ? 122 : 128 })]) }],
  ["pushup", "pike", { keys: edit("pushup", "all", two({ to: 70, th: -45, sh: -45 })) }],
  ["plank", "sag", { keys: edit("plank", "all", two({ to: 112, th: -97, sh: -88 })) }],
  ["situp", "shallow", { keys: edit("situp", 1, two({ to: -128 })) }],
  ["situp", "legs", { keys: edit("situp", "all", two({ th: 94, sh: 86 })) }],
  ["lunge", "shallow", { keys: edit("lunge", 1, { thL: 62, shL: 10, thR: -14, shR: -68 }) }],
  ["lunge", "lean", { keys: edit("lunge", 1, { to: 150 }) }],
  ["jack", "shallow", { keys: edit("jack", 1, mir({ ua: 118, fa: 122 })) }],
  ["jack", "feet", { keys: edit("jack", 1, mir({ th: 4, sh: 4 })) }],
  ["highknee", "shallow", { keys: F.MOVES.highknee.keys.map((k) => [k[0], k[1], Object.assign({}, k[2], { thL: Math.min(58, k[2].thL), thR: Math.min(58, k[2].thR) })]) }],
  ["bridge", "shallow", { keys: edit("bridge", 1, two({ to: -74, th: 122, sh: 9 })) }],
  ["bridge", "arch", { keys: edit("bridge", 1, two({ to: -48, th: 100, sh: 0 })) }],
  ["wallsit", "high", { keys: edit("wallsit", "all", two({ th: 55 })) }],
  ["wallsit", "back", { keys: edit("wallsit", "all", two({ to: 156 })) }],
  ["raise", "shallow", { keys: edit("raise", 1, mir({ ua: 62, fa: 66 })) }],
  ["raise", "over", { keys: edit("raise", 1, mir({ ua: 125, fa: 130 })) }],
  ["raise", "uneven", { keys: edit("raise", 1, { uaL: 92, faL: 92, uaR: -62, faR: -62 }) }],
  ["raise", "bend", { keys: edit("raise", 1, mir({ ua: 85, fa: 10 })) }],
];
for (const [id, want, o] of BAD) for (const fps of [30, 14]) {
  const { r, says, bad } = run(id, Object.assign({ dx: DX[id] || 0, fps }, o)), tag = `${id} 应该抓到 ${want}（${fps} 帧）：${JSON.stringify(ids(r))} 个数 ${r.reps} 标准 ${r.good} 说了 ${says.join("|")}`;
  assert.ok(ids(r).includes(want), tag); const X = C.EXERCISES[id], hint = want === "shallow" ? X.shallow.say : X.checks.find((c) => c.id === want).say; assert.ok(says.some((s) => s.includes(hint)), tag);
  if (r.kind === "rep") assert.ok(r.reps >= 3 && r.good < r.reps || C.EXERCISES[id].checks.some((c) => c.id === want && c.sev < 2), tag); else assert.ok(r.score < 30, tag + JSON.stringify(r));
  if (want !== "fast") assert.ok(bad.size, tag);
}
ok(`${BAD.length} 种常见毛病（30 帧和 14 帧）：都抓到、都说出来、标出部位、不算标准`);

// 说话不啰嗦：一直做错，同一句话不连着念
{
  const { says } = run("pushup", { dx: 1.3, cycles: 8, keys: edit("pushup", 1, two({ ua: -50, fa: 16 })) });
  const w = says.filter((s) => /九十度/.test(s)).length; assert.ok(w >= 2 && w <= 5, says.join("|")); ok("同一个毛病隔几秒才再提醒，不会每一个都念");
}
// 只动一点点不算；目标到了就收尾
{
  const a = run("squat", { keys: edit("squat", 1, two({ to: 172, th: 28, sh: -14 })) }); assert.strictEqual(a.r.reps, 0, JSON.stringify(a.r)); assert.ok(a.says.some((s) => /不算/.test(s)), a.says.join("|"));
  const b = run("squat", { target: 3 }); assert.strictEqual(b.r.reps, 3); assert.ok(/完成/.test(b.says[b.says.length - 1])); ok("幅度太小不计数；到目标个数就停");
}
// 站位：侧对 / 正对、拍不全、没人、中途走开再回来
{
  const a = run("raise", { warp: (j) => { for (const k in j) j[k].x *= 0.2; } }); assert.strictEqual(a.r.reps, 0); assert.ok(a.says.some((s) => /正面对着/.test(s)), a.says.join("|"));
  const b = run("squat", { T: 420 }); assert.strictEqual(b.r.reps, 0); assert.ok(b.says.some((s) => /往后退/.test(s)), b.says.join("|"));
  const s = C.create("squat"), says = []; for (let i = 0; i < 60; i++) { const r = s.push({ t: i * 50, w: 960, h: 720, pts: null }); if (r.say) says.push(r.say); } assert.ok(/没看到人/.test(says[0]) && says.length === 1);
  const c = C.create("squat"); let st = ""; const feed = (t, off) => { const j = F.joints("squat", 0), pts = {}; for (const k of C.JOINTS) pts[k] = { x: 480 + j[k].x * 150 + off, y: 620 + j[k].y * 150, v: off ? 0.1 : 0.9 }; return c.push({ t, w: 960, h: 720, pts }).state; };
  for (let t = 0; t < 1500; t += 50) st = feed(t, 0); assert.strictEqual(st, "active"); for (let t = 1500; t < 3500; t += 50) st = feed(t, 900); assert.strictEqual(st, "paused"); for (let t = 3500; t < 5000; t += 50) st = feed(t, 0); assert.strictEqual(st, "active");
  ok("没拍全、朝向不对、没有人：先教怎么站；走开会暂停，回来接着练");
}
// 微信小程序：23 个点、0～1 坐标、负数当没看到
{
  const pts = Array.from({ length: 23 }, (_, i) => ({ x: i / 100, y: i / 50 })); pts[19] = { x: -1, y: -1 };
  const p = C.fromVK({ points: pts, confidence: pts.map(() => 0.8), score: 0.9 }, 100, 50); assert.ok(p.shL.x === 5 && p.anR.y === 16 && p.heL.x === 21 && p.toL.v === 0 && p.hipL.v === 0.8); assert.strictEqual(C.fromVK(null, 1, 1), null);
  ok("微信 VisionKit 的关键点换算");
}
// 对话里说一句就进来；问问题的不拦
{
  const listeners = {}, g = { document: { querySelector: () => ({}) , body: { classList: { toggle() {} } } }, window: { addEventListener: (k, f) => (listeners[k] = f) } };
  new Function("window", "document", require("fs").readFileSync(path.join(__dirname, "..", "app", "renderer", "sport-page.js"), "utf8"))(g.window, g.document);
  const P = g.window.LaoSportParse, q = (s) => (P(s) || {}).q;
  assert.strictEqual(q("陪我做深蹲"), "?ex=squat"); assert.strictEqual(q("我要做20个俯卧撑"), "?ex=pushup&target=20"); assert.strictEqual(q("带我练平板支撑 60 秒！"), "?ex=plank&target=60"); assert.strictEqual(q("打开体育教练"), "");
  for (const s of ["深蹲怎么做", "深蹲有什么好处", "帮我做一个深蹲的PPT", "我要写俯卧撑教案", "讲一下仰卧起坐", "我想知道深蹲练哪里"]) assert.strictEqual(P(s), null, s);
  ok("「陪我做深蹲」直接进教练页；问深蹲怎么做、做 PPT 还是正常对话");
}
// Electron 里 file:// 的内嵌页：写 allow="camera" 拿不到摄像头（NotAllowedError），要写 camera *
{
  const h = require("fs").readFileSync(path.join(__dirname, "..", "app", "renderer", "index.html"), "utf8");
  for (const id of ["sportFrame", "recFrame"]) assert.ok(new RegExp(`<iframe id="${id}"[^>]*allow="camera \\*`).test(h), id);
  ok("内嵌页的摄像头授权写法");
}
console.log(`体育教练：${n} 组全部通过`);
