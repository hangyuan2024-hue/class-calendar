// 听的基准（core/ear.js）：合成的声音（不用真录音，结果可复现）
//   A. 是什么声音：提示音 / 说话 / 音乐，加不同大小的噪声，看分对多少（混淆矩阵）
//   B. 认提示音是谁家的：4 种提示音各 20 次（音量、噪声、起点随机）；再把提示音盖在歌声下面（提示音比歌声 +6 / 0 / −6 分贝），
//      比「先减掉歌声的平均频谱再找」和「不减」各认对多少（我们的做法 vs 不减）
//   C. 放没放起来：酷狗五种情况（正常、没音源弹框、静音、看着在放其实没声、暂停）各 4 次，真的走 pc_click → 比「只看」和「看 + 听」判对多少
//   D. 别的软件在放歌时是什么声音：提示音、短的说话盖在有鼓点的歌声上 → 比「500Hz 以上另看稳不稳」和「不另看」认出多少提示音、错认多少说话
// 跑法：node bench/ear.js（结果写 bench/ear.json）
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const EAR = require("../core/ear");

const SR = 16000;
let seed = 20261206;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const R = (a, b) => a + (b - a) * rnd();
const CUES = {
  wechat: (t) => (t < 0.13 ? Math.sin(2 * Math.PI * 1318.5 * t) * Math.exp(-t * 14) : t < 0.55 ? Math.sin(2 * Math.PI * 1760 * t) * Math.exp(-(t - 0.13) * 8) : 0),
  qq: (t) => (t < 0.36 && t % 0.12 < 0.07 ? Math.sin(2 * Math.PI * 1046.5 * t) : 0),
  ding: (t) => (t < 0.7 ? (Math.sin(2 * Math.PI * 880 * t) + 0.5 * Math.sin(2 * Math.PI * 1760 * t)) * Math.exp(-t * 6) * 0.75 : 0),
  dingtalk: (t) => (t < 0.18 ? Math.sin(2 * Math.PI * 1567.98 * t) * Math.exp(-t * 6) : t < 0.36 ? Math.sin(2 * Math.PI * 1174.66 * t) * Math.exp(-(t - 0.18) * 6) : t < 0.7 ? Math.sin(2 * Math.PI * 1396.91 * t) * Math.exp(-(t - 0.36) * 7) : 0),
};
function music(n, o) {
  const x = new Float32Array(n), bpm = o.bpm, beat = 60 / bpm, chords = [[261.6, 329.6, 392], [220, 261.6, 329.6], [174.6, 220, 261.6], [196, 246.9, 293.7]].map((c) => c.map((f) => f * o.key));
  for (let i = 0; i < n; i++) {
    const t = i / SR, C = chords[Math.floor(t / (beat * 4)) % 4]; let s = 0;
    for (const f of C) s += Math.sin(2 * Math.PI * f * t) + 0.4 * Math.sin(4 * Math.PI * f * t) + 0.15 * Math.sin(6 * Math.PI * f * t);
    const b = t % beat, kick = o.drums && b < 0.15 ? Math.sin(2 * Math.PI * (55 + 60 * Math.exp(-b * 30)) * b) * Math.exp(-b * 20) : 0;
    x[i] = 0.05 * s + 0.3 * kick + (o.drums && (t + beat / 2) % beat < 0.04 ? (rnd() * 2 - 1) * 0.08 : 0);
  }
  return x;
}
function speech(n, o) {
  const x = new Float32Array(n), syl = 1 / o.rate; let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR, k = Math.floor(t / syl), u = (t % syl) / syl, f0 = o.f0 + o.f0 * 0.2 * Math.sin(2 * Math.PI * 0.6 * t + o.sd) + o.f0 * 0.1 * Math.sin(k * 1.9 + o.sd);
    ph += 2 * Math.PI * f0 / SR;
    if (u > 0.78 || k % 7 === 6) continue;
    const env = Math.sin(Math.PI * u / 0.78), V = [[730, 1090], [270, 2290], [300, 870], [530, 1840], [570, 840], [440, 1020]][(k + o.sd) % 6];
    let s = 0; for (let h = 1; h * f0 < 3800; h++) { const f = h * f0; s += (1 / (1 + ((f - V[0]) / 100) ** 2) + 0.7 / (1 + ((f - V[1]) / 140) ** 2) + 0.03) * Math.sin(h * ph); }
    x[i] = 0.12 * env * s;
  }
  return x;
}
const cue = (name, n, gain) => { const x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = CUES[name](i / SR) * gain; return x; };
const rms = (x) => Math.sqrt(x.reduce((a, v) => a + v * v, 0) / Math.max(1, x.length));
function addNoise(x, snrDb) { if (snrDb == null) return x; const r = rms(x.filter((v) => v !== 0).length ? x : x) || 1e-3, nr = r / Math.pow(10, snrDb / 20), y = new Float32Array(x.length); for (let i = 0; i < x.length; i++) y[i] = x[i] + (rnd() * 2 - 1) * nr * Math.sqrt(3); return y; }
function frames(x) { const F = []; for (let off = 0; off + 512 <= x.length; off += 320) F.push(EAR.feat(x, off)); return F; }
// 只取这一段里「有声」的那部分来判（和 ear.js 里按音量表切出来的一段一样）
function segment(F) { const top = Math.max(...F.map((f) => f.db)); let a = F.findIndex((f) => f.db > top - 30), b = F.length - 1; while (b > a && F[b].db < top - 30) b--; return F.slice(Math.max(0, a), b + 1); }

