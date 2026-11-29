// 捞小智 · 接上 Word / Excel / PowerPoint（也认 WPS 文字 / 表格 / 演示）：大模型直接在老师开着的文件里改
//   Windows 上开一个常驻的 PowerShell（office_host.ps1，COM 接到正在开着的 Office / WPS），一行 JSON 进、一行 JSON 出
//   · 读：office_read（段落、表格 / 单元格的值和公式 / 每页幻灯片的形状和文字）
//   · 改：office_edit 一组「操作」按顺序做（替换、改段落、插表格、写单元格、做图表、加幻灯片……）——不用写代码，哪家模型都会用
//          复杂的再用 office_run 写一段 PowerShell（$app、$doc / $wb / $ws / $pres 都准备好了）
//   · 动文件之前问老师（core/permit.js 的 office），第一次改某个文件前自动存一份「改之前」的副本；Word 的一组改动 Ctrl+Z 一次撤回
//   · 别的系统（Mac、Linux）：没有这些工具
"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");

const HOST = path.join(__dirname, "office_host.ps1");
const APPS = ["word", "excel", "ppt"];
const NAME = { word: "Word", excel: "Excel", ppt: "PowerPoint" };
const STR = { type: "string" }, INT = { type: "integer" }, NUM = { type: "number" };
const APP = { type: "string", enum: APPS, description: "word / excel / ppt（WPS 文字、表格、演示也是这三个）" };

