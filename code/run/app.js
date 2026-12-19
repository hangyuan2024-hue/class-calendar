// 捞捞编程 · 在线写代码（网页）
import { createEditor } from "./vendor/editor.js";
import { Engine } from "./engine.js";
import { STDS, DEF_STD } from "./flags.js";
import { parseCC, parsePy, missingIncludes } from "./explain.js";
import { EXAMPLES } from "./examples.js";

const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const store = { get(k, d) { try { const v = localStorage.getItem("llcode." + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem("llcode." + k, JSON.stringify(v)); } catch (e) { /* 存不下就算了 */ } } };
const NAME = { c: "C", cpp: "C++", python: "Python" }, EXT = { c: "c", cpp: "cpp", python: "py" };
const START = { c: "#include <stdio.h>\n\nint main(void) {\n    // 在这里写代码\n\n    return 0;\n}\n", cpp: "#include <iostream>\nusing namespace std;\n\nint main() {\n    // 在这里写代码\n\n    return 0;\n}\n", python: "# 在这里写代码\n" };
const first = (l) => EXAMPLES.find((e) => e.lang === l).code;
const opts = Object.assign({ check: true, std_c: DEF_STD.c, std_cpp: DEF_STD.cpp, extra: "", args: "", live: true, wrap: false }, store.get("opts", {}));
let lang = store.get("lang", "c"), prob = null, bank = null, lastWasm = null, lastDiags = [], typed = [], busy = false;
if (!NAME[lang]) lang = "c";
const key = () => prob ? `p.${prob.id}.${lang}` : "draft." + lang;
const ccOpts = () => ({ lang, std: lang === "cpp" ? opts.std_cpp : opts.std_c, check: opts.check, extra: opts.extra });

// ---------- 跨源隔离：装上 Service Worker 后要刷新一次才生效（只在刚打开时刷，不打断写代码） ----------
const swReady = (async () => {
  if (!("serviceWorker" in navigator)) return;
  try {
    const r = await navigator.serviceWorker.register("sw.js", { scope: "./" });
    if (self.crossOriginIsolated || sessionStorage.getItem("llcode.iso")) return;
    await Promise.race([new Promise((ok) => { if (navigator.serviceWorker.controller) ok(); else navigator.serviceWorker.addEventListener("controllerchange", ok, { once: true }); }), new Promise((ok) => setTimeout(ok, 2500))]);
    void r; if (navigator.serviceWorker.controller && !touched && !engine.ready.cc && !busy) { sessionStorage.setItem("llcode.iso", "1"); location.reload(); }
  } catch (e) { /* 装不上也能用：输入时走重放 */ }
})();
let touched = false;

// ---------- 编辑器 ----------
let saveT = 0, liveT = 0;
const ed = createEditor({
  parent: $("#sky"), lang, doc: store.get(key(), first(lang)),
  onChange(v) { touched = true; clearTimeout(saveT); saveT = setTimeout(() => store.set(key(), v), 250); live(); },
  onRun: () => run(),
  onFocus(on) { if (on) { touched = true; warm(); } keyboard(); },
});
ed.wrap(opts.wrap);
addEventListener("pagehide", () => store.set(key(), ed.get()));
function live() {
  clearTimeout(liveT); if (!opts.live || lang === "python") return;
  liveT = setTimeout(async () => {
    if (!engine.ready.cc || busy) return; const code = ed.get(), l = lang;
    try { const r = await engine.check(code, ccOpts()); if (code !== ed.get() || l !== lang) return; ed.marks(diags(r.diag, code)); } catch (e) { /* 点运行时再说 */ }
  }, 900);
}
function diags(text, code) { const d = parseCC(text, code); if (lang === "cpp" && !d.some((x) => x.severity === "error")) d.push(...missingIncludes(code)); return d; }

// ---------- 引擎 ----------
const body = document.body, st = $("#st"); let loadP = 0;
const say = (t, c = "") => { st.textContent = t; st.className = c; };
const mb = (n) => (n / 1048576).toFixed(n < 1e7 ? 1 : 0);
const engine = new Engine({
  load(kind, done, total) { loadP = done / total; body.style.setProperty("--p", loadP); body.classList.toggle("loading", loadP < 1);
    const what = kind === "py" ? "Python" : "编译器"; if (busy || warming) say(loadP < 1 ? `正在准备${what}，${mb(done)} / ${mb(total)} MB` : `${what}下好了，正在启动`, "lamp"); },
  phase() { if (busy) say("正在编译"); },
});
let warming = null; const metered = () => { const c = navigator.connection; return !!c && (c.saveData || c.type === "cellular" || /2g|3g/.test(c.effectiveType || "")); };
function warm() {
  const k = lang === "python" ? "py" : "cc"; if (engine.ready[k] || warming || metered()) return;
  warming = swReady.then(() => engine.warm(lang)).then(() => { if (!busy) say("准备好了，按红色浮标运行"); live(); }).catch((e) => { if (!busy) say("没准备好：" + e.message, "bad"); }).finally(() => { warming = null; body.classList.remove("loading"); });
}

// ---------- 终端 ----------
const term = $("#term"), scroll = $("#scroll"), after = $("#after"), ask = $("#ask"), inp = $("#inp");
let dec = {}, sgr = "", pend = [], raf = 0, shown = 0;
const COLORS = { 30: "#8fb4c6", 31: "#ff9c8a", 32: "#6ee0b0", 33: "#ffd166", 34: "#8fc4ff", 35: "#f0a8ff", 36: "#7be3e8", 37: "#fff" };
function clearTerm() { term.textContent = ""; after.textContent = ""; dec = { 1: new TextDecoder(), 2: new TextDecoder() }; sgr = ""; pend = []; shown = 0; }
function paint() {
  raf = 0; const stick = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 80, f = document.createDocumentFragment();
  for (const [cls, text, color] of pend) { const s = el("span", cls, text); if (color) s.style.color = color; f.append(s); } pend = []; term.append(f);
  while (term.childNodes.length > 3000) term.firstChild.remove();
  if (stick) scroll.scrollTop = scroll.scrollHeight;
}
function print(text, cls = "") {
  if (!text) return; let m;
  // 只认教材里会用到的几种控制符：清屏、颜色、回到行首
  const re = /\x1b\[([\d;]*)([A-Za-z])|\r(?!\n)/g; let i = 0;
  const push = (t) => { if (t) { const p = pend[pend.length - 1]; if (p && p[0] === cls && p[2] === sgr) p[1] += t; else pend.push([cls, t, sgr]); } };
  while ((m = re.exec(text))) { push(text.slice(i, m.index)); i = re.lastIndex;
    if (m[0] === "\r") { paint(); let last = term.lastChild; while (last) { const k = last.textContent.lastIndexOf("\n"); if (k >= 0) { last.textContent = last.textContent.slice(0, k + 1); break; } const p = last.previousSibling; last.remove(); last = p; } }
    else if (m[2] === "J") { pend = []; term.textContent = ""; } else if (m[2] === "m") { const n = m[1].split(";").map(Number); sgr = ""; for (const x of n) if (COLORS[x > 89 ? x - 60 : x]) sgr = COLORS[x > 89 ? x - 60 : x]; } }
  push(text.slice(i).replace(/\x07/g, "")); if (!raf) raf = requestAnimationFrame(paint);
}
const out = (fd, b) => { const t = dec[fd].decode(b, { stream: true }); if (fd === 1) outText += t; else errText += t; print(t, fd === 2 ? "e" : ""); };
let outText = "", errText = "";
function need(kind) {
  if (raf) { cancelAnimationFrame(raf); paint(); }
  body.classList.add("asking"); say(kind === "key" ? "程序在等你按一个键" : "程序在等你输入", "lamp"); ask.hidden = false; $("#eof").hidden = kind === "key"; inp.dataset.k = kind; inp.value = "";
  ed.blur(); requestAnimationFrame(() => { inp.focus({ preventScroll: true }); scroll.scrollTop = scroll.scrollHeight; });
}
function answer(v) { ask.hidden = true; body.classList.remove("asking"); say("正在运行"); if (v != null) { if (inp.dataset.k !== "key") print(v, "i"); typed.push(v); } engine.send(v); }
ask.addEventListener("submit", (e) => { e.preventDefault(); const k = inp.dataset.k === "key"; answer(k ? (inp.value || "\n") : inp.value + "\n"); });
inp.addEventListener("keydown", (e) => { if ((e.ctrlKey && /^[dz]$/i.test(e.key)) && inp.dataset.k !== "key") { e.preventDefault(); answer(null); } });
inp.addEventListener("paste", (e) => { const t = (e.clipboardData || {}).getData && e.clipboardData.getData("text"); if (t && t.includes("\n")) { e.preventDefault(); answer(t.endsWith("\n") ? t : t + "\n"); } });   // 一次粘贴好几行
$("#eof").onclick = () => answer(null);

// ---------- 运行 ----------
function setBusy(on) { busy = on; body.classList.toggle("busy", on); $("#run").setAttribute("aria-label", on ? "停止" : "运行"); if (!on) { body.classList.remove("asking", "loading"); ask.hidden = true; } }
function tip(o) {
  const t = el("div", "tip" + (o.severity === "error" ? " err" : "")); const head = el("div");
  if (o.line) { const b = el("button", "at", `第 ${o.line} 行`); b.onclick = () => ed.goto(o.line, o.col); head.append(b, document.createTextNode("　")); }
  head.append(el("b", "", o.title || o.hint || (o.severity === "error" ? "编译器说这里有错" : "编译器提醒"))); t.append(head);
  if (o.text) t.append(el("div", "", o.text)); if (o.message) t.append(el("code", "", o.message));
  const acts = el("div", "do");
  if (o.fix) { const b = el("button", "go", "帮我改好"); b.onclick = () => { ed.replace(o.fix.l1, o.fix.c1, o.fix.l2, o.fix.c2, o.fix.text); ed.goto(o.fix.l1, o.fix.c1, false); t.remove(); toast("改好了，再运行一次试试"); }; acts.append(b); }
  if (o.include) { const b = el("button", "go", "加上这一行"); b.onclick = () => { ed.replace(1, 1, 1, 1, `#include <${o.include}>\n`); t.remove(); toast(`加上了 #include <${o.include}>`); }; acts.append(b); }
  for (const [label, f] of o.acts || []) { const b = el("button", "", label); b.onclick = f; acts.append(b); }
  if (acts.childNodes.length) t.append(acts); after.append(t); return t;
}
function showDiags(list) { const e = list.filter((x) => x.severity === "error"), w = list.filter((x) => x.severity !== "error"); for (const d of (e.length ? e.slice(0, 5) : w.slice(0, 6))) tip(d); if (e.length > 5) after.append(el("div", "tip", `还有 ${e.length - 5} 个错，先改前面的，后面的往往跟着就好了。`)); }
async function build(code) {   // → wasm 或 null（有错，已经显示出来）
  say(engine.ready.cc ? "正在编译" : "正在准备编译器", engine.ready.cc ? "" : "lamp");
  const r = await engine.compile(code, ccOpts()); lastDiags = diags(r.diag, code);
  if (r.voidMain) lastDiags.push({ severity: "warning", line: code.slice(0, code.search(/void\s+main/)).split("\n").length, col: 0, hint: "main 应该写成 int main。写 void 这里能运行，但不符合标准，有的考试和编译器不认" });
  ed.marks(lastDiags);
  if (r.wasm) return { wasm: r.wasm, key: String(Math.random()), ms: r.ms };
  clearTerm(); const n = lastDiags.filter((x) => x.severity === "error").length; say(n ? `没编译过，${n} 处错误` : "没编译过", "bad"); if (n) showDiags(lastDiags); else print(r.diag, "e");
  const f = lastDiags.find((x) => x.severity === "error" && x.line); if (f && !matchMedia("(pointer: coarse)").matches) ed.goto(f.line, f.col); return null;
}
const argv = () => (opts.args.match(/"[^"]*"|\S+/g) || []).map((x) => x.replace(/^"|"$/g, ""));
async function run() {
  if (busy) { engine.stop(); return; }
  touched = true; const code = ed.get(); store.set(key(), code); clearTerm(); ed.blur(); setBusy(true); outText = errText = ""; typed = []; lastWasm = null; const l = lang;
  try {
    await swReady; let b = null;
    if (l !== "python") { b = await build(code); if (!b) return; lastWasm = b.wasm; } else if (!engine.ready.py) say("正在准备 Python", "lamp");
    if (!busy) return;
    const ubs = []; const slow = setTimeout(() => {}, 0);
    const r = await engine.run({ lang: l, wasm: b && b.wasm, key: b && b.key, code, args: argv() }, { out, need, started() { body.classList.remove("loading"); say("正在运行"); clearTimeout(slow); }, ub: (m) => ubs.push(m) });
    if (raf) { cancelAnimationFrame(raf); paint(); }
    finish(r, ubs, code, l);
  } catch (e) { say("没运行起来", "bad"); tip({ severity: "error", title: e.message || String(e), text: navigator.onLine === false ? "现在没有网络。第一次用要先下载编译器，下好以后断网也能用。" : "刷新网页再试一次；还不行的话，可能是这台设备内存不够，或者浏览器太旧。", acts: [["再试一次", () => run()]] }); } finally { setBusy(false); }
}
const ms = (n) => n < 1 ? "不到 1 毫秒" : n < 1000 ? `${Math.round(n)} 毫秒` : `${(n / 1000).toFixed(2)} 秒`;
const SAID = { "vector[] index out of bounds": "数组越界：vector 的下标超出了范围", "string index out of bounds": "字符串下标超出了范围", "front() called on an empty vector": "vector 是空的，不能取第一个", "back() called on an empty vector": "vector 是空的，不能取最后一个", "pop_back called on an empty vector": "vector 是空的，不能再 pop_back", "optional operator* called on a disengaged value": "optional 里没有值" };
function finish(r, ubs, code, l) {
  if (r.stopped) { say("已停止"); return; }
  const seen = new Set();
  for (const u of ubs) { const k = u.line + u.msg; if (seen.has(k) || seen.size >= 5) continue; seen.add(k); tip({ severity: u.fatal ? "error" : "warning", line: u.line, col: u.col, title: u.msg }); }
  const fatal = ubs.find((u) => u.fatal);
  if (r.limit) { say("输出太多，停下了", "bad"); tip({ severity: "error", title: "打印了超过 4 MB 的内容", text: "多半是循环停不下来。检查循环条件和里面的变量有没有变化。" }); return; }
  if (l === "python") { if (r.code) { const d = parsePy(errText); lastDiags = d; ed.marks(d); say(d.length ? "程序出错停下了" : `结束了，退出码 ${r.code}`, "bad"); d.forEach((x) => tip({ ...x, message: "" })); if (d[0] && d[0].line && !matchMedia("(pointer: coarse)").matches) ed.goto(d[0].line, 1, false); } else say(`运行完了，用时 ${ms(r.ms)}`, "ok"); files(r.files); return; }
  if (fatal) { say("程序出错停下了", "bad"); if (fatal.line) ed.marks([...lastDiags, { line: fatal.line, col: fatal.col, severity: "error", message: fatal.msg }]); }
  else if (r.trap) {
    say(`${r.trap.name}（${r.trap.signal}）`, "bad"); const h = errText.match(/assertion .* failed: (.+)/), x = errText.match(/instance of '(.+?)'(?:\n\s+what\(\):\s+(.*))?/);
    if (h) tip({ severity: "error", title: SAID[h[1].trim()] || "标准库发现用法不对", message: SAID[h[1].trim()] ? "" : h[1] }); else if (x) tip({ severity: "error", title: "抛出了异常，但没有 catch 接住", text: `异常类型 ${x[1]}${x[2] ? "，内容是：" + x[2] : ""}` }); else tip({ severity: "error", title: r.trap.text, text: !opts.check ? "打开「带检查」再运行一次，多半能指出是哪一行。" : "", acts: !opts.check ? [["带检查运行", () => { opts.check = true; saveOpts(); run(); }]] : [] });
  } else if (r.code) say(`结束了，退出码 ${r.code}`, "lamp"); else say(`运行完了，用时 ${ms(r.ms)}`, "ok");
  if (!fatal && !r.trap && !outText && !errText) term.append(el("span", "g", "程序运行完了，没有打印任何东西。"));
  if (r.leaks > 0) tip({ severity: "warning", title: `有 ${r.leaks} 块 malloc 的内存没有 free`, text: "程序结束时系统会收回，但写长时间运行的程序时要记得释放。" });
  showDiags(lastDiags.filter((x) => x.severity !== "error")); files(r.files);
}
function files(list) { for (const [n, b] of list || []) { const t = el("div", "tip file"); t.append(el("b", "", "生成了文件 " + n)); const txt = new TextDecoder().decode(b.subarray(0, 4000)); t.append(el("pre", "", /\x00/.test(txt) ? `（二进制文件，${b.length} 字节）` : txt || "（空的）")); const d = el("div", "do"), k = el("button", "", "下载"); k.onclick = () => download(n.split("/").pop(), b); d.append(k); t.append(d); after.append(t); } }
$("#run").onclick = (e) => { e.stopPropagation(); run(); };
addEventListener("keydown", (e) => { if (e.key === "F5" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) { if (!e.defaultPrevented) { e.preventDefault(); run(); } } });

// ---------- 语言、菜单 ----------
function setLang(l, text) { if (busy) engine.stop(); if (ed) store.set(key(), ed.get()); lang = l; store.set("lang", l); ed.set(text != null ? text : store.get(key(), prob ? starter() : first(l)), l); ed.wrap(opts.wrap); if (text != null) store.set(key(), text); ed.marks([]); lastDiags = []; ui(); clearTerm(); say("按红色浮标运行"); }
function ui() { $$(".langs button").forEach((b) => { const on = b.dataset.lang === lang; b.setAttribute("aria-checked", on); b.tabIndex = on ? 0 : -1; }); $("#mode").textContent = lang === "python" ? "Python 3.14" : `${(lang === "cpp" ? opts.std_cpp : opts.std_c).toUpperCase()}，${opts.check ? "带检查" : "全速"}`; buildKeys(); }
$$(".langs button").forEach((b) => { b.onclick = () => b.dataset.lang !== lang && setLang(b.dataset.lang); b.onkeydown = (e) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d) { const a = Object.keys(NAME), n = a[(a.indexOf(lang) + d + 3) % 3]; setLang(n); $(`[data-lang="${n}"]`).focus(); } }; });
const menu = $("#menu"), bMore = $("#bMore"); const openMenu = (on) => { menu.hidden = !on; bMore.setAttribute("aria-expanded", on); if (on) menu.querySelector("button").focus(); };
bMore.onclick = (e) => { e.stopPropagation(); openMenu(menu.hidden); }; addEventListener("click", (e) => { if (!menu.hidden && !menu.contains(e.target)) openMenu(false); });
menu.onkeydown = (e) => { const b = $$("button", menu), i = b.indexOf(document.activeElement); if (e.key === "Escape") { openMenu(false); bMore.focus(); } else if (e.key === "ArrowDown") { e.preventDefault(); b[(i + 1) % b.length].focus(); } else if (e.key === "ArrowUp") { e.preventDefault(); b[(i + b.length - 1) % b.length].focus(); } };
menu.onclick = (e) => { const m = e.target.dataset.m; if (!m) return; openMenu(false); ({ examples, new: clear, open: () => $("#file").click(), save: () => download(`${prob ? prob.title : "main"}.${EXT[lang]}`, ed.get()), share, gcc, set: () => settings() })[m](); };
$$("dialog").forEach((d) => { d.addEventListener("click", (e) => { if (e.target === d || e.target.closest(".x")) d.close(); }); });
$("#mode").onclick = () => settings();
function confirmAsk(title, text, yes) { const d = $("#dAsk"); $("#askT").textContent = title; $("#askP").textContent = text; $("#askY").textContent = yes; d.showModal(); return new Promise((ok) => { let v = false; $("#askY").onclick = () => { v = true; d.close(); }; $("#askN").onclick = () => d.close(); d.addEventListener("close", () => ok(v), { once: true }); }); }
let toastT = 0; function toast(t) { const e = $("#toast"); e.textContent = t; e.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (e.hidden = true), 2600); }
function download(name, data) { const a = el("a"); a.href = URL.createObjectURL(new Blob([data])); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
async function clear() { if (await confirmAsk("清空现在的代码？", "会换成一个空的开头，现在写的就没有了。", "清空重写")) { ed.set(prob ? starter() : START[lang], lang); ed.wrap(opts.wrap); store.set(key(), ed.get()); clearTerm(); say("按红色浮标运行"); } }
function examples() { const b = $("#exs"); b.textContent = ""; for (const e of EXAMPLES.filter((x) => x.lang === lang)) { const k = el("button"); k.append(el("b", "", e.title), el("span", "", e.desc)); k.onclick = async () => { $("#dEx").close(); const cur = ed.get(), mine = cur !== START[lang] && !EXAMPLES.some((x) => x.code === cur) && cur.trim(); if (mine && !(await confirmAsk("换成这个例子？", "现在写的代码会被换掉，需要的话先下载下来。", "换成例子"))) return; quit(false); ed.set(e.code, lang); ed.wrap(opts.wrap); store.set(key(), e.code); clearTerm(); say("按红色浮标运行"); }; b.append(k); } $("#dEx").showModal(); }
$("#file").onchange = async (e) => { const f = e.target.files[0]; e.target.value = ""; if (!f) return; if (f.size > 500000) return toast("文件太大了，最大 500 KB"); const buf = await f.arrayBuffer(); let t; try { t = new TextDecoder("utf-8", { fatal: true }).decode(buf); } catch (x) { t = new TextDecoder("gb18030").decode(buf); } quit(false); setLang(/\.py$/i.test(f.name) ? "python" : /\.(cpp|cc|cxx|hpp)$/i.test(f.name) ? "cpp" : /\.[ch]$/i.test(f.name) ? "c" : lang, t.replace(/\r\n?/g, "\n")); toast("打开了 " + f.name); };
const b64 = { e: (u) => { let s = ""; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }, d: (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)) };
const pipe = async (u, s) => new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(s)).arrayBuffer());
async function share() {   // 代码压缩后放在网址 # 后面：不经过任何服务器
  const z = await pipe(new TextEncoder().encode(ed.get()), new CompressionStream("deflate-raw")), u = `${location.origin}${location.pathname}#${lang}.${b64.e(z)}`;
  if (u.length > 30000) return toast("代码太长，放不进链接，改用下载代码");
  if (navigator.share && matchMedia("(pointer: coarse)").matches) { try { await navigator.share({ title: "捞捞编程", url: u }); return; } catch (e) { if (e.name === "AbortError") return; } }
  try { await navigator.clipboard.writeText(u); toast("链接复制好了，对方打开就能看到这段代码"); } catch (e) { toast("没复制成，浏览器不允许"); }
}
async function fromLink() { const m = location.hash.match(/^#(c|cpp|python)\.([\w-]+)$/); if (!m) return; history.replaceState(null, "", location.pathname); try { const t = new TextDecoder().decode(await pipe(b64.d(m[2]), new DecompressionStream("deflate-raw"))); if (t.length > 500000) return; const l = m[1], old = store.get("draft." + l, ""); if (old && old !== t && !EXAMPLES.some((x) => x.code === old) && !(await confirmAsk("打开别人分享的代码？", `你写的${NAME[l]}草稿会被换掉，需要的话先取消，把它下载下来。`, "打开"))) return; setLang(l, t); say("这是别人分享的代码，看过再运行"); } catch (e) { toast("这个链接打不开，可能没复制全"); } }

// ---------- 设置 ----------
function saveOpts() { store.set("opts", opts); ui(); }
function settings() {
  const f = $("#setf"); for (const k of ["c", "cpp"]) { const s = f["std_" + k]; if (!s.options.length) for (const x of STDS[k]) s.add(new Option(x.toUpperCase(), x)); s.value = opts["std_" + k]; }
  f.check.value = opts.check ? "1" : "0"; f.extra.value = opts.extra; f.args.value = opts.args; f.live.checked = opts.live; f.wrap.checked = opts.wrap;
  f.onchange = () => { opts.check = f.check.value === "1"; opts.std_c = f.std_c.value; opts.std_cpp = f.std_cpp.value; opts.extra = f.extra.value; opts.args = f.args.value; opts.live = f.live.checked; opts.wrap = f.wrap.checked; ed.wrap(opts.wrap); if (!opts.live) ed.marks([]); saveOpts(); }; $("#dSet").showModal();
}

// ---------- 用 Linux 上的 GCC 核对（可选；代码会发到公共服务 Wandbox） ----------
async function gcc() {
  if (lang === "python") return toast("这个只给 C 和 C++ 用"); if (busy) return;
  if (!store.get("gccok", false)) { if (!(await confirmAsk("把代码发到 Wandbox？", "这一项用的是 wandbox.org 的公共服务：在 64 位 Linux 上用 GCC 13 编译运行。你的代码和刚才的输入会发过去，别放密码之类的东西。", "发过去运行"))) return; store.set("gccok", true); }
  const input = typed.filter((x) => x != null).join(""); clearTerm(); setBusy(true); say("正在等 Linux 上的 GCC", "lamp"); const ac = new AbortController(), t = setTimeout(() => ac.abort(), 45000);
  try {
    const r = await fetch("https://wandbox.org/api/compile.json", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "omit", signal: ac.signal, body: JSON.stringify({ compiler: lang === "cpp" ? "gcc-13.2.0" : "gcc-13.2.0-c", code: ed.get(), stdin: input, options: "warning", "compiler-option-raw": [`-std=${(lang === "cpp" ? opts.std_cpp : opts.std_c).replace(/^c/, "gnu").replace("c23", "c2x")}`, "-O2", "-Wall", "-Wextra", "-lm"].join("\n"), "runtime-option-raw": opts.args, save: false }) });
    if (!r.ok) throw new Error("HTTP " + r.status); const d = await r.json(); if (/OCI runtime error|Resource temporarily unavailable/i.test(d.compiler_message || "")) throw new Error("它现在太忙了");
    print("GCC 13.2，Linux x86-64\n\n", "g"); if (d.compiler_message) print(d.compiler_message + "\n", "e"); print(d.program_output || ""); print(d.program_error || "", "e");
    const bad = /error:/i.test(d.compiler_message || "") && d.program_output == null; say(bad ? "GCC 没编译过" : d.signal ? `程序出错停下了（${d.signal}）` : `GCC 那边运行完了，退出码 ${d.status || 0}`, bad || d.signal ? "bad" : "ok");
  } catch (e) { say("没连上 Wandbox", "bad"); tip({ severity: "error", title: e.name === "AbortError" ? "等了 45 秒没有回音" : "连不上这个公共服务", text: "不影响本机运行，按红色浮标照常用。" }); } finally { clearTimeout(t); setBusy(false); }
}

// ---------- 题库 ----------
let P = null; const doneSet = () => new Set(store.get("done", []));
const problems = async () => P || (P = await (await fetch("problems.json")).json());
const starter = () => START[lang];
$("#bProb").onclick = async () => { const d = $("#dProb"); d.showModal(); try { await problems(); } catch (e) { $("#probs").textContent = "题库没下载下来，检查网络再试。"; return; } listProbs(store.get("bank", "intro")); };
function listProbs(id) {
  const box = $("#probs"), b = P.banks.find((x) => x.id === id) || P.banks[0], done = doneSet(); store.set("bank", b.id); box.textContent = "";
  const tabs = el("div", "tabs"); tabs.setAttribute("role", "tablist"); for (const x of P.banks) { const t = el("button", "", x.name); t.setAttribute("role", "tab"); t.setAttribute("aria-selected", x === b); t.onclick = () => listProbs(x.id); tabs.append(t); } box.append(tabs, el("p", "note", b.note));
  for (const [lv, name] of Object.entries(b.levels)) { const list = P.list.filter((x) => x.bank === b.id && String(x.level) === lv); if (!list.length) continue; box.append(el("h3", "", name)); const g = el("div", "pl"); for (const x of list) { const k = el("button", done.has(x.id) ? "done" : ""); k.append(el("b", "", x.title), el("span", "", x.topic)); k.onclick = () => { $("#dProb").close(); openProb(x, b); }; g.append(k); } box.append(g); }
}
function openProb(p, b, keep) { store.set(key(), ed.get()); prob = p; bank = b; store.set("prob", p.id); const l = b.lang || lang; lang = l; store.set("lang", l); ed.set(store.get(key(), starter()), l); ed.wrap(opts.wrap); ed.marks([]); $("#task").hidden = false; $("#taskT").textContent = p.title; $("#taskK").textContent = doneSet().has(p.id) ? "做过了" : p.topic; $("#taskD").textContent = p.desc; setTask(true); ui(); $("#bCheck").textContent = p.crs ? (p.hw ? "写好了，回到作业" : "交回练习") : "检查对不对"; $("#bNext").hidden = !!p.crs; if (!keep) { clearTerm(); say(p.crs ? "写完运行一下，再点「" + $("#bCheck").textContent + "」" : "写完按「检查对不对」"); } }
function setTask(on) { $("#taskB").hidden = !on; $("#taskH").setAttribute("aria-expanded", on); } $("#taskH").onclick = () => setTask($("#taskB").hidden);
function quit(load = true) { if (!prob) return; store.set(key(), ed.get()); prob = bank = null; store.set("prob", null); $("#task").hidden = true; if (load) { ed.set(store.get(key(), first(lang)), lang); ed.wrap(opts.wrap); ed.marks([]); clearTerm(); say("按红色浮标运行"); } }
$("#bQuit").onclick = () => quit(); $("#bNext").onclick = () => { const l = P.list.filter((x) => x.bank === prob.bank), n = l[l.indexOf(prob) + 1]; if (n) openProb(n, bank); else toast("这一组做完了"); };
const norm = (s) => String(s || "").replace(/\r/g, "").split("\n").map((l) => l.replace(/\s+$/, "")).join("\n").replace(/^\n+|\n+$/g, "");
export function same(actual, expected) { const a = norm(actual), e = norm(expected); if (a === e) return true; if (!e) return false; if (a.endsWith("\n" + e)) return true; const tok = (s) => s.split(/[\s:：,，]+/).filter(Boolean), at = tok(a), et = tok(e); return at.length >= et.length && et.every((t, i) => at[at.length - et.length + i] === t); }
// 从「我的课」的程序题、首页的作业过来：题目和已经写的代码带过来，写完连运行结果一起送回去（course-hub.js 的 code_task_v1 / code_done_v1）
const jget = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
function fromCourse(t) { const p = { id: "crs:" + t.q, crs: t.q, hw: !/^\d+$/.test(String(t.q)), title: t.title, topic: "来自我的课", desc: t.desc, back: t.back }; if (t.code && !t.used) store.set(`p.${p.id}.${t.lang}`, t.code); t.used = 1; try { localStorage.setItem("code_task_v1", JSON.stringify(t)); } catch (e) { /* 存不下也能做 */ } openProb(p, { lang: t.lang }); }
function handIn(p) {
  store.set(key(), ed.get()); if (p.hw) { location.href = "../../" + (p.back || "index.html") + "#homework"; return; }
  try { localStorage.setItem("code_done_v1", JSON.stringify({ t: Date.now(), q: p.crs, lang, code: ed.get(), out: term.innerText.slice(-3000), status: /^(运行完了|结束了|没编译过|程序出错)/.test(st.textContent) ? st.textContent : "" })); } catch (e) { toast("没送回去：浏览器存不下了"); return; }
  window.close(); setTimeout(() => toast("代码送回练习那一页了，切回去就能看到"), 300);
}
$("#bCheck").onclick = async () => {
  if (prob && prob.crs) return handIn(prob);
  if (busy) return; const p = prob, code = ed.get(), l = lang; store.set(key(), code); clearTerm(); ed.blur(); setBusy(true); typed = [];
  try {
    await swReady; let b = null; if (l !== "python") { b = await build(code); if (!b) return; } else if (!engine.ready.py) say("正在准备 Python", "lamp");
    for (let i = 0; i < p.tests.length; i++) {
      if (!busy) return; const [input, want] = p.tests[i]; let o = "", e = ""; const d = new TextDecoder(), d2 = new TextDecoder(), ubs = [];
      const r = await engine.run({ lang: l, wasm: b && b.wasm, key: b && b.key, code, stdin: input, eof: true, limitMs: 5000, maxOutput: 1e6 }, { out: (fd, x) => { if (fd === 1) o += d.decode(x, { stream: true }); else e += d2.decode(x, { stream: true }); }, need() {}, started() { body.classList.remove("loading"); say(`正在检查第 ${i + 1} 组，共 ${p.tests.length} 组`); }, ub: (m) => ubs.push(m) });
      if (r.stopped) { say("已停止"); return; }
      const crash = r.trap || ubs.some((u) => u.fatal) || (l === "python" && r.code); if (!crash && !r.timeout && !r.limit && same(o, want)) continue;
      say(`第 ${i + 1} 组没通过`, "bad"); const t = tip({ severity: "error", title: r.timeout ? "超过 5 秒还没结束，多半是死循环" : crash ? "程序中途出错停下了" : "输出和答案不一样" });
      const c = el("div", "cmp"); for (const [k, v] of [["输入", input], ["应该输出", want], ["你的输出", o]]) { const q = el("div"); q.append(el("small", "", k), el("pre", "", v.slice(0, 1500) || "（没有）")); c.append(q); } t.append(c);
      ubs.slice(0, 3).forEach((u) => tip({ severity: "error", line: u.line, col: u.col, title: u.msg })); if (l === "python" && r.code) parsePy(e).forEach(tip); else if (r.trap && !ubs.length) tip({ severity: "error", title: r.trap.text }); return;
    }
    const s = doneSet(), fresh = !s.has(p.id); s.add(p.id); store.set("done", [...s]); $("#taskK").textContent = "做过了"; say(`全对，${p.tests.length} 组都通过了`, "ok"); after.append(el("div", "tip", fresh ? `这是你做出来的第 ${s.size} 道题。` : "又做对了一遍。"));
    showDiags(lastDiags.filter((x) => x.severity !== "error"));
  } catch (e) { say("没检查成", "bad"); tip({ severity: "error", title: e.message || String(e) }); } finally { setBusy(false); }
};

// 给捞小智用的口子（agent/code-tools.js）
window.LaoCode = {
  state: () => ({ lang, code: ed.get(), busy, task: prob ? prob.title + "：" + prob.desc : "", status: st.textContent, out: term.innerText.slice(-6000), tips: after.innerText.slice(0, 3000) }),
  set(text, l) { if (l && l !== lang) setLang(l, text); else ed.set(text, lang); ed.marks([]); store.set(key(), text); },
  run, stop: () => engine.stop(), check: () => $("#bCheck").onclick(), asking: () => !ask.hidden, answer: (v) => answer(String(v).replace(/\n$/, "") + "\n"),
};

// ---------- 手机键盘上面的一排符号 ----------
const KEYS = { c: ["⇥", "(|)", "{|}", "[|]", ";", "\"|\"", "'|'", "<|>", "&", "*", "#", "%d", "\\n", "=", "!", "+", "-", "|", "/", "→"], cpp: ["⇥", "(|)", "{|}", "[|]", ";", "<<", ">>", "\"|\"", "<|>", "::", "&", "*", "#", "=", "!", "+", "-", "'|'", "|", "/"], python: ["⇥", "(|)", ":", "[|]", "{|}", "\"|\"", "'|'", "=", "_", "#", ",", ".", "+", "-", "*", "/", "%", "<", ">", "!", "\\n"] };
function buildKeys() {
  const k = $("#keys"); k.textContent = ""; const add = (label, f, w, aria) => { const b = el("button", w ? "w" : "", label); b.type = "button"; if (aria) b.setAttribute("aria-label", aria); b.addEventListener("pointerdown", (e) => e.preventDefault()); b.onclick = f; k.append(b); };
  add("撤销", () => ed.undo(), 1); for (const s of KEYS[lang]) { if (s === "⇥") add("缩进", () => ed.tab(), 1); else if (s === "→") add("->", () => ed.insert("->")); else if (s.length === 3 && s[1] === "|") add(s[0] + s[2], () => ed.insert(s[0], s[2])); else add(s, () => ed.insert(s)); }
  add("◀", () => ed.left(), 0, "光标左移"); add("▶", () => ed.right(), 0, "光标右移"); add("重做", () => ed.redo(), 1);
}
const coarse = matchMedia("(pointer: coarse)");
function keyboard() { const on = coarse.matches && ed.view.hasFocus; $("#keys").hidden = !on; body.classList.toggle("kb", on); }
if (window.visualViewport) { const f = () => { const v = visualViewport, gap = innerHeight - v.height; body.style.height = coarse.matches && gap > 80 ? v.height + "px" : ""; if (gap > 80) scrollTo(0, 0); }; visualViewport.addEventListener("resize", f); visualViewport.addEventListener("scroll", f); }

// ---------- 水位：拖动 ----------
const line = $("#line"), wide = matchMedia("(min-width: 900px)"), root = document.documentElement.style; let sea = store.get("sea", {});
const level = () => { if (sea.h) root.setProperty("--sea-h", sea.h + "dvh"); if (sea.w) root.setProperty("--sea-w", sea.w + "%"); }; level();
line.addEventListener("pointerdown", (e) => { if (e.target.closest(".buoy")) return; line.setPointerCapture(e.pointerId); const mv = (ev) => { const r = $("#desk").getBoundingClientRect(); if (wide.matches) sea.w = Math.round(Math.min(70, Math.max(24, (r.right - ev.clientX) / r.width * 100))); else sea.h = Math.round(Math.min(72, Math.max(10, (r.bottom - ev.clientY) / innerHeight * 100))); level(); }; const up = () => { line.removeEventListener("pointermove", mv); store.set("sea", sea); }; line.addEventListener("pointermove", mv); line.addEventListener("pointerup", up, { once: true }); line.addEventListener("pointercancel", up, { once: true }); });
line.addEventListener("keydown", (e) => { const d = { ArrowUp: 4, ArrowLeft: 4, ArrowDown: -4, ArrowRight: -4 }[e.key]; if (!d || e.target !== line) return; e.preventDefault(); if (wide.matches) sea.w = Math.min(70, Math.max(24, (sea.w || 42) + d)); else sea.h = Math.min(72, Math.max(10, (sea.h || 38) + d)); level(); store.set("sea", sea); });

ui(); fromLink();
(async () => { const id = store.get("prob", null), ct = jget("code_task_v1"); if (ct && (location.hash === "#course" || id === "crs:" + ct.q)) { fromCourse(ct); return; } if (!id) return; try { await problems(); const p = P.list.find((x) => x.id === id); if (p) openProb(p, P.banks.find((b) => b.id === p.bank), true); } catch (e) { /* 题库没下到 */ } })();
if (!coarse.matches) setTimeout(warm, 1200);   // 电脑上先悄悄准备好；手机等你点进编辑区（流量上网时等你按运行）
