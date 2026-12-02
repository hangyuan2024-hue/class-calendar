// 捞小智操作电脑在 Windows 上动手的那一层（app/pcwin.js）：和 PowerShell 小程序一问一答、打开程序找最像的、接线
//   （真的动鼠标键盘、UI Automation 只能在 Windows 上试；这里用假的 PowerShell 测协议和逻辑）
const assert = require("assert"), fs = require("fs"), path = require("path"), { EventEmitter } = require("events"), { PassThrough } = require("stream");
const P = require("../app/pcwin");
const R = path.join(__dirname, "..");
const ok = (m) => console.log("✓ " + m);
(async () => {
  // 程序名找最像的
  const apps = [{ name: "网易云音乐", id: "a" }, { name: "卸载网易云音乐", id: "b" }, { name: "QQ音乐", id: "c" }, { name: "Visual Studio Code", id: "d" }, { name: "Python 3.12 (64-bit)", id: "e" }, { name: "IDLE (Python 3.12 64-bit)", id: "f" }];
  assert.equal(P.bestApp(apps, "网易云").id, "a", "不挑「卸载」");
  assert.equal(P.bestApp(apps, "qq音乐").id, "c");
  assert.equal(P.bestApp(apps, "vscode").id, "d");
  assert.equal(P.bestApp(apps, "VS Code").id, "d");
  assert.equal(P.bestApp(apps, "python").id, "e");
  assert.equal(P.bestApp(apps, "酷狗"), null);
  ok("打开程序：名字找最像的（网易云 → 网易云音乐，不挑卸载；VS Code；python）");

  // 脚本：C# 里的 JSON 转义、PowerShell 的回答格式
  const ps = P.PS(4242);
  assert.ok(ps.includes("[LgPc]::Init(4242)") && ps.includes("$parent = 4242") && ps.includes("LGPC_READY"));
  assert.ok(ps.includes('if (c == \'"\') b.Append("\\\\\\"");') && ps.includes('return "{\\"window\\":" + J(Title(h))'), "C# 里转义写对了");
  assert.ok(!/\$\{/.test(ps), "模板没漏替换");
  assert.equal((ps.match(/@'/g) || []).length, 1); assert.ok(/\n'@ -ReferencedAssemblies/.test(ps));
  assert.ok(ps.includes("'sleep' { if ($slept -lt 8000)") && ps.includes("'winrect' { Reply $q.id $true ([LgPc]::Rect([long]$q.hwnd)) }") && ps.includes("GetWindowRect"), "注入器认 sleep、取窗口矩形");
  assert.ok(ps.includes("'uiall'   { Reply $q.id $true ([LgPc]::UiAll([int]$q.max)) }") && ps.includes('FindWindow("Shell_TrayWnd", null)') && ps.includes("SHELLDLL_DefView") && ps.includes('(vis ? "" : ",\\"cover\\":true")'), "前面的窗口 + 任务栏 + 桌面一起读，被挡住的标出来");
  ok("PowerShell 脚本：进程号填进去了、C# 的 JSON 转义写对了、here-string 收尾对；找东西时窗口 + 任务栏 + 桌面图标一起读");

  // 假的 PowerShell：一问一答
  const got = [];
  const fake = () => {
    const p = new EventEmitter(); p.stdin = new PassThrough(); p.stdout = new PassThrough(); p.stderr = new PassThrough(); p.kill = () => {};
    let b = "";
    p.stdin.on("data", (d) => { b += d; let i; while ((i = b.indexOf("\n")) >= 0) { const q = JSON.parse(b.slice(0, i)); b = b.slice(i + 1); got.push(q);
      const data = q.op === "windows" ? '[{"id":1,"title":"记事本","app":"notepad","active":true,"min":false}]' : q.op === "winrect" ? '{"x":100,"y":80,"w":800,"h":600,"title":"记事本"}' : q.op === "ui" ? '{"window":"记事本","items":[{"n":1,"type":"按钮","name":"保存","x":0.1,"y":0.1,"w":0.1,"h":0.1}]}' : q.op === "apps" ? '[{"Name":"网易云音乐","AppID":"C:\\\\x\\\\网易云音乐.lnk"},{"Name":"计算器","AppID":"Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"}]' : q.op === "focus" ? "true" : q.op === "boom" ? null : "true";
      p.stdout.write(data == null ? `LGPC {"id":${q.id},"ok":false,"err":"坏了"}\n` : `LGPC {"id":${q.id},"ok":true,"data":${data}}\n`); } });
    setTimeout(() => p.stdout.write("一些别的输出\nLGPC_READY\n"), 10);
    return p;
  };
  const opened = [];
  const d = P.create({ platform: "win32", spawn: fake, openExternal: async (u) => opened.push(["url", u]), openPath: async (f) => { opened.push(["path", f]); return ""; }, bar: () => {}, hideSelf: () => {}, showSelf: () => {}, capture: async () => ({ jpeg: Buffer.from("x"), w: 10, h: 5 }) });
  assert.ok(d.available());
  assert.deepEqual(await d.windows(), [{ id: 1, title: "记事本", app: "notepad", active: true, min: false }]);
  assert.equal((await d.ui({})).items[0].name, "保存");
  assert.equal(await d.focus(1), true);
  assert.equal((await d.input([{ t: "move", x: 5, y: -1 }, { t: "key", vk: 999, down: true }, { t: "rm", s: "x" }])).sent, 2, "回报送了几个（不再只回一个数）");
  assert.deepEqual(got.find((q) => q.op === "input").ev, [{ t: "move", x: 1, y: 0 }, { t: "key", vk: 254, down: true }], "送去的操作都夹在范围里，不认得的丢掉");
  assert.deepEqual((await d.apps("音乐")).map((a) => a.name), ["网易云音乐"]);
  assert.equal(typeof d.grab, "function"); assert.equal(typeof d.uiAll, "function"); assert.equal(d.encode({ w: 1, h: 1, data: Buffer.alloc(4) }), null, "不在 Electron 里：编码交给 core/raster.js 的 PNG");
  assert.deepEqual(await d.open("网易云"), { ok: true, kind: "app", opened: "网易云音乐" }); assert.deepEqual(opened.at(-1), ["path", "C:\\x\\网易云音乐.lnk"]);
  await d.open("https://music.163.com"); assert.deepEqual(opened.at(-1), ["url", "https://music.163.com"]);
  await d.open("设置"); assert.deepEqual(opened.at(-1), ["url", "ms-settings:"]);
  await d.open("D:\\作业\\a.docx"); assert.deepEqual(opened.at(-1), ["path", "D:\\作业\\a.docx"]);
  await assert.rejects(d.open("酷狗音乐"), /没找到「酷狗音乐」/);
  const s = await d.shot(); assert.ok(s.url.startsWith("data:image/jpeg;base64,") && s.w === 10);
  ok("和 PowerShell 一问一答（窗口、按钮、切窗口、动鼠标键盘、程序列表）；操作夹在范围里；打开：程序名、网址、系统设置、文件路径；没装的说清楚");
  assert.equal(P.create({ platform: "linux" }).available(), false);

  // 接线
  const read = (f) => fs.readFileSync(path.join(R, f), "utf8");
  for (const f of ["app/main.js", "xz/main.js"]) assert.ok(/pcwin"\)\.create\(\{ win: \(\) => win, onStop:/.test(read(f)) && /pcDriver, documents:/.test(read(f)) && /pcDriver\.close\(\)/.test(read(f)), f);
  for (const f of ["app/service.js", "xz/service.js"]) assert.ok(read(f).includes("pcDriver: o.pcDriver, documents: o.documents"), f);
  assert.ok(/pc: pc\(\), onAvatar/.test(read("app/show.js")) && /pc: pc\(\), permitAuto: true/.test(read("app/show.js")));
  const b = JSON.parse(read("xz/builder.json")).files;
  for (const f of ["app/pcwin.js", "app/pcbar-preload.js", "app/renderer/pc-bar.html"]) assert.ok(b.includes(f), f);
  assert.ok(fs.existsSync(path.join(R, "..", "pptassist", "core", "pc.js")));
  ok("接线：两个主进程建 driver（停下 → 捞小智停）、service 传给 show、两处捞小智都带 pc；打包带上新文件");

  // C# 是在老师电脑上现编译的（这里没有编译器）：静态查一遍，写错一个括号整个操作电脑就起不来
  {
    const cs = P.CS, ps = P.PS(1), bad = [];
    let st = [], line = 1;
    for (let i = 0; i < cs.length; i++) {
      const ch = cs[i];
      if (ch === "\n") { line++; continue; }
      if (ch === "/" && cs[i + 1] === "/") { while (i < cs.length && cs[i] !== "\n") i++; line++; continue; }
      if (ch === '"') { i++; while (i < cs.length && cs[i] !== '"') { if (cs[i] === "\\") i++; i++; } continue; }
      if (ch === "'") { i++; while (i < cs.length && cs[i] !== "'") { if (cs[i] === "\\") i++; i++; } continue; }
      if ("({[".includes(ch)) st.push([ch, line]);
      else if (")}]".includes(ch)) { const o2 = st.pop(); if (!o2 || "({[".indexOf(o2[0]) !== ")}]".indexOf(ch)) bad.push(`C# 第 ${line} 行 ${ch} 配不上`); }
    }
    if (st.length) bad.push("C# 括号没闭合：" + st.map((x) => x[0] + "@" + x[1]).join(" "));
    for (const m of new Set([...ps.matchAll(/\[LgPc\]::(\w+)\(/g)].map((x) => x[1]))) if (!new RegExp(`public static [\\w<>\\[\\]]+ ${m}\\(`).test(cs)) bad.push("PowerShell 调了 C# 里没有的方法：" + m);
    for (const f of ["GetCursorPos", "OpenProcess", "CloseHandle", "OpenProcessToken", "GetTokenInformation", "SendInput", "SetCursorPos"]) if (new RegExp(`\\b${f}\\(`).test(cs) && !new RegExp(`static extern \\w+ ${f}\\(`).test(cs)) bad.push("用了没声明的系统函数：" + f);
    assert.deepEqual(bad, [], bad.join("\n"));
    // 动作有没有生效：SendInput 返回值、光标核对、管理员身份都查；input 回报 Stat 而不是一句 true
    assert.ok(/uint r = SendInput\(/.test(cs) && /failed\+\+/.test(cs) && /moveMiss\+\+/.test(cs) && /GetCursorPos\(out c\)/.test(cs), "检查 SendInput 返回值、核对光标");
    assert.ok(ps.includes("[LgPc]::ResetStat()") && ps.includes("Reply $q.id $true ([LgPc]::Stat())"), "input 回报真实结果");
    assert.ok(/0x4000u \| 0x8000u/.test(cs), "移动走 SendInput 绝对坐标（整个虚拟桌面）");
    assert.ok(/\\"self\\":/.test(cs), "窗口矩形带上是不是捞小智自己");
    // 回报解析
    assert.deepEqual(P.statOf({ failed: 1, err: 5, moveMiss: 0, cx: 0.5, cy: 0.25, fgElev: 1, selfElev: 0 }, 9), { sent: 9, failed: 1, err: 5, moveMiss: 0, cursor: { x: 0.5, y: 0.25 }, fgElev: 1, selfElev: 0 });
    assert.deepEqual(P.statOf(true, 3), { sent: 3, failed: 0, moveMiss: 0, unknown: true }, "老注入器只回 true：当不知道，不误报");
    ok("C# 静态检查（括号、方法、声明）；动作回报真实结果（拦下、光标没到位、管理员身份）");
  }
  console.log("操作电脑（Windows 那层）：全部通过");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