// office_run 里不让做的：删文件、上网、开别的程序、改注册表、关掉老师的软件、不存就关文档
const BAD = /\b(Remove-Item|rm\s|del\s|rmdir|Invoke-WebRequest|iwr\b|Invoke-RestMethod|irm\b|curl\b|wget\b|Start-Process|saps\b|Invoke-Expression|iex\b|Invoke-Command|Start-Job|Add-Type|Set-ExecutionPolicy|Stop-Process|kill\b|Restart-Computer|Stop-Computer|Format-Volume|Set-ItemProperty|New-ItemProperty|Remove-ItemProperty|Registry::|HKLM:|HKCU:|Out-File|Set-Content|Add-Content|Copy-Item|Move-Item|Rename-Item|New-Item|Clear-Content|DownloadString|DownloadFile|Net\.WebClient|System\.Net|IO\.File|IO\.Directory|Diagnostics\.Process|WScript\.Shell|Shell\.Application|-ComObject|cmd(\.exe)?\s*\/c|powershell(\.exe)?\b|pwsh\b|\.Quit\s*\(|\.Close\s*\(|\.Kill\s*\(|Environment\]::Exit|\[Environment\]|Get-Credential|ConvertTo-SecureString)/i;

const RULES = `改 Word / Excel / PowerPoint（WPS 也一样）里的文件（老师电脑上开着的那份，改了马上就能在软件里看到）：
0. 对方说「把我的文档 / 这个表格 / 这份 PPT 改成……」「帮我在 Excel 里算一下……」「整理一下这份 Word 的格式」→ 直接用 office_ 工具动手改，不要只讲操作步骤。捞小智自己做的 PPT（PPT 讲课、make_ppt 做的）用原来改 PPT 的工具；老师在 PowerPoint / WPS 里开着的文件用 office_ 工具。
1. 先看再改：office_status 看开着哪些软件、哪些文件；office_read 读内容（Word 段落带编号 i；Excel 看单元格的值和公式；PPT 看每页的形状名和文字）。改之前一定先读，按读到的编号、形状名、单元格地址改，不要猜。
2. 改用 office_edit，一次给一组 ops，按顺序做：
   Word：replace{find, replace, all} · set_paragraph{index, text, style, bold, size, font, color, align} · insert_paragraph{after, text（多行就是多段）, style} · append{text, style}
         · delete_paragraphs{from, to} · format{from, to 或 find, bold, italic, underline, size, font, color, align, line_spacing, highlight} · insert_table{after, rows:[[..],[..]], header} · table_cell{table, row, col, text} · page_break{after}
         样式名用中文版的：标题 1、标题 2、正文（WPS 也一样）。
   Excel：write{sheet, cell:"A1", values:[[..],[..]]}（以 = 开头的是公式，比如 "=SUM(B2:B10)"）· formula{range, formula}（一整列套同一个公式用它）· clear{range}
         · format{range, bold, size, color, fill:"#RRGGBB", number_format:"0.00", align, wrap, border, col_width, autofit, merge} · sheet{action:add|rename|delete|activate, name, new_name}
         · sort{range, column:第几列, desc, header} · chart{range, type:column|bar|line|pie|scatter, title, at:"H2"} · autofit{} · freeze{cell:"A2"}
         能用公式算的就写公式（老师改了数据结果跟着变），不要自己算好填死数。
   PPT：set_text{slide, shape（形状名或第几个）, text（多行就是多段）, size, bold, color} · add_slide{at, layout:title|title_content|two_content|title_only|blank|section, title, body（多行=多个要点）, notes}
         · duplicate_slide{slide} · delete_slide{slide} · move_slide{slide, to} · add_textbox{slide, text, left, top, width, height, size, bold, color} · format_text{slide, shape, size, bold, color, font, align}
         · move_shape{slide, shape, left, top, width, height} · delete_shape{slide, shape} · add_image{slide, path, left, top, width} · notes{slide, text} · replace{find, replace} · goto{slide}
         位置和大小的单位是磅（一页一般宽 960、高 540，office_read 会告诉你）。
   一组 ops 里某一步出错，后面的就不做了：看 results 里哪一步错、为什么，改了再接着做。
3. office_edit 做不到的（批量按条件改、复杂的格式、数据透视……）才用 office_run 写一段 PowerShell：$app 是软件本身，Word 用 $doc、Excel 用 $wb / $ws、PPT 用 $pres；对象模型和 VBA 一样（$doc.Paragraphs.Item(1).Range.Text）。最后输出的东西会带回来。不能删文件、上网、开别的程序、关软件、关文档。
4. 改完再 office_read 看一眼对不对。要存盘 / 另存 / 导出 PDF 用 office_save（老师没说存就先不存，让老师看过再存）。
5. 改坏了：Word 用 office_undo（Ctrl+Z 一样）；Excel、PPT 没法自动撤回，结果里有「改之前」的副本路径，告诉老师。
6. 没开着、没有文件：office_open 打开老师说的文件（path）或者新建一个（new=true）；电脑上同时装了 Office 和 WPS 时，老师说用 WPS 就 prefer="wps"。
7. 每改完一组用一句话说改了什么，不要把整段内容再贴一遍。`;

function create(o = {}) {
  const log = o.log || (() => {});
  const platform = o.platform || process.platform;
  const spawn = o.spawn || require("child_process").spawn;
  const D = () => (typeof o.dir === "function" ? o.dir() : o.dir) || os.tmpdir();
  const backupDir = () => (typeof o.backupDir === "function" ? o.backupDir() : o.backupDir) || path.join(D(), "office-backup");
  let proc = null, ready = null, seq = 0, cache = null, cacheAt = 0;
  const waiting = new Map();
  let queue = Promise.resolve();

  const available = () => platform === "win32" || !!o.spawn;

  function start() {
    if (proc && !proc.killed && proc.exitCode == null) return ready;
    let buf = "";
    const exe = o.powershell || (process.env.SystemRoot ? path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe") : "powershell.exe");
    // 打包后 office_host.ps1 在 app.asar 里，PowerShell 读不到：先抄一份到能读的地方（带 UTF-8 BOM，PowerShell 5.1 才认中文）
    let hostFile = o.hostFile || HOST;
    if (!o.hostFile) {
      try {
        const dst = path.join(D(), "laolao_office_host.ps1");
        const src = fs.readFileSync(HOST, "utf8").replace(/^\uFEFF/, "");
        let old = null; try { old = fs.readFileSync(dst, "utf8").replace(/^\uFEFF/, ""); } catch (e) {}
        if (old !== src) { fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.writeFileSync(dst, "\uFEFF" + src, "utf8"); }
        hostFile = dst;
      } catch (e) { log("office_host.ps1 没抄出来：" + e.message); }
    }
    const me = proc = spawn(exe, ["-NoProfile", "-NoLogo", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-STA", "-File", hostFile], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let resolveReady, rejectReady;
    ready = new Promise((a, b) => { resolveReady = a; rejectReady = b; });
    const t = setTimeout(() => rejectReady(new Error("连 Office 的小程序没启动起来（PowerShell 没响应）")), o.startTimeoutMs || 20000);
    me.stdout.setEncoding("utf8");
    me.stdout.on("data", (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, "");
        buf = buf.slice(i + 1);
        if (!line.startsWith("@@R ")) continue;
        let m; try { m = JSON.parse(line.slice(4)); } catch (e) { continue; }
        if (m.ready) { clearTimeout(t); resolveReady(m); continue; }
        const w = waiting.get(m.id);
        if (w) { waiting.delete(m.id); clearTimeout(w.t); m.ok ? w.ok(m.data) : w.bad(Object.assign(new Error(m.error || "Office 出错了"), { line: m.line })); }
      }
    });
    let errTail = "";
    me.stderr.setEncoding("utf8");
    me.stderr.on("data", (d) => { errTail = (errTail + d).slice(-2000); });
    const dead = (why) => {
      clearTimeout(t);
      rejectReady(new Error("连 Office 的小程序退出了：" + (errTail.trim().split("\n").pop() || why)));
      for (const [id, w] of waiting) if (w.p === me) { clearTimeout(w.t); waiting.delete(id); w.bad(new Error("连 Office 的小程序退出了" + (errTail ? "：" + errTail.trim().split("\n").pop() : ""))); }
      if (proc === me) proc = null;   // 已经换了新的就别动新的
    };
    me.on("exit", (c) => dead("退出码 " + c));
    me.on("error", (e) => dead(e.message));
    ready.catch(() => {});
    return ready;
  }

  // 一次一个请求（COM 是单线程的）；超时就把小程序关掉重开
  function call(cmd, app, args = {}, timeoutMs = 60000) {
    if (!available()) return Promise.reject(new Error("只有 Windows 上能接 Office / WPS"));
    const run = async () => {
      await start();
      const id = ++seq, me = proc;
      if (!me) throw new Error("连 Office 的小程序没开起来");
      return new Promise((ok, bad) => {
        const t = setTimeout(() => {
          waiting.delete(id);
          bad(new Error(`${NAME[app] || "Office"} 太久没回（${Math.round(timeoutMs / 1000)} 秒）：可能弹出了对话框在等人点，看一眼软件`));
          try { me.kill(); } catch (e) {}
          if (proc === me) proc = null;
        }, timeoutMs);
        waiting.set(id, { ok, bad, t, p: me });
        try { me.stdin.write(JSON.stringify({ id, cmd, app, args }) + "\n"); } catch (e) { clearTimeout(t); waiting.delete(id); bad(e); }
      });
    };
    const p = queue.then(run, run);
    queue = p.catch(() => {});
    return p;
  }

  async function status(force) {
    if (!available()) return { available: false };
    if (!force && cache && Date.now() - cacheAt < 8000) return cache;
    const s = await call("status", null, { prefer: o.prefer || "office" }, 20000);
    cache = { available: true, ...s };
    cacheAt = Date.now();
    return cache;
  }
  // 给提示词用的一句话：现在开着哪些文件
  async function summary(ms = 4000) {
    try {
      const s = await Promise.race([status(), new Promise((_, b) => setTimeout(() => b(new Error("慢")), ms))]);
      const parts = [];
      for (const k of APPS) {
        const x = s[k];
        if (!x) continue;
        if (x.running) parts.push(`${x.running} 开着：${(x.docs || []).map((d) => `${d.name}${d.active ? "（当前）" : ""}`).join("、") || "没有打开的文件"}`);
        else if ((x.installed || []).length) parts.push(`${x.installed.join(" / ")} 装了、没开`);
      }
      return parts.join("；");
    } catch (e) { return ""; }
  }
  const live = () => !!(cache && APPS.some((k) => cache[k] && cache[k].running));

  function stop() { try { proc && proc.kill(); } catch (e) {} proc = null; }

  const opsDesc = "按顺序做的一组操作，每个是 {op: 名字, ...参数}（见规则里 Word / Excel / PPT 各自的操作）";
  function tools(x = {}) {
    const permit = x.permit || o.permit, auto = !!x.auto, who = x.who;
    const fileArg = { ...STR, description: "要改哪个文件（文件名就行；不写 = 当前在前面的那个）" };
    const T = [
      { name: "office_status", desc: "看电脑上的 Word / Excel / PowerPoint（或 WPS）开着没有、打开了哪些文件、哪个在前面", params: {},
        say: () => "看看开着哪些文档", run: () => status(true) },
      { name: "office_open", perm: (a) => ({ kind: "app", title: `打开 ${NAME[a.app] || "Office"}${a.path ? "：" + path.basename(String(a.path)) : a.new ? "（新建）" : ""}`, detail: a.path || "" }),
        desc: "打开 Word / Excel / PowerPoint（或 WPS）：path 写文件完整路径就打开它；new=true 新建一个；都不写就只是把软件打开。prefer=wps 用 WPS",
        params: { app: APP, path: STR, new: { type: "boolean" }, prefer: { type: "string", enum: ["office", "wps"] } }, req: ["app"],
        say: (a) => `打开 ${NAME[a.app] || ""}${a.path ? "「" + path.basename(String(a.path)) + "」" : ""}`, run: (a) => call("open", a.app, { path: a.path, new: !!a.new, prefer: a.prefer || o.prefer || "office" }, 120000) },
      { name: "office_read", desc: "读开着的文件：Word 读段落（带编号，from / count 翻页）、表格；Excel 读单元格的值和公式（sheet 工作表名，range 如 A1:F30，不写读用到的区域）；PPT 读每页的形状名、位置、文字和备注（from / count）",
        params: { app: APP, file: fileArg, from: INT, count: INT, sheet: STR, range: STR }, req: ["app"],
        say: (a) => `读 ${NAME[a.app] || ""}${a.file ? "「" + a.file + "」" : ""}`, run: (a) => call("read", a.app, a, 60000) },
      { name: "office_edit", perm: (a) => ({ kind: "office", title: `改 ${NAME[a.app] || "Office"}${a.file ? "「" + a.file + "」" : "里开着的文件"}：${a.goal || (Array.isArray(a.ops) ? a.ops.map((x) => x && x.op).join("、") : "")}`, code: JSON.stringify(a.ops || [], null, 1).slice(0, 3000) }), changes: true,
        desc: "在开着的 Word / Excel / PPT 里改（不用写代码）：ops 是按顺序做的一组操作（规则里列了每个软件能用的操作和参数）。第一次改某个文件前会自动存一份改之前的副本；Word 的这一组改动在软件里按一次 Ctrl+Z 就能撤回",
        params: { app: APP, file: fileArg, goal: STR, ops: { type: "array", items: { type: "object" }, description: opsDesc } }, req: ["app", "ops"],
        say: (a) => `改 ${NAME[a.app] || ""}：${a.goal || "按要求改"}`,
        run: async (a) => {
          const ops = typeof a.ops === "string" ? JSON.parse(a.ops) : a.ops;
          if (!Array.isArray(ops) || !ops.length) throw new Error("ops 要是一组操作，比如 [{\"op\":\"replace\",\"find\":\"旧\",\"replace\":\"新\"}]");
          const r = await call("edit", a.app, { file: a.file, ops, backupDir: backupDir(), prefer: o.prefer || "office" }, 180000);
          cache = null;
          if (!r.ok) { const b = (r.results || []).find((x) => !x.ok); throw new Error(`第 ${b ? b.i : "?"} 步（${b ? b.op : ""}）没做成：${b ? b.error : ""}${(r.results || []).filter((x) => x.ok).length ? `；前面 ${(r.results || []).filter((x) => x.ok).length} 步已经做了` : ""}`); }
          return r;
        } },
      { name: "office_run", perm: (a) => ({ kind: "office", title: `在 ${NAME[a.app] || "Office"} 里执行代码：${a.goal || ""}`, code: String(a.code || "") }), changes: true,
        desc: "office_edit 做不到的才用：在 Word / Excel / PPT 里执行一段 PowerShell。$app 是软件本身，Word 用 $doc，Excel 用 $wb、$ws（当前工作表），PPT 用 $pres；对象模型和 VBA 一样。最后输出的内容会带回来。不能删文件、上网、开别的程序、关软件、关文档",
        params: { app: APP, file: fileArg, goal: STR, code: { type: "string", description: "PowerShell 代码" } }, req: ["app", "code"],
        say: (a) => `在 ${NAME[a.app] || ""} 里${a.goal || "执行代码"}`,
        run: async (a) => {
          const code = String(a.code || "").replace(/^\s*```[\w-]*\s*\n([\s\S]*?)\n?\s*```\s*$/, "$1");
          if (!code.trim()) throw new Error("code 是空的");
          const m = BAD.exec(code);
          if (m) throw new Error(`为了安全不能用「${m[1].trim()}」：只改文档里的内容；存盘用 office_save`);
          const r = await call("run", a.app, { file: a.file, code, backupDir: backupDir(), prefer: o.prefer || "office" }, 180000);
          cache = null;
          return r;
        } },
      { name: "office_save", perm: (a) => ({ kind: "office", title: a.format === "pdf" ? `把 ${NAME[a.app] || ""} 的文件导出成 PDF` : a.path ? `把 ${NAME[a.app] || ""} 的文件另存为 ${path.basename(String(a.path))}` : `保存 ${NAME[a.app] || ""} 里的文件`, detail: a.path || "" }), changes: true,
        desc: "存盘：不写 path 存回原文件；path 写完整路径就另存；format=pdf 导出 PDF（不写 path 放在原文件旁边）。老师没说要存就先别存",
        params: { app: APP, file: fileArg, path: STR, format: { type: "string", enum: ["", "pdf"] } }, req: ["app"],
        say: (a) => (a.format === "pdf" ? "导出 PDF" : "存盘"), run: async (a) => { const r = await call("save", a.app, a, 120000); if (r && r.saved && x.onFile) try { x.onFile(r.saved); } catch (e) {} return r; } },
      { name: "office_undo", perm: (a) => ({ kind: "office", title: `撤回 ${NAME[a.app] || ""} 里刚才的改动` }), changes: true,
        desc: "撤回刚才在 Word 里的改动（一组算一次，times 撤几次）；Excel、PPT 没法自动撤回，会告诉你改之前的副本在哪",
        params: { app: APP, file: fileArg, times: INT }, req: ["app"],
        say: () => "撤回刚才的改动", run: (a) => call("undo", a.app, a, 30000) },
    ];
    if (permit) for (const t of T) if (t.perm) { const run = t.run; t.run = async (a) => { await permit.check({ ...t.perm(a || {}), auto, who }); return run(a); }; }
    return T;
  }

  return { available, call, status, summary, live, tools, stop, RULES, BAD, HOST };
}

// 说的是 Office / WPS 里的文件吗
const RE = /\b(word|excel|wps|powerpoint|docx?|xlsx?|pptx?)\b|文档|表格|工作表|单元格|电子表|幻灯片|演示文稿|段落|报表|成绩单|花名册|透视表|图表/i;

module.exports = { create, RULES, BAD, RE, HOST };
