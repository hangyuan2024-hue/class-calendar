// 捞小智「操作电脑」在 Windows 上真正动手的那一层（core/pc.js 的 driver）：
//   · 开一个 PowerShell 小程序（父进程没了它自己退出），一行一个请求、一行一个回答：
//       windows 列出开着的窗口；focus 切到前面；ui 读最前面窗口里能点的东西（Windows 自带的 UI Automation：按钮、输入框、链接、列表项…和它们的位置）；
//       input 动鼠标、按键、打字（SendInput，中文按 Unicode 字符送）；apps 开始菜单里的程序（Get-StartApps，商店应用也有）
//   · 截屏用 Electron 的 desktopCapturer（只截主屏幕；坐标都是 0～1 的比例，对应主屏幕，和截图对得上）
//   · 打开：网址 → 系统浏览器；文件 / 文件夹 → 系统默认程序；程序名 → 开始菜单里找最像的那个
//   · 动手的时候：捞小智自己的窗口缩下去（不挡住要点的东西），屏幕上方一条「捞小智正在操作电脑 · 停下」；停了 / 一会儿没动作就恢复
"use strict";
const { spawn } = require("child_process");
// 只认这几种操作，数值夹在范围里（和远程协助 app/inject.js 的一样；捞小智电脑版不带远程协助，所以这里自己留一份）
function clean(evs) {
  const out = [], num = (v, a, b) => Math.max(a, Math.min(b, Number(v) || 0));
  for (const e of Array.isArray(evs) ? evs : []) {
    if (!e || typeof e !== "object") continue;
    if (e.t === "move") out.push({ t: "move", x: num(e.x, 0, 1), y: num(e.y, 0, 1) });
    else if (e.t === "down" || e.t === "up") out.push({ t: e.t, b: [0, 1, 2].includes(+e.b) ? +e.b : 0, x: num(e.x, 0, 1), y: num(e.y, 0, 1) });
    else if (e.t === "wheel") out.push({ t: "wheel", d: Math.round(num(e.d, -3600, 3600)) });
    else if (e.t === "key") { const vk = Math.round(num(e.vk, 1, 254)); if (vk) out.push({ t: "key", vk, down: !!e.down }); }
    else if (e.t === "text" && typeof e.s === "string" && e.s) out.push({ t: "text", s: e.s.slice(0, 2000) });
    else if (e.t === "sleep") out.push({ t: "sleep", ms: Math.round(num(e.ms, 0, 600)) });
  }
  return out;
}

