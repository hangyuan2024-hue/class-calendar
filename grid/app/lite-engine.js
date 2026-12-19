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
// 多音字看前后文：w 是切好的词，i 是其中一个单字，p 是字典音；返回该念的音
const NUMC = /^[一二三四五六七八九十百千万零两几半数\d]+$/, WHO = /^(我|你|他|她|它|您|咱|谁|何|我们|你们|他们|她们|它们|咱们|大家|自己|同学们|老师|学生|孩子|人们)$/;
function context(w, i, p, flag) {
  const c = w[i], a = w[i - 1] || "", b = w[i + 1] || "", b2 = b + (w[i + 2] || "");
  if (c === "地") return a.length >= 2 && b && !/[块片处个]$/.test(a) && flag(a) !== "n" && flag(b) !== "n" && !/^[上下里面]/.test(b) ? "de" : p;
  if (c === "得") return !a || WHO.test(a) || /^(还|就|总|也|必|都|可|只|又|先|真|非|便|才)$/.test(a) || /(必须|至少|恐怕|可能|大概)$/.test(a) ? "dei3" : "de";
  if (c === "为") {
    if (/(以|称|成|作|视|分|选|译|改|定|变|列|名|身|化|转|评|封|尊|誉|记|设|写|读|答案|结果|长|宽|高|重|时间|人数|日期|温度|面积|体积|距离|周长|半径|直径|速度|价格|主题|题目|单位)$/.test(a)) return "wei2";
    if (WHO.test(b)) return /^(人们|大家|我们)$/.test(b) && w.slice(i + 2).includes("所") ? "wei2" : "wei4";
    if (NUMC.test(b[0] || "") || /^[负正零约]/.test(b)) return "wei2";
    if (w.slice(i + 1, i + 5).includes("所")) return "wei2";
    return !a || w.slice(i + 2).some((x) => flag(x) === "v") ? "wei4" : "wei2";
  }
  if (c === "长") return /^(了|出|大|高|满|成|在|得|着|个|胖|草|叶|毛|牙|胡子|头发|痘|虫|势)/.test(b) && !NUMC.test(a) && !/(米|寸|尺|里|度|这么|那么|多么|很|太|更|最|较|不)$/.test(a) ? "zhang3" : p;
  if (c === "还") return /^(书|钱|车|债|款|清|给|你|我|他|她|人家|东西|一本|作业本)/.test(b) ? "huan2" : p;
  if (c === "只") return NUMC.test(a) || /[一二三四五六七八九十百千万]$/.test(a) || /^(这|那|哪|每|另|整|几|多少|若干)$/.test(a) ? "zhi1" : p;
  if (c === "数") return /^(一数|一下|数|到|出|了|着|完|清|不清|得|钱|星星)/.test(b) || a === "从" || (a === "一" && w[i - 2] === "数") ? "shu3" : p;
  if (c === "行") return NUMC.test(a) || /^(第|每|这|那|哪|换|空|首|末|上|下|同|分|两)$/.test(a) || /[一二三四五六七八九十]$/.test(a) ? "hang2" : p;
  if (c === "背") return /^(着|起|上|了个|个|书包|包|孩子|篓|他|她|我)/.test(b) ? "bei1" : p;
  if (c === "种") return NUMC.test(a) || /^(这|那|哪|每|某|各|多|另|此|何|该)$/.test(a) ? p : /^(了|着|过|下|上|在|树|花|菜|草|地|田|粮|瓜|豆|麦|稻|水稻|小麦|庄稼|蔬菜|玉米|满|好|植)/.test(b) ? "zhong4" : p;
  if (c === "教") return WHO.test(b) || /^(了|过|着|书|会|大家|小|语文|数学|英语|中文|高|初|一|两|几|什么|怎么|得|给|他|她|我|你)/.test(b) ? "jiao1" : p;
  if (c === "量") return /^(一|了|出|着|体温|身高|血压|尺寸|长度|角|完|好|量)/.test(b) || (a === "一" && w[i - 2] === "量") ? "liang2" : p;
  if (c === "转") return /^(圈|了一圈|起来|动|个不停|来转去|着圈)/.test(b) || /(绕|绕着|围着|打)$/.test(a) || /(绕着|围着|绕)/.test(w.slice(Math.max(0, i - 3), i).join("")) ? "zhuan4" : p;
  if (c === "盛") return /^(饭|汤|水|菜|粥|了|满|着|一|在)/.test(b) ? "cheng2" : p;
  if (c === "重") return NUMC.test(a) && /^(的|要|山|天|意|境|性|标准|含义|意思|身份)/.test(b) ? "chong2" : p;
  if (c === "倒") return /^(在|下|塌|闭|地|霉)/.test(b) || /^(摔|跌|绊|推|打|刮|吹|晕|病|累|撞|滑|压|扑|栽)$/.test(a) ? "dao3" : p;
  if (c === "了") return b2 === "" && /不$/.test(a) ? "liao3" : p;
  if (c === "着") return /^(睡|找不|睡不|听不|摸不|够不|用不|犯不|见不|猜|点|烧)$/.test(a) && !/^[\u4e00-\u9fff]/.test(b) ? "zhao2" : p;
  if (c === "削") return "xiao1";
  if (c === "觉") return /^(一|睡|大|午|个|一个|睡一|睡了|好)$/.test(a) && !/^(得|出|察)/.test(b) ? "jiao4" : p;
  return p;
}
function textOf(tokensTxt, lexiconTxt, wordsTxt) {
  const id = new Map(), lex = new Map(); let maxw = 1;
  for (const l of tokensTxt.split(/\r?\n/)) { const i = Math.max(l.lastIndexOf(" "), l.lastIndexOf("\t")); if (i > 0) id.set(l.slice(0, i), +l.slice(i + 1)); }
  for (const l of lexiconTxt.split(/\r?\n/)) { const a = l.trim().split(/\s+/); if (a.length < 2 || lex.has(a[0])) continue; const v = a.slice(1).map((x) => id.get(x)); if (v.some((x) => x == null)) continue; lex.set(a[0], v); if (a[0].length > maxw) maxw = Math.min(10, a[0].length); }
  // 词表（词 词频[词性] 拼音…）：按词频挑最通顺的切法。以前从左往右挑最长的词，「人都来了」会切成「人都」念 dū
  const W = new Map(); let total = 0; for (const l of String(wordsTxt || "").split(/\r?\n/)) { const a = l.split(" "); if (a.length < 2) continue; const f = parseInt(a[1], 10) || 1; W.set(a[0], { f: Math.log(f), g: /[nv]$/.test(a[1]) ? a[1].slice(-1) : "", p: a.length > 2 ? a.slice(2) : null }); total += f; }
  const LT = Math.log(total || 1), HAN = /[\u4e00-\u9fff]/, flag = (x) => (W.get(x) || {}).g || "";
  function cut(s) {
    const n = s.length, best = new Float64Array(n + 1), jump = new Uint8Array(n), out = [];
    for (let i = n - 1; i >= 0; i--) { best[i] = -Infinity; for (let k = 1; k <= 8 && i + k <= n; k++) { const x = W.get(s.substr(i, k)); if (!x && k > 1) continue; const v = (x ? x.f : 0) - LT + best[i + k]; if (v > best[i]) { best[i] = v; jump[i] = k; } } }
    for (let i = 0; i < n; i += jump[i]) out.push(s.substr(i, jump[i])); return out;
  }
  function pinyin(s) {   // 一串汉字 → [[编号…]…]，每个词一组（没有的字跳过）
    const w = cut(s), out = [];
    for (let i = 0; i < w.length; i++) {
      const one = (c) => { const x = W.get(c); return x && x.p ? x.p[0] : null; }, x = W.get(w[i]);
      let p = x && x.p ? x.p.slice() : [...w[i]].map(one); if (w[i].length === 1) p = [context(w, i, p[0], flag)];
      const v = p.map((y, k) => { const n = y == null ? undefined : id.get(y); if (n != null) return n; const z = lex.get(w[i][k]); return z ? z[0] : null; }).filter((y) => y != null); if (v.length) out.push(v);
    }
    return out;
  }
  const MARK = new Set([",", ".", "!", "?"].map((p) => id.get(p)));
  // 一段话 → 几句，每句一串拼音编号；句子太长（读起来十几秒）才在最合适的逗号处分开
  function sentences(text, max = 42) {
    const t = numbers(String(text || "")), out = []; let cur = [], marks = [];
    const flush = (gap) => { while (cur.length && cur[cur.length - 1] === id.get(",")) cur.pop(); if (cur.some((x) => !MARK.has(x))) { if (!last(cur)) cur.push(id.get(".")); out.push({ ids: cur, gap }); } cur = []; marks = []; };
    const last = (a) => { const v = a[a.length - 1]; return [".", "!", "?"].find((p) => id.get(p) === v); };
    for (let i = 0; i < t.length;) {
      const p = PUNC[t[i]];
      if (p) { i++; if (!cur.length) continue; if (p === ",") { if (!marks.length || marks[marks.length - 1] !== cur.length) { cur.push(id.get(",")); marks.push(cur.length); } } else { while (cur[cur.length - 1] === id.get(",")) cur.pop(); cur.push(id.get(p)); flush(0.16); } continue; }
      let todo = [];
      if (W.size && HAN.test(t[i])) { let e = i + 1; while (e < t.length && HAN.test(t[e])) e++; todo = pinyin(t.slice(i, e)); i = e; }
      else { let n = Math.min(maxw, t.length - i), v = null; for (; n > 0; n--) if ((v = lex.get(t.slice(i, i + n)))) break; if (v) todo.push(v); i += v ? n : 1; }
      for (const v of todo) { cur.push(...v); if (cur.length > max) {   // 太长：退到中间附近的逗号；没有逗号就等到硬上限
        const k = marks.filter((x) => x >= 8).pop(); if (k) { const rest = cur.slice(k); cur = cur.slice(0, k); flush(0.05); cur = rest; } else if (cur.length > max * 1.6) flush(0);
      } }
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

function wordsFile() { try { return require("fs").readFileSync(require("path").join(__dirname, "zh-words.txt"), "utf8"); } catch (e) { return ""; } }   // 没有词表就退回老办法
// o: { ort, model, vocoder（路径或 Uint8Array）, tokens, lexicon（文字内容）, noise, length, rate, threads }
const CH = 96, CT = 16;   // 一段多少帧、两头多带多少帧（1 帧约 12 毫秒）
async function create(o) {
  const ort = o.ort, opt = { executionProviders: [ort.lgNative ? "cpu" : "wasm"], graphOptimizationLevel: "all", ...(ort.lgNative ? { intraOpNumThreads: o.threads || 2 } : { extra: { session: { disable_prepacking: "1" } } }) };
  const T = textOf(o.tokens, o.lexicon, o.words != null ? o.words : wordsFile()); if (!T.size) throw new Error("词典是空的");
  const m = await ort.InferenceSession.create(o.model, opt), v0 = await ort.InferenceSession.create(o.vocoder, opt), v1 = o.vocoderFast ? await ort.InferenceSession.create(o.vocoderFast, opt) : null, rate = o.rate || 22050;
  const i64 = (a) => new ort.Tensor("int64", BigInt64Array.from(a, BigInt), a.length === 1 ? [1] : [1, a.length]), f32 = (x) => new ort.Tensor("float32", Float32Array.of(x), [1]);
  async function one(ids, speed, fast) {
    const v = fast && v1 ? v1 : v0;
    const x = [1]; for (const i of ids) x.push(i, 1);   // 每个拼音前后都垫一个空位，和训练时一样
    const r = await m.run({ x: i64(x), x_length: i64([x.length]), noise_scale: f32(o.noise || 0.667), length_scale: f32((o.length || 1) / (speed || 1)) });
    const mel = r[m.outputNames[0]], T = mel.dims[2], B = mel.dims[1];
    const run = async (t) => { const s = await v.run({ [v.inputNames[0]]: t }), g = (n, k) => s[n] || s[v.outputNames[k]]; return [g("mag", 0), g("x", 1), g("y", 2)]; };
    if (!v1 || v === v1 || T <= CH + CT) { const [A, x2, y2] = await run(mel); return istft(A.data, x2.data, y2.data, A.dims[1], A.dims[2]); }
    // 好声码器很占内存：长句切成一小段一小段算，两头多带一点前后文，接起来和整句算的一样
    let F = 0, bins = 0, mag, X, Y;
    for (let a = 0; a < T; a += CH) {
      const b = Math.min(T, a + CH), s = Math.max(0, a - CT), e = Math.min(T, b + CT), w = e - s, d = new Float32Array(B * w); for (let k = 0; k < B; k++) d.set(mel.data.subarray(k * T + s, k * T + e), k * w);
      const [A, x2, y2] = await run(new ort.Tensor("float32", d, [1, B, w])), f = A.dims[2], more = f - w; if (!mag) { bins = A.dims[1]; F = T + more; mag = new Float32Array(bins * F); X = new Float32Array(bins * F); Y = new Float32Array(bins * F); }
      const n = b - a + (b === T ? more : 0); for (let k = 0; k < bins; k++) for (const [to, from] of [[mag, A.data], [X, x2.data], [Y, y2.data]]) to.set(from.subarray(k * f + a - s, k * f + a - s + n), k * F + a);
    }
    return istft(mag, X, Y, bins, F);
  }
  async function say(text, speed, fast) {
    const S = T.sentences(text); if (!S.length) throw new Error("这一句没有能念的字");
    const parts = []; for (let i = 0; i < S.length; i++) { parts.push(trim(await one(S[i].ids, speed, fast), rate)); if (S[i].gap && i < S.length - 1) parts.push(new Float32Array(Math.round(S[i].gap * rate))); }
    const all = new Float32Array(parts.reduce((n, p) => n + p.length, 0)); let k = 0; for (const p of parts) { all.set(p, k); k += p.length; }
    let peak = 0; for (const y of all) peak = Math.max(peak, Math.abs(y)); if (peak > 0.98) for (let i = 0; i < all.length; i++) all[i] *= 0.98 / peak;
    return { samples: all, sampleRate: rate };
  }
  return { say, rate, sentences: T.sentences };
}
module.exports = { create, textOf, numbers, istft, VER: "p2" };   // VER：注音办法改了就加一，服务器上存的旧声音不再用
