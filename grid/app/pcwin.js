// 捞小智「操作电脑」在 Windows 上真正动手的那一层（core/pc.js 的 driver）：
//   · 开一个 PowerShell 小程序（父进程没了它自己退出），一行一个请求、一行一个回答：
//       windows 列出开着的窗口；focus 切到前面；ui 读最前面窗口里能点的东西（Windows 自带的 UI Automation：按钮、输入框、链接、列表项…和它们的位置）；
//       input 动鼠标、按键、打字（SendInput，中文按 Unicode 字符送）；apps 开始菜单里的程序（Get-StartApps，商店应用也有）
//   · 截屏用 Electron 的 desktopCapturer（只截主屏幕；坐标都是 0～1 的比例，对应主屏幕，和截图对得上）
//   · 打开：网址 → 系统浏览器；文件 / 文件夹 → 系统默认程序；程序名 → 开始菜单里找最像的那个
//   · 动手的时候：捞小智自己的窗口缩下去（不挡住要点的东西），屏幕上方一条「捞小智正在操作电脑 · 停下」；停了 / 一会儿没动作就恢复
//   · 慧眼（core/sight*.js）用的眼睛（LgEye，单独编译，编不过只是没有这些本事，原来的都照常）：
//       caps 有哪些本事；frame 截屏 + 方块指纹 + 原始像素；hashes 只要指纹（等画面稳时一直调）；
//       ocr 用 Windows 自带的 OCR 认一块的字；uifast 一次取回窗口里所有控件（UI Automation 缓存请求）
//   · C# 编译一次存成 DLL（按源码的指纹起名），下次启动直接加载——低配电脑上每次现编译要好几秒
//   · 手（core/hand.js）：意图层（一层透明、点不到的全屏窗口，画「要点哪、要按什么、要打什么」，renderer/intent.html）；
//       watch 开关底层钩子，老师的真人输入一行一个「LGEV …」推过来（onUser）；clipfiles 把文件放进剪贴板；cursor 光标在哪
"use strict";
const { spawn } = require("child_process");
// 只认这几种操作，数值夹在范围里（和远程协助 app/inject.js 的一样；捞小智电脑版不带远程协助，所以这里自己留一份）
function clean(evs) {
  const out = [], num = (v, a, b) => Math.max(a, Math.min(b, Number(v) || 0));
  for (const e of Array.isArray(evs) ? evs : []) {
    if (!e || typeof e !== "object") continue;
    if (e.t === "move" || e.t === "moveq") out.push({ t: e.t, x: num(e.x, 0, 1), y: num(e.y, 0, 1) });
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

// 慧眼的眼睛（C#，写成 .cs 文件单独编译）
const EYE = String.raw`
using System; using System.Collections.Generic; using System.Text; using System.Diagnostics; using System.Runtime.InteropServices;
using System.Drawing; using System.Drawing.Imaging; using System.IO; using System.Threading;
using System.Windows.Automation;
// 慧眼（core/sight*.js）在 Windows 上的眼睛：快速截屏 + 方块指纹、从截屏里裁一块给 OCR、一次取回窗口里所有控件（UI Automation 缓存请求）
public static class LgEye {
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string c, string t);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr p, IntPtr a, string c, string t);
  [StructLayout(LayoutKind.Sequential)] public struct PT { public int X; public int Y; }
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(PT p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);

  static uint self = 0;
  static bool ready = false;
  public static bool Ok() { return ready; }
  public static void Init(int selfPid) { try { SetProcessDPIAware(); } catch { } self = (uint)selfPid; BuildCond(); ready = true; }
  static int SW { get { return Math.Max(1, GetSystemMetrics(0)); } }
  static int SH { get { return Math.Max(1, GetSystemMetrics(1)); } }

  public static string Js(string s) {
    if (s == null) return "\"\"";
    var b = new StringBuilder("\"");
    foreach (char c in s) {
      if (c == '"') b.Append("\\\""); else if (c == '\\') b.Append("\\\\");
      else if (c < 32) b.Append("\\u" + ((int)c).ToString("x4"));
      else b.Append(c);
    }
    return b.Append('"').ToString();
  }
  static string N(double d) { return d.ToString("0.#####", System.Globalization.CultureInfo.InvariantCulture); }

  // ---------- 截屏 + 方块指纹（和 core/sight-frame.js 的 tileHashes 一模一样的算法） ----------
  static Bitmap bmp; static byte[] buf; static int bw, bh;
  static void Grab() {
    int w = SW, h = SH;
    if (bmp == null || bw != w || bh != h) { if (bmp != null) bmp.Dispose(); bmp = new Bitmap(w, h, PixelFormat.Format32bppRgb); bw = w; bh = h; buf = new byte[w * h * 4]; }
    using (var g = Graphics.FromImage(bmp)) g.CopyFromScreen(0, 0, 0, 0, new Size(w, h), CopyPixelOperation.SourceCopy);
    var d = bmp.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
    try {
      if (d.Stride == w * 4) Marshal.Copy(d.Scan0, buf, 0, w * h * 4);
      else for (int y = 0; y < h; y++) Marshal.Copy(new IntPtr(d.Scan0.ToInt64() + (long)y * d.Stride), buf, y * w * 4, w * 4);
    } finally { bmp.UnlockBits(d); }
  }
  static int Tile(int t) { return t >= 8 && t <= 256 ? t : 32; }
  static int Stride(int s) { return s >= 1 && s <= 16 ? s : 2; }
  static string HashJson(int tile, int stride) {
    int W = bw, H = bh, cols = (W + tile - 1) / tile, rows = (H + tile - 1) / tile;
    var hb = new byte[cols * rows * 4];
    for (int ty = 0; ty < rows; ty++) {
      int y0 = ty * tile, y1 = Math.Min(H, y0 + tile);
      for (int tx = 0; tx < cols; tx++) {
        int x0 = tx * tile, x1 = Math.Min(W, x0 + tile);
        uint v = 2166136261;
        for (int y = y0; y < y1; y += stride) {
          int row = y * W * 4;
          for (int x = x0; x < x1; x += stride) {
            int i = row + x * 4;
            int g = (buf[i] * 29 + buf[i + 1] * 150 + buf[i + 2] * 77) >> 9;
            v = unchecked((v ^ (uint)g) * 16777619u);
          }
        }
        int k = (ty * cols + tx) * 4;
        hb[k] = (byte)(v & 0xFF); hb[k + 1] = (byte)((v >> 8) & 0xFF); hb[k + 2] = (byte)((v >> 16) & 0xFF); hb[k + 3] = (byte)((v >> 24) & 0xFF);
      }
    }
    return "{\"w\":" + W + ",\"h\":" + H + ",\"tile\":" + tile + ",\"cols\":" + cols + ",\"rows\":" + rows + ",\"hb\":\"" + Convert.ToBase64String(hb) + "\"}";
  }
  // 只要指纹（等画面稳的时候一直调，几十毫秒一次）
  public static string GrabHashes(int tile, int stride) { Grab(); return HashJson(Tile(tile), Stride(stride)); }
  // 截屏 + 指纹 + 原始像素（BGRA，写进文件，JS 那边读）
  public static string Frame(string file, int tile, int stride) {
    Grab();
    for (int i = 3; i < buf.Length; i += 4) buf[i] = 255;
    using (var fs = new FileStream(file, FileMode.Create, FileAccess.Write, FileShare.Read, 1 << 20)) fs.Write(buf, 0, buf.Length);
    string hj = HashJson(Tile(tile), Stride(stride));
    return "{\"file\":" + Js(file) + "," + hj.Substring(1);
  }
  // 认字用：从上一次截的屏里裁一块（scale 倍放大，小字认得准），存成 BMP
  public static void SaveRegion(string file, int x, int y, int w, int h, double scale) {
    if (bmp == null) Grab();
    x = Math.Max(0, Math.Min(bw - 1, x)); y = Math.Max(0, Math.Min(bh - 1, y));
    w = Math.Max(1, Math.Min(bw - x, w)); h = Math.Max(1, Math.Min(bh - y, h));
    if (!(scale > 0.05 && scale < 8)) scale = 1;
    int ow = Math.Max(1, (int)Math.Round(w * scale)), oh = Math.Max(1, (int)Math.Round(h * scale));
    using (var o = new Bitmap(ow, oh, PixelFormat.Format24bppRgb)) {
      using (var g = Graphics.FromImage(o)) {
        g.InterpolationMode = scale > 1.01 ? System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic : System.Drawing.Drawing2D.InterpolationMode.HighQualityBilinear;
        g.PixelOffsetMode = System.Drawing.Drawing2D.PixelOffsetMode.HighQuality;
        g.DrawImage(bmp, new Rectangle(0, 0, ow, oh), new Rectangle(x, y, w, h), GraphicsUnit.Pixel);
      }
      o.Save(file, ImageFormat.Bmp);
    }
  }

  // ---------- 一次取回窗口里所有控件（缓存请求：一来一回就拿到名字、种类、位置、值；以前是一个一个问） ----------
  static readonly Dictionary<int, string> KIND = new Dictionary<int, string> {
    { ControlType.Button.Id, "按钮" }, { ControlType.SplitButton.Id, "按钮" }, { ControlType.Edit.Id, "输入框" }, { ControlType.ComboBox.Id, "下拉框" },
    { ControlType.Hyperlink.Id, "链接" }, { ControlType.ListItem.Id, "列表项" }, { ControlType.MenuItem.Id, "菜单" }, { ControlType.TabItem.Id, "标签页" },
    { ControlType.CheckBox.Id, "勾选框" }, { ControlType.RadioButton.Id, "单选" }, { ControlType.TreeItem.Id, "树节点" }, { ControlType.DataItem.Id, "数据项" },
    { ControlType.Slider.Id, "滑块" }, { ControlType.Document.Id, "文档" }, { ControlType.MenuBar.Id, "菜单栏" },
  };
  static Condition COND;
  static void BuildCond() {
    var list = new List<Condition>();
    foreach (var ct in new ControlType[] { ControlType.Button, ControlType.SplitButton, ControlType.Edit, ControlType.ComboBox, ControlType.Hyperlink, ControlType.ListItem, ControlType.MenuItem, ControlType.TabItem, ControlType.CheckBox, ControlType.RadioButton, ControlType.TreeItem, ControlType.DataItem, ControlType.Slider, ControlType.Document, ControlType.MenuBar })
      list.Add(new PropertyCondition(AutomationElement.ControlTypeProperty, ct));
    COND = new AndCondition(new OrCondition(list.ToArray()), new PropertyCondition(AutomationElement.IsOffscreenProperty, false));
  }
  static string Title(IntPtr h) { var s = new StringBuilder(512); GetWindowText(h, s, 512); return s.ToString(); }
  static string Cls(IntPtr h) { var s = new StringBuilder(256); GetClassName(h, s, 256); return s.ToString(); }
  static string AppName(uint pid) { try { return Process.GetProcessById((int)pid).ProcessName; } catch { return ""; } }
  static IntPtr DesktopWin() {
    IntPtr p = FindWindow("Progman", null);
    if (p != IntPtr.Zero && FindWindowEx(p, IntPtr.Zero, "SHELLDLL_DefView", null) != IntPtr.Zero) return p;
    IntPtr w = IntPtr.Zero;
    while ((w = FindWindowEx(IntPtr.Zero, w, "WorkerW", null)) != IntPtr.Zero) if (FindWindowEx(w, IntPtr.Zero, "SHELLDLL_DefView", null) != IntPtr.Zero) return w;
    return p;
  }
  // 被别的窗口挡住的不算（点下去点到的是挡着的那个）
  static bool Shows(IntPtr root, double cx, double cy, bool desk) {
    PT p; p.X = (int)cx; p.Y = (int)cy;
    IntPtr at = GetAncestor(WindowFromPoint(p), 2);
    if (at == root) return true;
    uint pid; GetWindowThreadProcessId(at, out pid); if (pid == self) return true;
    if (desk) { string c = Cls(at); return c == "Progman" || c == "WorkerW"; }
    return false;
  }
  static int Fast(IntPtr h, string scope, int max, bool desk, StringBuilder sb, int n0, int ms, ref bool timedOut) {
    AutomationElementCollection all = null;
    // 另开一个线程取：有的软件 UI Automation 卡住不回，等 ms 毫秒就不等了（交给 JS 那边退回原来的做法）
    var th = new Thread(() => {
      try {
        var root = AutomationElement.FromHandle(h);
        var cr = new CacheRequest();
        cr.Add(AutomationElement.NameProperty); cr.Add(AutomationElement.ControlTypeProperty); cr.Add(AutomationElement.BoundingRectangleProperty);
        cr.Add(AutomationElement.IsPasswordProperty); cr.Add(ValuePattern.ValueProperty);
        cr.AutomationElementMode = AutomationElementMode.None;
        using (cr.Activate()) { all = root.FindAll(TreeScope.Descendants, COND); }
      } catch { }
    });
    th.IsBackground = true; th.Start();
    if (!th.Join(Math.Max(300, ms))) { timedOut = true; return n0; }
    if (all == null) return n0;
    int n = n0; double W = SW, H = SH;
    foreach (AutomationElement el in all) {
      if (n - n0 >= max) break;
      try {
        var c = el.Cached;
        string kind; if (!KIND.TryGetValue(c.ControlType.Id, out kind)) continue;
        var r = c.BoundingRectangle;
        if (r.IsEmpty || r.Width <= 3 || r.Height <= 3 || r.Right <= 0 || r.Bottom <= 0 || r.Left >= W || r.Top >= H) continue;
        string name = (c.Name ?? "").Trim(); if (name.Length > 80) name = name.Substring(0, 80) + "…";
        string val = null;
        if (c.ControlType == ControlType.Edit || c.ControlType == ControlType.ComboBox) {
          if (c.IsPassword) val = "（密码框）";
          else { object v = el.GetCachedPropertyValue(ValuePattern.ValueProperty, true); if (v != null && v != AutomationElement.NotSupported) { val = Convert.ToString(v) ?? ""; if (val.Length > 60) val = val.Substring(0, 60) + "…"; } }
        }
        if (name.Length == 0 && val == null && c.ControlType != ControlType.Edit) continue;
        double l = Math.Max(0, r.Left), t = Math.Max(0, r.Top), rr = Math.Min(W, r.Right), bb = Math.Min(H, r.Bottom);
        bool vis = Shows(h, (l + rr) / 2, (t + bb) / 2, desk);
        n++; if (sb.Length > 0) sb.Append(',');
        sb.Append("{\"n\":" + n + ",\"scope\":" + Js(scope) + ",\"type\":" + Js(kind) + ",\"name\":" + Js(name) + (val != null ? ",\"value\":" + Js(val) : "") + ",\"x\":" + N(l / W) + ",\"y\":" + N(t / H) + ",\"w\":" + N((rr - l) / W) + ",\"h\":" + N((bb - t) / H) + (vis ? "" : ",\"cover\":true") + "}");
      } catch { }
    }
    return n;
  }
  // scopes：1 最前面的窗口，2 任务栏，4 桌面图标（可以加起来）
  public static string UiFast(long hwnd, int max, int scopes, int ms) {
    var sw = Stopwatch.StartNew();
    var sb = new StringBuilder(); int n = 0; bool to = false;
    IntPtr fg = hwnd != 0 ? new IntPtr(hwnd) : GetForegroundWindow();
    string title = "", app = ""; bool mine = false;
    if (fg != IntPtr.Zero) { uint pid; GetWindowThreadProcessId(fg, out pid); mine = pid == self; if (!mine) { title = Title(fg); app = AppName(pid); } }
    if (max <= 0 || max > 600) max = 300;
    if ((scopes & 1) != 0 && fg != IntPtr.Zero && !mine) { string fc = Cls(fg); if (fc != "Progman" && fc != "WorkerW" && fc != "Shell_TrayWnd") n = Fast(fg, "window", max, false, sb, n, ms, ref to); }
    if ((scopes & 2) != 0) { IntPtr tb = FindWindow("Shell_TrayWnd", null); if (tb != IntPtr.Zero) n = Fast(tb, "taskbar", 80, false, sb, n, ms, ref to); }
    if ((scopes & 4) != 0) { IntPtr dk = DesktopWin(); if (dk != IntPtr.Zero) n = Fast(dk, "desktop", 150, true, sb, n, ms, ref to); }
    return "{\"window\":" + Js(title) + ",\"app\":" + Js(app) + ",\"ms\":" + sw.ElapsedMilliseconds + (to ? ",\"timeout\":true" : "") + ",\"items\":[" + sb.ToString() + "]}";
  }
}
// 手：分辨「老师的手」和「捞小智发的模拟输入」——底层钩子（WH_MOUSE_LL / WH_KEYBOARD_LL）里，模拟的输入带 INJECTED 标记。
//   只把真人的输入报给 JS（标准输出一行一个「LGEV {...}」，另一个线程写，不耽误请求）。
//   隐私：键盘只报按了哪种键（回车、Esc、方向键、带 Ctrl / Alt / Win 的快捷键）；打的字只报「打了一个字」，不说是什么。
//   只在替老师做事、看老师接手、倒数等老师拦的时候开（JS 发 watch），平时不装钩子
public static class LgHook {
  delegate IntPtr LLProc(int code, IntPtr w, IntPtr l);
  [DllImport("user32.dll", SetLastError = true)] static extern IntPtr SetWindowsHookEx(int id, LLProc fn, IntPtr mod, uint tid);
  [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr h, int code, IntPtr w, IntPtr l);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr GetModuleHandle(string name);
  [DllImport("user32.dll")] static extern int GetMessage(out MSG m, IntPtr h, uint min, uint max);
  [DllImport("user32.dll")] static extern bool PostThreadMessage(uint tid, uint msg, IntPtr w, IntPtr l);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [StructLayout(LayoutKind.Sequential)] struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public int x; public int y; }
  [StructLayout(LayoutKind.Sequential)] struct MSLL { public int x; public int y; public uint data; public uint flags; public uint time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct KBLL { public uint vk; public uint scan; public uint flags; public uint time; public IntPtr extra; }

  static LLProc mouseProc, keyProc;            // 委托一直留着：被回收的话，钩子一调就崩
  static Thread hookThread, writer;
  static volatile uint hookTid;
  static volatile bool running;
  static readonly object lk = new object();
  static readonly Queue<string> q = new Queue<string>();
  static readonly AutoResetEvent sig = new AutoResetEvent(false);
  static bool ctrl, alt, win, shift;
  static int lastMx = -99999, lastMy = -99999, lastMt;
  static string N(double d) { return d.ToString("0.####", System.Globalization.CultureInfo.InvariantCulture); }

  public static bool Running() { return running; }
  public static string Start() {
    lock (lk) {
      if (running) return "true";
      running = true; ctrl = alt = win = shift = false;
      if (writer == null) { writer = new Thread(Write); writer.IsBackground = true; writer.Start(); }
      hookThread = new Thread(Loop); hookThread.IsBackground = true; hookThread.Priority = ThreadPriority.Highest; hookThread.Start();   // 钩子线程要最先被调度：电脑忙的时候它慢了，整台电脑的鼠标键盘都会跟着卡
    }
    return "true";
  }
  public static string Stop() {
    Thread t;
    lock (lk) { if (!running) return "true"; running = false; t = hookThread; hookThread = null; }
    for (int i = 0; i < 20 && t != null && t.IsAlive; i++) { if (hookTid != 0) PostThreadMessage(hookTid, 0x0012, IntPtr.Zero, IntPtr.Zero); t.Join(50); }   // WM_QUIT
    return "true";
  }
  static void Loop() {
    hookTid = GetCurrentThreadId();
    mouseProc = MouseProc; keyProc = KeyProc;
    IntPtr mod = GetModuleHandle(null);
    IntPtr mh = SetWindowsHookEx(14, mouseProc, mod, 0), kh = SetWindowsHookEx(13, keyProc, mod, 0);
    MSG m;
    while (running && GetMessage(out m, IntPtr.Zero, 0, 0) > 0) { }
    if (mh != IntPtr.Zero) UnhookWindowsHookEx(mh);
    if (kh != IntPtr.Zero) UnhookWindowsHookEx(kh);
    hookTid = 0;
  }
  static void Push(string s) { lock (q) { if (q.Count < 500) q.Enqueue(s); } sig.Set(); }
  static void Write() {
    while (true) {
      sig.WaitOne(500);
      while (true) {
        string s = null;
        lock (q) { if (q.Count > 0) s = q.Dequeue(); }
        if (s == null) break;
        try { Console.Out.WriteLine("LGEV " + s); Console.Out.Flush(); } catch { }
      }
    }
  }
  // 钩子里要快（慢了 Windows 会把钩子摘掉）：只看标记、拼一小段字、放进队列
  static IntPtr MouseProc(int code, IntPtr w, IntPtr l) {
    try {
      if (code >= 0) {
        var d = (MSLL)Marshal.PtrToStructure(l, typeof(MSLL));
        if ((d.flags & 0x3u) == 0) {               // LLMHF_INJECTED | LLMHF_LOWER_IL_INJECTED：模拟的不报
          int msg = w.ToInt32();
          double sw = Math.Max(1, GetSystemMetrics(0) - 1), sh = Math.Max(1, GetSystemMetrics(1) - 1);
          string xy = ",\"x\":" + N(d.x / sw) + ",\"y\":" + N(d.y / sh);
          if (msg == 0x200) {                      // 移动：60 毫秒最多报一次，或者一下挪了 40 像素以上
            int t = Environment.TickCount;
            if (unchecked(t - lastMt) >= 60 || Math.Abs(d.x - lastMx) + Math.Abs(d.y - lastMy) > 40) { lastMt = t; lastMx = d.x; lastMy = d.y; Push("{\"k\":\"m\"" + xy + "}"); }
          }
          else if (msg == 0x201 || msg == 0x204 || msg == 0x207) Push("{\"k\":\"d\",\"b\":" + (msg == 0x201 ? 0 : msg == 0x204 ? 2 : 1) + xy + "}");
          else if (msg == 0x202 || msg == 0x205 || msg == 0x208) Push("{\"k\":\"u\"" + xy + "}");
          else if (msg == 0x20A || msg == 0x20E) Push("{\"k\":\"w\"}");
        }
      }
    } catch { }
    return CallNextHookEx(IntPtr.Zero, code, w, l);
  }
  static IntPtr KeyProc(int code, IntPtr w, IntPtr l) {
    try {
      if (code >= 0) {
        var d = (KBLL)Marshal.PtrToStructure(l, typeof(KBLL));
        if ((d.flags & 0x10u) == 0) {              // LLKHF_INJECTED：模拟的不报
          int msg = w.ToInt32();
          bool down = msg == 0x100 || msg == 0x104;
          uint vk = d.vk;
          if (vk == 17 || vk == 162 || vk == 163) ctrl = down;
          else if (vk == 18 || vk == 164 || vk == 165) alt = down;
          else if (vk == 91 || vk == 92) win = down;
          else if (vk == 16 || vk == 160 || vk == 161) shift = down;
          else if (down) {
            bool special = vk == 8 || vk == 9 || vk == 13 || vk == 27 || (vk >= 33 && vk <= 40) || vk == 45 || vk == 46 || (vk >= 112 && vk <= 123);
            if (special || ctrl || alt || win) {
              var mods = new List<string>();
              if (ctrl) mods.Add("\"Ctrl\""); if (alt) mods.Add("\"Alt\""); if (win) mods.Add("\"Win\""); if (shift && (ctrl || alt || win)) mods.Add("\"Shift\"");
              Push("{\"k\":\"kd\",\"vk\":" + vk + ",\"mods\":[" + string.Join(",", mods.ToArray()) + "]}");
            }
            else Push("{\"k\":\"kd\",\"vk\":0,\"p\":1}");   // 打了一个字：不说是什么
          }
        }
      }
    } catch { }
    return CallNextHookEx(IntPtr.Zero, code, w, l);
  }
}
`;
// 手的安全小工具（C#，单独编译：编不过只是没有这些本事，原来的照常）
//   Alive：窗口还活着吗（没响应的软件不往上压鼠标键盘、不读控件）；Key：按键带上扫描码（真键盘都带，只有模拟的才是 0）；
//   MoveQ：滑过去途中的移动（不每一步都核对光标、不拿 SetCursorPos 补，免得光标来回跳）；
//   Focus：切窗口不再按 Alt（按 Alt 会把有的软件切进菜单状态）；ReleaseHeld：只松开真按着的修饰键
const SAFE = String.raw`
using System; using System.Runtime.InteropServices; using System.Threading;
public static class LgSafe {
  [StructLayout(LayoutKind.Sequential)] public struct KI { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] public struct MI { public int dx; public int dy; public int mouseData; public uint dwFlags; public uint time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] public struct U { [FieldOffset(0)] public MI mi; [FieldOffset(0)] public KI ki; }
  [StructLayout(LayoutKind.Sequential)] public struct IN { public uint type; public U u; }
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, IN[] i, int size);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsHungAppWindow(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll", SetLastError = true)] static extern IntPtr SendMessageTimeout(IntPtr h, uint msg, IntPtr w, IntPtr l, uint flags, uint timeout, out IntPtr result);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll", SetLastError = true)] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);

  static bool Send(IN x) { return SendInput(1, new IN[] { x }, Marshal.SizeOf(typeof(IN))) == 1; }
  // 把窗口放到一块地方（操控台中间的「舞台」，几条线同时做时正在动的那个软件放这里）：
  //   最大化 / 最小化的先还原；不改前后顺序、不抢焦点（要拿到前面另外 Focus）。太小的不放（放了软件会挤坏）
  public static bool Place(long id, int x, int y, int w, int h) {
    IntPtr p = new IntPtr(id); if (!IsWindow(p) || w < 320 || h < 240) return false;
    if (IsIconic(p) || IsZoomed(p)) { ShowWindow(p, 9); Thread.Sleep(60); }
    return SetWindowPos(p, IntPtr.Zero, x, y, w, h, 0x0004u | 0x0010u);
  }
  // 1 好好的 / 0 没响应（卡住、忙得顾不上） / -1 没有这个窗口
  public static int Alive(long id, int ms) {
    IntPtr h = id != 0 ? new IntPtr(id) : GetForegroundWindow();
    if (h == IntPtr.Zero || !IsWindow(h)) return -1;
    if (IsHungAppWindow(h)) return 0;
    IntPtr r;
    IntPtr ok = SendMessageTimeout(h, 0, IntPtr.Zero, IntPtr.Zero, 2, (uint)Math.Max(20, Math.Min(2000, ms)), out r);   // WM_NULL，SMTO_ABORTIFHUNG
    return ok == IntPtr.Zero ? 0 : 1;
  }
  static bool Ext(int vk) { return (vk >= 33 && vk <= 40) || vk == 45 || vk == 46 || vk == 91 || vk == 92 || vk == 93 || vk == 111 || vk == 144 || vk == 163 || vk == 165 || (vk >= 166 && vk <= 183); }
  public static bool Key(int vk, bool down) {
    IN x = new IN(); x.type = 1;
    x.u.ki.wVk = (ushort)vk; x.u.ki.wScan = (ushort)(MapVirtualKey((uint)vk, 0) & 0xFF);
    x.u.ki.dwFlags = (down ? 0u : 2u) | (Ext(vk) ? 1u : 0u);
    return Send(x);
  }
  public static bool MoveQ(double x, double y) {
    int sw = Math.Max(1, GetSystemMetrics(0)), sh = Math.Max(1, GetSystemMetrics(1));
    int tx = (int)Math.Round(Math.Max(0, Math.Min(1, x)) * (sw - 1)), ty = (int)Math.Round(Math.Max(0, Math.Min(1, y)) * (sh - 1));
    int vx = GetSystemMetrics(76), vy = GetSystemMetrics(77), vw = Math.Max(2, GetSystemMetrics(78)), vh = Math.Max(2, GetSystemMetrics(79));
    IN m = new IN(); m.type = 0;
    m.u.mi.dx = (int)Math.Round((tx - vx) * 65535.0 / (vw - 1)); m.u.mi.dy = (int)Math.Round((ty - vy) * 65535.0 / (vh - 1));
    m.u.mi.dwFlags = 0x1u | 0x4000u | 0x8000u;
    return Send(m);
  }
  public static bool Focus(long id) {
    IntPtr h = new IntPtr(id); if (!IsWindow(h)) return false;
    if (IsIconic(h)) ShowWindow(h, 9);
    if (GetForegroundWindow() == h) return true;
    SetForegroundWindow(h); Thread.Sleep(60);
    if (GetForegroundWindow() == h) return true;
    IN m = new IN(); m.type = 0; m.u.mi.dwFlags = 0x1u;   // 原地不动的鼠标输入：系统认为我们是最后一个有输入的，才肯切
    Send(m);
    BringWindowToTop(h); SetForegroundWindow(h); Thread.Sleep(80);
    if (GetForegroundWindow() == h) return true;
    IntPtr fg = GetForegroundWindow(); uint pid = 0; uint ft = 0; uint me = GetCurrentThreadId();
    if (fg != IntPtr.Zero) ft = GetWindowThreadProcessId(fg, out pid);
    if (ft != 0 && ft != me && AttachThreadInput(me, ft, true)) { BringWindowToTop(h); SetForegroundWindow(h); AttachThreadInput(me, ft, false); }
    Thread.Sleep(80);
    return GetForegroundWindow() == h;
  }
  public static int ReleaseHeld() {
    int n = 0;
    int[] ks = new int[] { 160, 161, 162, 163, 164, 165, 91, 92 };
    foreach (int k in ks) { if ((GetAsyncKeyState(k) & 0x8000) != 0) { Key(k, false); n++; } }
    return n;
  }
}
`;
// 加载 LgEye、Windows 自带 OCR（PowerShell）；__PID__ / __EYECS__ / __EYEDLL__ 换成实际的
const PS_EYE_SRC = String.raw`
# ---------- 慧眼：快速截屏 + 指纹、快速读控件（LgEye，单独编译：它编不过也不影响上面的 LgPc） ----------
$script:eyeOk = $false; $script:eyeErr = ''
$eyeCs = '__EYECS__'
$eyeDll = '__EYEDLL__'
try {
  Add-Type -AssemblyName System.Drawing
  $eyeLoaded = $false
  if ($eyeDll -and (Test-Path -LiteralPath $eyeDll)) { try { Add-Type -Path $eyeDll; $eyeLoaded = $true } catch { } }
  if (-not $eyeLoaded) {
    if (-not ($eyeCs -and (Test-Path -LiteralPath $eyeCs))) { throw 'no eye source' }
    Add-Type -Path $eyeCs -ReferencedAssemblies ($refs + @([System.Drawing.Bitmap].Assembly.Location)) -IgnoreWarnings
  }
  [LgEye]::Init(__PID__)
  $script:eyeOk = $true
} catch { $script:eyeErr = 'eye: ' + [string]$_.Exception.Message }
# ---------- 慧眼：Windows 自带的 OCR（Windows.Media.Ocr，第一次用到时才加载） ----------
$script:ocr = $null; $script:ocrErr = ''; $script:ocrLang = ''; $script:ocrMax = 0; $script:ocrTried = $false; $script:asTask = $null
function Lg-Js([string]$s) {
  if ($script:eyeOk) { return [LgEye]::Js($s) }
  if ($s -eq $null) { return '""' }
  $b = New-Object System.Text.StringBuilder
  [void]$b.Append('"')
  foreach ($ch in $s.ToCharArray()) {
    $c = [int]$ch
    if ($c -eq 34) { [void]$b.Append('\"') } elseif ($c -eq 92) { [void]$b.Append('\\') } elseif ($c -lt 32) { [void]$b.Append(('\u{0:x4}' -f $c)) } else { [void]$b.Append($ch) }
  }
  [void]$b.Append('"')
  return $b.ToString()
}
function Init-Ocr {
  if ($script:ocrTried) { return }
  $script:ocrTried = $true
  try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    try { $null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime] } catch { }
    try { $null = [Windows.Storage.Streams.RandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime] } catch { }
    try { $null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Foundation, ContentType = WindowsRuntime] } catch { }
    try { $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime] } catch { }
    try { $null = [Windows.Globalization.Language, Windows.Foundation, ContentType = WindowsRuntime] } catch { }
    $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
    $gen = 'IAsyncOperation' + [char]96 + '1'
    $script:asTask = @([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq $gen })[0]
    if ($script:asTask -eq $null) { $script:ocrErr = 'no AsTask'; return }
    $e = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
    if ($e -eq $null) {
      foreach ($t in @('zh-Hans-CN', 'zh-CN', 'zh-Hans', 'en-US')) {
        try { $l = [Windows.Globalization.Language]::new($t); if ([Windows.Media.Ocr.OcrEngine]::IsLanguageSupported($l)) { $e = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($l); if ($e -ne $null) { break } } } catch { }
      }
    }
    if ($e -eq $null) { $script:ocrErr = 'ocr: no language pack'; return }
    $script:ocr = $e
    try { $script:ocrLang = [string]$e.RecognizerLanguage.LanguageTag } catch { }
    try { $script:ocrMax = [int][Windows.Media.Ocr.OcrEngine]::MaxImageDimension } catch { $script:ocrMax = 0 }
  } catch { $script:ocrErr = 'ocr: ' + [string]$_.Exception.Message }
}
function Lg-Await($op, [Type]$t) {
  $task = $script:asTask.MakeGenericMethod($t).Invoke($null, @($op))
  $null = $task.Wait(20000)
  if (-not $task.IsCompleted) { throw 'ocr timeout' }
  return $task.Result
}
# 认一张图里的字：一行一行，每行带每个词的框（图上的像素坐标）
function Lg-OcrFile([string]$path) {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $f = Lg-Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($path)) ([Windows.Storage.StorageFile])
  $st = Lg-Await ($f.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $w = 0; $h = 0; $res = $null
  try {
    $dec = Lg-Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($st)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bm = Lg-Await ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $w = $bm.PixelWidth; $h = $bm.PixelHeight
    $res = Lg-Await ($script:ocr.RecognizeAsync($bm)) ([Windows.Media.Ocr.OcrResult])
    try { $bm.Dispose() } catch { }
  } finally { try { $st.Dispose() } catch { } }
  $sb = New-Object System.Text.StringBuilder
  $first = $true
  foreach ($ln in $res.Lines) {
    $ws = New-Object System.Text.StringBuilder
    $x0 = 1e9; $y0 = 1e9; $x1 = -1e9; $y1 = -1e9; $wf = $true
    foreach ($wd in $ln.Words) {
      $r = $wd.BoundingRect
      if ($r.X -lt $x0) { $x0 = $r.X }
      if ($r.Y -lt $y0) { $y0 = $r.Y }
      if (($r.X + $r.Width) -gt $x1) { $x1 = $r.X + $r.Width }
      if (($r.Y + $r.Height) -gt $y1) { $y1 = $r.Y + $r.Height }
      if (-not $wf) { [void]$ws.Append(',') }
      $wf = $false
      [void]$ws.Append('[' + (Lg-Js ([string]$wd.Text)) + ',' + [int]$r.X + ',' + [int]$r.Y + ',' + [int]$r.Width + ',' + [int]$r.Height + ']')
    }
    if ($x1 -lt $x0) { continue }
    if (-not $first) { [void]$sb.Append(',') }
    $first = $false
    [void]$sb.Append('{"t":' + (Lg-Js ([string]$ln.Text)) + ',"x":' + [int]$x0 + ',"y":' + [int]$y0 + ',"w":' + [int]($x1 - $x0) + ',"h":' + [int]($y1 - $y0) + ',"ws":[' + $ws.ToString() + ']}')
  }
  return '{"w":' + $w + ',"h":' + $h + ',"ms":' + $sw.ElapsedMilliseconds + ',"lines":[' + $sb.ToString() + ']}'
}
# 有 x/y/w/h：先从 LgEye 上一次截的屏里裁那一块（放大 scale 倍）存成 BMP 再认；没有：认 JS 写好的那张图
function Lg-Ocr($q) {
  Init-Ocr
  if ($script:ocr -eq $null) { throw ('ocr unavailable: ' + $script:ocrErr) }
  $file = [string]$q.file
  if ($q.w -ne $null) {
    if (-not $script:eyeOk) { throw 'eye unavailable' }
    [LgEye]::SaveRegion($file, [int]$q.x, [int]$q.y, [int]$q.w, [int]$q.h, [double]$q.scale)
  }
  return (Lg-OcrFile $file)
}
# 手：把文件放进剪贴板（「复制文件」那种），聊天软件里 Ctrl+V 就是发文件
function Lg-ClipFiles($paths) {
  $list = @($paths | Where-Object { $_ -and (Test-Path -LiteralPath ([string]$_)) } | ForEach-Object { [string]$_ })
  if ($list.Count -eq 0) { throw 'no such file' }
  try {
    Add-Type -AssemblyName System.Windows.Forms
    $sc = New-Object System.Collections.Specialized.StringCollection
    foreach ($p in $list) { [void]$sc.Add($p) }
    [System.Windows.Forms.Clipboard]::SetFileDropList($sc)
  } catch { Set-Clipboard -Path $list }
  return 'true'
}
function Lg-Caps {
  Init-Ocr
  $e = 'false'; if ($script:eyeOk) { $e = 'true' }
  $o = 'false'; if ($script:ocr -ne $null) { $o = 'true' }
  $sf = 'false'; if ($script:safeOk) { $sf = 'true' }
  return '{"eye":' + $e + ',"ocr":' + $o + ',"safe":' + $sf + ',"lang":' + (Lg-Js $script:ocrLang) + ',"max":' + [int]$script:ocrMax + ',"err":' + (Lg-Js (($script:eyeErr + ' ' + $script:ocrErr + ' ' + $script:safeErr).Trim())) + '}'
}
`;
const psq = (v) => String(v == null ? "" : v).replace(/'/g, "''");
const PS_EYE = (pid, f = {}) => PS_EYE_SRC.replace("__PID__", String(Number(pid) || 0)).replace("__EYECS__", psq(f.eyeCs)).replace("__EYEDLL__", psq(f.eyeDll));

const PS = (pid, f = {}) => `
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
$refs = @([System.Windows.Automation.AutomationElement].Assembly.Location, [System.Windows.Automation.ControlType].Assembly.Location, [System.Windows.Rect].Assembly.Location)
$pcDll = '${psq(f.pcDll)}'
$lgpcLoaded = $false
if ($pcDll -and (Test-Path -LiteralPath $pcDll)) { try { Add-Type -Path $pcDll; $lgpcLoaded = $true } catch { } }
if (-not $lgpcLoaded) {
Add-Type -TypeDefinition @'
${CS}
'@ -ReferencedAssemblies $refs
}
[LgPc]::Init(${pid})
${PS_EYE(pid, f)}
# ---------- 手的安全小工具（LgSafe，单独编译：编不过也不影响上面的） ----------
$script:safeOk = $false; $script:safeErr = ''
$safeCs = '${psq(f.safeCs)}'
$safeDll = '${psq(f.safeDll)}'
try {
  $safeLoaded = $false
  if ($safeDll -and (Test-Path -LiteralPath $safeDll)) { try { Add-Type -Path $safeDll; $safeLoaded = $true } catch { } }
  if (-not $safeLoaded) {
    if (-not ($safeCs -and (Test-Path -LiteralPath $safeCs))) { throw 'no safe source' }
    Add-Type -Path $safeCs -IgnoreWarnings
  }
  $script:safeOk = $true
} catch { $script:safeErr = 'safe: ' + [string]$_.Exception.Message }
# 截屏、认字、读控件都在这个线程上：让它比别的软件低一档，电脑忙的时候先让要操作的软件跑（钩子线程另外是最高）
try { [System.Threading.Thread]::CurrentThread.Priority = [System.Threading.ThreadPriority]::BelowNormal } catch { }
$ErrorActionPreference = 'Continue'
[Console]::Out.WriteLine('LGPC_READY')
$parent = ${pid}
$lastChk = [Environment]::TickCount
function Reply($id, $ok, $data) {
  if ($ok) { [Console]::Out.WriteLine('LGPC ' + '{"id":' + $id + ',"ok":true,"data":' + $data + '}') }
  else { $m = ([string]$data) -replace '\\\\', '\\\\' -replace '"', '\\"' -replace "[\\r\\n\\t]", ' '; [Console]::Out.WriteLine('LGPC ' + '{"id":' + $id + ',"ok":false,"err":"' + $m + '"}') }
  [Console]::Out.Flush()
}
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($line -eq $null) { break }
  $tk = [Environment]::TickCount
  if ([Math]::Abs($tk - $lastChk) -gt 2000) { $lastChk = $tk; if (-not (Get-Process -Id $parent -ErrorAction SilentlyContinue)) { break } }
  $q = $null
  try { $q = ConvertFrom-Json -InputObject $line } catch { continue }
  try {
    switch ($q.op) {
      'windows' { Reply $q.id $true ([LgPc]::Windows()) }
      'focus'   { if ($script:safeOk) { Reply $q.id $true ([string]([LgSafe]::Focus([long]$q.hwnd))).ToLower() } else { Reply $q.id $true ([string]([LgPc]::Focus([long]$q.hwnd))).ToLower() } }
      'place'   { if ($script:safeOk) { Reply $q.id $true ([string]([LgSafe]::Place([long]$q.hwnd, [int]$q.x, [int]$q.y, [int]$q.w, [int]$q.h))).ToLower() } else { Reply $q.id $true 'false' } }
      'alive'   { if ($script:safeOk) { Reply $q.id $true ([string]([LgSafe]::Alive([long]$q.hwnd, [int]$q.ms))) } else { Reply $q.id $true '1' } }
      'ui'      { Reply $q.id $true ([LgPc]::Ui([long]$q.hwnd, [int]$q.max, [string]$q.find)) }
      'uiall'   { Reply $q.id $true ([LgPc]::UiAll([int]$q.max)) }
      'winrect' { Reply $q.id $true ([LgPc]::Rect([long]$q.hwnd)) }
      'caps'    { Reply $q.id $true (Lg-Caps) }
      'frame'   { Reply $q.id $true ([LgEye]::Frame([string]$q.file, [int]$q.tile, [int]$q.stride)) }
      'hashes'  { Reply $q.id $true ([LgEye]::GrabHashes([int]$q.tile, [int]$q.stride)) }
      'ocr'     { Reply $q.id $true (Lg-Ocr $q) }
      'uifast'  { Reply $q.id $true ([LgEye]::UiFast([long]$q.hwnd, [int]$q.max, [int]$q.scopes, [int]$q.ms)) }
      'watch'   { if ([bool]$q.on) { Reply $q.id $true ([LgHook]::Start()) } else { Reply $q.id $true ([LgHook]::Stop()) } }
      'cursor'  { Reply $q.id $true ([LgPc]::Stat()) }
      'clipfiles' { Reply $q.id $true (Lg-ClipFiles $q.paths) }
      'input'   {
        $slept = 0; $sf = 0; $held = @{}
        [LgPc]::ResetStat()
        try {
          foreach ($e in $q.ev) {
            switch ($e.t) {
              'move'  { [LgPc]::Move([double]$e.x, [double]$e.y) }
              'moveq' { if ($script:safeOk) { if (-not [LgSafe]::MoveQ([double]$e.x, [double]$e.y)) { $sf++ } } else { [LgPc]::Move([double]$e.x, [double]$e.y) } }
              'down'  { [LgPc]::Move([double]$e.x, [double]$e.y); [LgPc]::Btn([int]$e.b, $true) }
              'up'    { [LgPc]::Move([double]$e.x, [double]$e.y); [LgPc]::Btn([int]$e.b, $false); Start-Sleep -Milliseconds 12 }
              'wheel' { [LgPc]::Wheel([int]$e.d) }
              'key'   { $vk = [int]$e.vk; $dn = [bool]$e.down; if ($dn) { $held[$vk] = $true } else { $held.Remove($vk) }; if ($script:safeOk) { if (-not [LgSafe]::Key($vk, $dn)) { $sf++ } } else { [LgPc]::Key($vk, $dn) } }
              'text'  { [LgPc]::Text([string]$e.s) }
              'sleep' { if ($slept -lt 8000) { $m = [int]$e.ms; if ($m -gt 0) { Start-Sleep -Milliseconds $m; $slept += $m } } }
            }
          }
        } finally {
          # 这一批里按下去的键一定松开（中途出错也一样）：Ctrl / Alt / Win 卡在按下的状态，后面老师一按键全乱套
          foreach ($k in @($held.Keys)) { if ($script:safeOk) { [void][LgSafe]::Key([int]$k, $false) } else { [LgPc]::Key([int]$k, $false) } }
        }
        Reply $q.id $true ([LgPc]::Stat().Replace('{"failed":', '{"safeFailed":' + $sf + ',"failed":'))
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
if ($script:safeOk) { [void][LgSafe]::ReleaseHeld() } else { [LgPc]::Release() }
`;

// 注入器的回报 → { sent, failed, err, moveMiss, cursor, fgElev, selfElev }；老版本注入器只回 true，就当不知道（不报错）
function statOf(r, sent) {
  if (!r || typeof r !== "object") return { sent, failed: 0, moveMiss: 0, unknown: true };
  const num = (v) => (Number.isFinite(+v) ? +v : 0);
  const cur = r.cx != null && r.cy != null && Number.isFinite(+r.cx) && Number.isFinite(+r.cy) ? { x: +r.cx, y: +r.cy } : null;
  return { sent, failed: num(r.failed) + num(r.safeFailed), err: num(r.err), moveMiss: num(r.moveMiss), cursor: cur, fgElev: r.fgElev == null ? -1 : num(r.fgElev), selfElev: r.selfElev == null ? -1 : num(r.selfElev) };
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

// 编译缓存：C# 源码写成 .cs（带 BOM：中文系统上编译器才按 UTF-8 读），按源码指纹起名；DLL 编好以后下次直接加载
function cachePaths(dir) {
  const fs = require("fs"), path = require("path"), crypto = require("crypto");
  const H = (t) => crypto.createHash("sha1").update(t).digest("hex").slice(0, 12);
  const hp = H(CS), he = H(EYE), hs = H(SAFE);
  const f = { dir, pcCs: path.join(dir, `lgpc-${hp}.cs`), pcDll: path.join(dir, `lgpc-${hp}.dll`), eyeCs: path.join(dir, `lgeye-${he}.cs`), eyeDll: path.join(dir, `lgeye-${he}.dll`), safeCs: path.join(dir, `lgsafe-${hs}.cs`), safeDll: path.join(dir, `lgsafe-${hs}.dll`) };
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {}
  for (const [k, src] of [["pcCs", CS], ["eyeCs", EYE], ["safeCs", SAFE]]) { try { if (!fs.existsSync(f[k])) fs.writeFileSync(f[k], "\ufeff" + src, "utf8"); } catch (e) {} }
  return f;
}
// 后台把 C# 编成 DLL（另开一个 PowerShell，编到临时名字，JS 等它退出再改成正式名字：编到一半断了也不会留下坏的 DLL）
function buildScript(jobs) {
  const lines = ["$ErrorActionPreference = 'Stop'", "Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase, System.Drawing",
    "$refs = @([System.Windows.Automation.AutomationElement].Assembly.Location, [System.Windows.Automation.ControlType].Assembly.Location, [System.Windows.Rect].Assembly.Location)"];
  for (const j of jobs) lines.push(`try { Add-Type -Path '${psq(j.cs)}' -ReferencedAssemblies ($refs${j.drawing ? " + @([System.Drawing.Bitmap].Assembly.Location)" : ""}) -OutputAssembly '${psq(j.tmp)}' -OutputType Library -IgnoreWarnings } catch { }`);
  return lines.join("\r\n") + "\r\n";
}

function create(o = {}) {
  const log = o.log || (() => {});
  const isWin = (o.platform || process.platform) === "win32";
  let p = null, buf = "", seq = 0, ready = null, lastSize = null, cache = null, capsP = null, frameSeq = 0, ocrSeq = 0;
  const wait = new Map();
  const userCbs = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { try { fn(); } catch (e) {} }, ms); if (t.unref) t.unref(); };
  const fsx = require("fs"), pathx = require("path"), osx = require("os");
  const paths = () => cache || (cache = cachePaths(o.cacheDir || pathx.join(process.env.LOCALAPPDATA || osx.tmpdir(), "LaoXiaoZhi", "pc-cache")));
  // 临时文件放在长路径的临时文件夹（8.3 短路径有的 Windows 接口不认）
  const tmp = () => { try { return fsx.realpathSync.native(osx.tmpdir()); } catch (e) { return osx.tmpdir(); } };
  function buildCache() {
    if (o.cacheDll === false || o.spawn || !isWin) return;   // 测试里（假的 PowerShell）不编
    const f = paths(), jobs = [];
    if (!fsx.existsSync(f.pcDll)) jobs.push({ cs: f.pcCs, dll: f.pcDll, tmp: f.pcDll + "." + process.pid + ".tmp.dll" });
    if (!fsx.existsSync(f.eyeDll)) jobs.push({ cs: f.eyeCs, dll: f.eyeDll, tmp: f.eyeDll + "." + process.pid + ".tmp.dll", drawing: true });
    if (f.safeDll && !fsx.existsSync(f.safeDll)) jobs.push({ cs: f.safeCs, dll: f.safeDll, tmp: f.safeDll + "." + process.pid + ".tmp.dll" });
    if (!jobs.length) return;
    const ps1 = pathx.join(tmp(), `lgbuild-${process.pid}.ps1`);
    try { fsx.writeFileSync(ps1, "\ufeff" + buildScript(jobs), "utf8"); } catch (e) { return; }
    let b; try { b = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", ps1], { windowsHide: true, stdio: "ignore" }); } catch (e) { return; }
    b.on("error", () => {});
    b.on("exit", () => {
      for (const j of jobs) { try { if (fsx.existsSync(j.tmp) && fsx.statSync(j.tmp).size > 2048) fsx.renameSync(j.tmp, j.dll); else fsx.rmSync(j.tmp, { force: true }); } catch (e) { try { fsx.rmSync(j.tmp, { force: true }); } catch (x) {} } }
      try { fsx.rmSync(ps1, { force: true }); } catch (e) {}
      log("操作电脑：编译缓存" + (jobs.every((j) => fsx.existsSync(j.dll)) ? "好了，下次启动更快" : "没编成（不影响使用）"));
    });
  }
  function start() {
    if (ready) return ready;
    ready = new Promise((resolve, reject) => {
      // 脚本写成临时 .ps1（带 BOM：Windows PowerShell 5.1 才按 UTF-8 读里面的中文），标准输入留给一行一行的请求
      const fs = require("fs"), path = require("path"), os = require("os");
      const file = path.join(os.tmpdir(), `lgpc-${process.pid}.ps1`);
      try { fs.writeFileSync(file, "\ufeff" + PS(process.pid, paths()), "utf8"); } catch (e) { reject(e); return; }
      p = (o.spawn || spawn)("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
      // 第一次启动要现编译两段 C#（低配电脑上十几秒）；编好存成 DLL 以后，下次一两秒就起来
      const t = setTimeout(() => reject(new Error("操作电脑的小程序 45 秒没启动起来")), 45000);
      p.stdout.on("data", (d) => {
        buf += d.toString("utf8");
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (line === "LGPC_READY") { clearTimeout(t); resolve(); later(buildCache, 8000); continue; }
          if (line.startsWith("LGEV ")) { let ev; try { ev = JSON.parse(line.slice(5)); } catch (e) { continue; } for (const cb of userCbs) { try { cb(ev); } catch (e) {} } continue; }   // 老师的手（钩子推过来的）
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
  const capsFn = () => capsP || (capsP = req("caps", {}, 45000).catch((e) => { capsP = null; return { eye: false, ocr: false, err: String(e.message || e) }; }));
  // ---------- 意图层：透明、点不到（鼠标穿过去）、不抢焦点、盖住整个主屏幕 ----------
  //   默认不再设「截屏看不见」（WDA_EXCLUDEFROMCAPTURE）：全屏 + 透明 + 点不穿 + 截屏看不见，在双显卡笔记本上可能整块显示成黑的，
  //   而且和作弊外挂的悬浮层一模一样，有的软件会专门查这种窗口。现在是动手前收起（core/hand.js 管）、慧眼截屏时不看提示条那块；
  //   真要一直亮着可以显式打开（o.captureSafe = true，要 Windows 10 2004 / 19041 以后）
  //   显卡出问题（GPU 进程崩了、没有显卡合成）时意图层自己关掉：透明窗口这时候会画成一整块黑
  const winBuild = () => { if (!isWin) return 0; const m = /^10\.0\.(\d+)/.exec(require("os").release()); return m ? +m[1] : 0; };
  const captureSafe = () => o.captureSafe === true && (!!o.intentLayer || winBuild() >= 19041);
  let overlayOff = o.overlay === false ? "关掉了" : "";   // 不为空：意图层不开（原因）
  const Elec = () => { if (o.electron) return o.electron; try { return require("electron"); } catch (e) { return null; } };
  function overlayCheck() {
    if (overlayOff) return false;
    const E = Elec(); if (!E || !E.app) return true;
    try {
      const g = E.app.getGPUFeatureStatus ? E.app.getGPUFeatureStatus() : null;
      if (g && g.gpu_compositing && !/^enabled/.test(String(g.gpu_compositing))) { overlayOff = "这台电脑没有显卡合成（" + g.gpu_compositing + "），透明窗口可能画成一块黑"; log("手：" + overlayOff + "，意图层不开"); return false; }
    } catch (e) {}
    return true;
  }
  let gpuHooked = false;
  function watchGpu() {
    if (gpuHooked) return; gpuHooked = true;
    const E = Elec(); if (!E || !E.app || !E.app.on) return;
    try {
      E.app.on("child-process-gone", (ev, d) => {
        if (!d || d.type !== "GPU") return;
        overlayOff = "显卡进程出问题了（" + (d.reason || "gone") + "）";
        log("手：" + overlayOff + "，意图层马上关掉，这次不再开");
        try { if (intentWin && !intentWin.isDestroyed()) intentWin.destroy(); } catch (e) {}
        intentWin = null; intentReady = false; intentQ = [];
      });
    } catch (e) {}
  }
  let intentWin = null, intentReady = false, intentQ = [], hooksOff = o.hooks === false;
  function intentLayer() {
    if (!overlayCheck()) return null;
    watchGpu();
    if (o.intentLayer) return o.intentLayer;   // 测试替身
    let E; try { E = require("electron"); } catch (e) { return null; }
    if (intentWin && !intentWin.isDestroyed()) return intentWin;
    const B = E.screen.getPrimaryDisplay().bounds, path = require("path");
    intentWin = new E.BrowserWindow({ x: B.x, y: B.y, width: B.width, height: B.height, frame: false, transparent: true, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
      focusable: false, skipTaskbar: true, hasShadow: false, alwaysOnTop: true, show: false, backgroundColor: "#00000000", webPreferences: { contextIsolation: true, sandbox: true } });
    intentWin.setAlwaysOnTop(true, "screen-saver");
    intentWin.setIgnoreMouseEvents(true);
    if (captureSafe()) { try { intentWin.setContentProtection(true); } catch (e) {} }
    intentReady = false;
    intentWin.loadFile(path.join(__dirname, "renderer", "intent.html")).then(() => {
      intentReady = true;
      if (intentWin && !intentWin.isDestroyed()) { intentWin.showInactive(); for (const js of intentQ.splice(0)) intentWin.webContents.executeJavaScript(js).catch(() => {}); }
    }).catch(() => {});
    return intentWin;
  }
  function intent(ev) {
    const w = intentLayer(); if (!w) return false;
    if (o.intentLayer) { try { w.send(ev); } catch (e) {} return true; }
    const js = `window.lgIntent && window.lgIntent(${JSON.stringify(ev)})`;
    if (!intentReady) { intentQ.push(js); if (intentQ.length > 30) intentQ.shift(); return true; }
    if (!w.isVisible()) w.showInactive();
    w.webContents.executeJavaScript(js).catch(() => {});
    return true;
  }
  function intentHide() { if (o.intentLayer) { try { o.intentLayer.send({ op: "clear", all: true }); } catch (e) {} return; } if (intentWin && !intentWin.isDestroyed()) { if (intentReady) intentWin.webContents.executeJavaScript("window.lgIntent && window.lgIntent({op:'clear',all:true})").catch(() => {}); intentWin.hide(); } }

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
  //   opt.quiet：主动帮忙（老师在忙自己的）时不把捞小智缩下去，做完也不弹回来
  function busy(say, opt) { if (!hidden && !(opt && opt.quiet)) { hidden = true; try { hideSelf(); } catch (e) {} } try { bar(say || "操作中"); } catch (e) {} }
  function idle() { try { bar(null); } catch (e) {} try { intentHide(); } catch (e) {} if (hidden) { hidden = false; try { showSelf(); } catch (e) {} } }
  // ---------- 截屏限速：两次整屏截图之间至少隔一会儿（截一次越慢，隔得越久） ----------
  //   整屏截图要显卡把画面拷回内存；等画面稳的时候连着截，低配电脑的显卡会被拖住，要操作的软件跟着卡、严重了显卡驱动重启黑屏一下
  const gs = { last: 0, ema: 25, n: 0, waits: 0, waitMs: 0, asides: 0, asideSkips: 0 };
  async function grabbing(fn) {
    const gap = Math.max(o.minGrabGap == null ? 80 : o.minGrabGap, gs.ema * 2.5), w = gs.last + gap - Date.now();
    if (w > 0) { gs.waits++; gs.waitMs += w; await new Promise((r) => setTimeout(r, w)); }
    const t0 = Date.now();
    try { return await fn(); } finally { gs.n++; gs.ema = gs.ema * 0.7 + (Date.now() - t0) * 0.3; gs.last = Date.now(); }
  }
  // 点鼠标的时候提示条先让开（不然正好点在它上面）——只有点的地方真在提示条上才让开：以前每点一下都把它藏起来再放出来，窗口来回闪
  function underBar(c) {
    if (!barWin || barWin.isDestroyed() || !barWin.isVisible()) return false;
    try {
      const E = Elec(), B = E.screen.getPrimaryDisplay().bounds, b = barWin.getBounds(), m = 12;
      return c.some((e) => (e.t === "down" || e.t === "up") && e.x * B.width + B.x >= b.x - m && e.x * B.width + B.x <= b.x + b.width + m && e.y * B.height + B.y >= b.y - m && e.y * B.height + B.y <= b.y + b.height + m);
    } catch (e) { return true; }
  }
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
    // 把窗口放进一块地方（屏幕像素；操控台的舞台）：只挪位置和大小，不抢焦点
    place: async (id, r) => { const c = await capsFn(); if (!c.safe || !r || !(r.w > 0 && r.h > 0)) return false; return !!(await req("place", { hwnd: Number(id) || 0, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) })); },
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
    // ---------- 慧眼 ----------
    caps: () => capsFn(),
    // ---------- 手 ----------
    handCaps: async () => { const c = await capsFn(); let el = !!o.intentLayer; if (!el) { try { require("electron"); el = true; } catch (e) {} } return { overlay: isWin && el && overlayCheck(), captureSafe: captureSafe(), hooks: !!c.eye && !hooksOff }; },
    // 排查用：单独关掉 / 打开意图层、钩子（core/pc.js 的 pc_health）
    setOverlay: (on) => { if (on) { if (/关掉了/.test(overlayOff)) overlayOff = ""; } else { overlayOff = "关掉了"; intentHide(); } return !overlayOff; },
    setHooks: (on) => { hooksOff = !on; if (hooksOff) req("watch", { on: false }, 6000).catch(() => {}); return !hooksOff; },
    alive: async (id = 0, ms = 250) => { const c = await capsFn(); if (!c.safe) return 1; const v = +(await req("alive", { hwnd: Number(id) || 0, ms: Math.max(20, Math.min(2000, ms | 0)) }, ms + 4000)); return Number.isFinite(v) ? v : 1; },
    health: () => ({ grabs: gs.n, grabMs: Math.round(gs.ema), grabWaits: gs.waits, grabWaitMs: gs.waitMs, overlay: overlayOff || "开着", captureSafe: captureSafe(), hooks: hooksOff ? "关掉了" : "开着", asideSkips: gs.asideSkips, asides: gs.asides }),
    intent: (ev) => intent(ev),
    watch: async (on) => req("watch", { on: !!on }, 6000),
    onUser: (cb) => { if (typeof cb === "function") userCbs.add(cb); },
    clipFiles: async (paths) => req("clipfiles", { paths: (paths || []).map(String).slice(0, 20) }, 10000),
    cursor: async () => statOf(await req("cursor", {}, 5000), 0),
    frame: async (a = {}) => {
      const file = pathx.join(tmp(), `lgframe-${process.pid}-${frameSeq++ % 2}.raw`);
      const r = await grabbing(() => req("frame", { file, tile: a.tile || 32, stride: a.stride || 2 }, 15000));
      const data = fsx.readFileSync(r.file || file);
      if (data.length < r.w * r.h * 4) throw new Error("截屏文件不完整");
      return { ...r, data };
    },
    hashes: async (a = {}) => grabbing(() => req("hashes", { tile: a.tile || 32, stride: a.stride || 2 }, 8000)),
    ocr: async (rect, scale = 1) => req("ocr", { file: pathx.join(tmp(), `lgocr-${process.pid}-${ocrSeq++ % 2}.bmp`), x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.w), h: Math.round(rect.h), scale: Number(scale) || 1 }, 30000),
    ocrFile: async (file) => req("ocr", { file: String(file) }, 30000),
    uiFast: async (a = {}) => { const ms = Math.max(500, Math.min(8000, a.ms || 2500)); return req("uifast", { hwnd: Number(a.hwnd) || 0, max: Math.min(600, a.max || 300), scopes: a.scopes || 1, ms }, ms + 8000); },
    // 屏幕上不看的地方：「捞小智正在操作电脑」提示条（0～1，对应主屏幕）
    mask: () => {
      try {
        const out = [], d = require("electron").screen.getPrimaryDisplay(), B = d.bounds;
        if (barWin && !barWin.isDestroyed()) { const b = barWin.getBounds(); out.push({ x: (b.x - B.x) / B.width, y: (b.y - B.y) / B.height, w: b.width / B.width, h: b.height / B.height }); }
        // 老 Windows 上意图层会被截进去：它的提示条（顶上中间）不看
        if (!captureSafe() && intentWin && !intentWin.isDestroyed() && intentWin.isVisible()) out.push({ x: 0.5 - 340 / B.width, y: 40 / B.height, w: 680 / B.width, h: 70 / B.height });
        return out;
      } catch (e) { return []; }
    },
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
      const mouse = c.some((e) => e.t === "down" || e.t === "up");
      if (mouse && barWin) { if (underBar(c)) gs.asides++; else gs.asideSkips++; }
      const r = mouse && underBar(c) ? await aside(() => req("input", { ev: c }, 60000)) : await req("input", { ev: c }, 60000);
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
    close() {
      idle(); if (p) { try { p.stdin.end(); } catch (e) {} const q = p; setTimeout(() => { try { q.kill(); } catch (e) {} }, 1500); }
      for (const n of [0, 1]) for (const f of [`lgframe-${process.pid}-${n}.raw`, `lgocr-${process.pid}-${n}.bmp`]) { try { fsx.rmSync(pathx.join(tmp(), f), { force: true }); } catch (e) {} }
    },
  };
}

module.exports = { create, bestApp, clean, statOf, BUILTIN, CS, PS, EYE, SAFE, PS_EYE, cachePaths, buildScript };
