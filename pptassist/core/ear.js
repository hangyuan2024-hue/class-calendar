// 捞小智 · 听：电脑自己放出来的声音（系统输出的回环录音 + 每个软件单独的音量表）。不开麦克风；声音只在内存里过，不录、不存、不上传
//   人用电脑不光看也在听：微信「叮咚」一声就知道来消息了；点了播放没声音就知道没放起来；语音消息点开听一听就知道说了什么。
//   1) 是谁出的声：Windows 给每个软件单独一个音量表（20 毫秒一个峰值）。按软件切段：表跳起来开始、安静 0.44 秒结束——
//      别的软件同时在放歌也分得开（不用从混在一起的声音里硬分）
//   2) 是什么声音（自己定的特征和规则，不用大模型）：每 20 毫秒一帧，算响度、频谱重心、平坦度、最响那个频率占多少能量、
//      有没有音高（自相关，80～400Hz）。短 + 能量集中在一两个频率 = 提示音；有音高且在变 + 一会儿有声一会儿停 = 说话；
//      长 + 一直有声 = 音乐
//   3) 提示音的指纹：每一帧最响的那个音（换成钢琴键号），一串下来就是这个声音的样子；别的软件同时在出声，就先减掉它刚才的平均频谱再找
//      ——同一个软件的同一种提示音指纹对得上，不同软件的对不上
//   4) 放没放起来：等那个软件的表跳起来、像要的那种声音；没有就说为什么（电脑静音了 / 音量是 0 / 那个软件没出声）
//   5) 语音消息：等那个软件开始说话，收到它停下来，切成 16k 的 WAV 交给听写（grid/app/hear.js，本机 FunASR）
//   「这个声音是什么意思」（听到以后屏幕上会出什么）在 pc.js 里学：那边有眼睛
"use strict";

