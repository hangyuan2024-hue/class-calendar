// 我的课 · 文字处理（不调用大模型）：找相似、拆题、认老师强调的话、读字幕
"use strict";
// 截断：公式 $…$ 和图片记号 〔图…〕 要么整个留下，要么整个不要
function clipM(s, n) { s = String(s == null ? "" : s); if (s.length <= n) return s; s = s.slice(0, n); const a = s.lastIndexOf("〔"); if (a >= 0 && s.indexOf("〕", a) < 0) s = s.slice(0, a); if ((s.match(/\$/g) || []).length % 2) s = s.slice(0, s.lastIndexOf("$")); return s; }
// ---------- 找相似（BM25，中文按两个字一组，英文数字按词） ----------
const STOP = new Set("的了是在和有我你他她它们这那个就都也不一上下中为与及或等把被对从到以而其之于呢吗啊吧嗯哦呃".split(""));
function grams(s) {
  const out = []; s = String(s || "").replace(/〔图[^〕]*〕/g, " ").replace(/\\[a-zA-Z]+/g, " ").toLowerCase().normalize("NFKC");
  for (const m of s.matchAll(/[a-z_][a-z0-9_+#]*|\d+(?:\.\d+)?|[\u4e00-\u9fff]+/g)) {
    const w = m[0];
    if (/^[\u4e00-\u9fff]/.test(w)) { if (w.length === 1) { if (!STOP.has(w)) out.push(w); } else for (let i = 0; i + 1 < w.length; i++) { if (STOP.has(w[i]) && STOP.has(w[i + 1])) continue; out.push(w.slice(i, i + 2)); } }
    else out.push(w);
  }
  // 程序里的写法也算「词」：*p++、(*p)++、a[i]、*(a+i)、&a……（变量名不管叫什么都一样）
  if (/[*&\[+\-=<>%]/.test(s)) for (const [re, g] of CODE) { const n = (s.match(re) || []).length; for (let i = 0; i < Math.min(n, 2); i++) out.push(g, g); }
  return out;
}
const ID = "[a-z_]\\w{0,11}";
const CODE = [["\\*\\s*" + ID + "\\s*\\+\\+", "§*v++"], ["\\(\\s*\\*\\s*" + ID + "\\s*\\)\\s*\\+\\+", "§(*v)++"], [ID + "\\s*\\[\\s*\\w+\\s*\\](?!\\s*=\\s*[{\"])", "§v[i]"], ["\\*\\s*\\(\\s*" + ID + "\\s*\\+", "§*(v+i)"], ["(?<![&\\w])&\\s*" + ID, "§&v"], ["(?<![\\w)*])\\*\\s*" + ID + "(?!\\s*[\\w,;)=+(])", "§*v"], ["(?<![+*)\\w])" + ID + "\\s*\\+\\s*1(?!\\d)", "§v+1"], ["->", "§->"], ["\\bfor\\s*\\(", "§for("], ["\\bwhile\\s*\\(", "§while("], ["%[dfsc]", "§%d"], ["==", "§=="]].map(([r, g]) => [new RegExp(r, "g"), g]);
function index(docs) {   // docs: [文字…]（每份可以是 {t, w}：w 倍权重的标题）
  const N = docs.length, tf = [], df = new Map(), len = [];
  for (const d of docs) { const m = new Map(); let n = 0; for (const p of Array.isArray(d) ? d : [{ t: d, w: 1 }]) for (const g of grams(p.t)) { m.set(g, (m.get(g) || 0) + (p.w || 1)); n += p.w || 1; } tf.push(m); len.push(n); for (const g of m.keys()) df.set(g, (df.get(g) || 0) + 1); }
  const avg = len.reduce((a, b) => a + b, 0) / (N || 1) || 1, idf = (g) => Math.log(1 + (N - (df.get(g) || 0) + 0.5) / ((df.get(g) || 0) + 0.5));
  // 每份文档的分；ceil：这句话能拿到的满分的大概（用来判断「够不够像」）
  function score(text) {
    const q = new Map(); for (const g of grams(text)) q.set(g, Math.min(3, (q.get(g) || 0) + 1));
    const s = new Float64Array(N); let ceil = 0;
    for (const [g, n] of q) { if (!df.has(g)) { ceil += 1.2 * n; continue; } const w = idf(g) * Math.sqrt(n); ceil += w * 1.6; for (let i = 0; i < N; i++) { const f = tf[i].get(g); if (f) s[i] += (w * f * 2.2) / (f + 1.2 * (0.25 + (0.75 * len[i]) / avg)); } }
    return { s, ceil: ceil || 1 };
  }
  function top(text, k = 5) { const { s, ceil } = score(text); return [...s.keys()].filter((i) => s[i] > 0).sort((a, b) => s[b] - s[a]).slice(0, k).map((i) => ({ i, score: s[i], rel: Math.min(1, s[i] / ceil) })); }
  return { score, top, N };
}

// ---------- 录音按知识点对齐：老师多半按顺序讲，所以不光看这一句像谁，还看前后 ----------
//   segs：[文字…]；pts：[[{t,w}…]…]（按课件顺序）→ 每一段对应第几个知识点（-1：闲话、点名这些，对不上）
function align(segs, pts, opt = {}) {
  const P = pts.length, n = segs.length; if (!P || !n) return segs.map(() => ({ p: -1, score: 0 }));
  const ix = index(pts), none = opt.none || 1.6, stay = 0, next = opt.next || 0.9, jump = opt.jump || 2.6;
  const E = segs.map((t) => { const { s, ceil } = ix.score(t), e = new Float64Array(P + 1); for (let i = 0; i < P; i++) e[i] = Math.min(14, s[i]) * Math.min(1, s[i] / ceil / 0.14);   /* 一句话里只碰巧有一两个字对得上的，不算 */ e[P] = none; return e; });
  // 前后各看一段，短句子不容易跑偏
  const S = E.map((e, i) => { const o = Float64Array.from(e); for (const d of [-1, 1]) if (E[i + d]) for (let k = 0; k < P; k++) o[k] += 0.35 * E[i + d][k]; return o; });
  let prev = S[0].slice(); const back = [];
  for (let t = 1; t < n; t++) {
    const cur = new Float64Array(P + 1), b = new Int16Array(P + 1); let bi = 0; for (let k = 1; k <= P; k++) if (prev[k] > prev[bi]) bi = k;
    for (let k = 0; k <= P; k++) { let v = prev[k] - stay, f = k; const g = prev[bi] - (k === P || bi === P ? 1.1 : jump); if (g > v) { v = g; f = bi; } if (k > 0 && k < P && prev[k - 1] - next > v) { v = prev[k - 1] - next; f = k - 1; } cur[k] = v + S[t][k]; b[k] = f; }
    back.push(b); prev = cur;
  }
  let k = 0; for (let i = 1; i <= P; i++) if (prev[i] > prev[k]) k = i;
  const r = new Array(n); for (let t = n - 1; t >= 0; t--) { r[t] = k === P ? { p: -1, score: 0 } : { p: k, score: +E[t][k].toFixed(2) }; if (t) k = back[t - 1][k]; }
  return r;
}

// ---------- 老师强调 ----------
const EMPH = [
  [/(期末|期中|考试|试卷|卷子)[^。，]{0,12}(会考|要考|必考|常考|考到|出现|出题|考这)|(这|它)[^。，]{0,8}(会考|要考|必考|常考|是考点|考点)|(每年|年年|往年)[^。，]{0,8}考|(会|要|必|常|喜欢|爱)考(的|这|它|这个)?/, 3, "说到考试"],
  [/(一定|必须|务必|千万)[^。，]{0,6}(要|得|记|会|掌握|注意|别|不要)|(重点|关键)(是|在于|就是|来了|内容|掌握)|(非常|特别|很|最)(重要|关键)|划(一下)?重点/, 2, "强调重点"],
  [/(容易|经常|老是|总是|很多(同学|人))[^。，]{0,8}(错|忘|搞混|弄混|混淆)|易错|(别|不要)(写错|忘|搞混|弄反)|注意(了|一下|看|啊|这)/, 1.5, "容易错"],
  [/(再|我再)(说|讲|强调|重复)一(遍|次|下)|(记住|记一下|记下来|背下来|背一下)/, 1.5, "反复讲"],
];
const NOTEXAM = /(不考|不会考|不用考|不作要求|不做要求|了解(一下)?就(行|可以|好))/;
function emphasis(t) { const s = String(t || ""); if (NOTEXAM.test(s)) return { score: -2, why: "说了不考" }; let sc = 0, why = ""; for (const [re, w, n] of EMPH) if (re.test(s)) { if (w > sc) why = n; sc = Math.max(sc, w) + (sc ? 0.5 : 0); } return { score: sc, why }; }

// ---------- 读字幕 / 带时间的文字稿（srt、vtt、「00:12:30 老师：……」） ----------
const sec = (s) => { const a = String(s).replace(",", ".").split(":").map(Number); return a.reduce((x, y) => x * 60 + y, 0); };
function transcript(txt) {
  const T = String(txt || "").replace(/\r/g, ""), out = [];
  if (/-->/.test(T)) { for (const b of T.split(/\n\s*\n/)) { const m = /(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d+)?)\s*-->\s*(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d+)?)[^\n]*\n([\s\S]+)/.exec(b); if (m) out.push({ t0: sec(m[1]), t1: sec(m[2]), text: m[3].replace(/<[^>]+>/g, "").replace(/\n/g, " ").trim() }); } }
  else {
    const L = T.split("\n"), re = /^\s*[\[(（【]?(\d{1,2}:\d{2}(?::\d{2})?)[\])）】]?\s*(.*)$/; let cur = null;
    for (const l of L) { const m = re.exec(l), n = /^(.{1,12}?)\s+(\d{1,2}:\d{2}(?::\d{2})?)\s*$/.exec(l); if (m) { cur = { t0: sec(m[1]), text: m[2].trim() }; out.push(cur); } else if (n) { cur = { t0: sec(n[2]), text: "" }; out.push(cur); } else if (cur && l.trim()) cur.text += (cur.text ? " " : "") + l.trim(); }
    out.forEach((x, i) => { x.t1 = out[i + 1] ? Math.max(x.t0 + 1, out[i + 1].t0) : x.t0 + 15; });
  }
  const ok = out.filter((x) => x.text && isFinite(x.t0)); if (ok.length < 2) return null;
  // 碎句合成十几秒一段
  const r = []; for (const x of ok) { const p = r[r.length - 1]; if (p && x.t1 - p.t0 <= 18 && p.text.length + x.text.length < 110) { p.t1 = x.t1; p.text += (/[。！？，,.!?]$/.test(p.text) ? "" : "，") + x.text; } else r.push({ ...x }); }
  return r;
}

// ---------- 把一份复习题拆成一道一道 ----------
const CN = "一二三四五六七八九十";
const TYPE = [[/判断|对错|正误|true\s*(or|\/)\s*false/i, "judge"], [/(多|不定)(项)?选/, "multi"], [/(单|选择|单项选)|choice/i, "choice"], [/填空|fill in/i, "blank"], [/程序|编程|代码|改错|写出.*(结果|输出)|读程/, "code"], [/计算|求解|证明|综合|应用|大题|解答/, "solve"], [/简答|问答|名词|论述|解释/, "short"]];
const typeOf = (s) => { for (const [re, t] of TYPE) if (re.test(s)) return t; return ""; };
const OP = /^\s*[（(]?([A-Ha-h])\s*[、.．:：)）]/;
// 各种写法先理成一种：全角字母、Markdown 勾选题、目录里的点线
function tidy(txt) {
  const L = String(txt || "").replace(/\r/g, "").replace(/\u3000/g, " ").replace(/\t/g, " ").replace(/[Ａ-Ｈ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).split("\n").map((l) => l.replace(/\s+$/, "")), out = []; let k = 0, a = "";
  const end = () => { if (k && a) out.push("答案：" + a); k = 0; a = ""; };
  for (const l of L) { const m = /^\s*[-*+]?\s*\[([ xX√])\]\s*(.+)$/.exec(l); if (m && k < 8) { const c = "ABCDEFGH"[k++]; if (m[1] !== " ") a += c; out.push(c + ". " + m[2]); continue; } if (k && !l.trim()) continue; end(); if (/(\.{6,}|…{3,}|·{6,})\s*\d*\s*$/.test(l)) continue; const h = /^\s*#{1,6}\s+(.*)$/.exec(l); out.push(h ? (/^\d{1,3}\s*[、.．]/.test(h[1]) ? h[1] : "\u0001" + h[1]) : l); } end(); return out;
}
// 公式、图片先换成一个记号再拆题，不然 $P(A)+P(B)$ 会被当成选项 A、B
function questions(txt) {
  const keep = [], T0 = String(txt || "").replace(/\$[^$\n]+\$|〔[^〕\n]*〕/g, (m) => { const i = keep.push(m) - 1; return "\ue000" + String.fromCharCode(0xe100 + (i % 1000), 0xe600 + Math.floor(i / 1000)); }), back = (s) => String(s).replace(/\ue000([\ue100-\ue4e7])([\ue600-\ue6ff])/g, (m, a, b) => keep[a.charCodeAt(0) - 0xe100 + 1000 * (b.charCodeAt(0) - 0xe600)] || "");
  return questions0(T0).map((q) => ({ ...q, stem: back(q.stem), answer: back(q.answer), explain: back(q.explain), options: q.options.map((o) => ({ ...o, t: back(o.t) })) }));
}
function questions0(txt) {
  const L = tidy(txt);
  let given = false, sect = "", keys = [], inKey = false, last = 0, was = 0, loose = []; const qs = []; let cur = null;
  const secRe = new RegExp(`^\\s*((?:试题|大题|第|part|section)?\\s*[${CN}IVX\\d]{1,4}\\s*[、.．:：章部大题]+|[（(][${CN}]{1,3}[)）])\\s*(.{0,60})$`, "i"), bare = /^\s*(单项?选择?|多项?选择?|不定项?选择?|选择|判断|填空|简答|问答|名词解释|论述|计算|证明|编程|程序|改错|解答|应用)题?\s*([（(:：].{0,60})?$/, qRe = /^\s*(?:第\s*)?(\d{1,3})\s*(?:题)?\s*(?:[、.．:：]|(?<!\()[)）])\s*(.*)$/, q2 = /^\s*[（(]\s*(\d{1,3})\s*[)）]\s*(.*)$/;
  const ansHead = /^\s*(参考|标准)?\s*(答案|解答|参考答案|答案与解析|答案及解析)\s*[:：]?\s*$/, isSec = (l) => { const s = secRe.exec(l); return typeOf(l) && !/[？?]$/.test(l) && ((s && (!/^\s*\d/.test(l) || (/题|choice|true/i.test(l) && l.length < 30 && /^\s*\d{1,2}\s*[、.．]\s*(单|多|选择|判断|填空|简答|名词|计算|编程|程序|改错)\S{0,4}题/.test(l)))) || (bare.test(l) && l.trim().length < 60)); };
  const flush = () => { if (loose.length) qs.push(...unnumbered(loose, sect)); loose = []; };
  // 题干里自己带的「1. 2. 3.」小问：后面还有接着上一题的编号，说明这个 1 不是新的一题
  const isSub = (i) => { for (let j = i + 1; j < L.length && j < i + 60; j++) { if (isSec(L[j])) return false; const m = qRe.exec(L[j]); if (m && +m[1] === last + 1 && last > 1) return true; } return false; };
  for (let i = 0; i < L.length; i++) {
    const raw = L[i], l = raw.trim(); if (!l) { if (cur && !inKey) cur.raw.push(""); continue; }
    if (l[0] === "\u0001") { const h = l.slice(1).trim(); if (!ansHead.test(h)) { flush(); cur = null; if (inKey && !/^\s*[一二三四五六七八九十]/.test(h) && !typeOf(h)) inKey = false; if (typeOf(h)) sect = typeOf(h); was = last || was; last = 0; continue; } }   // 文档里的标题：上一题到这里为止
    if (ansHead.test(l.replace(/^\u0001/, "")) && (qs.length > 1 || loose.length > 3)) { flush(); inKey = true; last = 0; sect = ""; continue; }
    // 「参考答案：1. A  2. B」写在一行里的
    const ik = !inKey && qs.length > 1 && /^\s*(?:参考)?(?:答案|解答)(?:与解析|及解析)?\s*[:：]\s*(1\s*[、.．:：)）\-—~～].*)$/.exec(l); if (ik && /[^\d]2\s*[、.．:：)）]|1\s*[-—~～]\s*\d/.test(ik[1])) { inKey = true; keys.push(ik[1]); continue; }
    if (inKey) { keys.push(l); continue; }
    if (/括号[内里中]?(的)?[为是]/.test(l) && l.length < 60) { given = /答案/.test(l) && !/待选|选项/.test(l); continue; }
    if (isSec(l)) { flush(); sect = typeOf(l); cur = null; was = last || was; last = 0; continue; }
    const m = qRe.exec(l) || (!cur || cur.alt ? q2.exec(l) : null), n = m ? +m[1] : 0;
    // 新的一题：编号要接得上（免得把题干里的「1.」「2.」当成新题）
    if (m && (n === last + 1 || (!last && n === was + 1) || (n === 1 && !(last > 1 && isSub(i))) || (n > last && n <= last + 3)) && !/^\d+(\.\d+)?\s*$/.test(l) && !/^\d+\.\d/.test(l)) { if (!cur) loose = []; cur = { no: n, kind: sect, raw: [m[2]], alt: !qRe.exec(l), given }; qs.push(cur); last = n; continue; }
    if (cur) cur.raw.push(raw); else if (sect) loose.push(raw);
  }
  flush(); const key = answerKey(keys), X = qs.map((q) => ({ q, x: one(q.raw.join("\n"), q.kind) })).filter(({ x }) => x.stem.includes("\ue000") || x.stem.replace(/\s/g, "").length >= 4), hit = pair(X.map(({ q }) => q), key);
  const out = X.map(({ q, x }, i) => {
    x.no = q.no; x.kind = x.options.length ? (q.kind === "multi" || x.answer.length > 1 ? "multi" : "choice") : (q.kind === "choice" || q.kind === "multi" ? guess(x.stem) : q.kind) || typeOf(x.stem.slice(0, 20)) || guess(x.stem);
    if (!x.options.length && !x.answer && q.given) inline(x, q.kind, true);
    const k = hit[i]; if (!x.answer && !x._in && k && fit(x, k.a)) x.answer = k.a; if (x.num && /^\s*[（(]?[1-8][)）]?\s*$/.test(x.answer)) x.answer = "ABCDEFGH"[x.answer.replace(/\D/g, "") - 1]; delete x.num; if (x.options.length && /^[a-h]+$/.test(x.answer)) x.answer = x.answer.toUpperCase(); if (x.options.length && x.kind === "choice" && /^[A-H]{2,}$/.test(x.answer)) x.kind = "multi";
    if (!x.options.length && !x.answer && !x._in) inline(x, q.kind, q.given);
    if (x.kind === "judge" && /^(对|正确|√|✓|T|true|是)$/i.test(x.answer)) x.answer = "对"; else if (x.kind === "judge" && /^(错|错误|×|✗|F|false|否)$/i.test(x.answer)) x.answer = "错"; return x;
  });
  // 填空题括号里本来就有字：整份都这样才当成答案，免得把普通括号当成空
  const B = out.filter((x) => x._in); const nb = X.filter(({ q }) => q.kind === "blank").length; for (const x of B) if (x._in.g || (x._in.b && B.length >= 2 && B.length >= nb * 0.6)) { x.answer = x._in.a; x.stem = x._in.s; x.kind = "blank"; } for (const x of out) delete x._in; return out;
}
// 统一的答案配到哪道题：按「编号从头开始」分成一组一组，整组整组地对，一份文件里有两套卷子也不会配串
function pair(Q, K) {
  const out = []; if (!K.length) return out; if (K.length === Q.length && K.every((k, i) => k.no === i + 1)) return K.slice();
  const cut = (L) => { const g = []; L.forEach((x, i) => { if (!i || x.no <= L[i - 1].no || (x.kind !== undefined && x.kind !== L[i - 1].kind && x.no === 1)) g.push([]); g[g.length - 1].push([x, i]); }); return g; }, A = cut(Q), B = cut(K), top = (g) => g[g.length - 1][0].no;
  let best = null; for (let d = 0; d <= Math.max(0, A.length - B.length); d++) { let sc = 0; B.forEach((b, j) => { const a = A[d + j]; if (!a) sc += b.length; else { const n = new Set(a.map((x) => x[0].no)); sc += b.filter((x) => !n.has(x[0].no)).length + Math.abs(top(a) - top(b)) * 0.5; } }); if (!best || sc < best.sc) best = { d, sc }; }
  if (best.sc > K.length * 0.4) return out; B.forEach((b, j) => { const a = A[best.d + j]; if (!a || Math.abs(top(a) - top(b)) > 1) return; const m = new Map(b.map((x) => [x[0].no, x[0]])); for (const [q, i] of a) if (m.has(q.no)) out[i] = m.get(q.no); }); return out;
}
// 答案和题型对不对得上：选择题要字母，问答题不会只有一个字母
const fit = (x, a) => { const t = String(a).trim(); return x.options.length ? (/^[A-Ha-h、,，\s]{1,12}/.test(t) && t.toUpperCase().charCodeAt(0) - 65 < x.options.length) || (x.num && /^[（(]?[1-8]/.test(t)) : x.kind === "judge" ? /^(对|错|√|×|✓|✗|T|F|正确|错误|是|否)/i.test(t) : !/^[A-Ha-h]{1,5}$/.test(t); };
// 答案写在题目括号里的：「…特点是（高精度）」「……。（√）」「（甲；乙；丙）」
function inline(x, kind, given) {
  const j = /[（(]\s*(√|×|✓|✗|对|错|T|F)\s*[)）]/.exec(x.stem); if (j && (kind === "judge" || !kind)) { x.kind = "judge"; x.answer = j[1]; x.stem = x.stem.replace(j[0], "（　）"); return; }
  const LS = x.stem.split("\n"), tail = LS.length > 1 && LS[LS.length - 1].trim().replace(/[。.]$/, "").split(/[；;]/).map((s) => s.trim()).filter(Boolean); if (tail && tail.length >= 3 && tail.length <= 8 && tail.every((s) => s.length <= 24) && (kind === "choice" || kind === "multi")) { x.options = tail.map((t, i) => ({ k: "ABCDEFGH"[i], t })); x.stem = LS.slice(0, -1).join("\n"); x.kind = kind; return; }   // 选项写成一行「4；5；7；以上都行」
  const G = [...x.stem.matchAll(/[（(]([^（）()]{1,60})[)）]/g)]; if (!G.length || !["blank", "choice", "multi"].includes(kind) || /_{2,}|[（(]\s*[)）]/.test(x.stem)) return;
  const list = G.length === 1 && G[0][1].split(/[；;]/).map((s) => s.trim()).filter(Boolean); if (list && list.length >= 2 && list.length <= 8 && kind !== "blank" && !given) { x.options = list.map((t, i) => ({ k: "ABCDEFGH"[i], t })); x.kind = kind; x.stem = x.stem.replace(G[0][0], "（　）"); return; }
  x._in = { g: given, b: kind === "blank", a: G.map((g) => g[1].trim()).join("；"), s: x.stem.replace(/[（(]([^（）()]{1,60})[)）]/g, "（　　）") };
}
// 有「单选题」「判断题」小标题，但每道题前面没写题号：靠选项 A 又出现了来分
function unnumbered(L, kind) {
  const out = [], add = (a) => { const t = a.join("\n").trim(); if (t) out.push({ no: out.length + 1, kind, raw: [t], loose: 1 }); };
  if (kind === "judge" || kind === "blank") { for (const l of L) if (l.trim().length >= 8 && (kind === "judge" || /_{2,}|[（(][^（）()]{0,40}[)）]/.test(l))) add([l.trim()]); return out; }
  if (kind !== "choice" && kind !== "multi") return out;
  const at = L.map((l) => (OP.exec(l) || [])[1]).map((c) => c && c.toUpperCase()), A = at.map((c, i) => (c === "A" ? i : -1)).filter((i) => i >= 0); if (!A.length) return out; let from = 0;
  A.forEach((a, n) => { let e = L.length; if (n + 1 < A.length) { let o = a; for (let i = a; i < A[n + 1]; i++) if (at[i]) o = i; e = A[n + 1]; for (let i = o + 1; i < A[n + 1]; i++) if (L[i].trim() && (/[\u4e00-\u9fff]{4}|_{2,}|[（(]\s*[)）]|[?？:：]\s*$/.test(L[i]) && !/^\s{4,}/.test(L[i]))) { e = i; break; } } add(L.slice(from, e)); from = e; }); return out;
}
const guess = (s) => (/[（(]\s*[)）]\s*[。.]?$/.test(s) ? "judge" : /_{2,}|＿{2,}|[（(]\s{2,}[)）]/.test(s) ? "blank" : /#include|printf|cout|void |int main|def |print\(/.test(s) ? "code" : "short");
// 选项：A. B. C. D.，（A）（B），小写 a. b. c.，一行一个或挤在一行
function cut4(t) {
  const run = (re, low) => { const pos = []; let w = low ? 97 : 65; for (const m of t.matchAll(re)) if (m[1].charCodeAt(0) === w) { pos.push({ k: String.fromCharCode(w - (low ? 32 : 0)), i: m.index, e: m.index + m[0].length }); w++; } return pos; };
  let p = run(/(?<=^|[\s\n])([A-H])\s*[、.．:：)）]\s*/g); const q = run(/[（(]\s*([A-H])\s*[)）]\s*/g); if (q.length > p.length && q.length >= 3) p = q; if (p.length >= 3) return p;
  const tight = run(/(?:(?<=^|[\s\n])(?=A)|(?<=[^A-Za-z0-9])(?=[B-H]))([A-H])\s*[.．、]\s*/g); if (tight.length >= 4) return tight; if (p.length >= 2) return p; const l = run(/(?<=^|[\s\n])([a-h])\s*[.．、)）]\s*/g, true); return l.length >= 3 ? l : [];
}
function one(raw, kind) {
  let t = raw.replace(/\n{2,}/g, "\n").trim(), answer = "", explain = "";
  const ex = /(?:^|\n)\s*[【\[（(]?\s*(解析|详解|分析)\s*[】\])）]?\s*[:：]?\s*([\s\S]+)$/.exec(t); if (ex) { explain = ex[2].trim(); t = t.slice(0, ex.index).trim(); }
  const an = /(?:^|\n|[\s。；;.])[【\[（(]?\s*(参考答案|正确答案|标准答案|答案|答|解)\s*[】\])）]?\s*[:：]\s*([\s\S]*)$/.exec(t); if (an) { answer = an[2].trim(); t = t.slice(0, an.index).trim(); } if (/^略[。.]?$/.test(answer)) answer = "";
  t = t.replace(/[［\[]\s*([A-H]?)\s*[］\]]\s*$/, (m, a) => { if (a && !answer) answer = a; return ""; }).trim();   // 题库常在最后留一个「［　］」填答案
  const options = []; let pos = cut4(t), num = false; if (!pos.length && (kind === "choice" || kind === "multi")) { const p = [...t.matchAll(/(?<=^|\n)\s*[（(]([1-8])[)）]\s*/g)].filter((m, i) => +m[1] === i + 1); if (p.length >= 3 && p.every((m, i) => t.slice(m.index + m[0].length, p[i + 1] ? p[i + 1].index : undefined).trim())) { pos = p.map((m, i) => ({ k: "ABCDEFGH"[i], i: m.index, e: m.index + m[0].length })); num = true; } }
  if (pos.length >= 2) { const code = /[{};]/.test(t); pos.forEach((p, i) => { let o = t.slice(p.e, pos[i + 1] ? pos[i + 1].i : undefined); o = code && /\n/.test(o.trim()) ? o.replace(/\s+$/, "") : o.replace(/\s+/g, " ").trim(); options.push({ k: p.k, t: o.replace(/[\s|]+$/, "").trim() }); }); t = t.slice(0, pos[0].i).trim(); }
  if (options.length && !answer) { const m = /[（(]\s*([A-H]{1,6})\s*[)）]/.exec(t); if (m) { answer = m[1]; t = t.replace(m[0], "（　）"); } }
  if (options.length && !answer) { const m = /[:：?？。]\s*([a-hA-H]{1,5})$/.exec(t); if (m) { answer = m[1]; t = t.slice(0, m.index + 1); } }   // 「下列叙述错误的是：d」
  if (options.length && answer) { const m = /^[^A-Ha-h]*([A-Ha-h][A-Ha-h、,，\s]*)/.exec(answer); if (m) { if (!explain && answer.length > m[0].length + 4) explain = answer.slice(m[0].length).trim(); answer = m[1].toUpperCase().replace(/[^A-H]/g, ""); } }
  return { ...(num ? { num } : {}), stem: t, options, answer: answer.slice(0, 4000), explain: explain.slice(0, 4000) };
}
// 卷子最后统一给的答案：「1-5 ABCDA」「1. A 2. B」「1 C 2 D」「1、xxx」，或者一行题号一行答案的表
function answerKey(L) {
  const out = [], toks = (l) => l.split(/[\s|]+/).filter((x) => x && !/^(题号|答案|题|号)$/.test(x)); let nums = null;
  for (const l of L) {
    if (new RegExp(`^\\s*[${CN}]{1,3}\\s*[、.．]`).test(l)) continue;   // 「三、编程题」这种小标题
    const k = toks(l); if (k.length > 1 && k.every((x) => /^\d{1,3}[.、]?$/.test(x))) { nums = k.map((x) => parseInt(x, 10)); continue; } if (nums && k.length === nums.length && k.every((x) => /^([A-Ha-h]{1,6}|√|×|对|错|T|F)$/.test(x))) { k.forEach((c, i) => out.push({ no: nums[i], a: c })); nums = null; continue; } nums = null;
    const r = /^\s*(\d{1,3})\s*[-~—–]\s*(\d{1,3})\s*[、.．:：]?\s*([A-H\s√×对错TF]+)$/.exec(l); if (r) { const a = r[3].replace(/\s/g, ""); if (a.length === +r[2] - +r[1] + 1) { [...a].forEach((c, i) => out.push({ no: +r[1] + i, a: c })); continue; } }
    const many = [...l.matchAll(/(\d{1,3})\s*[、.．:：)）]?\s*([A-H]{1,6}|[a-h]{1,6}|√|×|对|错|T|F)(?=\s|$|[,，;；|])/g)]; if (many.length > 1 && many.reduce((n, m) => n + m[0].length, 0) > l.replace(/\s/g, "").length * 0.6) { many.forEach((m) => out.push({ no: +m[1], a: m[2] })); continue; }
    const m = /^\s*(\d{1,3})\s*[、.．:：)）]\s*(.+)$/.exec(l); if (m) out.push({ no: +m[1], a: m[2].trim() }); else if (out.length && !typeOf(l)) out[out.length - 1].a += "\n" + l;
  } return out;
}

