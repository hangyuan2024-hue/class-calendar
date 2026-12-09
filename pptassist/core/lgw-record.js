// 世界引擎 lg-world 1.2.0（scripts/vendor-lg.js 拷来的，别在这里改：改源仓库再拷一次）
"use strict";
// 记录（lg.rec/1）：把引擎看到的画面和它得出的世界一帧帧对齐存下来——以后拿来训练本地的视觉模型（画面是输入、世界是标注），
// 也拿来回放、查问题。只在 Node 里用（要写文件）。
//
// 一个记录是一个文件夹：
//   manifest.json   格式、屏幕大小、开始时间
//   world.jsonl     第一行是那一刻的整个世界；之后每一拍一行：变化，加上变化后的实体（add / update / move 带 ent）；
//                   每隔 keyEveryMs 再放一行整个世界，方便从中间开始读
//   frames.lgf      画面：关键帧存整屏，其余只存变了的矩形；RGB、deflate 压缩
//   audio.lga       声音：16 位、deflate 压缩
//   acts.jsonl      自己做的操作
//   index.json      关键帧在文件里的位置（结束时写）
const fs = require("fs"), path = require("path"), zlib = require("zlib");

const FMT = "lg.rec/1";

function createRecorder(o) {
  const dir = o.dir, keyEvery = o.keyEveryMs ?? 5000, frames = o.frames !== false, audioOn = o.audio !== false;
  fs.mkdirSync(dir, { recursive: true });
  const fd = { world: fs.openSync(path.join(dir, "world.jsonl"), "w"), frames: frames ? fs.openSync(path.join(dir, "frames.lgf"), "w") : null, audio: audioOn ? fs.openSync(path.join(dir, "audio.lga"), "w") : null, acts: fs.openSync(path.join(dir, "acts.jsonl"), "w") };
  let canvas = null, worldOf = null, lastKey = -Infinity, frameOff = 0, line = 0, closed = false, header = null;
  const index = [];
  const writeLine = (obj) => { fs.writeSync(fd.world, JSON.stringify(obj) + "\n"); line++; };
  const withEnts = (tick) => tick.changes.map((c) => (c.op === "add" || c.op === "update" || c.op === "move" ? { ...c, ent: worldEnt(c.id) } : c));
  let worldEnt = () => null;

  return {
    begin(h, getCanvas, world, get) {
      header = h; canvas = getCanvas; worldOf = world; worldEnt = get;
      fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ format: FMT, schema: h.schema, version: h.version, keyEveryMs: keyEvery, started: Date.now() }, null, 1));
    },
    frame(f, rects, tick) {
      if (closed) return;
      const cv = canvas && canvas();
      if (!cv) return;
      const key = tick.t - lastKey >= keyEvery;
      if (key) {
        lastKey = tick.t;
        const w = worldOf();
        index.push({ seq: tick.seq, t: tick.t, frameOff: frames ? frameOff : null, line });
        writeLine({ type: "snapshot", seq: w.seq, t: tick.t, world: w });
      } else if (tick.changes.length) writeLine({ type: "tick", seq: tick.seq, t: tick.t, tier: tick.tier, changes: withEnts(tick) });
      if (frames && (key || rects.length)) {
        const rs = key ? [{ x: 0, y: 0, w: cv.w, h: cv.h }] : rects;
        let n = 0; for (const r of rs) n += r.w * r.h * 3;
        const rgb = Buffer.alloc(n);
        let o = 0;
        for (const r of rs) for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) { const s = (y * cv.w + x) * 4; rgb[o++] = cv.px[s]; rgb[o++] = cv.px[s + 1]; rgb[o++] = cv.px[s + 2]; }
        const z = zlib.deflateRawSync(rgb, { level: 1 }), hd = Buffer.alloc(32 + rs.length * 8);
        hd.write("LGF1", 0); hd.writeUInt8(key ? 1 : 2, 4); hd.writeDoubleLE(tick.t, 8); hd.writeUInt32LE(tick.seq, 16); hd.writeUInt16LE(rs.length, 20); hd.writeUInt16LE(cv.w, 22); hd.writeUInt16LE(cv.h, 24); hd.writeUInt32LE(z.length, 28);
        rs.forEach((r, i) => { hd.writeUInt16LE(r.x, 32 + i * 8); hd.writeUInt16LE(r.y, 34 + i * 8); hd.writeUInt16LE(r.w, 36 + i * 8); hd.writeUInt16LE(r.h, 38 + i * 8); });
        fs.writeSync(fd.frames, hd); fs.writeSync(fd.frames, z);
        frameOff += hd.length + z.length;
      }
    },
    tick(tick) { if (!closed && tick.changes.length) writeLine({ type: "tick", seq: tick.seq, t: tick.t, tier: tick.tier, changes: withEnts(tick) }); },
    act(a) { if (!closed) fs.writeSync(fd.acts, JSON.stringify(a) + "\n"); },
    audio(a) {
      if (closed || !fd.audio) return;
      const pcm = a.pcm, i16 = Buffer.alloc(pcm.length * 2);
      for (let i = 0; i < pcm.length; i++) i16.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(pcm[i] * 32767))), i * 2);
      const z = zlib.deflateRawSync(i16, { level: 1 }), src = Buffer.from(String(a.source || "system"), "utf8"), hd = Buffer.alloc(28 + src.length);
      hd.write("LGA1", 0); hd.writeDoubleLE(a.t ?? 0, 4); hd.writeUInt32LE(a.rate || 48000, 12); hd.writeUInt16LE(a.channels || 1, 16); hd.writeUInt16LE(src.length, 18); hd.writeUInt32LE(pcm.length, 20); hd.writeUInt32LE(z.length, 24); src.copy(hd, 28);
      fs.writeSync(fd.audio, hd); fs.writeSync(fd.audio, z);
    },
    close() {
      if (closed) return; closed = true;
      fs.writeFileSync(path.join(dir, "index.json"), JSON.stringify({ format: FMT, keys: index, lines: line }));
      for (const k of Object.keys(fd)) if (fd[k] != null) fs.closeSync(fd[k]);
      void header;
    },
  };
}