const CS = `
using System; using System.Collections.Generic; using System.Text; using System.Diagnostics; using System.Runtime.InteropServices;
using System.Windows.Automation;
public static class LgPc {
  [StructLayout(LayoutKind.Sequential)] public struct KI { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] public struct MI { public int dx; public int dy; public int mouseData; public uint dwFlags; public uint time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] public struct U { [FieldOffset(0)] public MI mi; [FieldOffset(0)] public KI ki; }
  [StructLayout(LayoutKind.Sequential)] public struct IN { public uint type; public U u; }
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, IN[] i, int size);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int v, int size);
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);

  [DllImport("user32.dll")] static extern bool GetCursorPos(out PT p);
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr proc, uint access, out IntPtr token);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool GetTokenInformation(IntPtr token, int cls, out int info, int len, out int ret);

  static uint self = 0;
  static int selfElev = -1;
  public static void Init(int selfPid) { SetProcessDPIAware(); self = (uint)selfPid; selfElev = Elev((uint)Process.GetCurrentProcess().Id); }

  // ---------- 动作有没有真的生效：系统拦下（锁屏、管理员确认框、目标软件是管理员身份）时 SendInput 返回 0；光标没到位也记下 ----------
  static int failed = 0, lastErr = 0, moveMiss = 0;
  public static void ResetStat() { failed = 0; lastErr = 0; moveMiss = 0; }
  // 1 管理员身份 / 0 普通 / -1 不知道（打不开那个进程一般就是权限比我们高）
  static int Elev(uint pid) {
    IntPtr p = OpenProcess(0x1000, false, pid);
    if (p == IntPtr.Zero) return -1;
    try {
      IntPtr t;
      if (!OpenProcessToken(p, 0x8, out t)) return -1;
      try { int v, r; return GetTokenInformation(t, 20, out v, 4, out r) ? (v != 0 ? 1 : 0) : -1; } finally { CloseHandle(t); }
    } finally { CloseHandle(p); }
  }
  static int FgElev() { IntPtr h = GetForegroundWindow(); if (h == IntPtr.Zero) return -1; uint pid; GetWindowThreadProcessId(h, out pid); return Elev(pid); }
  public static string Stat() {
    PT c; bool g = GetCursorPos(out c);
    return "{\\"failed\\":" + failed + ",\\"err\\":" + lastErr + ",\\"moveMiss\\":" + moveMiss +
      ",\\"cx\\":" + (g ? N((double)c.X / Math.Max(1, SW - 1)) : "null") + ",\\"cy\\":" + (g ? N((double)c.Y / Math.Max(1, SH - 1)) : "null") +
      ",\\"fgElev\\":" + FgElev() + ",\\"selfElev\\":" + selfElev + "}";
  }
  static int SW { get { return Math.Max(1, GetSystemMetrics(0)); } }
  static int SH { get { return Math.Max(1, GetSystemMetrics(1)); } }

  static string J(string s) {
    if (s == null) return "\\"\\"";
    var b = new StringBuilder("\\"");
    foreach (char c in s) {
      if (c == '"') b.Append("\\\\\\""); else if (c == '\\\\') b.Append("\\\\\\\\");
      else if (c < 32) b.Append("\\\\u" + ((int)c).ToString("x4"));
      else b.Append(c);
    }
    return b.Append('"').ToString();
  }
  static string N(double d) { return d.ToString("0.#####", System.Globalization.CultureInfo.InvariantCulture); }

  // ---------- 鼠标键盘 ----------
  static void Send(IN x) { uint r = SendInput(1, new IN[] { x }, Marshal.SizeOf(typeof(IN))); if (r == 0) { failed++; lastErr = Marshal.GetLastWin32Error(); } }
  // 移动：走真正的输入流（SendInput 绝对坐标，和按键、点击同一条路，软件收到的是正常的鼠标移动），
  // 移完核对光标位置；没到就用 SetCursorPos 再放一次，还不到就记下（屏幕锁着、系统确认框、光标被别的软件限制住）
  public static void Move(double x, double y) {
    int tx = (int)Math.Round(Math.Max(0, Math.Min(1, x)) * (SW - 1)), ty = (int)Math.Round(Math.Max(0, Math.Min(1, y)) * (SH - 1));
    int vx = GetSystemMetrics(76), vy = GetSystemMetrics(77), vw = Math.Max(2, GetSystemMetrics(78)), vh = Math.Max(2, GetSystemMetrics(79));
    IN m = new IN(); m.type = 0;
    m.u.mi.dx = (int)Math.Round((tx - vx) * 65535.0 / (vw - 1)); m.u.mi.dy = (int)Math.Round((ty - vy) * 65535.0 / (vh - 1));
    m.u.mi.dwFlags = 0x1u | 0x4000u | 0x8000u;   // MOVE | VIRTUALDESK | ABSOLUTE
    Send(m);
    PT c;
    if (!GetCursorPos(out c) || Math.Abs(c.X - tx) > 2 || Math.Abs(c.Y - ty) > 2) {
      SetCursorPos(tx, ty);
      if (!GetCursorPos(out c) || Math.Abs(c.X - tx) > 2 || Math.Abs(c.Y - ty) > 2) moveMiss++;
    }
  }
  public static void Btn(int b, bool down) { uint f = b == 2 ? (down ? 0x8u : 0x10u) : b == 1 ? (down ? 0x20u : 0x40u) : (down ? 0x2u : 0x4u); IN x = new IN(); x.type = 0; x.u.mi.dwFlags = f; Send(x); }
  public static void Wheel(int d) { IN x = new IN(); x.type = 0; x.u.mi.dwFlags = 0x800; x.u.mi.mouseData = d; Send(x); }
  public static void Key(int vk, bool down) {
    bool ext = (vk >= 33 && vk <= 40) || vk == 45 || vk == 46 || vk == 91 || vk == 92 || vk == 93 || vk == 111 || vk == 144 || (vk >= 166 && vk <= 183);
    IN x = new IN(); x.type = 1; x.u.ki.wVk = (ushort)vk; x.u.ki.dwFlags = (down ? 0u : 2u) | (ext ? 1u : 0u); Send(x);
  }
  public static void Text(string s) {
    foreach (char ch in s) {
      if (ch == '\\n') { Key(13, true); Key(13, false); continue; }
      if (ch == '\\r') continue;
      IN a = new IN(); a.type = 1; a.u.ki.wScan = ch; a.u.ki.dwFlags = 4; Send(a);
      IN b = new IN(); b.type = 1; b.u.ki.wScan = ch; b.u.ki.dwFlags = 4 | 2; Send(b);
    }
  }
  public static void Release() { foreach (int k in new int[] { 16, 17, 18, 91, 160, 161, 162, 163, 164, 165 }) Key(k, false); }

  // ---------- 窗口 ----------
  static string Title(IntPtr h) { var s = new StringBuilder(512); GetWindowText(h, s, 512); return s.ToString(); }
  static string App(uint pid) { try { return Process.GetProcessById((int)pid).ProcessName; } catch { return ""; } }
  public static string Windows() {
    var b = new StringBuilder("["); IntPtr fg = GetForegroundWindow(); bool first = true;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h) || GetWindow(h, 4) != IntPtr.Zero) return true;            // 看不见的、别的窗口带着的小窗口不要
      if ((GetWindowLong(h, -20) & 0x80) != 0) return true;                             // 工具窗口不要
      int cloaked = 0; try { DwmGetWindowAttribute(h, 14, out cloaked, 4); } catch { } if (cloaked != 0) return true;   // 别的虚拟桌面上的、隐藏的商店应用
      string t = Title(h); if (t.Length == 0) return true;
      uint pid; GetWindowThreadProcessId(h, out pid); if (pid == self) return true;     // 捞小智自己的窗口不算
      if (!first) b.Append(','); first = false;
      b.Append("{\\"id\\":" + h.ToInt64() + ",\\"title\\":" + J(t) + ",\\"app\\":" + J(App(pid)) + ",\\"active\\":" + (h == fg ? "true" : "false") + ",\\"min\\":" + (IsIconic(h) ? "true" : "false") + "}");
      return true;
    }, IntPtr.Zero);
    return b.Append(']').ToString();
  }
  public static bool Focus(long id) {
    IntPtr h = new IntPtr(id); if (!IsWindow(h)) return false;
    if (IsIconic(h)) ShowWindow(h, 9);
    keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, 2, UIntPtr.Zero);       // 按一下 Alt：Windows 才肯把别的窗口切到前面
    BringWindowToTop(h); SetForegroundWindow(h);
    System.Threading.Thread.Sleep(150);
    return GetForegroundWindow() == h;
  }

  // ---------- 窗口里能点的东西（UI Automation）----------
  static readonly Dictionary<int, string> KIND = new Dictionary<int, string> {
    { ControlType.Button.Id, "按钮" }, { ControlType.SplitButton.Id, "按钮" }, { ControlType.Edit.Id, "输入框" }, { ControlType.ComboBox.Id, "下拉框" },
    { ControlType.Hyperlink.Id, "链接" }, { ControlType.ListItem.Id, "列表项" }, { ControlType.MenuItem.Id, "菜单" }, { ControlType.TabItem.Id, "标签页" },
    { ControlType.CheckBox.Id, "勾选框" }, { ControlType.RadioButton.Id, "单选" }, { ControlType.TreeItem.Id, "树节点" }, { ControlType.DataItem.Id, "数据项" },
    { ControlType.Slider.Id, "滑块" }, { ControlType.Document.Id, "文档" }, { ControlType.MenuBar.Id, "菜单栏" },
  };
  [StructLayout(LayoutKind.Sequential)] public struct RC { public int L; public int T; public int R; public int B; }
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RC r);
  public static string Rect(long id) {
    IntPtr h = id != 0 ? new IntPtr(id) : GetForegroundWindow();
    RC r; if (h == IntPtr.Zero || !GetWindowRect(h, out r)) return "null";
    uint wpid; GetWindowThreadProcessId(h, out wpid);
    // 像素（x/y/w/h）+ 0～1 的比例（fx…：和按钮位置、鼠标同一套 SW/SH 算的，截图怎么缩放都对得上）+ 窗口编号
    double W = SW, H = SH;
    return "{\\"x\\":" + r.L + ",\\"y\\":" + r.T + ",\\"w\\":" + (r.R - r.L) + ",\\"h\\":" + (r.B - r.T) +
      ",\\"fx\\":" + N(r.L / W) + ",\\"fy\\":" + N(r.T / H) + ",\\"fw\\":" + N((r.R - r.L) / W) + ",\\"fh\\":" + N((r.B - r.T) / H) +
      ",\\"id\\":" + h.ToInt64() + ",\\"title\\":" + J(Title(h)) + ",\\"self\\":" + (wpid == self ? "true" : "false") + "}";
  }
  // 这个点上最上面的是谁的窗口：被别的窗口挡住的按钮、图标不算（点下去点到的是挡着的那个）
  [StructLayout(LayoutKind.Sequential)] public struct PT { public int X; public int Y; }
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(PT p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string c, string t);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr p, IntPtr a, string c, string t);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  static string Cls(IntPtr h) { var s = new StringBuilder(256); GetClassName(h, s, 256); return s.ToString(); }
  static bool Shows(IntPtr root, double cx, double cy, bool desk) {
    PT p; p.X = (int)cx; p.Y = (int)cy;
    IntPtr at = GetAncestor(WindowFromPoint(p), 2);
    if (at == root) return true;
    uint pid; GetWindowThreadProcessId(at, out pid); if (pid == self) return true;      // 捞小智自己的提示条不算挡着
    if (desk) { string c = Cls(at); return c == "Progman" || c == "WorkerW"; }
    return false;
  }
  // 桌面（放图标的那个窗口）、任务栏
  static IntPtr DesktopWin() {
    IntPtr p = FindWindow("Progman", null);
    if (p != IntPtr.Zero && FindWindowEx(p, IntPtr.Zero, "SHELLDLL_DefView", null) != IntPtr.Zero) return p;
    IntPtr w = IntPtr.Zero;
    while ((w = FindWindowEx(IntPtr.Zero, w, "WorkerW", null)) != IntPtr.Zero) if (FindWindowEx(w, IntPtr.Zero, "SHELLDLL_DefView", null) != IntPtr.Zero) return w;
    return p;
  }
  static int Collect(IntPtr h, string scope, int max, string find, bool desk, StringBuilder sb, int n0) {
    int n = n0;
    AutomationElement root; try { root = AutomationElement.FromHandle(h); } catch { return n; }
    var w = TreeWalker.ControlViewWalker; var st = new Stack<KeyValuePair<AutomationElement, int>>();
    st.Push(new KeyValuePair<AutomationElement, int>(root, 0));
    int seen = 0; var sw = Stopwatch.StartNew(); double W = SW, H = SH;
    string f = (find ?? "").ToLowerInvariant();
    while (st.Count > 0 && n - n0 < max && seen < 4000 && sw.ElapsedMilliseconds < 5000) {
      var cur = st.Pop(); var el = cur.Key; seen++;
      try {
        var c = el.Current;
        if (el != root && !c.IsOffscreen) {
          string kind; var r = c.BoundingRectangle;
          if (KIND.TryGetValue(c.ControlType.Id, out kind) && !r.IsEmpty && r.Width > 3 && r.Height > 3 && r.Right > 0 && r.Bottom > 0 && r.Left < W && r.Top < H) {
            string name = (c.Name ?? "").Trim(); if (name.Length > 80) name = name.Substring(0, 80) + "…";
            string val = null;
            if (c.ControlType == ControlType.Edit || c.ControlType == ControlType.ComboBox) {
              if (c.IsPassword) val = "（密码框）";
              else { object pp; if (el.TryGetCurrentPattern(ValuePattern.Pattern, out pp)) { val = ((ValuePattern)pp).Current.Value ?? ""; if (val.Length > 60) val = val.Substring(0, 60) + "…"; } }
            }
            bool keep = name.Length > 0 || val != null || c.ControlType == ControlType.Edit;
            if (keep && f.Length > 0 && !(name.ToLowerInvariant().Contains(f) || (val ?? "").ToLowerInvariant().Contains(f))) keep = false;
            if (keep) {
              n++; if (sb.Length > 0) sb.Append(',');
              double l = Math.Max(0, r.Left), t = Math.Max(0, r.Top), rr = Math.Min(W, r.Right), bb = Math.Min(H, r.Bottom);
              bool vis = Shows(h, (l + rr) / 2, (t + bb) / 2, desk);
              sb.Append("{\\"n\\":" + n + ",\\"scope\\":" + J(scope) + ",\\"type\\":" + J(kind) + ",\\"name\\":" + J(name) + (val != null ? ",\\"value\\":" + J(val) : "") + ",\\"x\\":" + N(l / W) + ",\\"y\\":" + N(t / H) + ",\\"w\\":" + N((rr - l) / W) + ",\\"h\\":" + N((bb - t) / H) + (vis ? "" : ",\\"cover\\":true") + "}");
            }
          }
        }
        if (cur.Value < 30) {
          var kids = new List<AutomationElement>();
          for (var k = w.GetFirstChild(el); k != null && kids.Count < 300; k = w.GetNextSibling(k)) kids.Add(k);
          for (int i = kids.Count - 1; i >= 0; i--) st.Push(new KeyValuePair<AutomationElement, int>(kids[i], cur.Value + 1));
        }
      } catch { }
    }
    return n;
  }
  public static string Ui(long id, int max, string find) {
    IntPtr h = id != 0 ? new IntPtr(id) : GetForegroundWindow();
    if (h == IntPtr.Zero) return "{\\"window\\":\\"\\",\\"items\\":[]}";
    var sb = new StringBuilder(); Collect(h, "window", max, find, false, sb, 0);
    return "{\\"window\\":" + J(Title(h)) + ",\\"items\\":[" + sb.ToString() + "]}";
  }
  // 找东西用：最前面的窗口 + 任务栏 + 桌面图标，一起读（带位置、有没有被挡住）
  public static string UiAll(int max) {
    var sb = new StringBuilder(); int n = 0;
    IntPtr fg = GetForegroundWindow(), tb = FindWindow("Shell_TrayWnd", null), dk = DesktopWin();
    string fc = fg != IntPtr.Zero ? Cls(fg) : "";
    if (fg != IntPtr.Zero && fg != tb && fc != "Progman" && fc != "WorkerW") n = Collect(fg, "window", max, "", false, sb, n);
    if (tb != IntPtr.Zero) n = Collect(tb, "taskbar", 80, "", false, sb, n);
    if (dk != IntPtr.Zero) n = Collect(dk, "desktop", 120, "", true, sb, n);
    return "{\\"window\\":" + J(fg != IntPtr.Zero ? Title(fg) : "") + ",\\"items\\":[" + sb.ToString() + "]}";
  }
}
`;