// ---------- 没有大模型时也能整理：课件标题就是知识点 ----------
const JUNK = /^(目录|contents?|谢谢|感谢|thank|q\s*&\s*a|参考文献|课后作业|作业|小结|本章小结|本节小结|复习|回顾|提问|讨论|思考题?|例题?\s*\d*|练习)\s*[:：！!]?$/i;
function outline(pages) {   // [{page, text}] → [{chapter, title, pages, summary}]
  const pts = []; let chapter = "";
  // 「*p = 10;」「--i」「-1」开头的符号是内容，不是列表的点
  const clean = (l) => l.replace(/^[\s•·▪●○■□◆➢✓—–]+/, "").replace(/^#{1,6}\s+/, "").replace(/^\[[ xX]\]\s*/, "").replace(/^[*\-](?:\s+(?![a-z]\s*=)|(?=[\u4e00-\u9fff]))/, "").trim();
  // 每一页都有的页眉页脚不算标题
  const freq = new Map(); for (const p of pages) for (const l of new Set(p.text.split("\n").map(clean))) if (l) freq.set(l, (freq.get(l) || 0) + 1);
  const common = (l) => pages.length >= 6 && freq.get(l) > pages.length * 0.4;
  for (const p of pages) {
    const ls = p.text.split("\n").map(clean).filter((l) => l && !common(l) && !/^(第\s*)?\d{1,3}(\s*页)?(\s*\/\s*(共\s*)?\d+\s*页?)?$/.test(l) && !/(\.{6,}|…{3,})\s*\d*$/.test(l)); if (!ls.length) continue;
    const ch = ls.slice(0, 3).find((l) => /^第\s*[一二三四五六七八九十\d]+\s*[章讲]/.test(l) && l.length < 40);
    if (ch && ls.join("").length < 120) { chapter = ch.replace(/\s+/g, " "); continue; } if (ch) chapter = ch.replace(/\s+/g, " ");
    const okT = (l) => l !== ch && /[\u4e00-\u9fff]{2}|[a-z]{3}/i.test(l) && !/[，,；;、]$|^[，。；）)]|^[A-Da-d]\s*[.．、)）]|〔公式〕|[{};]\s*$/.test(l) && (l.length <= 34 || /^.{2,24}[：:]/.test(l)); let t = ls.slice(0, 6).find(okT) || ls.find((l) => l !== ch && l.length <= 34 && /[\u4e00-\u9fffa-z]/i.test(l)) || ls[0].slice(0, 30); if (t.length > 34) t = (/^(.{2,24}?)[：:](?=.{6,})/.exec(t) || [0, t])[1]; t = t.split(" | ")[0];   // 半句话、选项、代码不当标题；「湘军的组建：1853 年……」只取冒号前面 t = t.replace(/[（(]?(续|续上|\d\s*\/\s*\d)[)）]?$/, "").trim();
    const base = t.replace(/^[\d.．、\s]+/, ""), prev = pts[pts.length - 1];
    if (JUNK.test(base)) { if (prev) prev.pages.push(p.page); continue; }
    if (prev && prev.key === base) prev.pages.push(p.page); else pts.push({ key: base, chapter, title: clipM(t, 40), pages: [p.page], summary: brief(ls.filter((l) => l !== t && l !== ch)) });
  }
  return pts.map(({ key, ...x }) => x);
}
// 摘课件里的前几行当说明：整行地取，不从半句断开
function brief(ls) { let s = ""; for (const l of ls.filter((l) => !/^[\w\s*&=<>(),;{}\[\]+\-"%\\'/.#:!|]+$/.test(l))) { if (s && s.length + l.length > 110) break; s += (s ? "\n" : "") + clipM(l, 160); } return s; }
// 没有课件、只有录音：先按时间切，每块取最有代表性的词当名字
function outlineTalk(segs, mins = 8) {
  const blocks = []; for (const s of segs) { const i = Math.floor(s.t0 / (mins * 60)); (blocks[i] = blocks[i] || []).push(s); }
  const B = blocks.filter(Boolean), df = new Map(); const G = B.map((b) => { const m = new Map(); for (const g of grams(b.map((x) => x.text).join(" "))) m.set(g, (m.get(g) || 0) + 1); for (const g of m.keys()) df.set(g, (df.get(g) || 0) + 1); return m; });
  return B.map((b, i) => { const w = [...G[i]].filter(([g]) => g.length > 1).map(([g, n]) => [g, n * Math.log((B.length + 1) / df.get(g))]).sort((a, c) => c[1] - a[1]).slice(0, 3).map((x) => x[0]); return { chapter: "", title: "第 " + (i + 1) + " 段：" + (w.join("、") || "讲课"), pages: [], summary: b.map((x) => x.text).join("").slice(0, 80), segs: b }; });
}
module.exports = { clipM, grams, index, align, emphasis, transcript, questions, outline, outlineTalk };