const SR = 16000, HOP = 320, N = 512, LOGN = 9, BLK = 20;
const REV = new Uint16Array(N), COS = new Float64Array(N / 2), SIN = new Float64Array(N / 2), HANN = new Float32Array(N);
for (let i = 0; i < N; i++) { let r = 0; for (let b = 0; b < LOGN; b++) r |= ((i >> b) & 1) << (LOGN - 1 - b); REV[i] = r; HANN[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)); }
for (let i = 0; i < N / 2; i++) { COS[i] = Math.cos(2 * Math.PI * i / N); SIN[i] = -Math.sin(2 * Math.PI * i / N); }
// 512 点实数 FFT → 功率谱（前 257 个）
function spectrum(x, off) {
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < N; i++) re[REV[i]] = (x[off + i] || 0) * HANN[i];
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1, step = N / size;
    for (let i = 0; i < N; i += size) for (let j = 0; j < half; j++) {
      const k = j * step, a = i + j, b = a + half, tr = re[b] * COS[k] - im[b] * SIN[k], ti = re[b] * SIN[k] + im[b] * COS[k];
      re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
    }
  }
  const p = new Float32Array(N / 2 + 1); for (let i = 0; i <= N / 2; i++) p[i] = re[i] * re[i] + im[i] * im[i];
  return p;
}
const midi = (hz) => (hz > 30 ? Math.round(69 + 12 * Math.log2(hz / 440)) : 0);
function peakOf(p, k0 = 3) {
  let pk = k0, tot = 0; for (let k = k0; k < p.length - 1; k++) { tot += p[k]; if (p[k] > p[pk]) pk = k; }
  const a = p[pk - 1], b = p[pk], c = p[pk + 1], d = a - 2 * b + c, off = d ? 0.5 * (a - c) / d : 0;
  const share = tot > 0 ? (p[pk - 1] + p[pk] + p[pk + 1]) / tot : 0;
  return { hz: (pk + Math.max(-0.5, Math.min(0.5, off))) * SR / N, share };
}
// 一帧的特征
function feat(x, off) {
  let e = 0; for (let i = 0; i < N; i++) { const v = x[off + i] || 0; e += v * v; }
  const rms = Math.sqrt(e / N), db = 20 * Math.log10(rms + 1e-9), p = spectrum(x, off);
  let tot = 0, w = 0, lg = 0, nb = 0; for (let k = 2; k < p.length; k++) { tot += p[k]; w += p[k] * k; lg += Math.log(p[k] + 1e-12); nb++; }
  const cen = tot > 0 ? w / tot * SR / N : 0, flat = tot > 0 ? Math.exp(lg / nb) / (tot / nb) : 1, pk = peakOf(p);
  // 音高：归一化自相关，80～400Hz（滞后 40～200 个点）
  let best = 0, lag = 0; const L = N - 200;
  let e0 = 0; for (let i = 0; i < L; i++) { const v = x[off + i] || 0; e0 += v * v; }
  if (rms > 1e-4) for (let t = 40; t <= 200; t++) { let s = 0, e1 = 0; for (let i = 0; i < L; i++) { const u = x[off + i] || 0, v = x[off + i + t] || 0; s += u * v; e1 += v * v; } const r = s / Math.sqrt(e0 * e1 + 1e-12); if (r > best) { best = r; lag = t; } }
  return { db, cen, flat, hz: pk.hz, share: pk.share, voice: best, f0: lag ? SR / lag : 0, p };
}
// 一段声音是什么（F：这一段的帧；pre：开始前一点点的帧；floor：底噪）
function classify(F, o = {}) {
  const n = F.length; if (!n) return { kind: "none", conf: 0 };
  const dur = o.dur != null ? o.dur : n * BLK / 1000, floor = o.floor != null ? o.floor : -70;
  // 安静：比底噪高不到 8 分贝，或者比这一段自己响的地方低 12 分贝以上（有噪声时说话的停顿也认得出来）
  const sdb = F.map((f) => f.db).sort((a, b) => a - b), p90 = sdb[Math.min(n - 1, Math.floor(n * 0.9))];
  const qth = Math.max(Math.max(floor + 8, -58), p90 - 12 > floor + 3 ? p90 - 12 : -Infinity);
  const quiet = F.filter((f) => f.db < qth).length / n;
  const tonal = F.filter((f) => f.share > 0.35).length / n;
  const vf = F.filter((f) => f.voice > 0.5 && f.f0 > 70 && f.f0 < 420), voiced = vf.length / n;
  const f0 = vf.map((f) => 12 * Math.log2(f.f0 / 100));
  // 提示音：最响的那个音稳（和上一帧是同一个键）、能量集中、音比较高
  let steady = 0; for (let i = 1; i < n; i++) { const a = F[i - 1], b = F[i]; if (a.share > 0.35 && b.share > 0.35 && b.hz > 500 && Math.abs(midi(a.hz) - midi(b.hz)) <= 1) steady++; } steady /= Math.max(1, n - 1);
  // 同时有别的软件在出声（o.over）：歌的鼓点、和弦根音都在 500Hz 以下，会把提示音那个高音的占比压下去（一下鼓点就断几帧）。
  // 提示音本来就要在 500Hz 以上，所以这时另看 500Hz 以上：是不是只有一个纯音（占 6 成以上）、三成以上的相邻帧稳在同一个键。
  // 占比要得严：说话在共振峰附近的泛音也会稳几帧，但能量分在好几个泛音上，到不了 6 成。
  // 认提示音用它；说话那条也拿它挡一下（响的提示音尾巴埋进歌里像停顿、歌有音高像有嗓音，别当成说话）。没有别的软件在出声时和原来一样
  let steadyHi = null;
  if (o.over) {
    const k0 = Math.ceil(500 * N / SR), pk = F.map((f) => (f.p ? peakOf(f.p, k0) : f));
    let s = 0; for (let i = 1; i < n; i++) { const a = pk[i - 1], b = pk[i]; if (a.share > 0.6 && b.share > 0.6 && b.hz > 500 && Math.abs(midi(a.hz) - midi(b.hz)) <= 1) s++; }
    steadyHi = s / Math.max(1, n - 1);
  }
  const chimey = Math.max(steady, steadyHi == null ? 0 : steadyHi + 0.1);   // 500Hz 以上那个的三成 ≈ 原来的四成
  const f0m = f0.length ? f0.reduce((a, v) => a + v, 0) / f0.length : 0, f0sd = f0.length > 3 ? Math.sqrt(f0.reduce((a, v) => a + (v - f0m) * (v - f0m), 0) / f0.length) : 0;
  const loud = F.filter((f) => f.db >= qth), slope = (() => { if (loud.length < 4) return 0; const xs = loud.map((_, i) => i * BLK / 1000), mx = xs.reduce((a, v) => a + v, 0) / xs.length, my = loud.reduce((a, f) => a + f.db, 0) / loud.length; let num = 0, den = 0; loud.forEach((f, i) => { num += (xs[i] - mx) * (f.db - my); den += (xs[i] - mx) ** 2; }); return den ? num / den : 0; })();
  const why = { dur: Math.round(dur * 100) / 100, quiet: Math.round(quiet * 100) / 100, tonal: Math.round(tonal * 100) / 100, steady: Math.round(steady * 100) / 100, ...(steadyHi == null ? {} : { steadyHi: Math.round(steadyHi * 100) / 100 }), voiced: Math.round(voiced * 100) / 100, f0sd: Math.round(f0sd * 10) / 10, slope: Math.round(slope) };
  // 说话：有音高、音高在变、一会儿有声一会儿停；音乐：长、一直有声、不是一下一下衰减下去；提示音：短、一两个稳稳的高音、衰减
  if (dur >= 0.5 && quiet >= 0.08 && voiced >= 0.3 && f0sd >= 0.6 && chimey < 0.45) return { kind: "speech", conf: Math.min(0.95, 0.45 + voiced * 0.5 + Math.min(0.2, quiet)), why };
  if (dur >= 1.4 && quiet < 0.08 && slope > -15) return { kind: "music", conf: Math.min(0.95, 0.55 + Math.min(0.4, dur / 10)), why };
  if (dur <= 2.2 && chimey >= 0.4 && (slope < -8 || dur < 0.9)) return { kind: "chime", conf: Math.min(0.95, 0.5 + chimey * 0.5), why };
  if (dur < 0.25) return { kind: "click", conf: 0.5, why };
  return { kind: "other", conf: 0.4, why };
}
// 提示音的指纹：每一帧最响的那个音（钢琴键号），bg 是同时在出声的别的软件的平均频谱（先减掉）
function fingerprint(F, bg) {
  const fp = [];
  const top = Math.max(...F.map((f) => f.db));
  for (const f of F.slice(0, 40)) {
    if (f.db < top - 25) { fp.push(0); continue; }
    let p = f.p;
    if (bg) {
      // 减掉同时在出声的别的软件；剩下的比背景还弱（提示音的尾巴已经埋进歌里了）就不算
      p = new Float32Array(p.length); let rt = 0, bt = 0;
      for (let k = 0; k < p.length; k++) { p[k] = Math.max(0, f.p[k] - bg[k] * 1.3); rt += p[k]; bt += bg[k]; }
      if (rt < bt * 0.6) { fp.push(0); continue; }
    }
    const pk = peakOf(p); fp.push(pk.share > 0.2 ? midi(pk.hz) : 0);
  }
  while (fp.length && !fp[fp.length - 1]) fp.pop();
  while (fp.length && !fp[0]) fp.shift();
  return fp;
}
// 两个指纹像不像：开头对齐（前后错两帧），同一个音（差一个半音也算）的帧占两个平均长度的多少（一个尾巴被歌声盖住了也还认得）
function fpSim(a, b) {
  if (!a || !b || !a.length || !b.length) return 0;
  const na = a.filter(Boolean).length, nb = b.filter(Boolean).length; let best = 0;
  for (let s = -2; s <= 2; s++) { let hit = 0; for (let i = 0; i < a.length; i++) { const j = i + s; if (j < 0 || j >= b.length || !a[i] || !b[j]) continue; if (Math.abs(a[i] - b[j]) <= 1) hit++; } best = Math.max(best, hit / ((na + nb) / 2)); }
  return Math.round(best * 100) / 100;
}
const fpKey = (fp) => { const out = []; for (const v of fp) { const l = out[out.length - 1]; if (l && l[0] === v) l[1]++; else out.push([v, 1]); } return out.filter((x) => x[0] && x[1] >= 2).map((x) => x[0] + "x" + Math.min(40, x[1])).join(",") || "?"; };
// 软件名对上（音量表报的是进程名，眼睛报的是 UI Automation 的名字）
const ALIAS = [["weixin", "wechat", "微信"], ["kugou", "酷狗"], ["qqmusic", "qq音乐"], ["cloudmusic", "网易云"], ["qq", "tim"], ["dingtalk", "钉钉"], ["feishu", "lark", "飞书"]];
const appKey = (a) => { const s = String(a || "").toLowerCase().replace(/\.exe$/, ""); for (const g of ALIAS) if (g.some((x) => s.includes(x))) return g[0]; return s; };
const sameApp = (a, b) => !!a && !!b && appKey(a) === appKey(b);
// 16k 单声道 → WAV（PCM16）
function wav(f32, rate = SR) {
  const n = f32.length, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0, "ascii"); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVE", 8, "ascii"); b.write("fmt ", 12, "ascii"); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36, "ascii"); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(f32[i] * 32767))), 44 + i * 2);
  return b;
}
// 听写回来的话像不像在让人做事（像就要老师点「照做」才做）
const ASKY = /(帮我|帮忙|请你?|麻烦|给我|把.{1,20}(发|传|转|删|改|放|打开|关)|打开|关掉|关闭|发给|发一下|转发|删除|删掉|下载|播放|放一首|搜一下|搜索|提醒我|记得|安装|卸载|付款|转账)/;
const asksToDo = (t) => ASKY.test(String(t || ""));

