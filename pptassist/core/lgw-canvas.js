// 世界引擎 lg-world 1.3.0（scripts/vendor-lg.js 拷来的，别在这里改：改源仓库再拷一次）
"use strict";
// 引擎自己的一张画面：每帧只把变了的地方抄进来（RGBA，不透明）。
// 调用方给了变化区（屏幕复制接口本来就给）就直接用；没给就按 16×16 的块逐块比，变了的块才抄。
const { mergeRects, clip } = require("./lgw-util");

const TILE = 16;
const LE = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

class Canvas {
  constructor(w, h) {
    this.w = w; this.h = h;
    this.px = new Uint8ClampedArray(w * h * 4);
    this.u32 = new Uint32Array(this.px.buffer);
    this.fresh = true;
  }

  // 抄一帧进来，回真正变了的矩形（已经并好）
  // mask：不看的地方（调用方自己画在屏幕上的东西：轨迹、红圈、小窗）。盖着的块不比、不抄——这张画面里留着盖上之前的样子，
  //   拿开以后那几块和真画面不一样，自然当成变了重看
  ingest(f) {
    const { w, h } = this, src = view(f.data), stride = f.stride || w * 4, bgra = (f.format || "bgra") === "bgra";
    if (src.length < stride * (h - 1) + w * 4) throw new Error("帧的数据不够 " + w + "×" + h);
    this.mask = Array.isArray(f.mask) && f.mask.length ? f.mask.map((r) => clip(r, w, h)).filter((r) => r.w > 0 && r.h > 0) : null;
    if (this.fresh) { this.fresh = false; this.copy(src, stride, bgra, { x: 0, y: 0, w, h }); return [{ x: 0, y: 0, w, h }]; }
    if (Array.isArray(f.dirty)) {
      const rs = f.dirty.concat((f.moves || []).map((m) => ({ x: m.to.x, y: m.to.y, w: m.from.w, h: m.from.h }))).map((r) => clip(r, w, h)).filter((r) => r.w && r.h);
      // 给了变化区也核一遍：只留真的不一样的块（有的采集方给的变化区很粗）
      const out = [];
      for (const r of mergeRects(rs)) for (const t of this.diffTiles(src, stride, bgra, r)) out.push(t);
      return this.blocks(out);
    }
    return this.blocks(this.diffTiles(src, stride, bgra, { x: 0, y: 0, w, h }));
  }

  // 变了的小块按格子连通（上下左右挨着的算一片），每片回一个外接框——线性时间，整屏都变了也不慢
  blocks(tiles) {
    if (tiles.length <= 1) return tiles;
    const gw = Math.ceil(this.w / TILE), gh = Math.ceil(this.h / TILE), g = new Int32Array(gw * gh).fill(-1);
    tiles.forEach((t, i) => { g[Math.floor(t.y / TILE) * gw + Math.floor(t.x / TILE)] = i; });
    const seen = new Uint8Array(gw * gh), out = [];
    for (let s = 0; s < gw * gh; s++) {
      if (g[s] < 0 || seen[s]) continue;
      let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
      const st = [s]; seen[s] = 1;
      while (st.length) {
        const q = st.pop(), t = tiles[g[q]], cx = q % gw, cy = (q / gw) | 0;
        x0 = Math.min(x0, t.x); y0 = Math.min(y0, t.y); x1 = Math.max(x1, t.x + t.w); y1 = Math.max(y1, t.y + t.h);
        if (cx > 0 && g[q - 1] >= 0 && !seen[q - 1]) { seen[q - 1] = 1; st.push(q - 1); }
        if (cx < gw - 1 && g[q + 1] >= 0 && !seen[q + 1]) { seen[q + 1] = 1; st.push(q + 1); }
        if (cy > 0 && g[q - gw] >= 0 && !seen[q - gw]) { seen[q - gw] = 1; st.push(q - gw); }
        if (cy < gh - 1 && g[q + gw] >= 0 && !seen[q + gw]) { seen[q + gw] = 1; st.push(q + gw); }
      }
      out.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    }
    return out.length > 64 ? [bound(out)] : mergeRects(out);      // 零零碎碎到处都变了：当成一整块
  }