const PS = (pid) => `
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
$refs = @([System.Windows.Automation.AutomationElement].Assembly.Location, [System.Windows.Automation.ControlType].Assembly.Location, [System.Windows.Rect].Assembly.Location)
Add-Type -TypeDefinition @'
${CS}
'@ -ReferencedAssemblies $refs
[LgPc]::Init(${pid})
$ErrorActionPreference = 'Continue'
[Console]::Out.WriteLine('LGPC_READY')
$parent = ${pid}
function Reply($id, $ok, $data) {
  if ($ok) { [Console]::Out.WriteLine('LGPC ' + '{"id":' + $id + ',"ok":true,"data":' + $data + '}') }
  else { $m = ([string]$data) -replace '\\\\', '\\\\' -replace '"', '\\"' -replace "[\\r\\n\\t]", ' '; [Console]::Out.WriteLine('LGPC ' + '{"id":' + $id + ',"ok":false,"err":"' + $m + '"}') }
  [Console]::Out.Flush()
}
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($line -eq $null) { break }
  if (-not (Get-Process -Id $parent -ErrorAction SilentlyContinue)) { break }
  $q = $null
  try { $q = ConvertFrom-Json -InputObject $line } catch { continue }
  try {
    switch ($q.op) {
      'windows' { Reply $q.id $true ([LgPc]::Windows()) }
      'focus'   { Reply $q.id $true ([string]([LgPc]::Focus([long]$q.hwnd))).ToLower() }
      'ui'      { Reply $q.id $true ([LgPc]::Ui([long]$q.hwnd, [int]$q.max, [string]$q.find)) }
      'uiall'   { Reply $q.id $true ([LgPc]::UiAll([int]$q.max)) }
      'winrect' { Reply $q.id $true ([LgPc]::Rect([long]$q.hwnd)) }
      'input'   {
        $slept = 0
        [LgPc]::ResetStat()
        foreach ($e in $q.ev) {
          switch ($e.t) {
            'move'  { [LgPc]::Move([double]$e.x, [double]$e.y) }
            'down'  { [LgPc]::Move([double]$e.x, [double]$e.y); [LgPc]::Btn([int]$e.b, $true) }
            'up'    { [LgPc]::Move([double]$e.x, [double]$e.y); [LgPc]::Btn([int]$e.b, $false); Start-Sleep -Milliseconds 12 }
            'wheel' { [LgPc]::Wheel([int]$e.d) }
            'key'   { [LgPc]::Key([int]$e.vk, [bool]$e.down) }
            'text'  { [LgPc]::Text([string]$e.s) }
            'sleep' { if ($slept -lt 8000) { $m = [int]$e.ms; if ($m -gt 0) { Start-Sleep -Milliseconds $m; $slept += $m } } }
          }
        }
        Reply $q.id $true ([LgPc]::Stat())
      }
      'apps'    {
        $a = @()
        try { $a = @(Get-StartApps | Select-Object Name, AppID) } catch { }
        if ($a.Count -eq 0) {
          $dirs = @("$env:ProgramData\\Microsoft\\Windows\\Start Menu\\Programs", "$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs")
          $a = @(Get-ChildItem -Path $dirs -Recurse -Filter *.lnk -ErrorAction SilentlyContinue | ForEach-Object { [pscustomobject]@{ Name = $_.BaseName; AppID = $_.FullName } })
        }
        if ($a.Count -eq 0) { Reply $q.id $true '[]' } else { Reply $q.id $true (ConvertTo-Json -InputObject $a -Compress -Depth 2) }
      }
      default   { Reply $q.id $false ('unknown op ' + $q.op) }
    }
  } catch { Reply $q.id $false $_.Exception.Message }
}
[LgPc]::Release()
`;

