// 轻量版声音的朗读引擎（Matcha-TTS 小模型 + vocos 声码器），不经过 sherpa-onnx，直接用 onnxruntime 的 WebAssembly 版跑
//   为什么：sherpa-onnx 遇到逗号就切开、一段超过 20 个字还在词中间硬切；小模型学的是整句，切碎了就念糊（同一个模型错字率 18% → 9% 左右）
//   好处：一整句一起念；不用装组件，Windows / Linux / 手机网页都是同一个 app/ort（速度和原生的差不多，念 1 秒约算 0.06 秒）
"use strict";
const DIG = "零一二三四五六七八九", UNIT = ["", "十", "百", "千"], BIG = ["", "万", "亿", "万亿"];
const digits = (s) => [...s].map((c) => DIG[c] || "").join("");
function int(s) {   // 整数 → 汉字
  s = s.replace(/^0+(?=\d)/, ""); if (s.length > 16) return digits(s); if (s === "0") return "零";
  const g = []; for (let e = s.length; e > 0; e -= 4) g.push(s.slice(Math.max(0, e - 4), e));
  let out = "";
  for (let i = g.length - 1; i >= 0; i--) {
    const v = +g[i]; if (!v) { if (out && !out.endsWith("零") && g.slice(0, i).some((x) => +x)) out += "零"; continue; }
    const d = g[i].padStart(4, "0"); let t = "";
    for (let k = 0; k < 4; k++) { const c = +d[k]; if (c) t += DIG[c] + UNIT[3 - k]; else if (t && !t.endsWith("零") && +d.slice(k)) t += "零"; }
    if (out && d[0] === "0" && !out.endsWith("零")) out += "零";
    out += t + BIG[i];
  }
  return out.replace(/^一十/, "十");
}
const num = (s) => { const [a, b] = String(s).split("."); return int(a || "0") + (b ? "点" + digits(b) : ""); };
function numbers(t) {
  return t.replace(/(\d),(?=\d{3}(?!\d))/g, "$1")
    .replace(/(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})(?!\d)/g, "$1年$2月$3日")
    .replace(/(?<!\d)(\d{4}|\d{2})(?=年(?!级|前|后|内|来|间|以|多|制))/g, (m) => digits(m))
    .replace(/(?<!\d)(\d{1,2})[:：](\d{2})(?::\d{2})?(?!\d)/g, (_, h, m) => num(h) + "点" + (m === "00" ? "" : (m[0] === "0" ? "零" : "") + num(+m) + "分"))
    .replace(/(?<!\d)(1[3-9]\d{9}|0\d{2,3}-?\d{7,8})(?!\d)/g, (m) => digits(m.replace(/\D/g, "")).replace(/一/g, "幺"))
    .replace(/(\d+(?:\.\d+)?)\s*%/g, (_, n) => "百分之" + num(n)).replace(/(\d+)\/(\d+)/g, (_, a, b) => num(b) + "分之" + num(a))
    .replace(/(\d+(?:\.\d+)?)\s*[-~～—–]+\s*(?=\d)/g, (_, a) => num(a) + "到")
    .replace(/(^|[^\d])[-−](\d)/g, "$1负$2")
    .replace(/(?<![\d.第])2(?=[个只条张本次遍位名种天年周件台杯道节课口双块支门家座岁倍])/g, "两")
    .replace(/(?<![\d.])0\d+(?![\d.])|(?<!\d)\d{17,}/g, digits).replace(/\d+(?:\.\d+)?/g, (m) => num(m)).replace(/[0-9%]/g, (c) => DIG[c] || "");
}
const PUNC = { "，": ",", "、": ",", "；": ",", "：": ",", ",": ",", ";": ",", ":": ",", "。": ".", ".": ".", "！": "!", "!": "!", "？": "?", "?": "?", "…": ".", "\n": "." };
function textOf(tokensTxt, lexiconTxt) {
  const id = new Map(), lex = new Map(); let maxw = 1;
  for (const l of tokensTxt.split(/\r?\n/)) { const i = Math.max(l.lastIndexOf(" "), l.lastIndexOf("\t")); if (i > 0) id.set(l.slice(0, i), +l.slice(i + 1)); }
  for (const l of lexiconTxt.split(/\r?\n/)) { const a = l.trim().split(/\s+/); if (a.length < 2 || lex.has(a[0])) continue; const v = a.slice(1).map((x) => id.get(x)); if (v.some((x) => x == null)) continue; lex.set(a[0], v); if (a[0].length > maxw) maxw = Math.min(10, a[0].length); }
  const MARK = new Set([",", ".", "!", "?"].map((p) => id.get(p)));
  // 一段话 → 几句，每句一串拼音编号；句子太长（读起来十几秒）才在最合适的逗号处分开
  function sentences(text, max = 42) {
    const t = numbers(String(text || "")), out = []; let cur = [], marks = [];
    const flush = (gap) => { while (cur.length && cur[cur.length - 1] === id.get(",")) cur.pop(); if (cur.some((x) => !MARK.has(x))) { if (!last(cur)) cur.push(id.get(".")); out.push({ ids: cur, gap }); } cur = []; marks = []; };
    const last = (a) => { const v = a[a.length - 1]; return [".", "!", "?"].find((p) => id.get(p) === v); };
    for (let i = 0; i < t.length;) {
      const p = PUNC[t[i]];
      if (p) { i++; if (!cur.length) continue; if (p === ",") { if (!marks.length || marks[marks.length - 1] !== cur.length) { cur.push(id.get(",")); marks.push(cur.length); } } else { while (cur[cur.length - 1] === id.get(",")) cur.pop(); cur.push(id.get(p)); flush(0.16); } continue; }
      let n = Math.min(maxw, t.length - i), v = null; for (; n > 0; n--) if ((v = lex.get(t.slice(i, i + n)))) break;
      if (v) { cur.push(...v); i += n; } else i++;
      if (cur.length > max) {   // 太长：退到中间附近的逗号；没有逗号就等到硬上限
        const k = marks.filter((x) => x >= 8).pop(); if (k) { const rest = cur.slice(k); cur = cur.slice(0, k); flush(0.05); cur = rest; } else if (cur.length > max * 1.6) flush(0);
      }
    }
    flush(0); return out;
  }
  return { sentences, size: lex.size };
}

