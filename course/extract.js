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
      for (const sp of tags(d, "sp")) { const ph = tags(sp, "ph")[0], isT = ph && /title/i.test(ph.getAttribute("type") || ""); if (ph && /^(sldNum|dt|ftr)$/.test(ph.getAttribute("type") || "")) continue; const t = tags(sp, "p").map((p) => tags(p, "t").map((x) => x.textContent).join("")).filter((x) => x.trim()).join("\n"); if (t) (isT ? ti : rest).push(t); }
      for (const tr of tags(d, "tr")) rest.push(tags(tr, "tc").map((c) => tags(c, "t").map((x) => x.textContent).join("")).join(" | "));
      pages.push({ page: i + 1, text: [...ti, ...rest].join("\n") }); if (i % 8 === 0) step(i + 1, ids.length);
    }
    return { pages, unit: "页" };
  }
  async function docx(file) {
    const z = await (await zip()).loadAsync(file), f = z.file("word/document.xml"); if (!f) throw new Error("这个 Word 打不开，另存为 .docx 再传");
    const d = xml(await f.async("string")), L = []; for (const p of tags(d, "p")) { let s = ""; const st = (tags(p, "pStyle")[0] || { getAttribute: () => "" }), h = /heading|^[1-4]$|标题/i.test(st.getAttribute("w:val") || st.getAttributeNS && st.getAttributeNS("http://schemas.openxmlformats.org/wordprocessingml/2006/main", "val") || ""); for (const n of tags(p, "r")) for (const c of n.childNodes) { if (c.localName === "t") s += c.textContent; else if (c.localName === "tab") s += " "; else if (c.localName === "br") s += "\n"; } L.push({ s, h }); }
    return parts(L);
  }
  // Word、文字没有「页」：有标题按标题分，没有就五百字一段
  function parts(L) { const out = []; let cur = ""; const push = () => { if (cur.trim()) out.push({ page: out.length + 1, text: cur.trim() }); cur = ""; }; for (const { s, h } of L) { if ((h && cur.length > 30) || cur.length > 650) push(); cur += s + "\n"; } push(); return { pages: out, unit: "段" }; }
  const looksQ = (t) => { const n = (t.match(/^\s*(?:第\s*)?\d{1,3}\s*(?:题)?\s*[、.．:：)）]/gm) || []).length, o = (t.match(/(^|\s)[A-D]\s*[、.．:：)）]/g) || []).length, b = (t.match(/[（(]\s*[)）]|_{3,}/g) || []).length; return /复习题|练习题?|习题|试卷|试题|题库|单选|判断题|填空题/.test(t.slice(0, 200)) && n >= 2 ? true : n >= 4 && (o >= 8 || b >= 4); };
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
