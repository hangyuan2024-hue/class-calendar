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
    const ids = tags(xml(await P.async("string")), "sldId").map((s) => rel[s.getAttribute("r:id") || s.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id")]).filter(Boolean), pages = [];
    for (let i = 0; i < ids.length && i < 600; i++) {
      const f = z.file(ids[i]); if (!f) continue; const d = xml(await f.async("string")), ti = [], rest = [];
      for (const sp of tags(d, "sp")) { const ph = tags(sp, "ph")[0], isT = ph && /title/i.test(ph.getAttribute("type") || ""); if (ph && /^(sldNum|dt|ftr)$/.test(ph.getAttribute("type") || "")) continue; const t = tags(sp, "p").map((p) => tags(p, "t").map((x) => { const b = +at(kid(x.parentNode, "rPr"), "baseline"); return b > 0 ? pow(x.textContent, 1) : b < 0 ? pow(x.textContent, 0) : x.textContent; }).join("")).filter((x) => x.trim()).join("\n"); if (t) (isT ? ti : rest).push(t); }
      for (const tr of tags(d, "tr")) rest.push(tags(tr, "tc").map((c) => tags(c, "t").map((x) => x.textContent).join("")).join(" | "));
      pages.push({ page: i + 1, text: [...ti, ...rest].join("\n") }); if (i % 8 === 0) step(i + 1, ids.length);
    }
    return { pages, unit: "页" };
  }
  const at = (n, k) => { if (!n) return ""; for (const a of n.attributes) if (a.localName === k) return a.value; return ""; }, kid = (n, t) => n && [...n.childNodes].find((x) => x.localName === t);
  // 上标下标：N 的平方写成 N^2，不然「O(N2)」「2k」意思就变了
  const pow = (t, up) => { const x = t.trim(); return !x || x.length > 6 || /[\u4e00-\u9fff〔]/.test(x) ? t : /^\s*/.exec(t)[0] + (up ? "^" : "_") + (x.length > 1 ? "{" + x + "}" : x) + /\s*$/.exec(t)[0]; };
  // 符号字体：文件里存的是字母 p，显示出来是 π
  const SYM = Object.fromEntries([..."ABCDEFGHIKLMNOPQRSTUWXYZabcdefghiklmnopqrstuwxyzVJjv"].map((c, i) => [c, "ΑΒΧ∆ΕΦΓΗΙΚΛΜΝΟΠΘΡΣΤΥΩΞΨΖαβχδεφγηικλμνοπθρστυωξψζςϑφϖ"[i]])), SY2 = { 0xa3: "≤", 0xb3: "≥", 0xb1: "±", 0xb4: "×", 0xb8: "÷", 0xb9: "≠", 0xbb: "≈", 0xa5: "∞", 0xb0: "°", 0xd6: "√", 0xd7: "⋅", 0xae: "→", 0xac: "←", 0xde: "⇒", 0xdb: "⇔", 0xce: "∈", 0xcf: "∉", 0xc7: "∩", 0xc8: "∪", 0xc6: "∅", 0xcc: "⊂", 0xca: "⊃", 0xcd: "⊆", 0xb6: "∂", 0xd1: "∇", 0xf2: "∫", 0xe5: "∑", 0xd5: "∏", 0x22: "∀", 0x24: "∃", 0xd9: "∧", 0xda: "∨", 0xd8: "¬", 0x2d: "−", 0xa2: "′", 0xb2: "″", 0xba: "≡", 0xa9: "♥" };
  const symc = (n) => { n &= 0xff; return SY2[n] || SYM[String.fromCharCode(n)] || String.fromCharCode(n); }, isSym = (pr) => { const f = kid(pr, "rFonts"); return !!f && /^symbol$/i.test(at(f, "ascii")) && /^(symbol|)$/i.test(at(f, "hAnsi")); };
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
  async function docx(file) {
    const z = await (await zip()).loadAsync(file), f = z.file("word/document.xml"); if (!f) throw new Error("这个 Word 打不开，另存为 .docx 再传");
    const d = xml(await f.async("string")), num = await numberer(z), L = []; let lost = 0; const inFb = (n) => { for (; n; n = n.parentNode) if (n.localName === "Fallback") return true; return false; }, own = (n, p) => { for (n = n.parentNode; n; n = n.parentNode) if (n.localName === "p") return n === p; return false; };
    const line = (p) => { let s = num(p); for (const n of tags(p, "r")) { if (!own(n, p)) continue; const va = at(kid(kid(n, "rPr"), "vertAlign"), "val"); let t = ""; for (const c of n.childNodes) { if (c.localName === "t") t += isSym(kid(n, "rPr")) || /[\uf020-\uf0ff]/.test(c.textContent) ? [...c.textContent].map((x) => (x === " " ? x : isSym(kid(n, "rPr")) || x >= "\uf020" && x <= "\uf0ff" ? symc(x.charCodeAt(0)) : x)).join("") : c.textContent; else if (c.localName === "sym") t += /symbol/i.test(at(c, "font")) ? symc(parseInt(at(c, "char"), 16)) : ""; else if (c.localName === "tab") t += " "; else if (c.localName === "br" || c.localName === "cr") t += "\n"; else if (c.localName === "object" || c.localName === "pict" || c.localName === "drawing") { if (!tags(c, "imagedata").length && !tags(c, "blip").length) continue; const ex = tags(c, "extent")[0], big = ex ? +at(ex, "cy") > 9e5 : /height:\s*(\d+)/.test(c.innerHTML || "") && +/height:\s*(\d+)/.exec(c.innerHTML)[1] > 70; t += big ? "〔图〕" : "〔公式〕"; if (!big) lost++; } } s += va === "superscript" ? pow(t, 1) : va === "subscript" ? pow(t, 0) : t; } return s; };
    const body = tags(d, "body")[0], done = new Set();
    for (const p of tags(d, "p")) {
      if (done.has(p) || inFb(p)) continue; let tb = null; for (let n = p.parentNode; n && n !== body; n = n.parentNode) if (n.localName === "tbl") tb = n;
      if (tb) { const R = tags(tb, "tr").map((r) => [...r.childNodes].filter((c) => c.localName === "tc").map((c) => tags(c, "p").map((q) => { done.add(q); return line(q); }))); for (const r of R) { const short = r.every((c) => c.join("").length <= 24); if (short) { const t = r.map((c) => c.join(" ").trim()).join(" | "); if (t.replace(/[|\s]/g, "")) L.push({ s: t }); } else for (const c of r) for (const x of c) L.push({ s: x }); } continue; }   // 格子里字少的（答案表、对照表）一行放一起
      const st = at(kid(kid(p, "pPr"), "pStyle"), "val"); L.push({ s: line(p), h: /heading|^[1-4]$|标题/i.test(st) });
    }
    return { ...parts(L), lost };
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
