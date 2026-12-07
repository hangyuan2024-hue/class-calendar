// 让鼠标键盘像人在动(core/humanize.js):轨迹、停顿、抖动、逐字打字;整个关掉退回瞬移点按
const assert = require("assert");
const H = require("../core/humanize");
const ok = (m) => console.log("✓ " + m);

// 可控随机:给一串固定值轮着用(测出"有抖、有停、有弧度",又可复现)
const seq = (arr) => { let i = 0; return () => arr[i++ % arr.length]; };
const moves = (ev) => ev.filter((e) => e.t === "move");
const sleeps = (ev) => ev.filter((e) => e.t === "sleep");

(async () => {
  // ---------- 轨迹 ----------
  const hm = H.create({ rng: seq([0.1, 0.9, 0.3, 0.7, 0.5, 0.2, 0.8, 0.4]), start: { x: 0.1, y: 0.1 } });
  const ev = hm.moveTo(0.8, 0.6);
  const mv = moves(ev);
  assert.ok(mv.length >= 8, "一步步走过去,不是瞬移:" + mv.length);
  const last = mv[mv.length - 1];
  assert.ok(Math.abs(last.x - 0.8) < 1e-9 && Math.abs(last.y - 0.6) < 1e-9, "最后正好落在目标上");
  assert.ok(mv.every((m) => m.x >= 0 && m.x <= 1 && m.y >= 0 && m.y <= 1), "不出屏幕");
  // 走的是弧线,不是直线:中间某一步明显偏离起点→终点的直线
  const off = mv.slice(0, -1).map((m) => { const t = (m.x - 0.1) / 0.7; const ly = 0.1 + t * 0.5; return Math.abs(m.y - ly); });
  assert.ok(Math.max(...off) > 0.003, "走的是弧线");
  assert.ok(sleeps(ev).length >= 5 && sleeps(ev).every((s) => s.ms >= 0 && s.ms <= 600), "步与步之间有停顿");
  assert.deepEqual(hm.current(), { x: 0.8, y: 0.6 }, "记着光标现在在哪");
  // 下一次从这里接着走
  const ev2 = hm.moveTo(0.2, 0.2);
  assert.ok(Math.abs(moves(ev2)[0].x - 0.8) < 0.2, "从上次的落点出发");
  ok("移动:一步步走、落点准、不出屏、走弧线、步间有停顿、记得光标位置");

  // ---------- 点击 ----------
  const hc = H.create({ rng: seq([0.5, 0.3, 0.6, 0.4, 0.5, 0.7, 0.2]), start: { x: 0.5, y: 0.5 } });
  const c = hc.click(0.6, 0.6, { b: 0 });
  const seqT = c.map((e) => e.t);
  const di = seqT.indexOf("down"), ui = seqT.indexOf("up");
  assert.ok(di > 0 && ui > di, "先移动到位,再按下,再松开");
  assert.ok(seqT.slice(0, di).includes("move"), "按下之前有移动");
  assert.ok(seqT[di - 1] === "sleep" || seqT[di + 1] === "sleep", "到了先停一下再按、按住一会儿再松");
  const dbl = hc.click(0.3, 0.3, { double: true });
  assert.equal(dbl.filter((e) => e.t === "down").length, 2, "双击两下");
  const gap = dbl.filter((e) => e.t === "sleep");
  assert.ok(gap.length >= 3, "两下之间也有间隔");
  ok("点击:移动到位→停→按下→按住→松开;双击两下之间有间隔");

  // ---------- 打字 ----------
  const ht = H.create({ rng: seq([0.5, 0.02, 0.9, 0.5, 0.5, 0.5]) });
  const ty = ht.type("晴天 jay");
  const chars = ty.filter((e) => e.t === "text");
  assert.equal(chars.map((e) => e.s).join(""), "晴天 jay", "一个字一个字出,拼回来还是原文");
  assert.ok(chars.length === 6, "逐字");
  assert.ok(sleeps(ty).length >= 4 && sleeps(ty).some((s) => s.ms > 150), "字间有快有慢,偶尔多停一下");
  { const ev = ht.type("x".repeat(200)), tx = ev.filter((e) => e.t === "text"); assert.ok(tx.length === 25 && tx.every((e) => e.s.length === 8) && tx.map((e) => e.s).join("") === "x".repeat(200), "太长的不逐字(免得太慢)，也不一下子整段送(会丢字)：8 个一批"); }
  ok("打字:逐字出、间隔有快有慢、偶尔停顿;超长整段送");

  // ---------- 快捷键、滚动 ----------
  const hk = H.create({ rng: seq([0.5]) });
  const k = hk.keys([17, 65]);
  assert.deepEqual(k.filter((e) => e.t === "key").map((e) => [e.vk, e.down]), [[17, true], [65, true], [65, false], [17, false]], "先依次按下,再倒序松开");
  assert.ok(sleeps(k).length >= 1, "按键之间有停顿");
  const sc = hk.scroll(0.5, 0.5, -360, {});
  const wheels = sc.filter((e) => e.t === "wheel");
  assert.ok(wheels.length >= 2, "滚动分几段,不是一下到位");
  assert.ok(Math.abs(wheels.reduce((n, w) => n + w.d, 0) + 360) < 120, "总量差不多");
  ok("快捷键:依次按下倒序松开、键间有停;滚动分几段");

  // ---------- 不拟人:没有抖动和绕弯,但照样「走过去、停一下、再按」 ----------
  const off2 = H.create({ humanize: false, start: { x: 0, y: 0 } });
  const c2 = off2.click(0.5, 0.5), mv2 = c2.filter((e) => e.t === "move"), i2 = c2.findIndex((e) => e.t === "down");
  assert.ok(mv2.length >= 4 && mv2.every((m) => Math.abs(m.x - m.y) < 1e-9), "不拟人也走过去:直线上的几步,不一下跳到");
  assert.deepEqual(mv2[mv2.length - 1], { t: "move", x: 0.5, y: 0.5 });
  assert.ok(c2[i2 - 1].t === "sleep" && c2[i2 - 1].ms >= 90 && c2[i2 + 2].t === "up", "到了停一下再按,按住一下再松");
  assert.deepEqual(off2.click(0.5, 0.5), H.create({ humanize: false, start: { x: 0.5, y: 0.5 } }).click(0.5, 0.5), "不拟人:每次一样(不随机)");
  assert.deepEqual(off2.type("abc"), [{ t: "text", s: "abc" }]);
  assert.deepEqual(off2.keys([13]), [{ t: "key", vk: 13, down: true }, { t: "key", vk: 13, down: false }]);
  assert.ok(off2.scroll(0.2, 0.2, -240).filter((e) => e.t === "wheel").length === 1, "不拟人:走过去以后一下滚到位");
  ok("humanize:false 不抖不绕、每次一样,但照样走过去、停一下再按(光标一下跳到目标,人眼跟不上,软件也收不到中途的移动)");

  console.log("像人操作:全部通过");
})().catch((e) => { console.error(e); process.exit(1); });
