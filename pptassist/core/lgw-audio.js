// 世界引擎 lg-world 1.2.0（scripts/vendor-lg.js 拷来的，别在这里改：改源仓库再拷一次）
"use strict";
// 声音：每个来源（整机、某个软件）一路。按 10 毫秒一格算响度，突然响起来是「开始」，安静下来是「停」；
// 开始那一刻量音高（有明显主频的提示音才有）和频谱重心（尖 / 闷），并和刚发生的画面变化、自己刚做的操作对上——
// 「点了这个按钮 → 响了一声」就是软件给的反馈。

const HOP_MS = 10, FFT = 512;

function fftMag(x) {
  // 实数输入的基 2 FFT，回前一半的幅度
  const n = x.length, re = Float64Array.from(x), im = new Float64Array(n);
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; } }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2, tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
  const out = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) out[i] = Math.hypot(re[i], im[i]);
  return out;
}

class Ear {
  constructor() { this.src = new Map(); }

  // 一段声音进来，回这段里发生的事件 [{kind: "start"|"stop", t, source, level, pitch?, centroid?, dur?}]
  feed(a) {
    const rate = a.rate || 48000, ch = a.channels || 1, pcm = a.pcm, n = Math.floor(pcm.length / ch), source = a.source || "system";
    let s = this.src.get(source);
    if (!s) this.src.set(source, (s = { source, rate, floor: -90, level: -90, active: false, quiet: 0, onAt: 0, events: 0, buf: new Float32Array(FFT), bufN: 0, hop: [], centroid: null, pitch: null, t: a.t }));
    const hop = Math.max(1, Math.round((rate * HOP_MS) / 1000)), out = [];
    // 混成单声道
    const mono = new Float32Array(n);
    for (let i = 0; i < n; i++) { let v = 0; for (let c = 0; c < ch; c++) v += pcm[i * ch + c]; mono[i] = v / ch; }
    for (let i = 0; i + hop <= n; i += hop) {
      let e = 0;
      for (let k = i; k < i + hop; k++) e += mono[k] * mono[k];
      const db = 10 * Math.log10(e / hop + 1e-12), t = a.t + (i / rate) * 1000;
      // 最近的样本留着做频谱
      for (let k = i; k < i + hop; k++) { s.buf[s.bufN % FFT] = mono[k]; s.bufN++; }
      s.level = db;
      if (!s.active) {
        if (db > Math.max(-50, s.floor + 12)) {
          s.active = true; s.onAt = t; s.quiet = 0; s.events++;
          const f = this.spectrum(s, rate);
          s.centroid = f.centroid; s.pitch = f.pitch;
          out.push({ kind: "start", t: Math.round(t), source, level: Math.round(db), centroid: f.centroid, ...(f.pitch ? { pitch: f.pitch } : {}) });
        } else s.floor = s.floor < -89 ? db : s.floor * 0.95 + db * 0.05;   // 跟着环境噪声走
      } else if (db < Math.max(-60, s.floor + 6)) {
        if ((s.quiet += HOP_MS) >= 100) { s.active = false; out.push({ kind: "stop", t: Math.round(t), source, level: Math.round(db), dur: Math.round(t - s.onAt - s.quiet) }); }
      } else s.quiet = 0;
    }
    s.t = a.t + (n / rate) * 1000;
    return out;
  }

  spectrum(s, rate) {
    const x = new Float64Array(FFT), start = s.bufN;
    for (let i = 0; i < FFT; i++) { const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT - 1)); x[i] = s.buf[(start + i) % FFT] * w; }
    const m = fftMag(x), hz = rate / FFT;
    let sum = 0, cw = 0, pk = 1;
    for (let i = 1; i < m.length; i++) { sum += m[i]; cw += m[i] * i * hz; if (m[i] > m[pk]) pk = i; }
    const mean = sum / (m.length - 1);
    // 主频要比平均高很多才算「有音高」；用抛物线插值求准
    let pitch = null;
    if (m[pk] > 8 * mean && pk > 0 && pk < m.length - 1) { const a = m[pk - 1], b = m[pk], c = m[pk + 1], d = (a - c) / (2 * (a - 2 * b + c) || 1); pitch = Math.round((pk + d) * hz); }
    return { centroid: sum ? Math.round(cw / sum) : 0, pitch };
  }

  sources() {
    return [...this.src.values()].map((s) => ({ id: "sound:" + s.source, source: s.source, level: Math.round(s.level), active: s.active, events: s.events, ...(s.active ? { since: Math.round(s.onAt) } : {}), ...(s.centroid != null ? { centroid: s.centroid } : {}), ...(s.pitch ? { pitch: s.pitch } : {}) }));
  }
}

module.exports = { Ear, fftMag };