// 注入器的回报 → { sent, failed, err, moveMiss, cursor, fgElev, selfElev }；老版本注入器只回 true，就当不知道（不报错）
function statOf(r, sent) {
  if (!r || typeof r !== "object") return { sent, failed: 0, moveMiss: 0, unknown: true };
  const num = (v) => (Number.isFinite(+v) ? +v : 0);
  const cur = r.cx != null && r.cy != null && Number.isFinite(+r.cx) && Number.isFinite(+r.cy) ? { x: +r.cx, y: +r.cy } : null;
  return { sent, failed: num(r.failed), err: num(r.err), moveMiss: num(r.moveMiss), cursor: cur, fgElev: r.fgElev == null ? -1 : num(r.fgElev), selfElev: r.selfElev == null ? -1 : num(r.selfElev) };
}

// 程序名找最像的：完全一样 > 开头一样 > 包含 > 去掉空格、大小写再比
function bestApp(list, want) {
  const norm = (s) => String(s || "").toLowerCase().replace(/[\s_\-.()（）]/g, "");
  const w = norm(want); if (!w) return null;
  const alias = { 网易云: "网易云音乐", qq音乐: "qqmusic", vscode: "visualstudiocode", 记事本: "notepad", 计算器: "calculator", 画图: "paint", 设置: "settings", 资源管理器: "fileexplorer", 文件资源管理器: "fileexplorer" };
  const ws = [w, norm(alias[w] || "")].filter(Boolean);
  let best = null, score = 0;
  for (const a of list) {
    const n = norm(a.name);
    for (const x of ws) {
      const s = n === x ? 100 : n.startsWith(x) ? 80 - (n.length - x.length) * 0.1 : n.includes(x) ? 60 - (n.length - x.length) * 0.1 : x.includes(n) && n.length >= 2 ? 40 : 0;
      if (s > score && !/卸载|uninstall|帮助|help|readme|说明/i.test(a.name)) { score = s; best = a; }
    }
  }
  return best;
}
// 说的是系统自带的：直接用 Windows 的叫法打开
const BUILTIN = { 记事本: "notepad.exe", 计算器: "calc.exe", 画图: "mspaint.exe", 命令提示符: "cmd.exe", 终端: "wt.exe", 任务管理器: "taskmgr.exe", 资源管理器: "explorer.exe", 文件资源管理器: "explorer.exe", 控制面板: "control.exe", 设置: "ms-settings:", 截图工具: "ms-screenclip:", 声音设置: "ms-settings:sound", 蓝牙: "ms-settings:bluetooth", wifi: "ms-settings:network-wifi", 显示设置: "ms-settings:display" };

