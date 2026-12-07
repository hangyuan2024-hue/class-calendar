// 视网膜（core/sight-stream.js）：屏幕当视频流看——帧是推过来的，手里一直是「现在」的指纹；像素只同步变过的行；等画面稳每帧判断一次
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const STREAM = require("../core/sight-stream");
const FRAME = require("../core/sight-frame");
const SIGHT = require("../core/sight");
const FD = require("./fake-desktop");

const ok = (m) => console.log("✓ " + m);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "stream-"));

// 一个可以手动推帧的驱动：4×2 个方块（128×64），像素按方块涂色
function mkDrv(opt = {}) {
  const T = 32, W = 128, H = 64, cols = 4, rows = 2;
  const img = { w: W, h: H, data: Buffer.alloc(W * H * 4, 0) };
  let seq = 0, F = FRAME.tileHashes(img, T, 2), dirty = new Uint8Array(H).fill(1);
  const cbs = new Set(), calls = { start: 0, stop: 0, pixels: 0, rows: 0, hot: 0 };
  const paint = (i, v) => { const x0 = (i % cols) * T, y0 = ((i / cols) | 0) * T; for (let y = y0; y < y0 + T; y++) { for (let x = x0; x < x0 + T; x++) img.data.fill(v, (y * W + x) * 4, (y * W + x) * 4 + 3); dirty[y] = 1; } };
  const emit = (ev) => { for (const cb of cbs) cb(ev); };
  const state = () => ({ k: "r", seq, w: W, h: H, tile: T, cols, rows, hash: F.hash.slice(), src: "dup" });
  const d = {
    img, calls,
    // 涂几块、推一帧（moves 可带挪动块）；hold：先不推（模拟帧还在路上）
    change(tiles, v, extra = {}) {
      for (const i of tiles) paint(i, v);
      const NF = FRAME.tileHashes(img, T, 2), ch = FRAME.diff(F, NF); F = NF; seq++;
      const ev = { k: "f", seq, tiles: Uint32Array.from(ch), hashes: Uint32Array.from(ch, (i) => NF.hash[i]), moves: extra.moves || [], cur: null };
      if (!extra.hold) emit(ev);
      return ev;
    },
    emit,
    stream: {
      start: async () => { calls.start++; if (opt.failStart) throw new Error("没编出来"); dirty.fill(1); if (opt.early) opt.early(d); return state(); },
      stop: async () => { calls.stop++; return true; },
      on: (cb) => { cbs.add(cb); return () => cbs.delete(cb); },
      hot: () => { calls.hot++; },
      pixels: async (a = {}) => {
        calls.pixels++; const bands = [];
        for (let y = 0; y < H; ) { if (!(a.full || dirty[y])) { y++; continue; } const y0 = y; while (y < H && (a.full || dirty[y])) y++; bands.push({ y0, y1: y, data: Buffer.from(img.data.subarray(y0 * W * 4, y * W * 4)) }); calls.rows += y - y0; }
        dirty.fill(0);
        return { seq, w: W, h: H, bands };
      },
    },
    grab: async () => ({ w: W, h: H, data: Buffer.from(img.data) }),
  };
  return d;
}