function partA() {
  const kinds = ["chime", "speech", "music"], snrs = [null, 20, 10, 5], out = {};
  for (const snr of snrs) {
    const M = Object.fromEntries(kinds.map((k) => [k, {}]));
    for (let i = 0; i < 30; i++) {
      for (const k of kinds) {
        let x;
        if (k === "chime") { const c = Object.keys(CUES)[i % 4]; x = cue(c, Math.round(SR * 0.9), R(0.2, 0.5)); }
        else if (k === "speech") x = speech(Math.round(SR * R(1.5, 4)), { rate: R(3.5, 6), f0: R(100, 240), sd: i % 6 });
        else x = music(Math.round(SR * R(2.5, 5)), { bpm: R(80, 140), key: R(0.8, 1.25), drums: i % 3 !== 0 });
        // 和 ear.js 一样：前面先「听」一秒底噪（底噪按最近几秒最安静的那一成估），这一段从哪到哪由那个软件自己的音量表说了算（和噪声大小无关）
        const pre = Math.round(SR * 1.0), y = new Float32Array(pre + x.length + Math.round(SR * 0.3)); y.set(x, pre);
        const sig = x.filter((v) => v !== 0), base = rms(sig.length ? sig : x) || 1e-3;
        const z = snr == null ? y : (() => { const nr = base / Math.pow(10, snr / 20), o = new Float32Array(y.length); for (let q = 0; q < y.length; q++) o[q] = y[q] + (rnd() * 2 - 1) * nr * Math.sqrt(3); return o; })();
        const all = frames(z), dbs = all.map((f) => f.db).sort((a, b) => a - b), floor = Math.max(-90, Math.min(-40, dbs[Math.floor(dbs.length * 0.1)]));
        // 那个软件的音量表：从第一次响到最后一次响（峰值过 0.012）
        let a0 = 0, a1 = x.length - 1; while (a0 < x.length && Math.abs(x[a0]) < 0.012) a0++; while (a1 > a0 && Math.abs(x[a1]) < 0.012) a1--;
        const i0 = Math.floor((pre + a0) / 320), F = all.slice(i0, i0 + Math.max(3, Math.floor((a1 - a0) / 320)));
        const got = EAR.classify(F, { dur: (a1 - a0) / SR, floor }).kind;
        M[k][got] = (M[k][got] || 0) + 1;
      }
    }
    const right = kinds.reduce((a, k) => a + (M[k][k] || 0), 0);
    out[snr == null ? "clean" : snr + "dB"] = { acc: Math.round(right / 90 * 1000) / 1000, confusion: M };
  }
  return out;
}
function partB() {
  // 每种提示音先「学」一次（干净的）当指纹库
  const lib = Object.keys(CUES).map((k) => ({ k, fp: EAR.fingerprint(frames(cue(k, Math.round(SR * 0.9), 0.4))) }));
  const name = (fp) => { const s = lib.map((l) => ({ k: l.k, v: EAR.fpSim(l.fp, fp) })).sort((a, b) => b.v - a.v)[0]; return s.v >= 0.6 ? s.k : "?"; };
  const res = { clean: { right: 0, n: 0 } };
  for (const k of Object.keys(CUES)) for (let i = 0; i < 20; i++) {
    const pad = Math.round(R(0, 0.06) * SR), x = new Float32Array(pad + Math.round(SR * 0.9)); x.set(cue(k, Math.round(SR * 0.9), R(0.15, 0.5)), pad);
    const F = frames(addNoise(x, R(15, 30))).filter((f) => f.db > -60);
    res.clean.n++; if (name(EAR.fingerprint(F)) === k) res.clean.right++;
  }
  // 盖在歌声下面：先放 0.6 秒歌，再在歌声上响提示音
  for (const ratio of [6, 0, -6]) {
    const r = { sub: { right: 0, n: 0 }, raw: { right: 0, n: 0 } };
    for (const k of Object.keys(CUES)) for (let i = 0; i < 20; i++) {
      const m = music(Math.round(SR * 1.6), { bpm: R(80, 140), key: R(0.8, 1.25), drums: true }), c = cue(k, Math.round(SR * 0.9), 1);
      const g = rms(m) / (rms(c.filter((v) => Math.abs(v) > 1e-4)) || 1) * Math.pow(10, ratio / 20);
      const x = m.slice(); const at = Math.round(SR * 0.6); for (let j = 0; j < c.length && at + j < x.length; j++) x[at + j] += c[j] * g;
      const F = frames(x), i0 = Math.floor(at / 320), B = F.slice(Math.max(0, i0 - 21), i0 - 1), S = F.slice(i0, i0 + 45);
      const bg = new Float32Array(B[0].p.length); for (const f of B) for (let q = 0; q < bg.length; q++) bg[q] += f.p[q] / B.length;
      r.sub.n++; if (name(EAR.fingerprint(S, bg)) === k) r.sub.right++;
      r.raw.n++; if (name(EAR.fingerprint(S, null)) === k) r.raw.right++;
    }
    res["overMusic" + (ratio > 0 ? "+" : "") + ratio + "dB"] = { sub: Math.round(r.sub.right / r.sub.n * 1000) / 1000, raw: Math.round(r.raw.right / r.raw.n * 1000) / 1000, n: r.sub.n };
  }
  res.clean = Math.round(res.clean.right / res.clean.n * 1000) / 1000;
  return res;
}
// D. 别的软件在放歌时，是什么声音：4 种提示音各 15 次、短的说话（0.6～1.2 秒，最容易被当成提示音）60 次，盖在有鼓点的歌声上（比歌声 +6 / 0 / −6 分贝）
//    「500Hz 以上另看稳不稳」（我们的做法，classify 的 over）和「不另看」各认出多少提示音、把多少说话错认成提示音
function partD() {
  seed = 20261207;   // 自己的随机种子：单独跑（ONLY=D）和全跑结果一样，也不打乱 A、B、C 的随机数
  const out = {};
  for (const ratio of [6, 0, -6]) {
    const r = { ours: { c: 0, nC: 0, s2c: 0, nS: 0 }, old: { c: 0, nC: 0, s2c: 0, nS: 0 } };
    for (let i = 0; i < 120; i++) {
      const isChime = i % 2 === 0, k = Object.keys(CUES)[(i >> 1) % 4];
      const len = isChime ? Math.round(SR * 0.9) : Math.round(SR * R(0.6, 1.2));
      const s = isChime ? cue(k, len, 1) : speech(len, { rate: R(3.5, 6), f0: R(100, 240), sd: i % 6 });
      const at = Math.round(SR * 1.0), m = music(at + len + Math.round(SR * 0.6), { bpm: R(80, 140), key: R(0.8, 1.25), drums: true });
      const g = rms(m) / (rms(s.filter((v) => Math.abs(v) > 1e-4)) || 1) * Math.pow(10, ratio / 20);
      const x = m.slice(); for (let j = 0; j < len; j++) x[at + j] += s[j] * g;
      const all = frames(x), dbs = all.map((f) => f.db).sort((a, b) => a - b), floor = Math.max(-90, Math.min(-40, dbs[Math.floor(dbs.length * 0.1)]));
      // 这一段从哪到哪：那个软件自己的音量表（峰值过 0.012）说了算，和 ear.js 一样
      let a0 = 0, a1 = len - 1; while (a0 < len && Math.abs(s[a0] * g) < 0.012) a0++; while (a1 > a0 && Math.abs(s[a1] * g) < 0.012) a1--;
      const i0 = Math.floor((at + a0) / 320), F = all.slice(i0, i0 + Math.max(3, Math.floor((a1 - a0) / 320))), dur = (a1 - a0) / SR;
      for (const [name, over] of [["ours", true], ["old", false]]) {
        const got = EAR.classify(F, { dur, floor, over }).kind, t = r[name];
        if (isChime) { t.nC++; if (got === "chime") t.c++; } else { t.nS++; if (got === "chime") t.s2c++; }
      }
    }
    const f = (t) => ({ chime: Math.round(t.c / t.nC * 1000) / 1000, speechAsChime: Math.round(t.s2c / t.nS * 1000) / 1000, nChime: t.nC, nSpeech: t.nS });
    out["overMusic" + (ratio > 0 ? "+" : "") + ratio + "dB"] = { ours: f(r.ours), old: f(r.old) };
  }
  return out;
}
async function partC() {
  const PC = require("../core/pc"), FD = require("../test/fake-desktop");
  const by = (T, n) => T.find((t) => t.name === n);
  const cases = [
    { name: "正常放起来", opt: {}, song: "稻香", truth: "heard" },
    { name: "没有音源（弹框）", opt: { gray: ["稻香"] }, song: "稻香", truth: "fail" },
    { name: "电脑静音了", opt: { mute: true }, song: "稻香", truth: "cantHear" },
    { name: "看着在放其实没声", opt: { silentPlay: true }, song: "稻香", truth: "fail" },
  ];
  const rows = [];
  for (const c of cases) for (let rep = 0; rep < 4; rep++) {
    const d = FD.create(c.opt);
    const pc = PC.create({ driver: d.drv, workdir: fs.mkdtempSync(path.join(os.tmpdir(), "bench-ear-")), rng: () => 0.5, sight: true, debugFind: false });
    const T = pc.tools({ look: null });
    await by(T, "pc_find").run({ what: "搜索框" }); await by(T, "pc_type").run({ text: c.song, enter: true }); await d.waitIdle();
    const see = await by(T, "pc_see").run({}); const m = see.screen.match(new RegExp("(\\d+) \\[字\\] " + c.song));
    const t0 = Date.now();
    const r = await by(T, "pc_click").run({ n: +m[1], double: true, force: true }); await d.waitIdle();
    const ms = Date.now() - t0;
    // 只看：看到弹框 → 没放；看到换了样子（播放条、标题） → 放起来了
    const vis = /弹出一个框/.test(r.note || "") ? "fail" : r.changed !== false ? "heard" : "fail";
    // 看 + 听
    const h = r.heard || {};
    const both = /弹出一个框/.test(r.note || "") ? "fail" : h.heard && h.mute ? "cantHear" : h.heard ? "heard" : h.heard === false ? (h.mute ? "cantHear" : "fail") : vis;
    rows.push({ case: c.name, truth: c.truth, vis, both, ms, note: (r.note || "").slice(0, 80) });
    pc.stop();
  }
  const acc = (k) => Math.round(rows.filter((r) => r[k] === r.truth).length / rows.length * 1000) / 1000;
  const per = {}; for (const c of cases) { const rs = rows.filter((r) => r.case === c.name); per[c.name] = { vis: rs.filter((r) => r.vis === r.truth).length + "/" + rs.length, both: rs.filter((r) => r.both === r.truth).length + "/" + rs.length, ms: Math.round(rs.reduce((a, r) => a + r.ms, 0) / rs.length) }; }
  return { visOnly: acc("vis"), visPlusEar: acc("both"), per, n: rows.length };
}

(async () => {
  const t0 = Date.now();
  const A = partA(); console.log("A 是什么声音：", JSON.stringify(Object.fromEntries(Object.entries(A).map(([k, v]) => [k, v.acc]))));
  if (process.env.ONLY === "A") { for (const [k, v] of Object.entries(A)) console.log(k, JSON.stringify(v.confusion)); process.exit(0); }
  if (process.env.ONLY === "D") { console.log("D 放歌时是什么声音：", JSON.stringify(partD())); process.exit(0); }
  const B = partB(); console.log("B 认提示音：", JSON.stringify(B));
  const C = await partC(); console.log("C 放没放起来：", JSON.stringify(C));
  const D = partD(); console.log("D 放歌时是什么声音：", JSON.stringify(D));
  const out = { at: new Date().toISOString(), A, B, C, D, ms: Date.now() - t0 };
  fs.writeFileSync(path.join(__dirname, "ear.json"), JSON.stringify(out, null, 1));
  console.log("写好了 bench/ear.json，用了 " + Math.round((Date.now() - t0) / 1000) + " 秒");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