function create(o = {}) {
  const log = o.log || (() => {});
  const isWin = (o.platform || process.platform) === "win32";
  let p = null, buf = "", seq = 0, ready = null, lastSize = null;
  const wait = new Map();
  function start() {
    if (ready) return ready;
    ready = new Promise((resolve, reject) => {
      // 脚本写成临时 .ps1（带 BOM：Windows PowerShell 5.1 才按 UTF-8 读里面的中文），标准输入留给一行一行的请求
      const fs = require("fs"), path = require("path"), os = require("os");
      const file = path.join(os.tmpdir(), `lgpc-${process.pid}.ps1`);
      try { fs.writeFileSync(file, "\ufeff" + PS(process.pid), "utf8"); } catch (e) { reject(e); return; }
      p = (o.spawn || spawn)("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
      const t = setTimeout(() => reject(new Error("操作电脑的小程序 25 秒没启动起来")), 25000);
      p.stdout.on("data", (d) => {
        buf += d.toString("utf8");
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (line === "LGPC_READY") { clearTimeout(t); resolve(); continue; }
          if (!line.startsWith("LGPC ")) continue;
          let r; try { r = JSON.parse(line.slice(5)); } catch (e) { continue; }
          const w = wait.get(r.id); if (!w) continue;
          wait.delete(r.id); clearTimeout(w.t);
          r.ok ? w.resolve(r.data) : w.reject(new Error(r.err || "出错了"));
        }
      });
      p.stderr.on("data", (d) => log("操作电脑：" + String(d).trim().slice(0, 300)));
      p.on("error", (e) => { clearTimeout(t); reject(e); });
      p.on("exit", () => { p = null; ready = null; for (const w of wait.values()) w.reject(new Error("操作电脑的小程序退出了")); wait.clear(); });
      p.stdin.on("error", () => {});
    });
    ready.catch(() => { ready = null; });
    return ready;
  }
  async function req(op, body = {}, ms = 20000) {
    await start();
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { wait.delete(id); reject(new Error("没响应（" + op + "）")); }, ms);
      wait.set(id, { resolve, reject, t });
      p.stdin.write(JSON.stringify({ id, op, ...body }) + "\n");
    });
  }
  let appsCache = null, appsAt = 0;
  async function apps(find) {
    if (!appsCache || Date.now() - appsAt > 10 * 60e3) {
      const r = await req("apps", {}, 30000);
      appsCache = (Array.isArray(r) ? r : r ? [r] : []).map((a) => ({ name: String(a.Name || ""), id: String(a.AppID || "") })).filter((a) => a.name && a.id);
      appsAt = Date.now();
    }
    const f = String(find || "").toLowerCase();
    return f ? appsCache.filter((a) => a.name.toLowerCase().includes(f)) : appsCache;
  }
  // 动手的时候：捞小智缩下去、上方提示条；一会儿没动作恢复（core/pc.js 调）
  let hidden = false, barWin = null, barText = "";
  const W = () => (o.win ? o.win() : null);
  const hideSelf = o.hideSelf || (() => { const w = W(); if (w && !w.isDestroyed() && !w.isMinimized()) w.minimize(); });
  const showSelf = o.showSelf || (() => { const w = W(); if (w && !w.isDestroyed()) { if (w.isMinimized()) w.restore(); w.show(); } });
  // 屏幕上方的小条：「捞小智正在操作电脑：点「播放」· 停下」。不抢焦点（不然键盘会打到它身上）
  function bar(text) {
    if (o.bar) return o.bar(text);
    let E; try { E = require("electron"); } catch (e) { return; }
    if (text == null) { if (barWin && !barWin.isDestroyed()) barWin.destroy(); barWin = null; return; }
    barText = String(text).slice(0, 60);
    const put = () => { if (barWin && !barWin.isDestroyed()) barWin.webContents.executeJavaScript(`window.setText && window.setText(${JSON.stringify(barText)})`).catch(() => {}); };
    if (barWin && !barWin.isDestroyed()) return put();
    const wa = E.screen.getPrimaryDisplay().workArea, path = require("path");
    barWin = new E.BrowserWindow({ width: 380, height: 38, x: Math.round(wa.x + wa.width / 2 - 190), y: wa.y + 2, frame: false, resizable: false, movable: true, minimizable: false, maximizable: false, fullscreenable: false,
      alwaysOnTop: true, skipTaskbar: true, focusable: false, show: false, backgroundColor: "#1c3d6e",
      webPreferences: { preload: path.join(__dirname, "pcbar-preload.js"), contextIsolation: true, sandbox: true } });
    barWin.setAlwaysOnTop(true, "screen-saver");
    barWin.loadFile(path.join(__dirname, "renderer", "pc-bar.html")).then(() => { put(); if (barWin && !barWin.isDestroyed()) barWin.showInactive(); }).catch(() => {});
  }
  try { require("electron").ipcMain.on("pc-stop", (ev) => { if (barWin && !barWin.isDestroyed() && ev.sender === barWin.webContents) { try { o.onStop && o.onStop(); } catch (e) {} idle(); } }); } catch (e) {}
  function busy(say) { if (!hidden) { hidden = true; try { hideSelf(); } catch (e) {} } try { bar(say || "操作中"); } catch (e) {} }
  function idle() { try { bar(null); } catch (e) {} if (hidden) { hidden = false; try { showSelf(); } catch (e) {} } }
  // 点鼠标的时候提示条先让开（不然正好点在它上面）
  async function aside(fn) {
    const b = barWin && !barWin.isDestroyed() && barWin.isVisible() ? barWin : null;
    if (b) b.hide();
    try { return await fn(); } finally { if (b && !b.isDestroyed()) b.showInactive(); }
  }
  // 截屏：主屏幕
  const capture = o.capture || (async (maxW) => {
    const { desktopCapturer, screen } = require("electron");
    const d = screen.getPrimaryDisplay(), Wd = Math.min(maxW || 1280, Math.round(d.size.width * d.scaleFactor)), Hd = Math.round((Wd * d.size.height) / d.size.width);
    const srcs = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: Wd, height: Hd } });
    const src = srcs.find((x) => x.display_id === String(d.id)) || srcs[0];
    if (!src || src.thumbnail.isEmpty()) throw new Error("截不到屏幕");
    const sz = src.thumbnail.getSize();
    return { jpeg: src.thumbnail.toJPEG(70), w: sz.width, h: sz.height };
  });
  const openExternal = o.openExternal || ((u) => require("electron").shell.openExternal(u));
  const openPath = o.openPath || ((f) => require("electron").shell.openPath(f));

  return {
    available: () => isWin,
    windows: async () => { const r = await req("windows"); return (Array.isArray(r) ? r : r ? [r] : []); },
    focus: async (id) => !!(await req("focus", { hwnd: Number(id) || 0 })),
    ui: async (a = {}) => req("ui", { hwnd: 0, max: Math.min(200, a.max || 120), find: String(a.find || "") }, 30000),
    uiAll: async (a = {}) => req("uiall", { max: Math.min(250, a.max || 200) }, 40000),
    // 原样大小的截图（BGRA，主屏幕的实际像素）：找位置时在上面裁、画格子、标号（core/raster.js）
    grab: async () => aside(async () => {
      const { desktopCapturer, screen } = require("electron");
      const d = screen.getPrimaryDisplay(), W = Math.round(d.size.width * d.scaleFactor), H = Math.round(d.size.height * d.scaleFactor);
      const srcs = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: W, height: H } });
      const src = srcs.find((x) => x.display_id === String(d.id)) || srcs[0];
      if (!src || src.thumbnail.isEmpty()) throw new Error("截不到屏幕");
      const sz = src.thumbnail.getSize(); lastSize = sz;
      return { w: sz.width, h: sz.height, data: src.thumbnail.toBitmap() };
    }),
    aspect: () => (lastSize ? lastSize.width / lastSize.height : 16 / 9),
    winRect: async (id = 0) => req("winrect", { hwnd: Number(id) || 0 }),
    // 抓"最前面那个窗口"的原始像素(不缩放,除非比 maxEdge 还大):模型看到的就是清清楚楚的真窗口
    shotWindow: async (maxEdge = 1600) => aside(async () => {
      const { nativeImage, desktopCapturer, screen } = require("electron");
      const d = screen.getPrimaryDisplay(), W = Math.round(d.size.width * d.scaleFactor), H = Math.round(d.size.height * d.scaleFactor);
      const srcs = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: W, height: H } });
      const src = srcs.find((x) => x.display_id === String(d.id)) || srcs[0];
      if (!src || src.thumbnail.isEmpty()) throw new Error("截不到屏幕");
      let img = src.thumbnail; const sz = img.getSize(); lastSize = sz;
      let rect = null; try { rect = await req("winrect", { hwnd: 0 }); } catch (e) {}
      // win：截下来的这块在整个屏幕上的位置（像素）；screen：整个屏幕多大——模型按这张图报的坐标要靠它换回整屏坐标再点
      let win = { x: 0, y: 0, w: sz.width, h: sz.height }, title = "";
      // 有比例就按比例换成截图像素（屏幕缩放 125%、150% 时 Windows 报的像素和截图对不上）
      if (rect && [rect.fx, rect.fy, rect.fw, rect.fh].every((v) => Number.isFinite(+v))) rect = { ...rect, x: Math.round(rect.fx * sz.width), y: Math.round(rect.fy * sz.height), w: Math.round(rect.fw * sz.width), h: Math.round(rect.fh * sz.height) };
      if (rect && !rect.self && rect.w > 40 && rect.h > 40) {
        const x = Math.max(0, Math.min(sz.width - 1, rect.x)), y = Math.max(0, Math.min(sz.height - 1, rect.y));
        const w = Math.max(1, Math.min(sz.width - x, rect.w + Math.min(0, rect.x))), h = Math.max(1, Math.min(sz.height - y, rect.h + Math.min(0, rect.y)));
        img = img.crop({ x, y, width: w, height: h }); win = { x, y, w, h }; title = rect.title || "";
      }
      let s2 = img.getSize(); const k = maxEdge / Math.max(s2.width, s2.height);
      if (k < 1) { img = img.resize({ width: Math.round(s2.width * k), height: Math.round(s2.height * k), quality: "good" }); s2 = img.getSize(); }
      return { url: "data:image/jpeg;base64," + img.toJPEG(92).toString("base64"), w: s2.width, h: s2.height, win, screen: { w: sz.width, h: sz.height }, origin: { x: win.x, y: win.y }, title };
    }),
    encode: (im) => { try { const { nativeImage } = require("electron"); return "data:image/jpeg;base64," + nativeImage.createFromBitmap(im.data, { width: im.w, height: im.h }).toJPEG(90).toString("base64"); } catch (e) { return null; } },
    // 回报真实结果：sent 送了几个；failed 系统拦下几个（err 是 Windows 错误码，5 = 没权限）；moveMiss 光标没移到位几次；
    // cursor 现在光标在哪（0～1）；fgElev / selfElev 前台软件 / 捞小智是不是管理员身份（1 是 0 不是 -1 不知道）
    input: async (ev) => {
      const c = clean(ev); if (!c.length) return { sent: 0, failed: 0, moveMiss: 0 };
      const mouse = c.some((e) => e.t === "down" || e.t === "up" || e.t === "move");
      const r = mouse ? await aside(() => req("input", { ev: c }, 60000)) : await req("input", { ev: c }, 60000);
      return statOf(r, c.length);
    },
    shot: async (maxW) => { const s = await aside(() => capture(maxW || 1280)); return { url: "data:image/jpeg;base64," + s.jpeg.toString("base64"), w: s.w, h: s.h }; },
    apps,
    open: async (target) => {
      const t = String(target || "").trim();
      if (/^https?:\/\//i.test(t) || /^(ms-settings|ms-screenclip|mailto|tencent|weixin|orpheus|qqmusic|spotify|steam|zoommtg|vscode):/i.test(t)) { await openExternal(t); return { ok: true, kind: "url", opened: t }; }
      if (/^[a-z]:[\\/]|^\\\\|^~[\\/]/i.test(t)) { const e = await openPath(t.replace(/^~/, require("os").homedir())); if (e) throw new Error(e); return { ok: true, kind: "file", opened: t }; }
      const b = BUILTIN[t.replace(/\s/g, "").toLowerCase()] || BUILTIN[t];
      if (b) { if (/:$|:\w/.test(b) && !/\.exe$/.test(b)) await openExternal(b); else spawn(b, [], { detached: true, stdio: "ignore", windowsHide: false }).unref(); return { ok: true, kind: "app", opened: t }; }
      const a = bestApp(await apps(""), t);
      if (!a) throw new Error(`开始菜单里没找到「${t}」：可能没装。用 pc_apps 看看装了哪些，或者装一个`);
      if (/\.lnk$/i.test(a.id)) { const e = await openPath(a.id); if (e) throw new Error(e); }
      else spawn("explorer.exe", ["shell:AppsFolder\\" + a.id], { detached: true, stdio: "ignore" }).unref();
      return { ok: true, kind: "app", opened: a.name };
    },
    busy, idle,
    close() { idle(); if (p) { try { p.stdin.end(); } catch (e) {} const q = p; setTimeout(() => { try { q.kill(); } catch (e) {} }, 1500); } },
  };
}

module.exports = { create, bestApp, clean, statOf, BUILTIN, CS, PS };
