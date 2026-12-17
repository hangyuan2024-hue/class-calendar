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
  for (const f of ["app/main.js"]) assert.ok(/pcwin"\)\.create\(\{ win: \(\) => win, onStop:/.test(read(f)) && /pcDriver, (dash: dashWin, )?documents:/.test(read(f)) && /pcDriver\.close\(\)/.test(read(f)), f);
  for (const f of ["app/service.js"]) assert.ok(read(f).includes("pcDriver: o.pcDriver, documents: o.documents"), f);
  assert.ok(/pc: pc\(\), onAvatar/.test(read("app/show.js")) && /pc: pc\(\), permitAuto: true/.test(read("app/show.js")));
  const b = JSON.parse(read("package.json")).build.files;
  for (const f of ["app/pcwin.js", "app/pcbar-preload.js", "app/renderer/pc-bar.html"]) assert.ok(fs.existsSync(path.join(R, f)) && b.includes("app/**"), f);
  assert.ok(fs.existsSync(path.join(R, "..", "pptassist", "core", "pc.js")));
  ok("接线：主进程建 driver（停下 → 捞小智停）、service 传给 show、两处捞小智都带 pc；打包带上新文件");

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
    assert.deepEqual(P.statOf({ failed: 1, err: 5, moveMiss: 0, cx: 0.5, cy: 0.25, fgElev: 1, selfElev: 0 }, 9), { sent: 9, failed: 1, err: 5, moveMiss: 0, cursor: { x: 0.5, y: 0.25 }, fgElev: 1, fgUipi: -1, selfElev: 0 });
    assert.equal(P.statOf({ failed: 0, cx: 0.5, cy: 0.5, fgElev: -1, fgUipi: 1, selfElev: 0 }, 2).fgUipi, 1, "前台收不收得到我们发的东西（投消息被拦）也带回来：令牌读不出（-1）时靠它认管理员窗口");
    assert.ok(/public static int Uipi\(long hwnd\)/.test(P.CS) && /PostMessage\(new IntPtr\(hwnd\), probeMsg/.test(P.CS) && /GetLastWin32Error\(\) == 5/.test(P.CS) && /SetLastError = true\)\] static extern bool PostMessage/.test(P.CS), "投一条自己注册的空消息、被拒绝访问（5）就是收不到");
    assert.ok(/'hit'[^\n]*"uipi":' \+ \[LgPc\]::Uipi\(\[long\]\[LgProbe\]::LastRoot\)/.test(P.PS) && /fgUipi/.test(P.CS), "落点下面是谁、每一批输入的回报，都带上收不收得到");
    assert.deepEqual(P.statOf(true, 3), { sent: 3, failed: 0, moveMiss: 0, unknown: true }, "老注入器只回 true：当不知道，不误报");
    ok("C# 静态检查（括号、方法、声明）；动作回报真实结果（拦下、光标没到位、管理员身份）");
  }
  // 慧眼的眼睛（LgEye）：单独编译、编不过不影响 LgPc；OCR 用 Windows 自带的；指纹算法和 JS 那边一模一样；新的几个请求一问一答
  {
    const ps = P.PS(77, { pcDll: "C:\\c\\lgpc-1.dll", eyeCs: "C:\\c\\lgeye-1.cs", eyeDll: "C:\\c\\lgeye-1.dll" }), eye = P.EYE, bad = [];
    // C# 静态检查（和上面 LgPc 一样：括号、PowerShell 调到的方法都有、系统函数都声明了）
    let st = [], line = 1;
    for (let i = 0; i < eye.length; i++) {
      const ch = eye[i];
      if (ch === "\n") { line++; continue; }
      if (ch === "/" && eye[i + 1] === "/") { while (i < eye.length && eye[i] !== "\n") i++; line++; continue; }
      if (ch === '"') { i++; while (i < eye.length && eye[i] !== '"') { if (eye[i] === "\\") i++; i++; } continue; }
      if (ch === "'") { i++; while (i < eye.length && eye[i] !== "'") { if (eye[i] === "\\") i++; i++; } continue; }
      if ("({[".includes(ch)) st.push([ch, line]);
      else if (")}]".includes(ch)) { const o2 = st.pop(); if (!o2 || "({[".indexOf(o2[0]) !== ")}]".indexOf(ch)) bad.push(`LgEye 第 ${line} 行 ${ch} 配不上`); }
    }
    if (st.length) bad.push("LgEye 括号没闭合：" + st.map((x) => x[0] + "@" + x[1]).join(" "));
    for (const m of new Set([...ps.matchAll(/\[LgEye\]::(\w+)\(/g)].map((x) => x[1]))) if (!new RegExp(`public static [\\w<>\\[\\]]+ ${m}\\(`).test(eye)) bad.push("PowerShell 调了 LgEye 里没有的方法：" + m);
    for (const f of ["GetSystemMetrics", "SetProcessDPIAware", "GetForegroundWindow", "GetWindowThreadProcessId", "GetWindowText", "GetClassName", "FindWindow", "FindWindowEx", "WindowFromPoint", "GetAncestor"]) if (new RegExp(`\\b${f}\\(`).test(eye) && !new RegExp(`static extern \\w+ ${f}\\(`).test(eye)) bad.push("LgEye 用了没声明的系统函数：" + f);
    assert.deepEqual(bad, [], bad.join("\n"));
    assert.ok(!/[`]|\$\{/.test(eye), "C# 里没有会弄坏模板的字符");
    // 单独编译、编不过不影响 LgPc；DLL 缓存
    const iInit = ps.indexOf("[LgPc]::Init(77)"), iEye = ps.indexOf("Add-Type -Path $eyeCs");
    assert.ok(iInit > 0 && iEye > iInit && /try \{[\s\S]*Add-Type -Path \$eyeCs[\s\S]*\[LgEye\]::Init\(77\)[\s\S]*\} catch \{ \$script:eyeErr/.test(ps), "LgEye 在 LgPc 之后、自己的 try 里编译");
    assert.ok(ps.includes("$pcDll = 'C:\\c\\lgpc-1.dll'") && /if \(-not \$lgpcLoaded\) \{\nAdd-Type -TypeDefinition @'/.test(ps), "LgPc 先试编好的 DLL，没有才现编译");
    assert.equal((P.PS(1).match(/@'/g) || []).length, 1, "还是只有一个 here-string");
    assert.ok(P.PS(1).includes("$eyeCs = ''") && P.PS(1).includes("$pcDll = ''"), "没给路径：空的（脚本里先判断再 Test-Path）");
    assert.ok(P.PS(1, { eyeCs: "C:\\it's\\a.cs" }).includes("'C:\\it''s\\a.cs'"), "路径里的单引号转义");
    // OCR：Windows 自带、用户语言优先、退回中文 / 英文；异步转同步；词带框
    for (const k of ["TryCreateFromUserProfileLanguages", "'zh-Hans-CN'", "Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime", "[char]96", "GetFileFromPathAsync", "BitmapDecoder]::CreateAsync", "RecognizeAsync", "BoundingRect", "[LgEye]::SaveRegion(", "-IgnoreWarnings"])
      assert.ok(ps.includes(k), "OCR 少了：" + k);
    for (const op of ["caps", "snap", "ocr", "uifast"]) assert.ok(new RegExp(`'${op}'\\s+\\{ Reply \\$q\\.id \\$true`).test(ps), "少了请求 " + op);
    assert.ok(/'stream'\s+\{ if \(-not \$script:eyeOk\) \{ throw 'eye unavailable' \}; if \(\[bool\]\$q\.on\) \{ Reply \$q\.id \$true \(\[LgRetina\]::Start\(/.test(ps) && /'streamhot'/.test(ps), "视网膜：开 / 关 / 要看得勤");
    assert.ok(!/'frame'|'hashes'|GrabHashes|CopyFromScreen[\s\S]*CopyFromScreen/.test(ps + eye), "不再要一张截一张（只剩视网膜里顶上用的那一处普通截屏）");
    assert.ok(/TickCount[\s\S]*-gt 2000\) \{ \$lastChk = \$tk; if \(-not \(Get-Process -Id \$parent/.test(ps), "看父进程还在不在：两秒一次（等画面稳时请求很密）");
    // 指纹算法：C# 和 core/sight-frame.js 一样（不一样的话 Windows 上永远「全变了」）
    const fr = fs.readFileSync(path.join(R, "..", "pptassist", "core", "sight-frame.js"), "utf8");
    assert.ok(eye.includes("uint v = 2166136261;") && eye.includes("(live[i] * 29 + live[i + 1] * 150 + live[i + 2] * 77) >> 9") && eye.includes("v = unchecked((v ^ (uint)g) * 16777619u);"), "C# 指纹");
    assert.ok(fr.includes("let v = 2166136261 >>> 0;") && fr.includes("(d[i] * 29 + d[i + 1] * 150 + d[i + 2] * 77) >> 9") && fr.includes("v = Math.imul(v ^ g, 16777619) >>> 0;"), "JS 指纹");
    assert.ok(/static void Put\(byte\[\] b, int o, uint v\) \{ b\[o\] = \(byte\)\(v & 0xFF\); b\[o \+ 1\] = \(byte\)\(\(v >> 8\) & 0xFF\)/.test(eye) && /b\.readUInt32LE\(i \* 4\)/.test(P.decodeFrame.toString()), "小端存、小端读");
    // 视网膜：COM 接口按虚函数表的位置调——位置对着微软的头文件（d3d11.h / dxgi.h / dxgi1_2.h）核过，改了这里要再核一遍
    for (const [call, why] of [["Fn<FEnum>(fac, 12)", "IDXGIFactory1::EnumAdapters1"], ["Fn<FEnum>(ta, 7)", "IDXGIAdapter::EnumOutputs"], ["Fn<FDesc>(to, 7)", "IDXGIOutput::GetDesc"], ["Fn<FDup>(out1, 22)", "IDXGIOutput1::DuplicateOutput"], ["Fn<FVDesc>(dup, 7)", "IDXGIOutputDuplication::GetDesc"],
      ["Fn<FAcquire>(dup, 8)", "AcquireNextFrame"], ["Fn<FRects>(dup, 9)", "GetFrameDirtyRects"], ["Fn<FRects>(dup, 10)", "GetFrameMoveRects"], ["Fn<FRelease>(dup, 14)", "ReleaseFrame"],
      ["Fn<FMap>(ctx, 14)", "ID3D11DeviceContext::Map"], ["Fn<FUnmap>(ctx, 15)", "Unmap"], ["Fn<FCopySub>(ctx, 46)", "CopySubresourceRegion"], ["Fn<FCopyRes>(ctx, 47)", "CopyResource"], ["Fn<FMkTex>(dev, 5)", "ID3D11Device::CreateTexture2D"], ["Fn<FTexDesc>(tex, 10)", "ID3D11Texture2D::GetDesc"], ["Fn<FRel>(p, 2)", "IUnknown::Release"], ["Fn<FQI>(p, 0)", "IUnknown::QueryInterface"]])
      assert.ok(eye.includes(call), "视网膜的 COM 调用位置：" + why + " " + call);
    assert.ok(/Marshal\.ReadInt32\(info, 16\) == 0/.test(eye) && /Marshal\.ReadInt32\(info, 40\)/.test(eye) && /Marshal\.ReadInt32\(buf, 80\)/.test(eye) && /i \* 24/.test(eye) && /i \* 16/.test(eye), "帧信息（攒了几帧 16、附带块 40）、屏幕描述（接在桌面上 80）、挪动块 24 字节、脏块 16 字节");
    for (const m of new Set([...ps.matchAll(/\[LgRetina\]::(\w+)\(/g)].map((x) => x[1]))) assert.ok(new RegExp(`public static [\\w<>\\[\\]]+ ${m}\\(`).test(eye), "PowerShell 调了 LgRetina 里没有的方法：" + m);
    for (const f of ["D3D11CreateDevice", "CreateDXGIFactory1", "GetCursorPos"]) assert.ok(new RegExp(`static extern \\w+ ${f}\\(`).test(eye), "视网膜用了没声明的系统函数：" + f);
    // UI Automation 一次取回：缓存请求、不连活的元素、单独线程有超时
    assert.ok(/new CacheRequest\(\)/.test(eye) && /AutomationElementMode\.None/.test(eye) && /FindAll\(TreeScope\.Descendants, COND\)/.test(eye) && /th\.Join\(/.test(eye), "快速读控件");
    // 编译缓存：源码写成带 BOM 的 .cs、按指纹起名；后台编到临时名字
    const dir = fs.mkdtempSync(path.join(require("os").tmpdir(), "pcc-")), f = P.cachePaths(dir);
    assert.ok(/lgeye-[0-9a-f]{12}\.cs$/.test(f.eyeCs) && /lgpc-[0-9a-f]{12}\.dll$/.test(f.pcDll));
    assert.equal(fs.readFileSync(f.eyeCs).slice(0, 3).toString("hex"), "efbbbf", ".cs 带 BOM（中文 Windows 上编译器才按 UTF-8 读）");
    assert.equal(P.cachePaths(dir).eyeCs, f.eyeCs, "源码不变，名字不变");
    const bs = P.buildScript([{ cs: f.eyeCs, tmp: f.eyeDll + ".9.tmp.dll", drawing: true }]);
    assert.ok(bs.includes("-OutputAssembly '" + f.eyeDll + ".9.tmp.dll' -OutputType Library -IgnoreWarnings") && bs.includes("System.Drawing.Bitmap") && /try \{ Add-Type -Path/.test(bs), bs);
    // 一问一答：caps / stream（视网膜：起点 + 推过来的帧，像素走共享文件、只给变过的行）/ ocr / uifast
    const got2 = [], FRAME = require(path.join(R, "..", "pptassist", "core", "sight-frame.js"));
    const img = { w: 64, h: 32, data: Buffer.alloc(64 * 32 * 4, 200) };
    const F = FRAME.tileHashes(img, 32, 2), hb = Buffer.alloc(F.hash.length * 4); F.hash.forEach((v, k) => hb.writeUInt32LE(v, k * 4));
    let out2 = null;
    const fake2 = () => {
      const p = new EventEmitter(); p.stdin = new PassThrough(); p.stdout = new PassThrough(); p.stderr = new PassThrough(); p.kill = () => {}; out2 = p.stdout;
      let b2 = "";
      p.stdin.on("data", (d2) => { b2 += d2; let i; while ((i = b2.indexOf("\n")) >= 0) { const q = JSON.parse(b2.slice(0, i)); b2 = b2.slice(i + 1); got2.push(q);
        let data = "true";
        if (q.op === "caps") data = '{"eye":true,"ocr":true,"lang":"zh-Hans-CN","max":10000,"err":""}';
        else if (q.op === "stream" && q.on) data = `{"k":"r","s":5,"w":64,"h":32,"tile":32,"cols":${F.cols},"rows":${F.rows},"hb":"${hb.toString("base64")}","src":"dup"}`;
        else if (q.op === "snap") { fs.writeFileSync(got2.find((x) => x.op === "stream" && x.on).file, img.data); data = `{"seq":5,"w":64,"h":32,"file":${JSON.stringify(got2.find((x) => x.op === "stream" && x.on).file)},"bands":[[0,${q.full ? 32 : 8}]]}`; }
        else if (q.op === "ocr") data = '{"w":200,"h":40,"ms":12,"lines":[{"t":"播 放","x":4,"y":6,"w":40,"h":20,"ws":[["播",4,6,20,20],["放",24,6,20,20]]}]}';
        else if (q.op === "uifast") data = '{"window":"记事本","app":"notepad","ms":9,"items":[{"n":1,"scope":"window","type":"按钮","name":"保存","x":0.1,"y":0.1,"w":0.05,"h":0.03}]}';
        p.stdout.write(`LGPC {"id":${q.id},"ok":true,"data":${data}}\n`); } });
      setTimeout(() => p.stdout.write("LGPC_READY\n"), 5);
      return p;
    };
    const d2 = P.create({ platform: "win32", spawn: fake2, cacheDir: dir, bar: () => {}, hideSelf: () => {}, showSelf: () => {} });
    assert.deepEqual(await d2.caps(), { eye: true, ocr: true, lang: "zh-Hans-CN", max: 10000, err: "" });
    await d2.caps(); assert.equal(got2.filter((q) => q.op === "caps").length, 1, "本事只问一次");
    const evs = []; d2.stream.on((e) => evs.push(e));
    const st0 = await d2.stream.start({});
    assert.ok(st0.k === "r" && st0.seq === 5 && st0.cols === 2 && st0.hash.length === 2 && st0.hash[1] === F.hash[1] && st0.src === "dup", "起点：整张指纹解出来了");
    assert.ok(/lgretina-\d+\.raw$/.test(got2.find((q) => q.op === "stream").file), "共享文件一个就够");
    const c = Buffer.alloc(8); c.writeUInt32LE(1, 0); c.writeUInt32LE(0xdeadbeef, 4);
    out2.write(`LGFR {"k":"f","s":6,"c":"${c.toString("base64")}","m":[[10,0,40,20,0,-8]],"p":[30,12]}\nLGFR {"k":"src","src":"gdi","why":"远程桌面"}\n`);
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(evs[0].k === "f" && evs[0].seq === 6 && evs[0].tiles[0] === 1 && evs[0].hashes[0] === 0xdeadbeef && evs[0].moves[0].dy === -8 && evs[0].cur.x === 30, "推过来的一帧：变了的方块 + 新指纹、挪动块、光标：" + JSON.stringify(evs[0]));
    assert.ok(evs[1].k === "src" && evs[1].src === "gdi" && d2.health().stream.src === "gdi", "换了来源也报");
    const px = await d2.stream.pixels({ full: true });
    assert.ok(px.seq === 5 && px.bands.length === 1 && px.bands[0].y1 === 32 && px.bands[0].data.equals(img.data), "像素：从共享文件只读回说了的那几行");
    const px2 = await d2.stream.pixels({}); assert.ok(px2.bands[0].y1 === 8 && px2.bands[0].data.length === 64 * 8 * 4 && got2.filter((q) => q.op === "snap").pop().full === false, "平常只要变过的行");
    d2.stream.hot(1000); d2.stream.hot(1000); await new Promise((r) => setTimeout(r, 10));
    assert.equal(got2.filter((q) => q.op === "streamhot").length, 1, "「要看得勤」不重复说");
    const oc = await d2.ocr({ x: 10.4, y: 20.6, w: 100, h: 20 }, 2); assert.equal(oc.lines[0].ws.length, 2);
    const oq = got2.find((q) => q.op === "ocr"); assert.ok(oq.x === 10 && oq.y === 21 && oq.scale === 2 && /lgocr-\d+-[01]\.bmp$/.test(oq.file), JSON.stringify(oq));
    const uf = await d2.uiFast({}); assert.ok(uf.items[0].name === "保存" && got2.find((q) => q.op === "uifast").scopes === 1);
    assert.deepEqual(d2.mask(), [], "没有提示条：没有不看的地方");
    await d2.stream.stop(); assert.ok(got2.some((q) => q.op === "stream" && q.on === false), "关");
    d2.close();
    ok("慧眼的眼睛（LgEye + 视网膜 LgRetina）：C# 静态检查过、COM 调用位置对过头文件；单独编译、编不过不影响原来的；编好的 DLL 下次直接用；Windows 自带 OCR；指纹算法和 JS 一模一样；视网膜推过来的帧解得对、像素只读变过的行；caps / ocr / uifast 一问一答");
  }
  // 手：钩子只报真人的输入（模拟的不报）、打的字不说是什么；watch / cursor / clipfiles；老师的手一行一个推过来；意图层
  {
    const ps = P.PS(9), eye = P.EYE, bad = [];
    for (const m of new Set([...ps.matchAll(/\[LgHook\]::(\w+)\(/g)].map((x) => x[1]))) if (!new RegExp(`public static [\\w<>\\[\\]]+ ${m}\\(`).test(eye)) bad.push("PowerShell 调了 LgHook 里没有的方法：" + m);
    for (const f of ["SetWindowsHookEx", "UnhookWindowsHookEx", "CallNextHookEx", "GetModuleHandle", "GetMessage", "PostThreadMessage", "GetCurrentThreadId"]) if (!new RegExp(`static extern \\w+ ${f}\\(`).test(eye)) bad.push("钩子用了没声明的系统函数：" + f);
    assert.deepEqual(bad, [], bad.join("\n"));
    assert.ok(/SetWindowsHookEx\(14, mouseProc/.test(eye) && /SetWindowsHookEx\(13, keyProc/.test(eye), "装的是底层鼠标、键盘钩子");
    assert.ok(/\(d\.flags & 0x3u\) == 0/.test(eye) && /\(d\.flags & 0x10u\) == 0/.test(eye), "带 INJECTED 标记的（捞小智自己发的模拟输入）不报");
    assert.ok(/static LLProc mouseProc, keyProc;/.test(eye), "钩子委托存在静态字段里（不被回收）");
    assert.ok(eye.includes('Push("{\\"k\\":\\"kd\\",\\"vk\\":0,\\"p\\":1}")') && !/Push\([^)]*vk\.ToString|ToUnicode|MapVirtualKey/.test(eye), "可打印的键只报「打了一个字」，不翻译成字");
    assert.ok(/Console\.Out\.WriteLine\("LGEV " \+ s\)/.test(eye) && /writer = new Thread\(Write\)/.test(eye), "另一个线程把事件写出去，不卡钩子");
    assert.ok(/'watch'\s+\{ if \(\[bool\]\$q\.on\) \{ Reply \$q\.id \$true \(\[LgHook\]::Start\(\)\) \}/.test(ps) && ps.includes("'cursor'  { Reply $q.id $true ([LgPc]::Stat()) }") && ps.includes("'clipfiles' { Reply $q.id $true (Lg-ClipFiles $q.paths) }"), "新请求");
    assert.ok(ps.includes("SetFileDropList") && ps.includes("Set-Clipboard -Path $list"), "文件放进剪贴板（不行就换一种办法）");
    // 一问一答 + 推过来的事件
    const got3 = [];
    let out3 = null;
    const fake3 = () => {
      const p = new EventEmitter(); p.stdin = new PassThrough(); p.stdout = new PassThrough(); p.stderr = new PassThrough(); p.kill = () => {}; out3 = p.stdout;
      let b3 = "";
      p.stdin.on("data", (d3) => { b3 += d3; let i; while ((i = b3.indexOf("\n")) >= 0) { const q = JSON.parse(b3.slice(0, i)); b3 = b3.slice(i + 1); got3.push(q);
        const data = q.op === "caps" ? '{"eye":true,"ocr":true,"lang":"zh-Hans-CN","max":10000,"err":""}' : q.op === "cursor" ? '{"failed":0,"err":0,"moveMiss":0,"cx":0.25,"cy":0.5,"fgElev":0,"selfElev":0}' : "true";
        p.stdout.write(`LGPC {"id":${q.id},"ok":true,"data":${data}}\n`); } });
      setTimeout(() => p.stdout.write("LGPC_READY\n"), 5);
      return p;
    };
    const sent = [], busy = [];
    const d3 = P.create({ platform: "win32", spawn: fake3, cacheDir: fs.mkdtempSync(path.join(require("os").tmpdir(), "pcc-")), bar: (t) => busy.push(t), hideSelf: () => busy.push("hide"), showSelf: () => busy.push("show"), intentLayer: { send: (e) => sent.push(e) }, captureSafe: true });
    assert.deepEqual(await d3.handCaps(), { overlay: true, captureSafe: true, hooks: true, hold: true });
    // 独占：发 grab（时长夹在 1～120 秒）；没编出「摸一摸」时落点核对、直接让控件做都说不知道（null），手照常点
    assert.ok((await d3.hold(true, 999999)) === true && got3.some((q) => q.op === "hold" && q.on === true && q.ms === 120000), "独占：发给钩子，最长两分钟");
    assert.ok((await d3.hold(false)) === true && got3.some((q) => q.op === "hold" && q.on === false));
    assert.ok((await d3.hit({ x: 0.5, y: 0.5, uia: true })) === null && (await d3.uiaDo({ x: 0.5, y: 0.5, act: "toggle" })) === null && !got3.some((q) => q.op === "hit" || q.op === "uiado"), "没有摸一摸：不问");
    const evs = []; d3.onUser((e) => evs.push(e));
    assert.equal(await d3.watch(true), true); assert.equal(got3.find((q) => q.op === "watch").on, true);
    out3.write('LGEV {"k":"d","b":0,"x":0.5,"y":0.25}\nLGEV {"k":"kd","vk":0,"p":1}\nLGEV 坏的\n');
    await new Promise((r) => setTimeout(r, 30));
    assert.deepEqual(evs, [{ k: "d", b: 0, x: 0.5, y: 0.25 }, { k: "kd", vk: 0, p: 1 }], "老师的手推过来了（坏的一行不管）");
    assert.deepEqual((await d3.cursor()).cursor, { x: 0.25, y: 0.5 });
    assert.equal(await d3.clipFiles(["C:\\a\\期末作业.docx"]), true); assert.deepEqual(got3.find((q) => q.op === "clipfiles").paths, ["C:\\a\\期末作业.docx"]);
    assert.equal(d3.intent({ op: "show", kind: "click", x: 0.5, y: 0.5 }), true); assert.equal(sent[0].kind, "click", "意图交给意图层");
    d3.busy("主动帮忙", { quiet: true }); d3.idle();
    assert.ok(!busy.includes("hide") && !busy.includes("show"), "主动帮忙：不把捞小智缩下去，也不弹回来");
    assert.ok(sent.some((e) => e.op === "clear" && e.all), "做完收起意图层");
    d3.busy("替老师做事"); d3.idle(); assert.ok(busy.includes("hide") && busy.includes("show"), "替老师做事：照旧缩下去、做完弹回来");
    d3.close();
    // 意图层页面：透明、点不到、只认 lgIntent；打包带上
    const html = fs.readFileSync(path.join(R, "app", "renderer", "intent.html"), "utf8");
    assert.ok(/Content-Security-Policy" content="default-src 'none'/.test(html) && /pointer-events: none/.test(html) && /window\.lgIntent = /.test(html) && /background: transparent/.test(html), "意图层页面");
    for (const op of ["show", "fire", "clear", "countdown", "countdown-end", "toast", "plan"]) assert.ok(html.includes(`ev.op === "${op}"`), "意图层认 " + op);
    assert.ok(/prefers-reduced-motion/.test(html), "关了动画的电脑上不闪");
    assert.ok(JSON.parse(read("package.json")).build.files.includes("app/**") && fs.existsSync(path.join(R, "app", "renderer", "intent.html")), "打包带上意图层页面");
    const pcw = read("app/pcwin.js");
    assert.ok(/setIgnoreMouseEvents\(true\)/.test(pcw) && /focusable: false/.test(pcw) && /if \(captureSafe\(\)\) \{ try \{ intentWin\.setContentProtection\(true\)/.test(pcw) && /winBuild\(\) >= 19041/.test(pcw), "意图层：鼠标穿过去、不抢焦点、新 Windows 上截屏看不见它（老 Windows 不设，免得截出一块黑）");
    assert.ok(read("app/show.js").includes('notify: (m) => emit({ type: "note", text: "捞小智：" + m })'), "主动帮忙做了什么，告诉界面");
    ok("手的 Windows 那层：钩子只报真人的输入、打的字不说是什么、另一个线程推出来；watch / cursor / clipfiles；意图层透明点不到、新 Windows 截屏看不见；主动帮忙不打扰老师的窗口");
  }
  // 手的稳定性：LgSafe（单独编译）、软件没响应的检查、按下的键一定松开、意图层默认不设「截屏看不见」、显卡出问题自动关、排查开关
  {
    const sf = P.SAFE, ps = P.PS(9, { safeCs: "C:\\c\\lgsafe.cs", safeDll: "C:\\c\\lgsafe.dll" }), eye = P.EYE, bad = [];
    // C# 静态检查：括号配对、PowerShell 调到的方法都有、用到的系统函数都声明了、没用 C# 6 以后的写法（Windows PowerShell 5.1 编不了）
    let st = [], line = 1;
    for (let i = 0; i < sf.length; i++) {
      const ch = sf[i];
      if (ch === "\n") { line++; continue; }
      if (ch === "/" && sf[i + 1] === "/") { while (i < sf.length && sf[i] !== "\n") i++; line++; continue; }
      if (ch === '"') { i++; while (i < sf.length && sf[i] !== '"') { if (sf[i] === "\\") i++; i++; } continue; }
      if ("({[".includes(ch)) st.push([ch, line]);
      else if (")}]".includes(ch)) { const o2 = st.pop(); if (!o2 || "({[".indexOf(o2[0]) !== ")}]".indexOf(ch)) bad.push(`LgSafe 第 ${line} 行 ${ch} 配不上`); }
    }
    if (st.length) bad.push("LgSafe 括号没闭合：" + st.map((x) => x[0] + "@" + x[1]).join(" "));
    for (const m of new Set([...ps.matchAll(/\[LgSafe\]::(\w+)\(/g)].map((x) => x[1]))) if (!new RegExp(`public static [\\w<>\\[\\]]+ ${m}\\(`).test(sf)) bad.push("PowerShell 调了 LgSafe 里没有的方法：" + m);
    const code = sf.replace(/\/\/[^\n]*/g, "");
    for (const f of ["SendInput", "GetSystemMetrics", "MapVirtualKey", "GetAsyncKeyState", "GetForegroundWindow", "SetForegroundWindow", "BringWindowToTop", "ShowWindow", "IsIconic", "IsWindow", "IsHungAppWindow", "GetWindowThreadProcessId", "AttachThreadInput", "GetCurrentThreadId", "SendMessageTimeout"])
      if (new RegExp(`\\b${f}\\(`).test(code) && !new RegExp(`static extern \\w+ ${f}\\(`).test(code)) bad.push("LgSafe 用了没声明的系统函数：" + f);
    for (const m of new Set([...code.matchAll(/\b([A-Z]\w+)\(/g)].map((x) => x[1]))) {
      if (["IntPtr", "Marshal", "Math", "Thread", "IN", "DllImport", "StructLayout", "FieldOffset"].includes(m)) continue;
      if (!new RegExp(`(static extern \\w+|static \\w+|public static \\w+) ${m}\\(`).test(code) && !/^(Sleep|Round|Max|Min|SizeOf|Abs|ToInt64)$/.test(m)) bad.push("LgSafe 调了没定义的函数：" + m);
    }
    if (/\$"|\?\.|nameof\(|=>\s*[^;]*;\s*$|\bvar\s+\w+\s*=\s*default\b/m.test(code.replace(/"[^"\n]*"/g, '""'))) bad.push("LgSafe 用了 C# 6 以后的写法");
    assert.deepEqual(bad, [], bad.join("\n"));
    assert.ok(/public static int Alive\(long id, int ms\)/.test(sf) && /IsHungAppWindow\(h\)/.test(sf) && /SendMessageTimeout\(h, 0, IntPtr\.Zero, IntPtr\.Zero, 2,/.test(sf), "没响应：先看系统标记，再发一个空消息限时等回音");
    assert.ok(/wScan = \(ushort\)\(MapVirtualKey\(\(uint\)vk, 0\) & 0xFF\)/.test(sf), "按键带扫描码");
    assert.ok(!/keybd_event|0x12/.test(sf) && /m\.u\.mi\.dwFlags = 0x1u;/.test(sf) && /AttachThreadInput\(me, ft, true\)/.test(sf), "切窗口不按 Alt：原地不动的鼠标输入 / 借前台窗口的输入队列");
    assert.ok(/GetAsyncKeyState\(k\) & 0x8000/.test(sf), "只松开真按着的修饰键");
    // PowerShell：单独加载（编不过不影响别的）、各个请求走 LgSafe、按下的键一定松开、截屏线程低一档
    assert.ok(ps.includes("$safeCs = 'C:\\c\\lgsafe.cs'") && /try \{\s*\$safeLoaded = \$false/.test(ps) && ps.includes("catch { $script:safeErr = 'safe: '"), "LgSafe 单独加载");
    assert.ok(ps.includes("'alive'   { if ($script:safeOk) { Reply $q.id $true ([string]([LgSafe]::Alive([long]$q.hwnd, [int]$q.ms))) } else { Reply $q.id $true '1' } }"), "alive 请求");
    assert.ok(/'focus'\s+\{ if \(\$script:safeOk\) \{ Reply \$q\.id \$true \(\[string\]\(\[LgSafe\]::Focus/.test(ps), "切窗口走 LgSafe");
    // 操控台：正在动的软件放进中间的舞台（只挪位置和大小，不抢焦点；最大化的先还原；太小的不放）
    assert.ok(/public static bool Place\(long id, int x, int y, int w, int h\)/.test(sf) && /if \(IsIconic\(p\) \|\| IsZoomed\(p\)\) \{ ShowWindow\(p, 9\);/.test(sf) && /SetWindowPos\(p, IntPtr\.Zero, x, y, w, h, 0x0004u \| 0x0010u\)/.test(sf) && /w < 320 \|\| h < 240/.test(sf), "LgSafe.Place");
    assert.ok(ps.includes("'place'   { if ($script:safeOk) { Reply $q.id $true ([string]([LgSafe]::Place([long]$q.hwnd, [int]$q.x, [int]$q.y, [int]$q.w, [int]$q.h))).ToLower() } else { Reply $q.id $true 'false' } }"), "place 请求（没有 LgSafe 就不挪）");
    assert.ok(ps.includes("'moveq' {") && ps.includes("if ($dn) { $held[$vk] = $true } else { $held.Remove($vk) }") && /\} finally \{[\s\S]{0,200}foreach \(\$k in @\(\$held\.Keys\)\)/.test(ps), "这一批按下去的键在 finally 里松开");
    assert.ok(ps.includes("Reply $q.id $true ([LgPc]::Stat().Replace('{\"failed\":', '{\"safeFailed\":' + $sf + ',\"posted\":' + $po + ',\"postMiss\":' + $pm + ',\"failed\":'))"), "LgSafe 发失败的也算进回报");
    assert.ok(ps.includes("if ($script:safeOk) { [void][LgSafe]::ReleaseHeld() } else { [LgPc]::Release() }"), "退出时只松开真按着的");
    assert.ok(ps.includes("[System.Threading.Thread]::CurrentThread.Priority = [System.Threading.ThreadPriority]::BelowNormal"), "截屏、读控件的线程低一档");
    assert.ok(/hookThread\.Priority = ThreadPriority\.Highest;/.test(eye), "钩子线程最高优先级");
    assert.ok(P.cachePaths(fs.mkdtempSync(path.join(require("os").tmpdir(), "pcs-"))).safeDll.endsWith(".dll"), "LgSafe 也编成 DLL 缓存");
    assert.ok(P.buildScript([{ cs: "a.cs", tmp: "a.tmp.dll" }]).includes("Add-Type -Path 'a.cs'"));
    // 回报、清洗
    assert.deepEqual(P.clean([{ t: "moveq", x: 2, y: 0.5 }]), [{ t: "moveq", x: 1, y: 0.5 }], "途中的移动也收，数值夹住");
    assert.equal(P.statOf({ failed: 1, safeFailed: 2, cx: 0.1, cy: 0.1 }, 3).failed, 3, "两边失败的都算");
    // 投递点击：down / up 带 via 才走 LgSafe.Post（坐标按落点窗口的客户区、线程临时按物理像素、松开投给按下的那个窗口、认双击的窗口第二下投双击）；投没投出去单独回报，不算「被系统拦下」
    assert.deepEqual(P.clean([{ t: "down", b: 0, x: 0.5, y: 0.5, via: "post" }, { t: "up", b: 0, x: 0.5, y: 0.5, via: "evil" }]), [{ t: "down", b: 0, x: 0.5, y: 0.5, via: "post" }, { t: "up", b: 0, x: 0.5, y: 0.5 }], "只认 via: post");
    assert.ok(/public static int Post\(int b, bool down\)/.test(sf) && /SetThreadDpiAwarenessContext\(new IntPtr\(-4\)\)/.test(sf) && /ClientToScreen\(h, ref o\)/.test(sf) && /ClientToScreen\(h, ref e\)/.test(sf) && /PostMessage\(postH, dn \+ 1, IntPtr\.Zero, postL\)/.test(sf) && /msg = dn \+ 2/.test(sf) && /pid == GetCurrentProcessId\(\)/.test(sf), "LgSafe.Post");
    assert.ok(ps.includes("if ($e.via -eq 'post' -and $script:safeOk) { if ([LgSafe]::Post([int]$e.b, $true) -eq 1) { $po++ } else { $pm++ } } else { [LgPc]::Btn([int]$e.b, $true) }") && ps.includes("',\"posted\":' + $po + ',\"postMiss\":' + $pm"), "input 里 via=post 的按下 / 松开走投递");
    { const r = P.statOf({ failed: 0, safeFailed: 0, posted: 1, postMiss: 1 }, 2); assert.ok(r.failed === 0 && r.posted === 1 && r.postMiss === 1, "投递的回报单独带回来、不算失败：" + JSON.stringify(r)); }
    // 一问一答：alive、开关、意图层的默认和显卡保护
    const got = [], times = [];
    let caps = '{"eye":true,"ocr":true,"safe":true,"lang":"zh-Hans-CN","max":10000,"err":""}';
    const fake = () => {
      const p = new EventEmitter(); p.stdin = new PassThrough(); p.stdout = new PassThrough(); p.stderr = new PassThrough(); p.kill = () => {};
      let b = "";
      p.stdin.on("data", (d) => { b += d; let i; while ((i = b.indexOf("\n")) >= 0) { const q = JSON.parse(b.slice(0, i)); b = b.slice(i + 1); got.push(q); times.push({ op: q.op, t: Date.now() });
        const data = q.op === "caps" ? caps : q.op === "alive" ? "0" : "true";
        p.stdout.write(`LGPC {"id":${q.id},"ok":true,"data":${data}}\n`); } });
      setTimeout(() => p.stdout.write("LGPC_READY\n"), 5);
      return p;
    };
    const sent = [];
    const d = P.create({ platform: "win32", spawn: fake, cacheDir: fs.mkdtempSync(path.join(require("os").tmpdir(), "pcs-")), bar: () => {}, hideSelf: () => {}, showSelf: () => {}, intentLayer: { send: (e) => sent.push(e) } });
    assert.equal(await d.alive(0, 200), 0, "没响应");
    assert.ok(got.find((q) => q.op === "alive").ms === 200);
    let hc = await d.handCaps();
    assert.ok(hc.overlay === true && hc.captureSafe === false, "意图层默认不设「截屏看不见」：" + JSON.stringify(hc));
    assert.equal(d.setOverlay(false), false); hc = await d.handCaps(); assert.equal(hc.overlay, false, "排查：关掉意图层");
    assert.ok(sent.some((e) => e.op === "clear" && e.all), "关掉时收起");
    d.setOverlay(true); assert.equal((await d.handCaps()).overlay, true);
    d.setHooks(false); await new Promise((r) => setTimeout(r, 20)); assert.ok((await d.handCaps()).hooks === false && got.some((q) => q.op === "watch" && q.on === false), "排查：关掉钩子（马上卸掉）");
    d.close();
    // 老驱动（没编出 LgSafe）：alive 当它好好的，不去问
    caps = '{"eye":true,"ocr":true,"lang":"zh-Hans-CN","max":10000,"err":""}'; got.length = 0;
    const d0 = P.create({ platform: "win32", spawn: fake, cacheDir: fs.mkdtempSync(path.join(require("os").tmpdir(), "pcs-")), bar: () => {}, hideSelf: () => {}, showSelf: () => {} });
    assert.equal(await d0.alive(), 1); assert.ok(!got.some((q) => q.op === "alive"), "没有 LgSafe 不问");
    d0.close();
    // 显卡：没有显卡合成就不开意图层；GPU 进程崩了马上关
    let gone = null;
    const E1 = { app: { getGPUFeatureStatus: () => ({ gpu_compositing: "disabled_software" }), on: () => {} } };
    const d1 = P.create({ platform: "win32", spawn: fake, cacheDir: fs.mkdtempSync(path.join(require("os").tmpdir(), "pcs-")), bar: () => {}, intentLayer: { send: () => {} }, electron: E1 });
    assert.equal((await d1.handCaps()).overlay, false, "没有显卡合成：透明窗口可能画成一块黑，不开");
    d1.close();
    const E2 = { app: { getGPUFeatureStatus: () => ({ gpu_compositing: "enabled" }), on: (n, fn) => { if (n === "child-process-gone") gone = fn; } } };
    const d2 = P.create({ platform: "win32", spawn: fake, cacheDir: fs.mkdtempSync(path.join(require("os").tmpdir(), "pcs-")), bar: () => {}, intentLayer: { send: () => {} }, electron: E2 });
    assert.equal(d2.intent({ op: "show", kind: "click", x: 0.5, y: 0.5 }), true);
    assert.equal((await d2.handCaps()).overlay, true);
    gone({}, { type: "Utility" }); assert.equal((await d2.handCaps()).overlay, true, "别的子进程不管");
    gone({}, { type: "GPU", reason: "crashed" });
    assert.ok((await d2.handCaps()).overlay === false && d2.intent({ op: "show" }) === false && /显卡进程/.test(d2.health().overlay), "GPU 进程崩了：意图层马上关、这次不再开");
    d2.close();
    // 显式要「截屏看不见」：只在打开的时候设
    assert.ok(/const captureSafe = \(\) => o\.captureSafe === true/.test(read("app/pcwin.js")), "要显式打开才设截屏看不见");
    ok("手的稳定性（Windows 那层）：LgSafe 单独编译（静态检查过：括号、方法、声明、没有新写法）；没响应的检查；按键带扫描码；切窗口不按 Alt；一批里按下的键在 finally 里松开；钩子线程最高、截屏线程和视网膜线程低一档；意图层默认不设截屏看不见、没有显卡合成不开、GPU 崩了马上关；排查开关");
  }
  // ================= 摸一摸（LgProbe）和听（LgEar）：单独编译、静态检查；声音解码；Windows 上真编一遍 =================
  {
    const ps = P.PS(9, { probeCs: "C:\\c\\p.cs", probeDll: "C:\\c\\p.dll", earCs: "C:\\c\\e.cs", earDll: "C:\\c\\e.dll" }), bad = [];
    for (const [name, src] of [["LgProbe", P.PROBE], ["LgEar", P.EARCS]]) {
      let st = [], line = 1;
      for (let i = 0; i < src.length; i++) {
        const ch = src[i];
        if (ch === "\n") { line++; continue; }
        if (ch === "/" && src[i + 1] === "/") { while (i < src.length && src[i] !== "\n") i++; line++; continue; }
        if (ch === '"') { i++; while (i < src.length && src[i] !== '"') { if (src[i] === "\\") i++; i++; } continue; }
        if (ch === "'") { i++; while (i < src.length && src[i] !== "'") { if (src[i] === "\\") i++; i++; } continue; }
        if ("({[".includes(ch)) st.push([ch, line]);
        else if (")}]".includes(ch)) { const o2 = st.pop(); if (!o2 || "({[".indexOf(o2[0]) !== ")}]".indexOf(ch)) bad.push(`${name} 第 ${line} 行 ${ch} 配不上`); }
      }
      if (st.length) bad.push(name + " 括号没闭合：" + st.map((x) => x[0] + "@" + x[1]).join(" "));
      for (const m of new Set([...ps.matchAll(new RegExp(`\\[${name}\\]::(\\w+)\\(`, "g"))].map((x) => x[1]))) if (!new RegExp(`public static [\\w<>\\[\\]]+ ${m}\\(`).test(src)) bad.push(`PowerShell 调了 ${name} 里没有的方法：` + m);
      const code = src.replace(/\/\/[^\n]*/g, "");
      if (/\$"|\?\.|\bout var\b|\bnameof\(|=>\s*[^;{]*;\s*$/m.test(code)) bad.push(name + " 用了 C# 6 以后的写法（Windows PowerShell 5.1 编不了）");
      for (const f of [...code.matchAll(/\b([A-Z]\w+)\(/g)].map((x) => x[1]).filter((f) => /^(GetCursorInfo|LoadCursor|GetGUIThreadInfo|GetForegroundWindow|GetWindowThreadProcessId|ClientToScreen|GetSystemMetrics|WindowFromPoint|GetAncestor|GetWindowLong|GetWindowText|GetClassName)$/.test(f))) if (!new RegExp(`static extern [\\w]+ ${f}\\(`).test(code)) bad.push(`${name} 用了没声明的系统函数 ${f}`);
    }
    // COM 接口：方法的顺序就是虚表顺序，少一个、多一个都会调错（关键的几个对一下）
    const ac = /interface IAudioClient \{([\s\S]*?)\n  \}/.exec(P.EARCS)[1].match(/void (\w+)\(/g).map((x) => x.slice(5, -1));
    if (ac.join(",") !== "Initialize,GetBufferSize,GetStreamLatency,GetCurrentPadding,IsFormatSupported,GetMixFormat,GetDevicePeriod,Start,Stop,Reset,SetEventHandle,GetService") bad.push("IAudioClient 顺序不对：" + ac);
    const sc = /interface IAudioSessionControl2 \{([\s\S]*?)\n  \}/.exec(P.EARCS)[1].match(/(void|int) (\w+)\(/g).map((x) => x.split(" ")[1].slice(0, -1));
    if (sc.indexOf("GetProcessId") !== 11 || sc.indexOf("IsSystemSoundsSession") !== 12) bad.push("IAudioSessionControl2 顺序不对：" + sc);
    const ev = /interface IAudioEndpointVolume \{([\s\S]*?)\n  \}/.exec(P.EARCS)[1].match(/void (\w+)\(/g).map((x) => x.slice(5, -1));
    if (ev.indexOf("GetMasterVolumeLevelScalar") !== 6 || ev.indexOf("GetMute") !== 12) bad.push("IAudioEndpointVolume 顺序不对：" + ev);
    assert.deepEqual(bad, [], bad.join("\n"));
    assert.ok(/'probe'   \{ if \(\$script:LgProbeOk\)/.test(ps) && /'audio'   \{ if \(\$script:LgEarOk\)/.test(ps) && /"probe":' \+ \$pb \+ ',"ear":' \+ \$er/.test(ps), "命令和本事都接上了");
    // 打字区（记事本的正文）：命令接上了；只要能键盘聚焦、够大、有能打字的证据的 Document / Pane / Edit（自己画界面的软件整个底不算）
    { const ed = P.PROBE.slice(P.PROBE.indexOf("public static string Editors("));
      assert.ok(/'editors' \{ if \(\$script:LgProbeOk\) \{ Reply \$q\.id \$true \(\[LgProbe\]::Editors\(\[long\]\$q\.hwnd, \[int\]\$q\.ms\)\)/.test(ps), "editors 命令接上了");
      assert.ok(/IsKeyboardFocusableProperty, true/.test(ed) && /ControlType\.Document/.test(ed) && /ControlType\.Pane/.test(ed) && /if \(!writable && !editCls\) continue;/.test(ed) && /th\.Join\(/.test(ed), "能键盘聚焦的 Document / Pane / Edit、要有能打字的证据、有时限"); }
    assert.ok(!/麦克风|eCapture|GetDefaultAudioEndpoint\(1,/.test(P.EARCS.replace(/\/\/[^\n]*/g, "")) && /GetDefaultAudioEndpoint\(0, 1/.test(P.EARCS) && /0x00020000/.test(P.EARCS), "只录系统输出（回环），不开麦克风");
    // 声音解码：16 位 → 浮点；中间没数据的那段按时间补上安静；音量表跟着往后挪
    const st = { last: 0 }, pcm = Buffer.alloc(3200 * 2); pcm.writeInt16LE(16384, 0);
    const r1 = P.decodeAudioWith({ rate: 16000, pcm: pcm.toString("base64"), sess: { WeChat: Buffer.from([0, 255, 128]).toString("base64") }, vol: 0.5, mute: 0 }, st, 10000);
    assert.ok(r1.pcm.length === 3200 && Math.abs(r1.pcm[0] - 0.5) < 1e-3 && r1.t1 === 10000 && r1.t0 === 9800 && r1.vol.level === 0.5 && r1.vol.mute === false && Math.abs(r1.sess.WeChat[1] - 1) < 1e-6, "第一段");
    const r2 = P.decodeAudioWith({ rate: 16000, pcm: pcm.toString("base64"), sess: { WeChat: Buffer.from([255]).toString("base64") }, vol: -1, mute: -1 }, st, 11000);
    assert.ok(r2.pcm.length === 16000 && r2.pcm[12800] > 0.49 && r2.pcm[0] === 0 && r2.t0 === 10000 && r2.vol.level === null && r2.vol.mute === null && r2.sess.WeChat[40] === 1 && r2.sess.WeChat[0] === 0, "隔了一秒才来 0.2 秒：前面补 0.8 秒安静");
    // Windows 上真的编一遍（CI 在 Windows 上跑）：五个小工具都要编得过；摸一摸、听真的调一下（CI 机器可能没有声卡：打不开要好好说，不能崩）
    if (process.platform === "win32") {
      const { execFileSync } = require("child_process"), os = require("os"), dir = fs.mkdtempSync(path.join(os.tmpdir(), "lgcs-"));
      const refs = "$refs=@([System.Windows.Automation.AutomationElement].Assembly.Location,[System.Windows.Automation.ControlType].Assembly.Location,[System.Windows.Rect].Assembly.Location)";
      const lines = ["$ErrorActionPreference='Stop'", "Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase, System.Drawing", refs];
      for (const [name, src, how] of [["LgPc", P.CS, "-ReferencedAssemblies $refs"], ["LgEye", P.EYE, "-ReferencedAssemblies ($refs + @([System.Drawing.Bitmap].Assembly.Location))"], ["LgSafe", P.SAFE, ""], ["LgProbe", P.PROBE, "-ReferencedAssemblies $refs"], ["LgEar", P.EARCS, ""]]) {
        const f = path.join(dir, name + ".cs"); fs.writeFileSync(f, "\ufeff" + src, "utf8");
        lines.push(`try { Add-Type -Path '${f}' ${how} -IgnoreWarnings; 'BUILT ${name}' } catch { 'FAIL ${name} ' + $_.Exception.Message }`);
      }
      lines.push("try { 'PROBE ' + [LgProbe]::At(0.5, 0.5, $true) } catch { 'PROBEERR ' + $_.Exception.Message }");
      lines.push("try { 'EDITORS ' + [LgProbe]::Editors(0, 800) } catch { 'EDITORSERR ' + $_.Exception.Message }");
      lines.push("try { 'EARSTART ' + [LgEar]::Start(); Start-Sleep -Milliseconds 400; 'EARREAD ' + [LgEar]::Read(); 'EARSTOP ' + [LgEar]::Stop() } catch { 'EARERR ' + $_.Exception.Message }");
      // 视网膜真的开一次：桌面复制拿得到就用（COM 调用位置错了会在这里崩），拿不到要退回普通截屏或者好好说为什么
      lines.push("try { $rf = Join-Path $env:TEMP ('lgretina-ci-' + $PID + '.raw'); $r = [LgRetina]::Start($rf, 32, 2); 'RETINA ' + $r.Substring(0, [Math]::Min(60, $r.Length)); Start-Sleep -Milliseconds 400; 'SNAP ' + [LgRetina]::Snap($true); 'SRC ' + [LgRetina]::Source(); [void][LgRetina]::Stop() } catch { 'RETINAERR ' + $_.Exception.Message }");
      lines.push("'RETINA-END'");
      const ps1 = path.join(dir, "build.ps1"); fs.writeFileSync(ps1, "\ufeff" + lines.join("\r\n"), "utf8");
      const out = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", ps1], { encoding: "utf8", timeout: 240000 });
      for (const n of ["LgPc", "LgEye", "LgSafe", "LgProbe", "LgEar"]) assert.ok(out.includes("BUILT " + n), n + " 在 Windows 上编不过：\n" + out);
      const pr = /PROBE (\{.*\})/.exec(out); assert.ok(pr && JSON.parse(pr[1]).shape, "摸一摸真的调了：" + out);
      const ed = /EDITORS (\{.*\})/.exec(out); assert.ok(ed && Array.isArray(JSON.parse(ed[1]).items), "打字区真的问了（前面没有窗口也要好好回答）：" + out);
      assert.ok(out.includes("RETINA-END"), "视网膜开关一次没把小程序弄崩：\n" + out);
      const sn = /SNAP (\{.*\})/.exec(out), src = /SRC (\w+)/.exec(out), rer = /RETINAERR (.*)/.exec(out);
      if (sn) { const j = JSON.parse(sn[1]); assert.ok(j.w > 0 && j.bands.length && j.bands[j.bands.length - 1][1] === j.h && /^(dup|gdi)$/.test(src && src[1]), "视网膜真的拿到画面了：" + sn[1].slice(0, 200)); }
      else assert.ok(rer && rer[1].trim(), "开不了要说为什么：" + out);
      const es = /EARSTART (\{.*\})/.exec(out), er = /EARREAD (\{.*\})/.exec(out); assert.ok(es && er && typeof JSON.parse(es[1]).ok === "boolean" && JSON.parse(er[1]).rate === 16000, "听真的调了（打不开也要好好回答）：" + out);
      ok("Windows 上真的编了一遍：LgPc、LgEye（含视网膜）、LgSafe、LgProbe、LgEar 都编得过；视网膜真的开了一次（" + (sn ? (src ? src[1] : "?") : "开不了：" + String(rer && rer[1]).slice(0, 40)) + "）；摸一摸、听都真的调了：" + JSON.parse(es[1]).ok + (JSON.parse(es[1]).err ? "（" + JSON.parse(es[1]).err.slice(0, 40) + "）" : ""));
    }
    ok("摸一摸（鼠标形状、系统光标、这个点能不能滚 / 打字）和听（只录系统输出的回环、每个软件的音量表、总音量和静音）：各自单独编译，静态检查过、COM 接口顺序对过；声音解码、没数据的那段补安静");
  }
  {
    // 手单独一个小程序：动鼠标键盘、问前台窗口 / 光标走第二个进程，认字、截屏、窗口列表照旧走第一个——认字再慢，鼠标也不用排队
    const procs = [], seen = [];
    const fake2 = () => {
      const k = procs.length, q = new EventEmitter(); q.stdin = new PassThrough(); q.stdout = new PassThrough(); q.stderr = new PassThrough(); q.kill = () => { q.emit("exit", 0); };
      procs.push(q); let b = "";
      q.stdin.on("data", (d) => { b += d; let i; while ((i = b.indexOf("\n")) >= 0) { const m = JSON.parse(b.slice(0, i)); b = b.slice(i + 1); seen.push([k, m.op]);
        const data = m.op === "windows" ? "[]" : m.op === "winrect" ? '{"x":1,"y":2,"w":3,"h":4,"id":77}' : m.op === "cursor" ? '{"cursor":{"x":0.5,"y":0.5}}' : m.op === "input" ? '{"failed":0,"moveMiss":0}' : m.op === "ocr" ? '{"lines":[]}' : "true";
        // 认字慢：第一个进程 300 毫秒才回；手的进程马上回
        setTimeout(() => q.stdout.write(`LGPC {"id":${m.id},"ok":true,"data":${data}}\n`), m.op === "ocr" ? 300 : 0); } });
      setTimeout(() => q.stdout.write("LGPC_READY\n"), 5);
      return q;
    };
    const d2 = P.create({ platform: "win32", spawn: fake2, bar: () => {}, hideSelf: () => {}, showSelf: () => {} });
    await d2.windows();
    const readyH = async () => { for (let k = 0; k < 100 && !d2.health().hand.ready; k++) await new Promise((res) => setTimeout(res, 10)); return d2.health().hand.ready; };
    // 手的小程序还没开好：这一下不等它，照旧走第一个，顺手把它开起来
    await d2.cursor();
    assert.ok(seen[seen.length - 1][0] === 0 && procs.length === 2, "手的小程序还在开：这一下走第一个、不等：" + JSON.stringify(seen));
    assert.ok(await readyH(), "手的小程序开好了");
    seen.length = 0; await d2.windows();
    const slow = d2.ocr({ x: 0, y: 0, w: 10, h: 10 });   // 第一个进程在认字（300 毫秒）
    const t0 = Date.now();
    await d2.input([{ t: "move", x: 0.5, y: 0.5 }]); await d2.winRect(0); await d2.cursor();
    const handMs = Date.now() - t0;
    await slow;
    assert.ok(handMs < 200, "认字的时候动鼠标不用排队：" + handMs + " 毫秒");
    const by = (op) => [...new Set(seen.filter(([, o]) => o === op).map(([k]) => k))];
    assert.deepEqual([by("windows"), by("ocr"), by("input"), by("winrect"), by("cursor")], [[0], [0], [1], [1], [1]], "认字 / 窗口列表走第一个，手走第二个：" + JSON.stringify(seen));
    assert.ok(d2.health().hand.on && d2.health().hand.reqs === 3);
    // 手的小程序没了：这一下照旧走第一个，同时再开一个；开好了就又走它
    procs[1].emit("exit", 1);
    await d2.input([{ t: "move", x: 0.4, y: 0.4 }]);
    assert.ok(procs.length === 3 && seen[seen.length - 1][0] === 0, "手的小程序退出了：这一下走第一个、再开一个：" + JSON.stringify(seen.slice(-2)));
    assert.ok(await readyH()); await d2.input([{ t: "move", x: 0.3, y: 0.3 }]);
    assert.ok(seen[seen.length - 1][0] === 2, "新开的手接着用：" + JSON.stringify(seen.slice(-2)));
    // 开始操作电脑（busy）就先把手的小程序开起来
    const d4 = P.create({ platform: "win32", spawn: fake2, bar: () => {}, hideSelf: () => {}, showSelf: () => {} });
    const n4 = procs.length; d4.busy("操作中");
    assert.ok(procs.length === n4 + 1, "busy 时先开手的小程序");
    d4.close();
    // 关掉 handWorker：全走一个（以前的样子）
    const seen0 = seen.length, d3 = P.create({ platform: "win32", spawn: fake2, handWorker: false, bar: () => {}, hideSelf: () => {}, showSelf: () => {} });
    await d3.input([{ t: "move", x: 0.4, y: 0.4 }]); await d3.windows();
    assert.ok(new Set(seen.slice(seen0).map(([k]) => k)).size === 1, "handWorker: false 只开一个");
    const hsrc = P.PS(1, {}, { hand: true }), msrc = P.PS(1, {});
    assert.ok(/ThreadPriority\]::Normal/.test(hsrc) && /ThreadPriority\]::BelowNormal/.test(msrc) && !hsrc.includes("PS_EYE") && msrc.includes("$script:eyeOk = $true") && !hsrc.includes("$script:eyeOk = $true"), "手的脚本：不带视网膜 / 认字 / 听，线程优先级正常");
    d2.close(); d3.close();
    ok("手单独一个小程序（动鼠标键盘、前台窗口、光标、摸一摸）：认字再慢鼠标也不排队；开始操作就先开起来，还在开 / 它没了的时候这一下照旧走一个、不等；handWorker: false 退回只有一个");
  }
  {
    // 意图层画的东西（轨迹、红圈、说明条）：截屏看得见意图层的时候，画之前就报「这些地方不看」，收起以后再留 0.4 秒；截屏看不见它的时候不报
    const mkD = (cs) => P.create({ platform: "win32", spawn: () => { const q = new EventEmitter(); q.stdin = new PassThrough(); q.stdout = new PassThrough(); q.stderr = new PassThrough(); q.kill = () => {}; setTimeout(() => q.stdout.write("LGPC_READY\n"), 5); return q; }, handWorker: false, bar: () => {}, hideSelf: () => {}, showSelf: () => {}, intentLayer: { send: () => {} }, captureSafe: cs });
    const covers = (rs, x, y) => rs.some((r) => x >= r.x && y >= r.y && x <= r.x + r.w && y <= r.y + r.h);
    const d = mkD(false);
    assert.deepEqual(d.mask(), [], "什么都没画：没有不看的地方");
    d.intent({ op: "show", kind: "click", x: 0.7, y: 0.6, box: { x: 0.68, y: 0.58, w: 0.04, h: 0.04 }, from: { x: 0.1, y: 0.1 }, text: "点「播放」" });
    let m = d.mask();
    assert.ok(covers(m, 0.7, 0.6) && covers(m, 0.4, 0.35) && covers(m, 0.12, 0.12) && !covers(m, 0.1, 0.9), "画之前就不看：目标、标签、整条轨迹（别处照看）：" + JSON.stringify(m.slice(0, 3)));
    d.intent({ op: "clear" });
    m = d.mask(); assert.ok(covers(m, 0.7, 0.6), "收起以后还留一会儿（淡出的动画）");
    await new Promise((r) => setTimeout(r, 450));
    assert.ok(!covers(d.mask(), 0.7, 0.6), "过了 0.4 秒就照常看了");
    d.intent({ op: "toast", text: "好了" });
    assert.ok(covers(d.mask(), 0.5, 0.5), "提示、倒数这些：页面报回来之前整屏先不看");
    const s = mkD(true);
    s.intent({ op: "show", kind: "click", x: 0.7, y: 0.6, from: { x: 0.1, y: 0.1 } });
    assert.deepEqual(s.mask(), [], "截屏看不见意图层（Windows 10 2004 以后打开了）：不用报");
    d.close(); s.close();
    ok("意图层画的东西：画之前就报给世界引擎「这些地方不看」（目标、标签、整条轨迹），收起后再留 0.4 秒；截屏看不见它的时候不报");
  }
  // 看屏幕走录屏流：有录屏就从流里拿一帧（要多大给多大），不再截整屏
  {
    const asks = [];
    const P = require("../app/pcwin").create({ tap: { frame: async (q) => { asks.push(q.maxW); return { w: q.maxW || 1920, h: Math.round(((q.maxW || 1920) * 9) / 16), data: Buffer.alloc(4) }; } }, log: () => {} });
    const f = await P.grab({ maxW: 480 });
    assert.ok(f.w === 480 && f.h === 270 && asks[0] === 480, "从录屏流里拿 480 宽的一帧");
    console.log("✓ 看屏幕走录屏流：要多大的画面就从流里取多大，不再截整屏");
  }
  // 画面正好在动（放视频）：和真截图差得多，但录屏流的帧数在走 → 不是卡住，接着用
  {
    let n = 0; const im = (v, frames) => ({ w: 64, h: 36, frames, data: Buffer.alloc(64 * 36 * 4, v) });
    const P = require("../app/pcwin").create({ tap: { frame: async () => im(20 + n * 30, ++n), stop: () => { throw new Error("不该关"); } }, shotReal: async () => im(200), log: () => {} });
    await P.grab({ maxW: 480 }); await P.grab({ maxW: 480, fresh: true }); const k = n; await P.grab({ maxW: 480 });
    assert.equal(n, k + 1, "还在用录屏流"); console.log("✓ 在放视频时不误判录屏流卡住");
  }
  // 录屏流卡在旧画面上：直驱要一张「老老实实截的」，和流里的差很多 → 这次开着的捞小智不再用录屏流
  {
    let taps = 0, stopped = 0;
    const im = (v) => ({ w: 64, h: 36, data: Buffer.alloc(64 * 36 * 4, v) });
    const P = require("../app/pcwin").create({ tap: { frame: async () => { taps++; return im(20); }, stop: () => { stopped++; } }, shotReal: async () => im(200), log: () => {} });
    await P.grab({ maxW: 480 }); assert.equal(taps, 1);
    const f = await P.grab({ maxW: 480, fresh: true });
    assert.ok(f.data[0] === 200 && taps === 1, "fresh：不走录屏流，老老实实截");
    await P.grab({ maxW: 480 });
    assert.ok(taps === 1 && stopped === 1, "流和真的差很多：录屏流卡住了，关掉、以后都截屏");
    console.log("✓ 录屏流卡在旧画面上：发现了就不再用它");
  }
  console.log("操作电脑（Windows 那层）：全部通过");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