function create(o = {}) {
  const drv = o.drv || {}, now = o.now || Date.now, log = o.log || (() => {}), sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const KEEP = (o.keepSec || 30) * SR;
  let on = false, loop = null, pulling = null, buf = new Float32Array(0), bufT0 = 0, tail = new Float32Array(0), tailT = 0;
  const frames = [], meters = new Map(), segs = new Map(), events = [], listeners = new Set();
  let floorHist = [], floor = -70, vol = { level: null, mute: null }, sessOk = false, holdKeep = 0;
  const stat = { chunks: 0, frames: 0, events: 0, errors: 0 };
  const emit = (ev) => { events.push(ev); if (events.length > 80) events.shift(); stat.events++; for (const f of listeners) { try { f(ev); } catch (e) {} } };

  function addFrames(chunk, t0) {
    // 接上上次剩下的一截，每 320 个点（20 毫秒）出一帧
    const x = new Float32Array(tail.length + chunk.length); x.set(tail); x.set(chunk, tail.length);
    const xt0 = tail.length ? tailT : t0;
    let off = 0;
    for (; off + N <= x.length; off += HOP) {
      const f = feat(x, off); f.t = xt0 + off / SR * 1000;
      frames.push(f); stat.frames++;
      floorHist.push(f.db); if (floorHist.length > 250) floorHist.shift();
      if (floorHist.length >= 25 && floorHist.length % 10 === 0) { const s = floorHist.slice().sort((a, b) => a - b); floor = Math.max(-90, Math.min(-40, s[Math.floor(s.length * 0.1)])); }
    }
    tail = x.slice(off); tailT = xt0 + off / SR * 1000;
    // 频谱只留最近 3 秒（指纹、减背景用），帧留最近 70 秒
    const cut = now() - 3000; for (const f of frames) { if (f.t >= cut) break; f.p = null; }
    while (frames.length && frames[0].t < now() - 70000) frames.shift();
  }
  // 每个软件的音量表：按 20 毫秒一格走状态机
  function stepApp(app, t, v) {
    let s = segs.get(app); if (!s) { s = { cur: null, quiet: 0 }; segs.set(app, s); }
    if (v > 0.012) {
      if (!s.cur) { s.cur = { app, t0: t, t1: t + BLK, peak: v, n: 0 }; emit({ type: "onset", app, t0: t, at: now() }); }
      s.cur.t1 = t + BLK; s.cur.peak = Math.max(s.cur.peak, v); s.cur.n++; s.quiet = 0;
      if (!s.cur.told && s.cur.t1 - s.cur.t0 >= 1600) { const k = judge(s.cur); if (k.kind === "music" || k.kind === "speech") { s.cur.told = k.kind; emit({ type: "start", app, kind: k.kind, conf: k.conf, t0: s.cur.t0, at: now(), why: k.why }); } }
    } else if (s.cur) {
      s.quiet++;
      if (s.quiet >= 22) { const seg = s.cur; s.cur = null; finish(seg); }
    }
  }
  function framesIn(t0, t1) { return frames.filter((f) => f.t >= t0 - 10 && f.t + N / SR * 1000 <= t1 + 40); }
  function others(app, t0, t1) { for (const [a, s] of segs) if (a !== app && s.cur && s.cur.t0 < t1) return a; for (const ev of events) if (ev.app !== app && ev.type === "sound" && ev.t0 < t1 && ev.t1 > t0) return ev.app; return null; }
  function judge(seg) { const F = framesIn(seg.t0, seg.t1); return classify(F, { dur: (seg.t1 - seg.t0) / 1000, floor }); }
  function finish(seg) {
    // 同时有别的软件在出声：认是什么声音时只看 500Hz 以上稳不稳（o.over）；做指纹时减掉它在这一段响起来之前 0.4 秒的平均频谱
    const F = framesIn(seg.t0, seg.t1), oth = others(seg.app, seg.t0, seg.t1);
    let bg = null;
    if (oth) { const B = frames.filter((f) => f.p && f.t >= seg.t0 - 420 && f.t < seg.t0 - 20); if (B.length >= 4) { bg = new Float32Array(B[0].p.length); for (const f of B) for (let i = 0; i < bg.length; i++) bg[i] += f.p[i] / B.length; } }
    const k = classify(F, { dur: (seg.t1 - seg.t0) / 1000, floor, over: !!oth });
    const ev = { type: "sound", app: seg.app, kind: k.kind, conf: k.conf, t0: seg.t0, t1: seg.t1, dur: Math.round((seg.t1 - seg.t0) / 10) / 100, peak: Math.round(seg.peak * 1000) / 1000, at: now(), why: k.why };
    if (k.kind === "chime" || k.kind === "click" || k.kind === "other") {
      const P = F.filter((f) => f.p);
      if (P.length >= 3) { ev.fp = fingerprint(P, bg); ev.key = fpKey(ev.fp); if (oth) ev.over = oth; }
    }
    if (seg.told) ev.was = seg.told;
    emit(ev);
  }
  async function pull() {
    if (pulling) return pulling;
    pulling = (async () => {
      if (!on || !drv.audio) return null;
      let r = null; try { r = await drv.audio(); } catch (e) { stat.errors++; log("听：取声音出错：" + e.message); return null; }
      if (!r || !r.pcm) return null;
      stat.chunks++;
      const pcm = r.pcm instanceof Float32Array ? r.pcm : Float32Array.from(r.pcm || []);
      if (r.vol) vol = { level: r.vol.level == null ? null : +r.vol.level, mute: r.vol.mute == null ? null : !!r.vol.mute };
      // 原始声音留最近 30 秒（收语音时留长一点）
      const keep = Math.max(KEEP, holdKeep);
      const nb = new Float32Array(Math.min(keep, buf.length + pcm.length)), drop = buf.length + pcm.length - nb.length;
      if (drop < buf.length) { nb.set(buf.subarray(drop)); nb.set(pcm, buf.length - drop); } else nb.set(pcm.subarray(drop - buf.length));
      bufT0 = (buf.length ? bufT0 : r.t0) + drop / SR * 1000; buf = nb;
      addFrames(pcm, r.t0);
      const sess = r.sess || null;
      if (sess && Object.keys(sess).length) sessOk = true;
      const nBlk = Math.ceil(pcm.length / (SR * BLK / 1000));
      if (sessOk) {
        const apps = new Set([...Object.keys(sess || {}), ...[...segs.keys()].filter((a) => a !== "?")]);
        for (let b = 0; b < nBlk; b++) for (const a of apps) { const arr = (sess || {})[a]; stepApp(a, r.t0 + b * BLK, arr ? arr[b] || 0 : 0); }
      } else {
        // 没有每个软件的音量表：就按总的声音切，软件写「?」
        for (let b = 0; b < nBlk; b++) { let m = 0; const i0 = b * SR * BLK / 1000; for (let i = i0; i < Math.min(pcm.length, i0 + SR * BLK / 1000); i++) m = Math.max(m, Math.abs(pcm[i])); stepApp("?", r.t0 + b * BLK, m > Math.pow(10, (floor + 12) / 20) ? m : 0); }
      }
      return r;
    })();
    try { return await pulling; } finally { pulling = null; }
  }
  async function start() {
    if (on) return true;
    if (!drv.listen || !drv.audio) return false;
    try { const r = await drv.listen(true); if (r === false || (r && r.ok === false)) return false; } catch (e) { log("听：打开回环录音没成：" + e.message); return false; }
    on = true;
    const tick = async () => { if (!on) return; try { await pull(); } catch (e) {} loop = setTimeout(tick, o.every || 200); if (loop.unref) loop.unref(); };
    tick();
    return true;
  }
  async function stop() { on = false; clearTimeout(loop); loop = null; try { if (drv.listen) await drv.listen(false); } catch (e) {} for (const [, s] of segs) s.cur = null; }
  // 这个软件现在在出声吗（正在进行的那一段）
  const active = (app) => { for (const [a, s] of segs) if ((!app || sameApp(a, app) || a === "?") && s.cur && s.cur.n >= 3) return { app: a, since: s.cur.t0, told: s.cur.told || null }; return null; };
  // 等这个软件出声（放音乐 / 放语音）：ms 里听到了要的那种就算
  async function expect({ app, kind = "any", ms = 2500, since } = {}) {
    if (!on) await start();
    if (!on) return { heard: null, why: "听不到：这台电脑上回环录音没打开" };
    const t0 = since || now();
    // 一段声音要静 0.44 秒才收尾：t0 以后才收尾的，声音可能早停了。这一段得是 t0 前后才响起来的、或者 t0 以后还响了 0.3 秒以上，才算「这时以后听到了」
    const fresh = (e) => e.at >= t0 && (e.type === "start" || (e.type === "sound" && (e.t0 >= t0 - 150 || e.t1 - t0 >= 300)));
    while (now() - t0 < ms) {
      await pull();
      const ev = events.find((e) => fresh(e) && (!app || sameApp(e.app, app) || e.app === "?") && (kind === "any" || e.kind === kind || e.was === kind));
      if (ev) return { heard: true, app: ev.app, kind: ev.kind, conf: ev.conf, ms: Math.max(0, Math.round(ev.t0 - t0)), mute: vol.mute, level: vol.level, ...(vol.mute ? { note: "那个软件在出声，但电脑静音了：你那边听不到" } : vol.level === 0 ? { note: "那个软件在出声，但音量是 0" } : {}) };
      // 还在响：响够 0.9 秒、认得出是音乐 / 说话就算；认不准的等到 1.6 秒再说（不够时间就按「声音」算）
      const ac = active(app), el = ac ? now() - ac.since : 0;
      if (ac && el >= 900 && (kind === "any" || kind === "music")) { const F = framesIn(ac.since, now()), k = classify(F, { dur: el / 1000, floor }), sure = k.kind === "music" || k.kind === "speech", late = now() - t0 > ms - 300; if ((kind === "any" && (sure || el >= 1600 || late)) || k.kind === kind) return { heard: true, app: ac.app, kind: k.kind, conf: k.conf, ms: Math.max(0, Math.round(ac.since - t0)), mute: vol.mute, level: vol.level, ...(vol.mute ? { note: "那个软件在出声，但电脑静音了：你那边听不到" } : {}) }; }
      await sleep(120);
    }
    const why = vol.mute ? "电脑静音了" : vol.level === 0 ? "音量是 0" : sessOk && app ? `${app} 没出声` : "没听到声音";
    return { heard: false, mute: vol.mute, level: vol.level, why };
  }
  // 等这个软件安静下来（点了暂停 / 停止）
  async function expectQuiet({ app, ms = 1500 } = {}) {
    if (!on) return { quiet: null };
    const t0 = now();
    while (now() - t0 < ms) { await pull(); if (!active(app)) return { quiet: true, ms: now() - t0 }; await sleep(120); }
    return { quiet: false };
  }
  // 收一段说话（语音消息）：等这个软件开始出声（waitMs），一直收到它停下来；返回 WAV
  async function capture({ app, since, waitMs = 3000, maxMs = 65000 } = {}) {
    if (!on) await start();
    if (!on) return { ok: false, why: "听不到：这台电脑上回环录音没打开" };
    holdKeep = 70 * SR;
    try {
      const t0 = since || now(); let seg = null;
      while (now() - t0 < waitMs + maxMs) {
        await pull();
        const done = events.find((e) => e.type === "sound" && e.at >= t0 && e.t0 >= t0 - 300 && (!app || sameApp(e.app, app) || e.app === "?"));
        if (done) { seg = done; break; }
        if (!active(app) && now() - t0 > waitMs) break;
        await sleep(120);
      }
      if (!seg) return { ok: false, why: active(app) ? "还在说，太长了" : `${app || "那个软件"}没出声` };
      const i0 = Math.max(0, Math.round((seg.t0 - 60 - bufT0) / 1000 * SR)), i1 = Math.min(buf.length, Math.round((seg.t1 + 60 - bufT0) / 1000 * SR));
      if (i1 - i0 < SR * 0.3) return { ok: false, why: "那段声音太短" };
      const pcm = buf.slice(i0, i1), over = others(seg.app, seg.t0, seg.t1);
      return { ok: true, wav: wav(pcm), secs: Math.round((i1 - i0) / SR * 10) / 10, kind: seg.kind, app: seg.app, ...(over ? { note: `${over} 同时也在出声，听写可能不准：先暂停一下它再听` } : {}) };
    } finally { holdKeep = 0; }
  }
  async function transcribe(w) {
    if (!o.hear) return { ok: false, why: "没装听写（在捞捞算力「打电话」里装一下就有）" };
    try { const t = String((await o.hear(w)) || "").trim(); return t ? { ok: true, text: t, asks: asksToDo(t) } : { ok: false, why: "听写回来是空的（可能不是说话、或者太小声）" }; }
    catch (e) { return { ok: false, why: "听写出错：" + e.message }; }
  }
  return {
    start, stop, pull, expect, expectQuiet, capture, transcribe, active,
    on: () => on, vol: () => ({ ...vol }), sessions: () => sessOk,
    events: (since = 0) => events.filter((e) => e.at >= since && e.type !== "onset").map((e) => ({ ...e })),
    onEvent: (f) => { listeners.add(f); return () => listeners.delete(f); },
    stats: () => ({ ...stat, floor: Math.round(floor), on, sessions: sessOk }),
  };
}

module.exports = { create, spectrum, feat, classify, fingerprint, fpSim, fpKey, wav, asksToDo, sameApp, appKey, midi, SR };
