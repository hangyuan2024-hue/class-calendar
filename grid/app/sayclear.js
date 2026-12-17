// 捞小智 · 把话说清楚（轻量版、完整版、老师的声音都用它）
//   · readable(text)：轻量版小模型只学过汉字，碰到「PPT」「AI」「C++」会念出怪音 → 先换成读得出来的字；符号换成停顿或汉字
//   · clarify(wav)：小模型念出来的声音发闷（1～8kHz 弱，字的轮廓不清楚）→ 量一量差多少补多少，再把音量拉到一样大
//     差得少就补得少：已经清楚的声音基本不动，处理两遍也不会越来越尖
"use strict";

const LET = { A: "诶", B: "必", C: "西", D: "地", E: "伊", F: "艾付", G: "记", H: "艾尺", I: "爱", J: "杰", K: "克诶", L: "艾欧", M: "艾姆", N: "恩", O: "欧", P: "批", Q: "克优", R: "阿尔", S: "艾斯", T: "踢", U: "优", V: "维", W: "达不溜", X: "艾克斯", Y: "歪", Z: "贼" };
// 课堂上、软件里常见的英文：照大家平时的念法
const WORDS = { ai: "诶艾", ok: "欧克诶", word: "沃德", excel: "伊克赛欧", powerpoint: "泡沃泡因特", windows: "温斗斯", office: "欧菲斯", python: "派森", java: "加瓦", javascript: "加瓦斯克瑞普特", c: "西", "c++": "西加加", "c#": "西夏普", email: "伊妹儿", "e-mail": "伊妹儿", wifi: "歪fai", "wi-fi": "歪fai", app: "诶批批", claude: "克劳德", blender: "布兰德", photoshop: "佛头夏普", linux: "里纳克斯", github: "吉特哈布", git: "吉特", google: "谷歌", chrome: "克柔姆", edge: "艾及", deepseek: "迪普西克", qwen: "千问", chatgpt: "恰特记批踢", hello: "哈喽", world: "沃欧德", hi: "嗨", bye: "拜", yes: "耶斯", no: "诺", and: "安德", or: "欧尔", printf: "普润特艾付", print: "普润特", scanf: "斯看艾付", main: "没因", int: "因特", float: "弗漏特", double: "达波", char: "恰尔", string: "斯俊", for: "佛", while: "外欧", if: "伊付", else: "艾欧斯", return: "瑞特恩", void: "沃伊德", include: "因克路德", class: "克拉斯", public: "帕布里克", static: "斯达提克", new: "纽", true: "处", false: "佛欧斯", null: "纳欧", array: "额瑞", list: "里斯特", map: "麦普", key: "克伊", value: "外柳", node: "诺德", tree: "吹", stack: "斯达克", queue: "克优", hash: "哈希", bug: "巴格", debug: "迪巴格", demo: "迪某", team: "踢木", sin: "赛因", cos: "扣赛因", tan: "探进特", log: "捞格", lim: "里米特", max: "麦克斯", min: "敏", pi: "派", web: "外布", server: "色沃", mysql: "麦艾斯克优艾欧", vue: "维优", react: "瑞艾克特", offer: "欧佛", vip: "维爱批", logo: "漏够", ppt: "批批踢", pptx: "批批踢艾克斯", nfc: "恩艾付西", usb: "优艾斯必" };
// 不认识的长单词：按音节凑个大概（辅音 + 元音）
const ON = { b: "b", c: "k", d: "d", f: "f", g: "g", h: "h", j: "j", k: "k", l: "l", m: "m", n: "n", p: "p", r: "r", s: "s", t: "t", v: "w", w: "w", y: "y", z: "z", x: "s", q: "k" };
const SY = { b: ["巴", "贝", "比", "波", "布"], k: ["卡", "克", "奇", "科", "库"], d: ["达", "德", "迪", "多", "杜"], f: ["法", "费", "菲", "佛", "夫"], g: ["嘎", "格", "吉", "戈", "古"], h: ["哈", "赫", "希", "霍", "胡"], j: ["加", "杰", "吉", "乔", "朱"], l: ["拉", "勒", "里", "罗", "鲁"], m: ["马", "梅", "米", "莫", "姆"], n: ["纳", "内", "尼", "诺", "努"], p: ["帕", "佩", "皮", "坡", "普"], r: ["拉", "瑞", "里", "罗", "鲁"], s: ["萨", "塞", "西", "索", "斯"], t: ["塔", "特", "提", "托", "图"], w: ["瓦", "维", "威", "沃", "乌"], y: ["亚", "耶", "伊", "约", "尤"], z: ["扎", "泽", "齐", "佐", "祖"] };
const BARE = { b: "布", k: "克", d: "德", f: "夫", g: "格", h: "赫", j: "吉", l: "欧", m: "姆", n: "恩", p: "普", r: "尔", s: "斯", t: "特", w: "夫", y: "伊", z: "兹" };
const VI = { a: 0, e: 1, i: 2, o: 3, u: 4, y: 2 }, VO = ["阿", "艾", "伊", "欧", "乌"];
const spell = (w) => [...w.toUpperCase()].map((c) => LET[c] || "").join("");
function word(w) {
  const k = w.toLowerCase();
  if (WORDS[k]) return WORDS[k].replace("fai", "发");
  if (w.length <= 5 || w === w.toUpperCase() || !/[aeiouy]/i.test(w)) return spell(w.slice(0, 12));
  let s = k.replace(/tion/g, "xen").replace(/ph/g, "f").replace(/ck/g, "k").replace(/th/g, "s").replace(/sh|ch/g, "q").replace(/qu/g, "k").replace(/([a-z])\1/g, "$1").replace(/([^aeiou])e$/, "$1"), out = "";
  for (let i = 0; i < s.length;) {
    if (s.startsWith("xen", i)) { out += "申"; i += 3; continue; }
    if (VI[s[i]] != null && s[i] !== "y") { out += VO[VI[s[i]]]; while (i < s.length && /[aeiou]/.test(s[i])) i++; continue; }
    const on = s[i] === "q" ? "q" : ON[s[i]]; i++; if (!on) continue;
    if (i < s.length && /[aeiouy]/.test(s[i])) { out += on === "q" ? ["恰", "切", "奇", "乔", "丘"][VI[s[i]]] : SY[on][VI[s[i]]]; while (i < s.length && /[aeiouy]/.test(s[i])) i++; }
    else out += on === "q" ? "奇" : BARE[on];
  }
  return out;
}
const HAN = "\u4e00-\u9fff";
function readable(text) {
  let t = String(text || "").normalize("NFKC")
    .replace(/https?:\/\/\S+|www\.\S+/gi, "网址").replace(/[\w.+-]+@[\w.-]+\.\w+/g, "邮箱地址")
    .replace(/\(公式\)/g, "，公式，")
    .replace(/\b([A-Za-z])\(([A-Za-z])\)/g, "$1 $2").replace(/\)(?=[\u4e00-\u9fff])/g, "")   // O(n)、f(x)；「AI（捞小智）生成」后半个括号不停顿
    .replace(/(\d|[a-z])\s*\^\s*2/gi, "$1的平方").replace(/²/g, "的平方")
    .replace(/(\d+(?:\.\d+)?)\s*(km|cm|mm|kg|ml|℃|°C)(?![a-z])/gi, (_, n, u) => n + ({ km: "千米", cm: "厘米", mm: "毫米", kg: "千克", ml: "毫升" }[u.toLowerCase()] || "摄氏度"))
    .replace(/C\+\+|c\+\+/g, "西加加").replace(/C#/g, "西夏普")
    .replace(/[A-Za-z]+(?:-[A-Za-z]+)*/g, (w) => (WORDS[w.toLowerCase()] ? word(w) : w.split("-").map((x) => {
      // 「myPPT」「HelloWorld」拆开念
      return x.split(/(?<=[a-z])(?=[A-Z])/).map(word).join("");
    }).join("")))
    .replace(/>=|≥/g, "大于等于").replace(/<=|≤/g, "小于等于").replace(/!=|≠/g, "不等于").replace(/={1,3}/g, "等于").replace(/\+/g, "加").replace(/[×*]/g, "乘").replace(/÷/g, "除以").replace(/</g, "小于").replace(/>/g, "大于").replace(/℃/g, "摄氏度").replace(/&/g, "和").replace(/@/g, "艾特")
    .replace(new RegExp(`([零一二三四五六七八九十百千])\\s*[~～—–-]+\\s*(?=[零一二三四五六七八九十百千])`, "g"), "$1到")
    .replace(/[“”"‘’'「」『』《》〈〉【】\[\]{}]/g, "").replace(/[()（）·•|/\\、:：;；~～—–…_-]+/g, "，").replace(/,/g, "，").replace(/\?/g, "？").replace(/!/g, "！").replace(/\./g, "。")
    .replace(new RegExp(`[^${HAN}0-9，。？！\\s%]`, "g"), "").replace(/\s+/g, "");
  t = t.replace(/[，。？！]{2,}/g, (m) => (/[。？！]/.exec(m) || ["，"])[0]).replace(/^[，。？！]+/, "");
  if (!t) return "";
  return /[。？！]$/.test(t) ? t : t.replace(/，$/, "") + "。";
}

// ---------- 声音：补清晰度、拉平音量 ----------
function readWav(b) {
  if (b.length < 44 || b.toString("ascii", 0, 4) !== "RIFF") return null;
  let p = 12, f = null;
  while (p + 8 <= b.length) {
    const id = b.toString("ascii", p, p + 4), n = b.readUInt32LE(p + 4);
    if (id === "fmt ") f = { fmt: b.readUInt16LE(p + 8), ch: b.readUInt16LE(p + 10), rate: b.readUInt32LE(p + 12), bits: b.readUInt16LE(p + 22) };
    if (id === "data" && f) { if (f.bits !== 16 || f.ch !== 1) return null; const e = Math.min(b.length, p + 8 + n), m = (e - p - 8) >> 1, x = new Float64Array(m); for (let i = 0; i < m; i++) x[i] = b.readInt16LE(p + 8 + i * 2) / 32768; return { x, rate: f.rate }; }
    p += 8 + n + (n & 1);
  }
  return null;
}
function writeWav(x, rate) {
  const b = Buffer.alloc(44 + x.length * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(x[i] * 32767))), 44 + i * 2);
  return b;
}
function biquad(x, [b0, b1, b2, a0, a1, a2]) {
  const y = new Float64Array(x.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
  for (let i = 0; i < x.length; i++) { const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v; }
  return y;
}
const W = (f, r) => (2 * Math.PI * f) / r;
const hp = (f, r, q = 0.707) => { const w = W(f, r), c = Math.cos(w), a = Math.sin(w) / (2 * q); return [(1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + a, -2 * c, 1 - a]; };
const lp = (f, r, q = 0.707) => { const w = W(f, r), c = Math.cos(w), a = Math.sin(w) / (2 * q); return [(1 - c) / 2, 1 - c, (1 - c) / 2, 1 + a, -2 * c, 1 - a]; };
const peak = (f, r, db, q) => { const A = Math.pow(10, db / 40), w = W(f, r), c = Math.cos(w), a = Math.sin(w) / (2 * q); return [1 + a * A, -2 * c, 1 - a * A, 1 + a / A, -2 * c, 1 - a / A]; };
const power = (x) => { let s = 0; for (const v of x) s += v * v; return s / (x.length || 1); };
const band = (x, r, a, b) => power(biquad(biquad(x, hp(a, r)), lp(Math.min(b, r * 0.49), r)));
// 正常说话时，这几段比低频（100～900Hz）低多少分贝；中心频率、宽度、最多补多少
const TARGET = [[1000, 2000, -9, 1450, 1.0, 7], [2000, 4000, -13, 2900, 0.95, 8], [4000, 8000, -16.5, 5600, 0.9, 7]];
function measure(x, rate) { const lo = band(x, rate, 100, 900) || 1e-12; return TARGET.map(([a, b]) => 10 * Math.log10(band(x, rate, a, b) / lo + 1e-12)); }
function clarify(buf) {
  let w = null; try { w = readWav(buf); } catch (e) {}
  if (!w || w.x.length < w.rate * 0.15) return buf;
  const p0 = power(w.x); if (p0 < 1e-8) return buf;   // 没声音：不放大噪声
  let x = biquad(w.x, hp(70, w.rate));
  for (let k = 0; k < 2; k++) { const m = measure(x, w.rate); TARGET.forEach(([, , t, f, q, cap], i) => { const g = Math.min(cap / (k + 1), (t - m[i]) * 0.75); if (f < w.rate * 0.45 && g > 0.8) x = biquad(x, peak(f, w.rate, g, q)); }); }
  // 字和字之间的底噪别跟着放大；整体音量拉到一样（响的地方轻轻压住，不破音）
  const n = Math.max(1, Math.round(w.rate * 0.02)), fr = []; for (let i = 0; i < x.length; i += n) fr.push(Math.sqrt(power(x.subarray(i, i + n))));
  const loud = fr.filter((v) => v > Math.max(...fr) * 0.12), rms = Math.sqrt(loud.reduce((s, v) => s + v * v, 0) / loud.length), g = Math.min(6, 0.14 / (rms || 1)), floor = rms * 0.02;
  const gate = fr.map((v) => (v >= floor ? 1 : Math.max(0.35, v / floor)));
  for (let i = 0; i < x.length; i++) { const p = i / n - 0.5, a = Math.max(0, Math.min(fr.length - 1, Math.floor(p))), b = Math.min(fr.length - 1, a + 1), t = Math.max(0, Math.min(1, p - a)); const v = x[i] * g * (gate[a] * (1 - t) + gate[b] * t), m = Math.abs(v); x[i] = m > 0.6 ? Math.sign(v) * (0.6 + 0.35 * Math.tanh((m - 0.6) / 0.35)) : v; }
  const e = Math.min(x.length >> 1, Math.round(w.rate * 0.006)); for (let i = 0; i < e; i++) { x[i] *= i / e; x[x.length - 1 - i] *= i / e; }
  return writeWav(x, w.rate);
}
// 念得对不对（听写回来和原文比）：按字比错了多少；只比汉字
const han = (s) => String(s || "").replace(new RegExp(`[^${HAN}]`, "g"), "");
function cer(a, b) {
  a = han(a); b = han(b); if (!a) return 0;
  let p = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const q = [i]; for (let j = 1; j <= b.length; j++) q.push(Math.min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (a[i - 1] !== b[j - 1] ? 1 : 0))); p = q; }
  return p[b.length] / a.length;
}
module.exports = { readable, clarify, cer, han, measure: (buf) => { const w = readWav(buf); return w && measure(w.x, w.rate); }, VER: "c1" };
