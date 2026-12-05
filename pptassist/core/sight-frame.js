// 慧眼 · 画面差分：屏幕切成小方块（默认 32×32 像素），每块算一个指纹；两张截图只比指纹，就知道哪几块变了
//   · 变了的方块连成几块「脏区域」：只对这几块重新认字、重新框按钮（世界模型 sight-world.js），没变的地方不重算
//   · 画面沉降检测：点完、打完字以后，一直截小指纹，连着一小段时间不怎么变了才算「画面好了」——
//     代替以前的固定等待（650 毫秒、400 毫秒…）：快的软件不白等，慢的软件不会还没出来就去看
//   · 光标闪烁、时钟跳秒这种一两块来回变的不算没稳（容忍几块）
//   指纹在 Windows 上由操作电脑的小程序（grid/app/pcwin.js 的 LgEye）在截屏时一起算好；没有它时这里用 JS 算（同一套算法）
"use strict";

// img: { w, h, data } BGRA。tile 方块边长，stride 隔几个像素取一个（2 = 四分之一的像素，够灵敏又快）
function tileHashes(img, tile = 32, stride = 2) {
  const W = img.w, H = img.h, d = img.data, cols = Math.ceil(W / tile), rows = Math.ceil(H / tile);
  const h = new Uint32Array(cols * rows);
  for (let ty = 0; ty < rows; ty++) {
    const y0 = ty * tile, y1 = Math.min(H, y0 + tile);
    for (let tx = 0; tx < cols; tx++) {
      const x0 = tx * tile, x1 = Math.min(W, x0 + tile);
      let v = 2166136261 >>> 0;
      for (let y = y0; y < y1; y += stride) {
        const row = y * W * 4;
        for (let x = x0; x < x1; x += stride) {
          const i = row + x * 4;
          const g = (d[i] * 29 + d[i + 1] * 150 + d[i + 2] * 77) >> 9;   // 灰度再粗一点（7 位）：压缩噪点不算变化
          v = Math.imul(v ^ g, 16777619) >>> 0;
        }
      }
      h[ty * cols + tx] = v;
    }
  }
  return { w: W, h: H, tile, cols, rows, hash: h };
}
// Windows 小程序传回来的指纹（base64 的 uint32 小端数组）→ 同样的结构
function fromWire(r) {
  if (!r || !r.hb) return null;
  const b = Buffer.from(r.hb, "base64");
  const hash = new Uint32Array(Math.floor(b.length / 4));
  for (let i = 0; i < hash.length; i++) hash[i] = b.readUInt32LE(i * 4);
  return { w: +r.w, h: +r.h, tile: +r.tile, cols: +r.cols, rows: +r.rows, hash };
}
// 哪几块变了（尺寸不一样 = 全变了）。mask：不算的区域（比如屏幕上方「捞小智正在操作电脑」那条），像素矩形数组
function diff(a, b, mask) {
  if (!a || !b || a.cols !== b.cols || a.rows !== b.rows || a.tile !== b.tile) return null;
  const out = [];
  for (let i = 0; i < a.hash.length; i++) if (a.hash[i] !== b.hash[i]) {
    if (mask && mask.length) {
      const tx = i % a.cols, ty = (i / a.cols) | 0, x = tx * a.tile, y = ty * a.tile;
      if (mask.some((m) => x >= m.x - a.tile && y >= m.y - a.tile && x + a.tile <= m.x + m.w + a.tile && y + a.tile <= m.y + m.h + a.tile)) continue;
    }
    out.push(i);
  }
  return out;
}
// 变了的方块 → 几块矩形（像素）：相邻（含斜对角）的连成一片，往外多留 pad 块，挨得近的再合并
function rects(dirty, F, pad = 1) {
  if (!dirty || !dirty.length) return [];
  const { cols, rows, tile } = F, on = new Uint8Array(cols * rows), seen = new Uint8Array(cols * rows);
  for (const i of dirty) on[i] = 1;
  const boxes = [];
  for (const s of dirty) {
    if (seen[s]) continue;
    let x0 = s % cols, x1 = x0, y0 = (s / cols) | 0, y1 = y0;
    const st = [s]; seen[s] = 1;
    while (st.length) {
      const p = st.pop(), px = p % cols, py = (p / cols) | 0;
      if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = px + dx, ny = py + dy; if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const q = ny * cols + nx; if (on[q] && !seen[q]) { seen[q] = 1; st.push(q); }
      }
    }
    boxes.push({ x0: Math.max(0, x0 - pad), y0: Math.max(0, y0 - pad), x1: Math.min(cols - 1, x1 + pad), y1: Math.min(rows - 1, y1 + pad) });
  }
  // 合并：重叠或只隔一块的并成一块（OCR 一次认一大块比认很多小块快）
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < boxes.length && !merged; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (a.x0 <= b.x1 + 1 && b.x0 <= a.x1 + 1 && a.y0 <= b.y1 + 1 && b.y0 <= a.y1 + 1) {
        boxes[i] = { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
        boxes.splice(j, 1); merged = true; break;
      }
    }
  }
  return boxes.map((b) => ({ x: b.x0 * tile, y: b.y0 * tile, w: Math.min(F.w, (b.x1 + 1) * tile) - b.x0 * tile, h: Math.min(F.h, (b.y1 + 1) * tile) - b.y0 * tile }));
}
const frac = (dirty, F) => (dirty == null ? 1 : dirty.length / Math.max(1, F.cols * F.rows));