// 读一个记录
function openRecording(dir) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  if (manifest.format !== FMT) throw new Error("不是 " + FMT + " 的记录");
  const lines = () => fs.readFileSync(path.join(dir, "world.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  function* frames() {
    const f = path.join(dir, "frames.lgf");
    if (!fs.existsSync(f)) return;
    const b = fs.readFileSync(f);
    for (let o = 0; o < b.length; ) {
      if (b.toString("latin1", o, o + 4) !== "LGF1") throw new Error("frames.lgf 坏了（偏移 " + o + "）");
      const kind = b.readUInt8(o + 4), t = b.readDoubleLE(o + 8), seq = b.readUInt32LE(o + 16), n = b.readUInt16LE(o + 20), w = b.readUInt16LE(o + 22), h = b.readUInt16LE(o + 24), zl = b.readUInt32LE(o + 28);
      const rects = [];
      for (let i = 0; i < n; i++) rects.push({ x: b.readUInt16LE(o + 32 + i * 8), y: b.readUInt16LE(o + 34 + i * 8), w: b.readUInt16LE(o + 36 + i * 8), h: b.readUInt16LE(o + 38 + i * 8) });
      const s = o + 32 + n * 8;
      yield { key: kind === 1, t, seq, w, h, rects, rgb: zlib.inflateRawSync(b.subarray(s, s + zl)) };
      o = s + zl;
    }
  }
  // 某一拍（含）为止的画面：从头按顺序贴上去（RGBA）
  function frameAt(seq) {
    let cv = null;
    for (const fr of frames()) {
      if (fr.seq > seq) break;
      if (!cv || fr.key) cv = { w: fr.w, h: fr.h, data: new Uint8ClampedArray(fr.w * fr.h * 4).fill(255) };
      let o = 0;
      for (const r of fr.rects) for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) { const d = (y * fr.w + x) * 4; cv.data[d] = fr.rgb[o++]; cv.data[d + 1] = fr.rgb[o++]; cv.data[d + 2] = fr.rgb[o++]; }
    }
    return cv && { ...cv, format: "rgba" };
  }
  // 某一拍（含）为止的世界：从最近的整份开始，把之后的变化放上去
  function worldAt(seq) {
    const ls = lines();
    let base = -1;
    for (let i = 0; i < ls.length; i++) if (ls[i].type === "snapshot" && ls[i].seq <= seq) base = i;
    if (base < 0) return null;
    const w = ls[base].world, m = new Map(w.entities.map((e) => [e.id, e]));
    let at = w.seq;
    for (let i = base + 1; i < ls.length && ls[i].seq <= seq; i++) {
      for (const c of ls[i].changes || []) { if (c.op === "remove") m.delete(c.id); else if (c.ent) m.set(c.id, c.ent); }
      at = ls[i].seq;
    }
    return { ...w, seq: at, entities: [...m.values()] };
  }
  function* audio() {
    const f = path.join(dir, "audio.lga");
    if (!fs.existsSync(f)) return;
    const b = fs.readFileSync(f);
    for (let o = 0; o < b.length; ) {
      const t = b.readDoubleLE(o + 4), rate = b.readUInt32LE(o + 12), ch = b.readUInt16LE(o + 16), sl = b.readUInt16LE(o + 18), n = b.readUInt32LE(o + 20), zl = b.readUInt32LE(o + 24);
      const source = b.toString("utf8", o + 28, o + 28 + sl), s = o + 28 + sl, raw = zlib.inflateRawSync(b.subarray(s, s + zl)), pcm = new Float32Array(n);
      for (let i = 0; i < n; i++) pcm[i] = raw.readInt16LE(i * 2) / 32767;
      yield { t, rate, channels: ch, source, pcm };
      o = s + zl;
    }
  }
  const acts = () => { const f = path.join(dir, "acts.jsonl"); return fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []; };
  return { manifest, lines, frames, frameAt, worldAt, audio, acts };
}

module.exports = { createRecorder, openRecording, FMT };
