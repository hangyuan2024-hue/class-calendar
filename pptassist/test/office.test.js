// Word / Excel / PowerPoint（WPS）接入（core/office.js）：常驻的连接小程序（这里用假的）、工具、问老师、安全、捞小智什么时候带这些工具
"use strict";
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path"), cp = require("child_process");
const OFFICE = require("../core/office");
const ok = (m) => console.log("✓ " + m);

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "office-"));
  const spawned = [];
  const spawn = (exe, args, opt) => { spawned.push({ exe, args }); return cp.spawn(process.execPath, [path.join(__dirname, "fake-office-host.js")], opt); };
  const asked = [];
  const permit = { check: async (q) => { asked.push(q); if (q.title.includes("拒绝")) throw new Error("老师没同意"); return "once"; } };
  const off = OFFICE.create({ dir, spawn, platform: "win32" });
  const T = Object.fromEntries(off.tools({ permit }).map((t) => [t.name, t]));
  assert.deepEqual(Object.keys(T), ["office_status", "office_open", "office_read", "office_edit", "office_run", "office_save", "office_undo"]);

  // ---------- 连接小程序：PowerShell 跑 office_host.ps1（打包后在 asar 里 → 先抄出来，带 BOM） ----------
  const st = await T.office_status.run({});
  assert.equal(st.word.running, "Word");
  assert.match(spawned[0].args.join(" "), /-STA -File .*laolao_office_host\.ps1/);
  const copied = fs.readFileSync(path.join(dir, "laolao_office_host.ps1"), "utf8");
  assert.ok(copied.startsWith("\uFEFF") && copied.includes("GetActiveObject"), "抄出来的带 BOM（PowerShell 5.1 才认中文）");
  assert.match(await off.summary(), /Word 开着：教案\.docx（当前）.*Excel 装了、没开/);
  assert.equal(off.live(), true);
  ok("开一个常驻的 PowerShell 接 Office（打包后的脚本先抄出来、带 BOM）；看得出哪些软件开着、开着哪些文件");

  // ---------- 读、改：改之前问老师；一组操作按顺序做；哪一步错了说清楚 ----------
  const rd = await T.office_read.run({ app: "word" });
  assert.equal(rd.paragraphs[0].text, "第一课 光的折射");
  const ed = await T.office_edit.run({ app: "word", goal: "改标题", ops: [{ op: "replace", find: "光的折射", replace: "光的折射与反射" }, { op: "append", text: "课后作业" }] });
  assert.ok(ed.ok && /改之前/.test(ed.backup));
  assert.equal(asked[0].kind, "office"); assert.match(asked[0].title, /改 Word.*改标题/); assert.match(asked[0].code, /replace/);
  assert.equal((await T.office_read.run({ app: "word" })).paragraphs[0].text, "第一课 光的折射与反射");
  await assert.rejects(T.office_edit.run({ app: "word", ops: [{ op: "append", text: "x" }, { op: "飞起来" }] }), /第 2 步（飞起来）没做成.*不认这个操作.*前面 1 步已经做了/);
  await assert.rejects(T.office_edit.run({ app: "word", ops: JSON.stringify([{ op: "replace", find: "a", replace: "b" }]) }).then(() => { throw new Error("ok"); }), /ok/);   // ops 写成字符串也认
  await assert.rejects(T.office_edit.run({ app: "word", ops: [] }), /ops 要是一组操作/);
  await assert.rejects(T.office_read.run({ app: "excel" }), /都没开着/);
  await assert.rejects(T.office_edit.run({ app: "word", goal: "拒绝", ops: [{ op: "append", text: "x" }] }), /没同意/);
  ok("读段落；改之前问老师（看得到要做的操作）；一组操作按顺序做，第一次改先存副本；哪一步错了、前面做了几步说清楚");

  // ---------- office_run：要问；删文件、上网、开程序、关文档这些不让 ----------
  for (const bad of ["Remove-Item C:\\x", "Invoke-WebRequest http://a", "Start-Process calc", "$doc.Close()", "$app.Quit()", "New-Object -ComObject WScript.Shell", "[IO.File]::Delete('a')", "Set-Content a.txt 1"]) {
    await assert.rejects(T.office_run.run({ app: "word", code: bad }), /为了安全不能用/, bad);
  }
  const rr = await T.office_run.run({ app: "word", goal: "每段加粗", code: "```powershell\nforeach ($p in $doc.Paragraphs) { $p.Range.Font.Bold = 1 }\n```" });
  assert.match(rr.printed, /跑了/);
  assert.ok(asked.some((q) => q.kind === "office" && /执行代码：每段加粗/.test(q.title) && /Bold/.test(q.code)));
  ok("office_run：先问老师（看得到代码）；去掉 ``` 再跑；删文件、上网、开程序、关软件、关文档的代码不让跑");

  // ---------- 卡住了：超时后关掉重开；小程序自己退了也能重开 ----------
  const off2 = OFFICE.create({ dir, spawn, platform: "win32" });
  await assert.rejects(off2.call("hang", "word", {}, 300), /太久没回.*对话框/);
  assert.equal((await off2.status(true)).word.running, "Word", "超时后重开了，接着能用");
  await assert.rejects(off2.call("die", "word", {}, 3000), /退出了/);
  assert.equal((await off2.status(true)).word.running, "Word", "小程序退了也重开");
  off2.stop(); off.stop();
  ok("Office 卡住（弹了对话框等人点）超时会说清楚，然后重开；连接小程序退了自己重开");

  // ---------- 别的系统：没有这些工具；捞小智什么时候带 ----------
  assert.equal(OFFICE.create({ platform: "darwin" }).available(), false);
  for (const t of ["把这个 Word 文档的标题加粗", "帮我在excel里算一下平均分", "WPS 里那份表格", "把第三页幻灯片的字改大", "成绩单按分数排个序"]) assert.ok(OFFICE.RE.test(t), t);
  for (const t of ["今天几号", "讲一下勾股定理", "帮我请个假"]) assert.ok(!OFFICE.RE.test(t), t);
  const XZ = require("../core/xiaozhi");
  const fakeOff = { available: () => true, live: () => false, summary: async () => "Word 开着：教案.docx（当前）", tools: (x) => OFFICE.create({ dir, spawn, platform: "win32" }).tools(x) };
  const x = XZ.create({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "xz-")), llm: { start: async () => {}, chat: async () => ({ content: "好", tool_calls: [] }) }, office: fakeOff });
  assert.ok(x.pick("把这个 Word 文档的标题加粗").has("office_edit"));
  assert.ok(!x.pick("帮我看看明天的课表").has("office_edit"), "说别的事就不带");
  assert.ok(x.pick("把这个 Word 文档的标题加粗") && x.pick("再加粗一点").has("office_edit"), "接着上一句说的（没提软件）还带");
  ok("只有 Windows 上有；说到 Word / Excel / 表格 / 文档 / WPS / 幻灯片才带 office_ 工具");
  console.log("Office 接入：全部通过");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
