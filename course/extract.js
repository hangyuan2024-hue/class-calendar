/* 我的课 · 在你的设备上把资料读成文字（PDF、PPT、Word、文字稿、字幕），只把文字和页面小图传上去，原文件不上传
 *   Extract.read(file, onStep) → { kind: "slides" | "questions" | "audio", pages: [{page, text}], segs, image(n) → Blob, unit: "页" | "段" } */
(function () {
  "use strict";
  const V = "../learn/mindmap/vendor/pdfjs/";
  const ext = (n) => (/\.([a-z0-9]+)$/i.exec(n || "") || ["", ""])[1].toLowerCase();
  const AUDIO = /^(mp3|m4a|wav|aac|amr|ogg|opus|flac|wma|mp4|mov|webm|m4b|3gp)$/;
  async function pdf(file, step) {
    const lib = await import(new URL(V + "build/pdf.mjs", document.baseURI).href); lib.GlobalWorkerOptions.workerSrc = new URL(V + "build/pdf.worker.poly.mjs", document.baseURI).href;
    const u = (p) => new URL(V + p, document.baseURI).href, task = lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), cMapUrl: u("cmaps/"), cMapPacked: true, standardFontDataUrl: u("standard_fonts/"), wasmUrl: u("wasm/"), isEvalSupported: false, enableXfa: false }), doc = await task.promise;
    const pages = [], n = Math.min(doc.numPages, 600);
    for (let i = 1; i <= n; i++) {
      const p = await doc.getPage(i), c = await p.getTextContent(), lines = [];
      for (const it of c.items) { if (!it.str) { if (it.hasEOL && lines.length) lines[lines.length - 1].end = true; continue; } const y = it.transform[5], h = Math.abs(it.transform[3]) || 10, l = lines[lines.length - 1]; if (l && !l.end && Math.abs(l.y - y) < h * 0.5) { l.s += (it.transform[4] - l.x > h * 0.35 ? " " : "") + it.str; l.x = it.transform[4] + it.width; l.h = Math.max(l.h, h); } else lines.push({ y, h, s: it.str, x: it.transform[4] + it.width }); if (it.hasEOL) lines[lines.length - 1].end = true; }
      pages.push({ page: i, text: lines.map((l) => l.s.trim()).filter(Boolean).join("\n") }); p.cleanup(); if (i % 4 === 0 || i === n) step(i, n);
    }
    return { pages, unit: "页", image: async (k, big) => { const p = await doc.getPage(k), v0 = p.getViewport({ scale: 1 }), v = p.getViewport({ scale: big ? Math.min(6, big / Math.max(v0.width, v0.height)) : Math.min(2.5, 1100 / Math.max(v0.width, v0.height * 0.75)) }), cv = document.createElement("canvas"); cv.width = v.width; cv.height = v.height; await p.render({ canvasContext: cv.getContext("2d", { alpha: false }), viewport: v, background: "#fff" }).promise; p.cleanup(); const b = await new Promise((r) => cv.toBlob(r, "image/jpeg", 0.72)); cv.width = cv.height = 0; return b; }, close: () => task.destroy() };
  }
  let zipLib; const zip = () => zipLib || (zipLib = new Promise((ok, bad) => { const s = document.createElement("script"); s.src = "vendor/jszip.min.js"; s.onload = () => ok(window.JSZip); s.onerror = () => bad(new Error("解压的组件没加载出来，刷新再试")); document.head.append(s); }));
  const xml = (s) => new DOMParser().parseFromString(s, "application/xml"), tags = (n, t) => [...n.getElementsByTagNameNS("*", t)];
  async function pptx(file, step) {
    const z = await (await zip()).loadAsync(file), P = z.file("ppt/presentation.xml"); if (!P) throw new Error("这个 PPT 打不开，换成 PDF 再传");
    const rel = {}; tags(xml(await z.file("ppt/_rels/presentation.xml.rels").async("string")), "Relationship").forEach((r) => (rel[r.getAttribute("Id")] = r.getAttribute("Target").replace(/^\/?(ppt\/)?/, "ppt/")));
    const K = picker(z), used = new Map(), ids = tags(xml(await P.async("string")), "sldId").map((s) => rel[s.getAttribute("r:id") || s.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id")]).filter(Boolean), pages = [];
    for (let i = 0; i < ids.length && i < 600; i++) {
      const f = z.file(ids[i]); if (!f) continue; const d = xml(await f.async("string")), ti = [], rest = [];
      for (const sp of tags(d, "sp")) { const ph = tags(sp, "ph")[0], isT = ph && /title/i.test(ph.getAttribute("type") || ""); if (ph && /^(sldNum|dt|ftr)$/.test(ph.getAttribute("type") || "")) continue; const go = (n) => { let s = ""; for (const c of n.childNodes) { if (c.localName === "oMath") s += math(c); else if (c.localName === "Fallback") continue; else if (c.localName === "t") { const q = kid(c.parentNode, "rPr"), b = +at(q, "baseline"), v = /wingding/i.test(at(kid(q, "sym"), "typeface")) ? wing(c.textContent) : c.textContent; s += b > 0 ? pow(v, 1) : b < 0 ? pow(v, 0) : v; } else if (c.localName === "br") s += "\n"; else if (c.nodeType === 1) s += go(c); } return s; }, t = tags(sp, "p").map(go).filter((x) => x.trim()).join("\n"); if (t) (isT ? ti : rest).push(t); }
      for (const tr of tags(d, "tr")) rest.push(tags(tr, "tc").map((c) => tags(c, "t").map((x) => x.textContent).join("")).join(" | "));
      const R = await rels(z, ids[i].replace(/([^/]+)$/, "_rels/$1.rels")), pic = []; for (const g of [...tags(d, "pic"), ...tags(d, "graphicFrame").filter((x) => tags(x, "oleObj").length)]) { const b = tags(g, "blip")[0], o = tags(g, "oleObj")[0], e = tags(g, "ext").find((x) => at(x, "cx")), w = e ? +at(e, "cx") / K.EMU : 0, h = e ? +at(e, "cy") / K.EMU : 0, ip = b && R[at(b, "embed")], op = o && R[at(o, "id")]; let t = ""; if (op && z.file(op)) t = Formula.ole(await z.file(op).async("uint8array")); if (!t && ip && /\.wmf$/i.test(ip) && z.file(ip)) t = Formula.wmf(await z.file(ip).async("uint8array")); if (t && ok(t)) { pic.push("$" + t.replace(/\s*\n\s*/g, " ") + "$"); continue; } if (ip) { used.set(ip, (used.get(ip) || 0) + 1); if (w > 60 && h > 40) pic.push({ ip, w, h }); } }
      pages.push({ page: i + 1, text: [...ti, ...rest].join("\n"), pic }); if (i % 8 === 0) step(i + 1, ids.length);
    }
    // 每页都有的校徽、底图不要
    for (const p of pages) { for (const x of p.pic) { if (typeof x === "string") p.text += "\n" + x; else if (used.get(x.ip) <= Math.max(2, pages.length * 0.15)) { const k = Math.min(1, 560 / x.w), t = await K.img(x.ip, x.w * k, x.h * k); if (/:/.test(t)) p.text += "\n" + t; } } delete p.pic; }
    return { pages, unit: "页", pics: K.pics };
  }
  const at = (n, k) => { if (!n) return ""; for (const a of n.attributes) if (a.localName === k) return a.value; return ""; }, kid = (n, t) => n && [...n.childNodes].find((x) => x.localName === t);
  // 上标下标：N 的平方写成 N^2，不然「O(N2)」「2k」意思就变了
  const pow = (t, up) => { const x = t.trim(); return !x || x.length > 6 || /[\u4e00-\u9fff〔]/.test(x) ? t : /^\s*/.exec(t)[0] + (up ? "^" : "_") + (x.length > 1 ? "{" + x + "}" : x) + /\s*$/.exec(t)[0]; };
  // 符号字体：文件里存的是字母 p，显示出来是 π
  const SYM = Object.fromEntries([..."ABCDEFGHIKLMNOPQRSTUWXYZabcdefghiklmnopqrstuwxyzVJjv"].map((c, i) => [c, "ΑΒΧ∆ΕΦΓΗΙΚΛΜΝΟΠΘΡΣΤΥΩΞΨΖαβχδεφγηικλμνοπθρστυωξψζςϑφϖ"[i]])), SY2 = { 0xa3: "≤", 0xb3: "≥", 0xb1: "±", 0xb4: "×", 0xb8: "÷", 0xb9: "≠", 0xbb: "≈", 0xa5: "∞", 0xb0: "°", 0xd6: "√", 0xd7: "⋅", 0xae: "→", 0xac: "←", 0xde: "⇒", 0xdb: "⇔", 0xce: "∈", 0xcf: "∉", 0xc7: "∩", 0xc8: "∪", 0xc6: "∅", 0xcc: "⊂", 0xca: "⊃", 0xcd: "⊆", 0xb6: "∂", 0xd1: "∇", 0xf2: "∫", 0xe5: "∑", 0xd5: "∏", 0x22: "∀", 0x24: "∃", 0xd9: "∧", 0xda: "∨", 0xd8: "¬", 0x2d: "−", 0xa2: "′", 0xb2: "″", 0xba: "≡", 0xa9: "♥" };
  const symc = (n) => { n &= 0xff; return SY2[n] || SYM[String.fromCharCode(n)] || String.fromCharCode(n); }, isSym = (pr) => { const f = kid(pr, "rFonts"); return !!f && /^symbol$/i.test(at(f, "ascii")) && /^(symbol|)$/i.test(at(f, "hAnsi")); };
  // 私用区的字：符号字体按位置还原；行首的是项目符号；造字区、控制字符去掉
  const WING = { 0xe0: "→", 0xe8: "→", 0xf0: "→", 0xdf: "←", 0xe7: "←", 0xef: "←", 0xf3: "↔", 0xfc: "√", 0xfb: "×", 0xfe: "√" }, wing = (t) => [...t].map((x) => (x >= "\uf000" && x <= "\uf0ff" ? WING[x.charCodeAt(0) & 255] || "•" : x)).join("");
  const pua = (t) => t.replace(/^([ \t]*)[\uf000-\uf0ff](?=\s|[\u4e00-\u9fff])/gm, "$1• ").replace(/[\uf020-\uf0ff]/g, (x) => symc(x.charCodeAt(0))).replace(/[\ue000-\uf8ff]/g, " ").replace(/[\u0000-\u0008\u000b-\u001f\ufffd]/g, "");
  const CNN = (n) => (n <= 10 ? "零一二三四五六七八九十"[n] : n < 20 ? "十" + "一二三四五六七八九"[n - 11] : n < 100 ? "一二三四五六七八九"[Math.floor(n / 10) - 1] + "十" + (n % 10 ? "一二三四五六七八九"[(n % 10) - 1] : "") : String(n));
  const fmt = (n, f) => (/chinese|ideograph|japaneseCounting/i.test(f) && !/Circle/i.test(f) ? CNN(n) : f === "upperLetter" ? String.fromCharCode(64 + ((n - 1) % 26) + 1) : f === "lowerLetter" ? String.fromCharCode(96 + ((n - 1) % 26) + 1) : /roman/i.test(f) ? (f === "upperRoman" ? "ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ" : "ⅰⅱⅲⅳⅴⅵⅶⅷⅸⅹ")[n - 1] || String(n) : String(n));
  // Word 自动编的「1.」「一、」「A.」不在文字里，要照编号定义自己数出来
  async function numberer(z) {
    const f = z.file("word/numbering.xml"); if (!f) return () => ""; const d = xml(await f.async("string")), A = {}, N = {}, C = {}, sty = {};
    for (const a of tags(d, "abstractNum")) { const l = {}; for (const v of tags(a, "lvl")) { l[at(v, "ilvl")] = { start: +at(kid(v, "start"), "val") || (at(kid(v, "start"), "val") === "0" ? 0 : 1), f: at(kid(v, "numFmt"), "val"), t: at(kid(v, "lvlText"), "val") }; } A[at(a, "abstractNumId")] = l; }
    for (const n of tags(d, "num")) { const o = {}; for (const v of [...n.childNodes].filter((x) => x.localName === "lvlOverride")) { const st = kid(v, "startOverride"); if (st) o[at(v, "ilvl")] = +at(st, "val"); } N[at(n, "numId")] = { a: at(kid(n, "abstractNumId"), "val"), o }; }
    const sf = z.file("word/styles.xml"); if (sf) for (const x of tags(xml(await sf.async("string")), "style")) { const n = tags(x, "numPr")[0]; if (n) sty[at(x, "styleId")] = [at(kid(n, "numId"), "val"), at(kid(n, "ilvl"), "val") || "0"]; }
    return (p) => { const pr = kid(p, "pPr"), np = kid(pr, "numPr"), by = sty[at(kid(pr, "pStyle"), "val")] || [], id = np ? at(kid(np, "numId"), "val") || by[0] : by[0], lv = (np && at(kid(np, "ilvl"), "val")) || by[1] || "0", n = N[id], L = n && A[n.a]; if (!L || !L[lv] || L[lv].f === "bullet" || L[lv].f === "none") return ""; const c = (C[n.a] = C[n.a] || {}); if (n.o[lv] != null && !n.u) { c[lv] = n.o[lv] - 1; n.u = 1; } c[lv] = c[lv] == null ? L[lv].start : c[lv] + 1; for (const k in c) if (+k > +lv) delete c[k]; return L[lv].t.replace(/%(\d)/g, (m, k) => fmt(c[k - 1] == null ? (L[k - 1] || { start: 1 }).start : c[k - 1], (L[k - 1] || {}).f)) + " "; };
  }
  // 文件里的图：公式能还原就还原成 $…$，不能就当图片带上；同一张图只传一次
  function picker(z) {
    const job = [], pics = [], seen = new Map(), EMU = 9525; let lost = 0;
    const add = (f) => { job.push(f); return "\ue010" + String.fromCharCode(0xe100 + (job.length - 1) % 1000, 0xe500 + Math.floor((job.length - 1) / 1000)); };
    const canvas = (w, h) => Object.assign(document.createElement("canvas"), { width: w, height: h });
    async function img(path, w, h, small) {   // → 记号；w、h 是在文件里显示的大小（像素）
      const key = path + "|" + Math.round(h); if (seen.has(key)) return seen.get(key); const f = z.file(path); let out = small ? "〔公式〕" : "〔图〕"; const e = ext(path);
      if (f && pics.length < 400) try {
        let cv = null; if (e === "wmf") { const b = await f.async("uint8array"); cv = Formula.wmfDraw(b, 2, canvas); if (cv && !w) { w = cv.width / 2; h = cv.height / 2; } } else if (/^(png|jpe?g|gif|bmp|webp)$/.test(e)) { const b = await createImageBitmap(new Blob([await f.async("uint8array")])), k = Math.min(1, 1200 / Math.max(b.width, b.height), w ? Math.max(1, (w * 2.2) / b.width) : 1); cv = canvas(Math.max(1, Math.round(b.width * k)), Math.max(1, Math.round(b.height * k))); const g = cv.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(b, 0, 0, cv.width, cv.height); if (!w) { w = b.width; h = b.height; } b.close(); }
        if (cv && w >= 3 && h >= 3) { let b = await new Promise((r) => cv.toBlob(r, "image/png")); if (b.size > 250000) b = await new Promise((r) => cv.toBlob(r, "image/jpeg", 0.8)); if (b.size < 1.15e6) { pics.push(b); out = `〔图:${pics.length}:${Math.round(w)}x${Math.round(h)}〕`; } }
      } catch (x) {} if (!/:/.test(out) && small) lost++; seen.set(key, out); return out;
    }
    return { add, img, pics, get lost() { return lost; }, async done(text) { const R = []; for (const f of job) R.push(await f().catch(() => "〔公式〕")); return (s) => s.replace(/\ue010([\ue100-\ue4e7])([\ue500-\ue5ff])/g, (m, a, b) => R[a.charCodeAt(0) - 0xe100 + 1000 * (b.charCodeAt(0) - 0xe500)] || ""); }, EMU };
  }
  const ok = (t) => { if (!window.katex) return true; try { katex.renderToString(t, { throwOnError: true, strict: "ignore" }); return true; } catch (e) { return false; } };
  // 公式里用下划线画的空，拿到公式外面来
  const blank = (s) => (s.includes("\\underline") ? s.replace(/\\underline\{(?:\\[ ,;:!]|\\q?quad|~|\s)*\}/g, "$______$").replace(/\$\s*\$/g, "") : s);
  const math = (n) => { const t = Formula.omml(n); return t && ok(t) ? "$" + t.replace(/\s*\n\s*/g, " ") + "$" : "〔公式〕"; };
  async function rels(z, path) { const f = z.file(path), o = {}; if (f) tags(xml(await f.async("string")), "Relationship").forEach((r) => { const t = r.getAttribute("Target") || ""; if (r.getAttribute("TargetMode") !== "External") o[r.getAttribute("Id")] = t[0] === "/" ? t.slice(1) : (path.split("/")[0] + "/" + t).replace(/^ppt\/\.\.\//, "ppt/").replace(/[^/]+\/\.\.\//g, ""); }); return o; }
  const pt = (s, k) => { const m = new RegExp("(?:^|;)\\s*" + k + ":\\s*([\\d.]+)(pt|in|px)?").exec(s || ""); return m ? +m[1] * ({ pt: 4 / 3, in: 96 }[m[2]] || 1) : 0; };
  async function docx(file) {
    const z = await (await zip()).loadAsync(file), f = z.file("word/document.xml"); if (!f) throw new Error("这个 Word 打不开，另存为 .docx 再传");
    const d = xml(await f.async("string")), num = await numberer(z), L = [], rel = await rels(z, "word/_rels/document.xml.rels"), K = picker(z), inFb = (n) => { for (; n; n = n.parentNode) if (n.localName === "Fallback") return true; return false; }, idOf = (n) => at(n, "id") || at(n, "embed");
    const obj = (c) => {   // 一个公式对象或图片
      const o = tags(c, "OLEObject")[0], im = tags(c, "imagedata")[0] || tags(c, "blip")[0], sh = tags(c, "shape")[0], ex = tags(c, "extent")[0]; if (!im && !o) return ""; const st = sh ? sh.getAttribute("style") : "", w = ex ? +at(ex, "cx") / K.EMU : pt(st, "width"), h = ex ? +at(ex, "cy") / K.EMU : pt(st, "height"), ip = im && rel[idOf(im)], op = o && rel[idOf(o)];
      return K.add(async () => { let t = ""; if (op && z.file(op)) t = Formula.ole(await z.file(op).async("uint8array")); if (!t && ip && /\.wmf$/i.test(ip) && z.file(ip)) t = Formula.wmf(await z.file(ip).async("uint8array")); if (t && ok(t)) return "$" + t.replace(/\s*\n\s*/g, " ") + "$"; return ip ? K.img(ip, w, h, !!o || /\.wmf$/i.test(ip) || h < 60) : "〔公式〕"; });
    };
    const run = (n) => { const pr = kid(n, "rPr"), va = at(kid(pr, "vertAlign"), "val"), sym = isSym(pr); let t = "", pic = ""; for (const c of n.childNodes) { const k = c.localName; if (k === "t") t += sym || /[\uf020-\uf0ff]/.test(c.textContent) ? [...c.textContent].map((x) => (x === " " ? x : sym || (x >= "\uf020" && x <= "\uf0ff") ? symc(x.charCodeAt(0)) : x)).join("") : c.textContent; else if (k === "sym") t += /symbol/i.test(at(c, "font")) ? symc(parseInt(at(c, "char"), 16)) : ""; else if (k === "tab") t += " "; else if (k === "br" || k === "cr") t += "\n"; else if (k === "object" || k === "pict" || k === "drawing") pic += obj(c); else if (k === "AlternateContent") { const q = kid(c, "Choice") || c; for (const y of q.childNodes) if (y.localName === "drawing" || y.localName === "pict") pic += obj(y); } } return (va === "superscript" ? pow(t, 1) : va === "subscript" ? pow(t, 0) : t) + pic; };
    const walk = (n) => { let s = ""; for (const c of n.childNodes) { const k = c.localName; if (k === "r" && c.namespaceURI !== Formula.NS) s += run(c); else if (k === "oMath") s += math(c); else if (c.nodeType === 1 && !/^(pPr|del|p|txbxContent|Fallback)$/.test(k)) s += walk(c); } return s; }, line = (p) => num(p) + walk(p);
    const body = tags(d, "body")[0], done = new Set();
    for (const p of tags(d, "p")) {
      if (done.has(p) || inFb(p)) continue; let tb = null; for (let n = p.parentNode; n && n !== body; n = n.parentNode) if (n.localName === "tbl") tb = n;
      if (tb) { const R = tags(tb, "tr").map((r) => [...r.childNodes].filter((c) => c.localName === "tc").map((c) => tags(c, "p").map((q) => { done.add(q); return line(q); }))); for (const r of R) { const short = r.every((c) => c.join("").length <= 24); if (short) { const t = r.map((c) => c.join(" ").trim()).join(" | "); if (t.replace(/[|\s]/g, "")) L.push({ s: t }); } else for (const c of r) for (const x of c) L.push({ s: x }); } continue; }   // 格子里字少的（答案表、对照表）一行放一起
      const st = at(kid(kid(p, "pPr"), "pStyle"), "val"); L.push({ s: line(p), h: /heading|^[1-4]$|标题/i.test(st) });
    }
    const put = await K.done(); for (const x of L) x.s = blank(put(x.s)); return { ...parts(L), lost: K.lost, pics: K.pics };
  }
  // Word、文字没有「页」：有标题按标题分，没有就五百字一段
  function parts(L) { const out = []; let cur = ""; const push = () => { if (cur.trim()) out.push({ page: out.length + 1, text: cur.trim() }); cur = ""; }; for (const { s, h } of L) { if ((h && cur.length > 30) || cur.length > 650) push(); cur += s + "\n"; } push(); return { pages: out, unit: "段" }; }
  const looksQ = (t) => { const c = (re) => (t.match(re) || []).length, n = c(/^\s*(?:第\s*)?\d{1,3}\s*(?:题)?\s*[、.．:：)）]/gm), o = c(/(^|[\s（(])[A-Da-d]\s*[、.．:：)）]/g), b = c(/[（(]\s*[)）]|_{3,}/g), k = c(/^\s*[-*]\s*\[[ xX]\]/gm), sec = c(/^\s*\S{0,8}\s*(单选|多选|不定(项)?选|判断|填空|选择|简答|改错)题?/gm); return (/复习题|练习题?|习题|试卷|试题|题库|单选|判断题|填空题/.test(t.slice(0, 200)) && (n >= 2 || o >= 6)) || (n >= 4 && (o >= 8 || b >= 4)) || k >= 6 || (sec >= 2 && o >= 8); };
  const hasTime = (t) => /-->/.test(t) || (t.match(/(^|\n)[^\n]{0,14}\d{1,2}:\d{2}(:\d{2})?/g) || []).length >= 6;
  const toSec = (s) => s.replace(",", ".").split(":").map(Number).reduce((a, b) => a * 60 + b, 0);
  function segs(T) {   // 和服务器 text.js 的 transcript 一样的规则
    T = T.replace(/\r/g, ""); const out = [];
    if (/-->/.test(T)) for (const b of T.split(/\n\s*\n/)) { const m = /(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d+)?)\s*-->\s*(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d+)?)[^\n]*\n([\s\S]+)/.exec(b); if (m) out.push({ t0: toSec(m[1]), t1: toSec(m[2]), text: m[3].replace(/<[^>]+>/g, "").replace(/\n/g, " ").trim() }); }
    else { let cur = null; for (const l of T.split("\n")) { const m = /^\s*[\[(（【]?(\d{1,2}:\d{2}(?::\d{2})?)[\])）】]?\s*(.*)$/.exec(l), n = /^(.{1,12}?)\s+(\d{1,2}:\d{2}(?::\d{2})?)\s*$/.exec(l); if (m) out.push((cur = { t0: toSec(m[1]), text: m[2].trim() })); else if (n) out.push((cur = { t0: toSec(n[2]), text: "" })); else if (cur && l.trim()) cur.text += (cur.text ? " " : "") + l.trim(); } out.forEach((x, i) => (x.t1 = out[i + 1] ? Math.max(x.t0 + 1, out[i + 1].t0) : x.t0 + 15)); }
    const r = []; for (const x of out) { if (!x.text) continue; const p = r[r.length - 1]; if (p && x.t1 - p.t0 <= 18 && p.text.length + x.text.length < 110) { p.t1 = x.t1; p.text += (/[。！？，,.!?]$/.test(p.text) ? "" : "，") + x.text; } else r.push(x); } return r;
  }
  function text(T) { if (hasTime(T)) { const s = segs(T); if (s.length > 2) return { kind: "audio", segs: s, pages: [] }; } const r = parts(T.split("\n").map((s) => ({ s, h: /^(#{1,4}\s|第\s*[一二三四五六七八九十\d]+\s*[章节讲])/.test(s) }))); r.kind = looksQ(T) ? "questions" : "slides"; return r; }
  async function read(file, step = () => {}) {
    const e = ext(file.name); if (AUDIO.test(e) || /^(audio|video)\//.test(file.type)) return { kind: "audio", raw: true, pages: [] };
    if (e === "ppt" || e === "doc") throw new Error("老格式（." + e + "）读不了，用 WPS 或 Office 另存为 ." + e + "x，或者导出 PDF 再传");
    let r; if (e === "pdf") r = await pdf(file, step); else if (e === "pptx") r = await pptx(file, step); else if (e === "docx") r = await docx(file); else if (/^(txt|md|srt|vtt|csv)$/.test(e) || /^text\//.test(file.type)) { const b = await file.arrayBuffer(); let t = new TextDecoder("utf-8").decode(b); if (t.includes("\ufffd")) try { t = new TextDecoder("gb18030").decode(b); } catch (x) {} return text(t); } else throw new Error("不认识这种文件，能传 PDF、PPT、Word、文字和录音");
    for (const p of r.pages) p.text = pua(p.text);
    if (e === "pdf" && r.pages.length > 2) { const n = new Map(); for (const p of r.pages) for (const l of new Set(p.text.split("\n"))) n.set(l, (n.get(l) || 0) + 1); const real = r.pages.map((p) => p.text.split("\n").filter((l) => n.get(l) < r.pages.length * 0.8).join("")).join(""); if (real.replace(/\s/g, "").length < r.pages.length * 8) return { ...r, scan: true }; }   // 每页只有一样的页眉、水印：其实是扫描件
    const all = r.pages.map((p) => p.text).join("\n"); if (all.replace(/\s/g, "").length < Math.max(12, r.pages.length * 4)) { if (r.image) return { ...r, scan: true }; throw new Error("没读到文字，里面可能都是图片。导出成 PDF 再传，或者直接拍照"); } r.kind = looksQ(all) || /复习题|习题|试卷|试题|练习/.test(file.name) ? "questions" : "slides"; return r;
  }
  // 照片：转正、缩到够认字的大小（原图不上传）
  const isPhoto = (f) => /^image\//.test(f.type) || /^(jpe?g|png|webp|heic|heif|bmp)$/.test(ext(f.name));
  async function shrink(file, px, q) {
    let b; try { b = await createImageBitmap(file, { imageOrientation: "from-image" }); } catch (e) { throw new Error(/hei[cf]/i.test(file.name + file.type) ? "这个浏览器打不开 HEIC 照片：在手机上直接传，或者先转成 JPG" : "这张图打不开，换成 JPG 或 PNG"); }
    const k = Math.min(1, px / Math.max(b.width, b.height)), c = document.createElement("canvas"); c.width = Math.max(1, Math.round(b.width * k)); c.height = Math.max(1, Math.round(b.height * k)); const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = "high"; g.drawImage(b, 0, 0, c.width, c.height); b.close();
    return new Promise((ok, bad) => c.toBlob((x) => (x ? ok(x) : bad(new Error("这张图打不开"))), "image/jpeg", q));
  }
  const photos = (files) => ({ pages: files.map((f, i) => ({ page: i + 1, text: "" })), unit: "张", scan: true, image: (k, big) => shrink(files[k - 1], big || 1100, big ? 0.88 : 0.72) });
  window.Extract = { read, text, photos, isPhoto, looksQ };
})();