(async () => {
  // ---------- 1. 起点和推过来的帧对得上 ----------
  {
    // 打开的回答到之前，驱动已经推了：一张「从头来」（早于起点，已经算在起点里了）、一帧比起点新的
    const d = mkDrv({ early: (dd) => { dd.emit({ k: "r", seq: 0, w: 128, h: 64, tile: 32, cols: 4, rows: 2, hash: new Uint32Array(8), src: "dup" }); } });
    const R = STREAM.create({ driver: d, idleMs: 0 });
    const p = R.ensure();
    const late = d.change([5], 90, { hold: true });   // 帧在路上
    d.emit(late);
    await p;
    const F = await R.hashes();
    const truth = FRAME.tileHashes(d.img, 32, 2);
    assert.equal(FRAME.diff(truth, F).length, 0, "起点之前那张旧的不覆盖起点；起点之后的那一帧补上了");
    assert.equal(R.seq(), late.seq);
    // 画面变了：不用截，手里的指纹就是新的
    d.change([2], 200);
    assert.deepEqual(FRAME.diff(truth, R.snap()), [2], "推过来的帧直接改手里的指纹");
    assert.equal(d.calls.pixels, 0, "要看变没变：一行像素都不用拿");
    ok("起点和帧对得上：打开的回答之前先到的帧按帧号补上，比起点旧的不算；之后每一帧直接改手里的指纹，看变没变不用截屏");
  }

  // ---------- 2. 像素：只同步变过的行，交出去的图不再变，指纹和像素是同一帧 ----------
  {
    const d = mkDrv(), R = STREAM.create({ driver: d, idleMs: 0 });
    const f1 = await R.frame();
    assert.ok(f1.img.w === 128 && d.calls.rows === 64, "第一次整张");
    d.change([1], 120);
    const f2 = await R.frame();
    assert.ok(d.calls.rows === 64 + 32 && f2.img !== f1.img, "变了一块：只拿那 32 行，另起一张图");
    assert.equal(f1.img.data[(5 * 128 + 40) * 4], 0, "上一张图没被改（拿着上一张比的地方——滚了多少、移上去变没变——才比得出来）");
    assert.equal(f2.img.data[(5 * 128 + 40) * 4], 120);
    const f3 = await R.frame(); assert.ok(f3.img === f2.img && d.calls.rows === 96, "没变：同一张，一行不拿");
    // 拿完像素之后又变了一块（快照之后才到的帧）：那一块的指纹先记成「不知道」——下一眼一定重看，不会把旧像素当成新指纹认
    d.change([6], 77, { hold: true });
    const R2 = STREAM.create({ driver: d, idleMs: 0 }); await R2.frame();
    const ev = d.change([3], 55, { hold: true });
    const px = await d.stream.pixels({});   // 驱动先拍了快照（第 3 块还没画进去之前的帧号）
    d.emit(ev);                              // 帧后到
    const snapAt = R2.snap(px.seq - 1);
    assert.notEqual(snapAt.hash[3], R2.snap().hash[3], "像素那一帧以后才变的方块：指纹记成不知道");
    assert.equal(snapAt.hash[0], R2.snap().hash[0], "别的照旧");
    ok("像素只同步变过的行（变一块只拿 32 行，没变一行不拿）；交出去的图不再变，有变才另起一张；像素之后才变的方块指纹记成「不知道」，下一眼重看");
  }

  // ---------- 3. 等画面稳：每来一帧判断一次 ----------
  {
    const d = mkDrv(), R = STREAM.create({ driver: d, idleMs: 0 });
    await R.ensure();
    // 点了以后 60 毫秒开始变、变了三帧，之后不动：变完 quiet（220）就稳，不用等到轮询的整数倍
    const from = R.snap();
    setTimeout(() => d.change([1, 2, 5], 60), 60); setTimeout(() => d.change([1, 2, 5], 120), 90); setTimeout(() => d.change([1, 2, 5], 180), 120);
    const t0 = Date.now(), r = await R.settle({ from, max: 2000 });
    const ms = Date.now() - t0;
    assert.ok(r.stable && r.changed && r.frames === 3, JSON.stringify(r));
    assert.ok(ms >= 330 && ms < 420, "最后一帧（120）+ 安静 220 ≈ 340 毫秒就稳：" + ms);
    assert.ok(d.calls.hot >= 1, "等的时候叫驱动看得勤一点（普通截屏顶上时有用）");
    // 一直没变：等到 grace（450）为止，说没变
    const t1 = Date.now(), r2 = await R.settle({ from: R.snap(), max: 2000 });
    assert.ok(r2.stable && !r2.changed && Date.now() - t1 >= 440 && Date.now() - t1 < 520 && r2.frames === 0, "没变：等满 grace 说没变：" + JSON.stringify({ ...r2, last: 0 }));
    // 一直在动的方块（歌词、轮播）：认出来不等它；点的地方的变化照样等
    let k = 0; const anim = setInterval(() => d.change([7], 10 + (k++ % 200)), 30);
    const t2 = Date.now(), r3 = await R.settle({ max: 2000 });
    clearInterval(anim);
    assert.ok(r3.stable && r3.anim.includes(7) && Date.now() - t2 < 900, "动画认出来就不等它：" + JSON.stringify({ anim: r3.anim, ms: Date.now() - t2 }));
    // 光标一闪一闪（一两块）不算没稳
    k = 0; const blink = setInterval(() => d.change([0], k++ % 2 ? 0 : 250), 100);
    const t3 = Date.now(), r4 = await R.settle({ max: 2000, tol: 2 });
    clearInterval(blink);
    assert.ok(r4.stable && Date.now() - t3 < 600, "一块在闪：不算没稳：" + (Date.now() - t3));
    ok(`等画面稳：每来一帧判断一次——变完 ${ms} 毫秒就稳（最后一帧 + 安静 220）；一直没变等满 grace；动画认出来不等；光标闪烁不算`);
  }

  // ---------- 4. 没人用就关，再用自己打开；驱动的流开不了退回截图 ----------
  {
    const d = mkDrv(), R = STREAM.create({ driver: d, idleMs: 120 });
    await R.hashes(); assert.ok(R.live() && d.calls.start === 1);
    await wait(300); assert.ok(!R.live() && d.calls.stop === 1, "没人用：关掉（不在后台白看）");
    await R.hashes(); assert.ok(R.live() && d.calls.start === 2, "再用：自己打开");
    R.keep(true); await wait(300); assert.ok(R.live(), "有人拿着（正在动手）：不关"); R.keep(false); await R.stop();
    // 驱动有流但开不了（小程序没编出来）：退回隔一会儿截一张，推出来的一样
    const d2 = mkDrv({ failStart: true }), R2 = STREAM.create({ driver: d2, idleMs: 0 });
    const F0 = await R2.hashes();
    assert.ok(R2.kind() === "poll" && F0.cols === 4, "退回截图");
    R2.hot(2000); d2.change([4], 33);
    const ev = await R2.next(500);
    assert.ok(ev && ev.tiles.includes(4), "截图那条也是推帧：" + JSON.stringify(ev));
    await R2.stop();
    ok("没人用 20 秒（这里 0.12 秒）就关、再用自己打开，正在动手时不关；驱动的流开不了就退回隔一会儿截一张，推出来的帧一样");
  }

  // ---------- 5. 整个慧眼跑在流上：没变不花力气，变了只同步变过的行；整块挪动世界跟着挪 ----------
  {
    const d = FD.create(), s = SIGHT.create({ driver: d.drv, dir: tmpDir() });
    await s.perceive();
    const id = s.world.list().find((e) => e.label === "我的音乐").id, b0 = { ...s.world.get(id).box };
    const p0 = d.st.paints, r0 = d.st.pixelRows;
    for (let i = 0; i < 5; i++) await s.perceive();
    await s.settle({ max: 600 });
    assert.ok(d.st.paints === p0 && d.st.pixelRows === r0, `画面没变：看 5 眼 + 等一次稳，一次都不画、一行像素都不拿（画了 ${d.st.paints - p0}、拿了 ${d.st.pixelRows - r0} 行）`);
    d.st.focused = true; d.st.search = "晴天"; await wait(40);
    await s.perceive();
    const rows = d.st.pixelRows - r0;
    assert.ok(rows > 0 && rows <= 96, "打了几个字：只同步那几行（" + rows + " 行，整屏 1080）");
    // 拖窗口：驱动报整块挪了 → 世界里的东西跟着挪，编号不变
    d.moveWin(-60, 40); await wait(40);
    await s.perceive();
    const e1 = s.world.get(id);
    assert.ok(e1 && Math.abs(e1.box.x - (b0.x - 60)) <= 3 && Math.abs(e1.box.y - (b0.y + 40)) <= 3, "窗口挪了：「我的音乐」还是 " + id + " 号，跟着挪了：" + JSON.stringify(e1 && e1.box));
    s.close();
    ok(`整个慧眼跑在流上：没变看几眼都不画不拿；打几个字只同步 ${rows} 行；拖窗口时世界里的东西跟着挪、编号不变`);
  }

  console.log("视网膜：全部通过");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