  // 一块一块比，不一样就抄这一块
  diffTiles(src, stride, bgra, r) {
    const out = [], s32 = stride % 4 === 0 && src.byteOffset % 4 === 0 && LE ? new Uint32Array(src.buffer, src.byteOffset, (src.byteLength / 4) | 0) : null;
    const x0 = Math.floor(r.x / TILE) * TILE, y0 = Math.floor(r.y / TILE) * TILE;
    for (let ty = y0; ty < r.y + r.h; ty += TILE)
      for (let tx = x0; tx < r.x + r.w; tx += TILE) {
        const t = clip({ x: tx, y: ty, w: TILE, h: TILE }, this.w, this.h);
        if (this.mask && this.mask.some((m) => t.x < m.x + m.w && m.x < t.x + t.w && t.y < m.y + m.h && m.y < t.y + t.h)) continue;
        if (t.w && t.h && this.differs(src, s32, stride, bgra, t)) { this.copy(src, stride, bgra, t); out.push(t); }
      }
    return out;
  }

  differs(src, s32, stride, bgra, t) {
    const W = this.w, c = this.u32;
    for (let y = t.y; y < t.y + t.h; y++) {
      const ci = y * W + t.x;
      if (s32) {
        const si = (y * stride) / 4 + t.x;
        for (let i = 0; i < t.w; i++) {
          let v = s32[si + i];
          if (bgra) v = (v & 0xff00ff00) | ((v >>> 16) & 0xff) | ((v & 0xff) << 16);
          if (((v | 0xff000000) >>> 0) !== c[ci + i]) return true;
        }
      } else {
        for (let i = 0; i < t.w; i++) {
          const so = y * stride + (t.x + i) * 4, co = (ci + i) * 4, p = this.px;
          if (p[co] !== src[so + (bgra ? 2 : 0)] || p[co + 1] !== src[so + 1] || p[co + 2] !== src[so + (bgra ? 0 : 2)]) return true;
        }
      }
    }
    return false;
  }

  copy(src, stride, bgra, t) {
    const p = this.px, W = this.w;
    for (let y = t.y; y < t.y + t.h; y++) {
      let so = y * stride + t.x * 4, co = (y * W + t.x) * 4;
      if (!bgra) { p.set(src.subarray(so, so + t.w * 4), co); for (let i = 0; i < t.w; i++) p[co + i * 4 + 3] = 255; continue; }
      for (let i = 0; i < t.w; i++, so += 4, co += 4) { p[co] = src[so + 2]; p[co + 1] = src[so + 1]; p[co + 2] = src[so]; p[co + 3] = 255; }
    }
  }

  // 一块区域里每 k×k 的平均色（复原比对用）：按行扫一遍累加到格子里
  means(r, k) {
    const bw = Math.ceil(r.w / k), bh = Math.ceil(r.h / k), out = new Float32Array(bw * bh * 3), cnt = new Float32Array(bw * bh), p = this.px, W = this.w;
    for (let y = r.y; y < r.y + r.h; y++) {
      const row = ((y - r.y) / k) | 0;
      let o = (y * W + r.x) * 4;
      for (let i = 0; i < bw; i++) {
        const n = Math.min(k, r.w - i * k);
        let a = 0, b = 0, c = 0;
        for (let x = 0; x < n; x++, o += 4) { a += p[o]; b += p[o + 1]; c += p[o + 2]; }
        const cc = row * bw + i, q = cc * 3;
        out[q] += a; out[q + 1] += b; out[q + 2] += c; cnt[cc] += n;
      }
    }
    for (let c = 0; c < bw * bh; c++) { const q = c * 3; out[q] /= cnt[c]; out[q + 1] /= cnt[c]; out[q + 2] /= cnt[c]; }
    return { bw, bh, k, m: out };
  }
}

function bound(rs) { let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1; for (const r of rs) { x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h); } return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }; }

function view(d) {
  if (d instanceof Uint8Array || d instanceof Uint8ClampedArray) return d;
  if (ArrayBuffer.isView(d)) return new Uint8Array(d.buffer, d.byteOffset, d.byteLength);
  if (d instanceof ArrayBuffer) return new Uint8Array(d);
  throw new Error("帧的 data 要是 Uint8Array / Buffer / ArrayBuffer");
}

module.exports = { Canvas, TILE };