// 把声码器给的频谱变回声音（1024 点、每次挪 256 点、汉宁窗、两头各补半个窗）
function istft(mag, x, y, bins, frames, n = 1024, hop = 256) {
  const win = new Float64Array(n); for (let i = 0; i < n; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  const len = (frames - 1) * hop + n, out = new Float64Array(len), sum = new Float64Array(len), re = new Float64Array(n), im = new Float64Array(n);
  const rev = new Uint32Array(n), lg = Math.log2(n); for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < lg; b++) if (i & (1 << b)) r |= 1 << (lg - 1 - b); rev[i] = r; }
  const cs = new Float64Array(n / 2), sn = new Float64Array(n / 2); for (let i = 0; i < n / 2; i++) { cs[i] = Math.cos((2 * Math.PI * i) / n); sn[i] = Math.sin((2 * Math.PI * i) / n); }
  for (let f = 0; f < frames; f++) {
    for (let k = 0; k < bins; k++) { const j = k * frames + f, a = mag[j] * x[j], b = k === 0 || k === n / 2 ? 0 : mag[j] * y[j]; re[rev[k]] = a; im[rev[k]] = b; if (k && k < n / 2) { re[rev[n - k]] = a; im[rev[n - k]] = -b; } }
    for (let s = 2; s <= n; s <<= 1) { const h = s >> 1, st = n / s; for (let i = 0; i < n; i += s) for (let k = 0; k < h; k++) { const c = cs[k * st], d = sn[k * st], p = i + k, q = p + h, tr = re[q] * c - im[q] * d, ti = re[q] * d + im[q] * c; re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti; } }
    const o = f * hop; for (let i = 0; i < n; i++) { out[o + i] += (re[i] / n) * win[i]; sum[o + i] += win[i] * win[i]; }
  }
  const r = new Float32Array(Math.max(0, len - n)); for (let i = 0; i < r.length; i++) { const w = sum[i + n / 2]; r[i] = w > 1e-11 ? out[i + n / 2] / w : 0; } return r;
}
// 掐掉句子两头的空白（各留一点点）
function trim(x, rate) { let a = 0, b = x.length; const w = Math.round(rate * 0.01), e = (i) => { let s = 0; for (let k = i; k < i + w; k++) s += x[k] * x[k]; return s / w; }; while (a + w < b && e(a) < 2e-5) a += w; while (b - w > a && e(b - w) < 2e-5) b -= w; const pad = Math.round(rate * 0.06); return x.subarray(Math.max(0, a - pad), Math.min(x.length, b + pad)); }

// o: { ort, model, vocoder（路径或 Uint8Array）, tokens, lexicon（文字内容）, noise, length, rate, threads }
async function create(o) {
  const ort = o.ort, opt = { executionProviders: [ort.lgNative ? "cpu" : "wasm"], graphOptimizationLevel: "all", ...(ort.lgNative ? { intraOpNumThreads: o.threads || 2 } : { extra: { session: { disable_prepacking: "1" } } }) };
  const T = textOf(o.tokens, o.lexicon); if (!T.size) throw new Error("词典是空的");
  const m = await ort.InferenceSession.create(o.model, opt), v = await ort.InferenceSession.create(o.vocoder, opt), rate = o.rate || 22050;
  const i64 = (a) => new ort.Tensor("int64", BigInt64Array.from(a, BigInt), a.length === 1 ? [1] : [1, a.length]), f32 = (x) => new ort.Tensor("float32", Float32Array.of(x), [1]);
  async function one(ids, speed) {
    const x = [1]; for (const i of ids) x.push(i, 1);   // 每个拼音前后都垫一个空位，和训练时一样
    const r = await m.run({ x: i64(x), x_length: i64([x.length]), noise_scale: f32(o.noise || 0.667), length_scale: f32((o.length || 1) / (speed || 1)) });
    const mel = r[m.outputNames[0]], s = await v.run({ [v.inputNames[0]]: mel }), g = (n, k) => s[n] || s[v.outputNames[k]], A = g("mag", 0);
    return istft(A.data, g("x", 1).data, g("y", 2).data, A.dims[1], A.dims[2]);
  }
  async function say(text, speed) {
    const S = T.sentences(text); if (!S.length) throw new Error("这一句没有能念的字");
    const parts = []; for (let i = 0; i < S.length; i++) { parts.push(trim(await one(S[i].ids, speed), rate)); if (S[i].gap && i < S.length - 1) parts.push(new Float32Array(Math.round(S[i].gap * rate))); }
    const all = new Float32Array(parts.reduce((n, p) => n + p.length, 0)); let k = 0; for (const p of parts) { all.set(p, k); k += p.length; }
    let peak = 0; for (const y of all) peak = Math.max(peak, Math.abs(y)); if (peak > 0.98) for (let i = 0; i < all.length; i++) all[i] *= 0.98 / peak;
    return { samples: all, sampleRate: rate };
  }
  return { say, rate, sentences: T.sentences };
}
module.exports = { create, textOf, numbers, istft };