// 画面沉降：一直取指纹，直到连续 quiet 毫秒内变化不超过 tol 块（光标闪烁、时钟跳秒）或者到 max 毫秒
//   getHashes：async () => 指纹（Windows 上一次约几十毫秒）
//   from：动手之前的指纹。给了它就知道「到底变没变」：软件反应慢，点完头一两百毫秒画面还没动——
//     这时不能当成「稳了」，要等它变过、再稳下来；一直没变就等到 grace 毫秒为止（多半真的没反应）
//   anim：已经知道一直在动的方块（滚动的歌词、走动的进度条、轮播图、动图广告）：不等它们停——
//     以前遇到这种界面每次都要截满 max 毫秒的屏（低配电脑上显卡吃不消）。等的过程中也会自己发现新的：
//     连着变了三次以上、变的次数占一大半、又不在点的地方附近的方块，就当动画
//   返回 { stable, changed, ms, polls, moved, last, delta, anim }（moved：期间一共变过多少块；anim：这次认定的动画方块，下次接着用）
async function settle(getHashes, o = {}) {
  const sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const now = o.now || (() => Date.now());
  const interval = o.interval || 70, quiet = o.quiet || 220, max = o.max || 3000, tol = o.tol == null ? 2 : o.tol, grace = o.grace || 450;
  const t0 = now();
  let prev = o.from || (await getHashes()), calmSince = now(), polls = 0, moved = 0, changed = false;
  const anim = new Set(o.anim || []), hits = new Map(), seen = [], seenT = [];
  const G = o.from || prev;
  const isNear = (i) => {
    if (!o.near || !G || !G.cols) return false;
    const r = o.near.r || 160, x = (i % G.cols + 0.5) * G.tile, y = (((i / G.cols) | 0) + 0.5) * G.tile;
    return (x - o.near.x) ** 2 + (y - o.near.y) ** 2 <= r * r;
  };
  if (o.near) for (const i of [...anim]) if (isNear(i)) anim.delete(i);   // 点的地方附近的变化永远要等
  const real = (d) => (d ? d.filter((i) => !anim.has(i)) : d);
  // 最后再和「动手之前」整体比一次：小东西变了（勾上一个勾、▶ 变成 ⏸，只占一两块）也算变了——
  //   连续两次之间只变一两块会当成光标闪烁不计，但它要是落在点的地方附近（near），或者和动手前比变了好几块，就是真变了
  const done = (stable) => {
    let ch = seen.some((d) => { const r = real(d); return r == null || r.length > tol; }), delta = null;
    if (o.from) {
      const dd = real(diff(o.from, prev, o.mask));
      delta = dd ? dd.length : -1;
      if (dd == null || dd.length > tol) ch = true;
      else if (dd.length && o.near && dd.some(isNear)) ch = true;
    }
    return { stable, changed: ch, ms: now() - t0, polls, moved, last: prev, delta, anim: [...anim] };
  };
  while (now() - t0 < max) {
    await sleep(interval);
    const cur = await getHashes(); polls++;
    const d0 = diff(prev, cur, o.mask), tNow = now();
    prev = cur; seen.push(d0); seenT.push(tNow);
    let grew = false;
    if (d0) {
      for (const i of d0) hits.set(i, (hits.get(i) || 0) + 1);
      if (polls >= 3) for (const [i, n] of hits) if (n >= 3 && n >= polls * 0.6 && !isNear(i) && !anim.has(i)) { anim.add(i); grew = true; }
    }
    if (grew) {   // 刚认出动画：前面几次「变了」要是全是它，就不算变过
      changed = false; calmSince = t0;
      seen.forEach((x, k) => { const r = real(x); if (r == null || r.length > tol) { changed = true; calmSince = seenT[k]; } });
    }
    const d = real(d0);
    if (d == null || d.length > tol) { calmSince = tNow; changed = true; moved += d ? d.length : 1; }
    const calm = now() - calmSince >= quiet;
    if (calm && (changed || !o.from || now() - t0 >= grace)) return done(true);
  }
  return done(false);
}

module.exports = { tileHashes, fromWire, diff, rects, frac, settle };
