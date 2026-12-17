// 捞小智「操作电脑」在 Windows 上真正动手的那一层（core/pc.js 的 driver）：
//   · 开一个 PowerShell 小程序（父进程没了它自己退出），一行一个请求、一行一个回答：
//       windows 列出开着的窗口；focus 切到前面；ui 读最前面窗口里能点的东西（Windows 自带的 UI Automation：按钮、输入框、链接、列表项…和它们的位置）；
//       input 动鼠标、按键、打字（SendInput，中文按 Unicode 字符送）；apps 开始菜单里的程序（Get-StartApps，商店应用也有）
//   · 截屏用 Electron 的 desktopCapturer（只截主屏幕；坐标都是 0～1 的比例，对应主屏幕，和截图对得上）
//   · 打开：网址 → 系统浏览器；文件 / 文件夹 → 系统默认程序；程序名 → 开始菜单里找最像的那个
//   · 动手的时候：捞小智自己的窗口缩下去（不挡住要点的东西），屏幕上方一条「捞小智正在操作电脑 · 停下」；停了 / 一会儿没动作就恢复
//   · 慧眼（core/sight*.js）用的眼睛（LgEye，单独编译，编不过只是没有这些本事，原来的都照常）：
//       caps 有哪些本事；stream 视网膜（LgRetina：屏幕当视频流看，画面变了才推一帧「LGFR …」，像素只同步变过的行）；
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
    else if (e.t === "down" || e.t === "up") out.push({ t: e.t, b: [0, 1, 2].includes(+e.b) ? +e.b : 0, x: num(e.x, 0, 1), y: num(e.y, 0, 1), ...(e.via === "post" ? { via: "post" } : {}) });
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
  [DllImport("user32.dll", SetLastError = true)] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint RegisterWindowMessage(string s);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll", EntryPoint = "IsZoomed")] static extern bool IsZoomedW(IntPtr h);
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
  // 落点下面那个窗口的进程是不是管理员身份（摸一摸先告诉是哪个进程）；捞小智自己是不是
  public static int ElevOf(long pid) { return pid <= 0 ? -1 : Elev((uint)pid); }
  // 我们发的东西它收不收得到（UIPI）：往那个窗口投一条自己注册的空消息——Windows 拦下来（拒绝访问）就是权限比我们高，模拟的点击也会被悄悄扔掉。
  //   比查令牌可靠：普通程序打不开管理员程序的令牌，查令牌只会得到「不知道」；投消息被拦是确定的。没人处理这条消息，投过去也什么都不发生
  static uint probeMsg;
  public static int Uipi(long hwnd) {
    if (hwnd == 0) return -1;
    if (probeMsg == 0) probeMsg = RegisterWindowMessage("LgUipiProbe");
    if (PostMessage(new IntPtr(hwnd), probeMsg, IntPtr.Zero, IntPtr.Zero)) return 0;
    return Marshal.GetLastWin32Error() == 5 ? 1 : -1;
  }
  public static int SelfElev() { return selfElev; }
  public static string Stat() {
    PT c; bool g = GetCursorPos(out c);
    return "{\\"failed\\":" + failed + ",\\"err\\":" + lastErr + ",\\"moveMiss\\":" + moveMiss +
      ",\\"cx\\":" + (g ? N((double)c.X / Math.Max(1, SW - 1)) : "null") + ",\\"cy\\":" + (g ? N((double)c.Y / Math.Max(1, SH - 1)) : "null") +
      ",\\"fgElev\\":" + FgElev() + ",\\"fgUipi\\":" + Uipi(GetForegroundWindow().ToInt64()) + ",\\"selfElev\\":" + selfElev + "}";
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
  // 打字：一个字一个字按 Unicode 送（KEYEVENTF_UNICODE）。
  //   先松开 Shift / Ctrl / Alt / Win（还按着的话字母会变成快捷键、大写，看起来就是乱码）；
  //   一长串连着送时每个字之间歇 2 毫秒（微信这类软件一下子收太多会丢字、错位）；emoji 这种两个半字的一起送
  public static void Text(string s) {
    ReleaseHeld();
    for (int i = 0; i < s.Length; i++) {
      char ch = s[i];
      if (ch == '\\n') { Key(13, true); Key(13, false); continue; }
      if (ch == '\\r') continue;
      IN a = new IN(); a.type = 1; a.u.ki.wScan = ch; a.u.ki.dwFlags = 4; Send(a);
      IN b = new IN(); b.type = 1; b.u.ki.wScan = ch; b.u.ki.dwFlags = 4 | 2; Send(b);
      if (char.IsHighSurrogate(ch)) continue;
      if (s.Length > 1) System.Threading.Thread.Sleep(2);
    }
  }
  public static void Release() { foreach (int k in new int[] { 16, 17, 18, 91, 160, 161, 162, 163, 164, 165 }) Key(k, false); }
  // 只松开真按着的（没按着的键送「松开」，有的软件会当成按了一下 Alt，打开菜单栏）
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
  static void ReleaseHeld() { foreach (int k in new int[] { 16, 17, 18, 91, 92 }) if ((GetAsyncKeyState(k) & 0x8000) != 0) Key(k, false); }

  // ---------- 窗口 ----------
  static string Title(IntPtr h) { var s = new StringBuilder(512); GetWindowText(h, s, 512); return s.ToString(); }
  static string App(uint pid) { try { return Process.GetProcessById((int)pid).ProcessName; } catch { return ""; } }
  public static string Windows() { return Windows(false); }
  // all：连藏起来的主窗口也列（软件关到托盘里还在跑：微信、QQ……），标 hidden
  public static string Windows(bool all) {
    var b = new StringBuilder("["); IntPtr fg = GetForegroundWindow(); bool first = true; int z = 0;
    EnumWindows((h, l) => {
      bool vis = IsWindowVisible(h);
      if ((!vis && !all) || GetWindow(h, 4) != IntPtr.Zero) return true;               // 别的窗口带着的小窗口不要
      if ((GetWindowLong(h, -20) & 0x80) != 0) return true;                             // 工具窗口不要
      if (vis) { int cloaked = 0; try { DwmGetWindowAttribute(h, 14, out cloaked, 4); } catch { } if (cloaked != 0) return true; }   // 别的虚拟桌面上的、隐藏的商店应用
      string t = Title(h); if (t.Length == 0) return true;
      uint pid; GetWindowThreadProcessId(h, out pid); if (pid == self) return true;     // 捞小智自己的窗口不算
      if (!vis) { RC r0; if (!GetWindowRect(h, out r0) || r0.R - r0.L < 300 || r0.B - r0.T < 200) return true; }   // 藏着的：够大的才是主窗口（软件自己的小隐藏窗口不要）
      if (!first) b.Append(','); first = false;
      // 窗口的样子（窗口逻辑用）：最大化没有、第几层（0 = 最上面）、在屏幕哪块（0～1）
      RC rr; string pos = ""; if (GetWindowRect(h, out rr)) pos = ",\\"fx\\":" + N(rr.L / (double)SW) + ",\\"fy\\":" + N(rr.T / (double)SH) + ",\\"fw\\":" + N((rr.R - rr.L) / (double)SW) + ",\\"fh\\":" + N((rr.B - rr.T) / (double)SH);
      b.Append("{\\"id\\":" + h.ToInt64() + ",\\"title\\":" + J(t) + ",\\"app\\":" + J(App(pid)) + ",\\"active\\":" + (h == fg ? "true" : "false") + ",\\"min\\":" + (IsIconic(h) ? "true" : "false") + ",\\"max\\":" + (IsZoomedW(h) ? "true" : "false") + ",\\"z\\":" + (z++) + pos + (vis ? "" : ",\\"hidden\\":true") + "}");
      return true;
    }, IntPtr.Zero);
    return b.Append(']').ToString();
  }
  // 把藏到托盘里的窗口叫出来（不重新开一个，免得要重新登录），再切到前面
  // 窗口：6 最小化、3 最大化、9 还原（最大化 / 最小化的变回原来大小）
  public static bool WinCmd(long id, int cmd) {
    IntPtr h = new IntPtr(id); if (!IsWindow(h)) return false;
    if (cmd != 6 && cmd != 3 && cmd != 9) return false;
    ShowWindow(h, cmd);
    if (cmd != 6) { keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, 2, UIntPtr.Zero); BringWindowToTop(h); SetForegroundWindow(h); }
    return true;
  }
  public static bool Show(long id) {
    IntPtr h = new IntPtr(id); if (!IsWindow(h)) return false;
    if (!IsWindowVisible(h)) ShowWindow(h, 5);
    if (IsIconic(h)) ShowWindow(h, 9);
    return Focus(id);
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
      ",\\"id\\":" + h.ToInt64() + ",\\"title\\":" + J(Title(h)) + ",\\"self\\":" + (wpid == self ? "true" : "false") + ",\\"max\\":" + (IsZoomedW(h) ? "true" : "false") + "}";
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
  static int Collect(IntPtr h, string scope, int max, string find, bool desk, StringBuilder sb, int n0, int ms = 5000) {
    int n = n0;
    AutomationElement root; try { root = AutomationElement.FromHandle(h); } catch { return n; }
    var w = TreeWalker.ControlViewWalker; var st = new Stack<KeyValuePair<AutomationElement, int>>();
    st.Push(new KeyValuePair<AutomationElement, int>(root, 0));
    int seen = 0; var sw = Stopwatch.StartNew(); double W = SW, H = SH;
    string f = (find ?? "").ToLowerInvariant();
    while (st.Count > 0 && n - n0 < max && seen < 4000 && sw.ElapsedMilliseconds < ms) {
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
  public static string Ui(long id, int max, string find, int ms) {
    IntPtr h = id != 0 ? new IntPtr(id) : GetForegroundWindow();
    if (h == IntPtr.Zero) return "{\\"window\\":\\"\\",\\"items\\":[]}";
    var sb = new StringBuilder(); Collect(h, "window", max, find, false, sb, 0, ms > 0 ? ms : 5000);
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
// 慧眼（core/sight*.js）在 Windows 上的眼睛：视网膜（LgRetina，屏幕当视频流看）、从快照里裁一块给 OCR、一次取回窗口里所有控件（UI Automation 缓存请求）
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

  // 认字用：从视网膜的快照（LgRetina，和 JS 那边看到的是同一张）里裁一块（scale 倍放大，小字认得准），存成 BMP
  public static void SaveRegion(string file, int x, int y, int w, int h, double scale) {
    if (!(scale > 0.05 && scale < 8)) scale = 1;
    using (var src = LgRetina.Crop(x, y, w, h)) {
      int ow = Math.Max(1, (int)Math.Round(src.Width * scale)), oh = Math.Max(1, (int)Math.Round(src.Height * scale));
      using (var o = new Bitmap(ow, oh, PixelFormat.Format24bppRgb)) {
        using (var g = Graphics.FromImage(o)) {
          g.InterpolationMode = scale > 1.01 ? System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic : System.Drawing.Drawing2D.InterpolationMode.HighQualityBilinear;
          g.PixelOffsetMode = System.Drawing.Drawing2D.PixelOffsetMode.HighQuality;
          g.DrawImage(src, new Rectangle(0, 0, ow, oh), new Rectangle(0, 0, src.Width, src.Height), GraphicsUnit.Pixel);
        }
        o.Save(file, ImageFormat.Bmp);
      }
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
// 视网膜（JS 那头是 core/sight-stream.js）：屏幕不再一张一张截，而是一条一直流进来的视频流。
//   · 先用 Windows 的桌面复制（Desktop Duplication，Windows 8 起）：画面变了系统才交一帧，还附带哪几块变了、哪块是整块挪过去的、光标在哪；
//     画面不动就没有帧，一点不花力气。只把变了的那几块从显卡拷回来、只算这几块的方块指纹（和 core/sight-frame.js 一样的算法）
//   · 拿不到（远程桌面、个别显卡、管理员确认框那种安全桌面、屏幕转了方向）：同一个线程里用普通截屏顶上，推出去的东西一样；隔 3 秒再试桌面复制
//   · 一帧一行「LGFR {...}」写到标准输出（写的时候拿着锁：JS 收到快照的回答之前，这一帧以前的帧都已经收到了）
//   · 像素：JS 要认字、框东西时 Snap——上次以来变过的行从实时画面拷进快照、写进共享文件；OCR 也从快照裁，和 JS 看到的是同一张
//   COM 接口按虚函数表的位置调（IUnknown 0～2，IDXGIObject 3～6，往后各自的方法）：不用把整套接口抄一遍
public static class LgRetina {
  [DllImport("d3d11.dll")] static extern int D3D11CreateDevice(IntPtr adapter, int type, IntPtr soft, uint flags, IntPtr levels, uint n, uint sdk, out IntPtr dev, out int level, out IntPtr ctx);
  [DllImport("dxgi.dll")] static extern int CreateDXGIFactory1(ref Guid iid, out IntPtr f);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] public struct TEX { public uint W, H, Mips, Arr, Fmt, SCount, SQual, Usage, Bind, Cpu, Misc; }
  [StructLayout(LayoutKind.Sequential)] public struct BOX { public uint L, T, F, R, B, K; }
  [StructLayout(LayoutKind.Sequential)] public struct MAPPED { public IntPtr Data; public uint Pitch; public uint Depth; }
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate uint FRel(IntPtr s);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int FQI(IntPtr s, ref Guid iid, out IntPtr o);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int FEnum(IntPtr s, uint i, out IntPtr o);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int FDesc(IntPtr s, IntPtr d);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate void FVDesc(IntPtr s, IntPtr d);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int FDup(IntPtr s, IntPtr dev, out IntPtr dup);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int FAcquire(IntPtr s, uint ms, IntPtr info, out IntPtr res);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int FRects(IntPtr s, uint size, IntPtr buf, out uint used);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int FRelease(IntPtr s);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int FMkTex(IntPtr s, ref TEX d, IntPtr init, out IntPtr tex);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate void FTexDesc(IntPtr s, out TEX d);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate void FCopySub(IntPtr s, IntPtr dst, uint dsub, uint x, uint y, uint z, IntPtr src, uint ssub, ref BOX b);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate void FCopyRes(IntPtr s, IntPtr dst, IntPtr src);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int FMap(IntPtr s, IntPtr res, uint sub, int type, uint flags, out MAPPED m);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate void FUnmap(IntPtr s, IntPtr res, uint sub);
  static readonly Guid IID_Factory1 = new Guid("770aae78-f26f-4dba-a829-253c83d1b387");
  static readonly Guid IID_Output1 = new Guid("00cddea8-939b-4b83-a340-a685226666cc");
  static readonly Guid IID_Tex2D = new Guid("6f15aaf2-d208-4e89-9ab4-489535d34f9c");
  const int WAIT_TIMEOUT = unchecked((int)0x887A0027), ACCESS_LOST = unchecked((int)0x887A0026);
  static T Fn<T>(IntPtr com, int slot) where T : class { IntPtr vt = Marshal.ReadIntPtr(com); return (T)(object)Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(vt, slot * IntPtr.Size), typeof(T)); }
  static void Rel(ref IntPtr p) { if (p != IntPtr.Zero) { try { Fn<FRel>(p, 2)(p); } catch { } p = IntPtr.Zero; } }

  // ---------- 状态（都在锁 L 里改） ----------
  static readonly object L = new object();
  static readonly ManualResetEvent ready = new ManualResetEvent(false);
  static readonly AutoResetEvent wake = new AutoResetEvent(false);
  static Thread th; static volatile bool run; static int hotUntil;
  static int W, H, tile = 32, stride = 2, cols, rows;
  static byte[] live, shot; static uint[] hash; static bool[] rowDirty; static uint seq;
  static string src = "", file = "", why = ""; static FileStream fs;
  static int curX = int.MinValue, curY = int.MinValue; static bool needReset;
  static int Tick() { return Environment.TickCount; }

  // ---------- 桌面复制 ----------
  static IntPtr dev, ctx, dup, stage, info, meta; static uint metaCap; static bool first;
  static FAcquire acquire; static FRects dirtyF, moveF; static FRelease relFrame; static FCopySub copySub; static FCopyRes copyRes; static FMap map; static FUnmap unmap;
  static IntPtr qiVt; static FQI qi;
  static int QI(IntPtr p, Guid g, out IntPtr o) { IntPtr vt = Marshal.ReadIntPtr(p); if (vt != qiVt || qi == null) { qi = Fn<FQI>(p, 0); qiVt = vt; } return qi(p, ref g, out o); }
  static bool TryDup() {
    IntPtr fac = IntPtr.Zero, ad = IntPtr.Zero, outp = IntPtr.Zero, out1 = IntPtr.Zero, buf = Marshal.AllocHGlobal(256);
    try {
      Guid gf = IID_Factory1;
      int hr = CreateDXGIFactory1(ref gf, out fac); if (hr < 0) { why = "dxgi 0x" + hr.ToString("X8"); return false; }
      var enumAd = Fn<FEnum>(fac, 12);   // IDXGIFactory1::EnumAdapters1
      for (uint a = 0; outp == IntPtr.Zero; a++) {
        IntPtr ta; if (enumAd(fac, a, out ta) < 0) break;
        var enumOut = Fn<FEnum>(ta, 7);   // IDXGIAdapter::EnumOutputs
        for (uint o = 0; ; o++) {
          IntPtr to; if (enumOut(ta, o, out to) < 0) break;
          Fn<FDesc>(to, 7)(to, buf);       // IDXGIOutput::GetDesc：名字 64 字节，桌面坐标 64～79，接在桌面上 80
          if (Marshal.ReadInt32(buf, 80) != 0 && Marshal.ReadInt32(buf, 64) == 0 && Marshal.ReadInt32(buf, 68) == 0) { ad = ta; outp = to; break; }
          Rel(ref to);
        }
        if (ad != ta) Rel(ref ta);
      }
      if (outp == IntPtr.Zero) { why = "找不到主屏幕"; return false; }
      if (QI(outp, IID_Output1, out out1) < 0) { why = "没有 IDXGIOutput1（Windows 8 以前）"; return false; }
      int lvl; hr = D3D11CreateDevice(ad, 0, IntPtr.Zero, 0x20, IntPtr.Zero, 0, 7, out dev, out lvl, out ctx);
      if (hr < 0) { why = "d3d11 0x" + hr.ToString("X8"); CloseDup(); return false; }
      hr = Fn<FDup>(out1, 22)(out1, dev, out dup);   // IDXGIOutput1::DuplicateOutput
      if (hr < 0) { why = "DuplicateOutput 0x" + hr.ToString("X8"); CloseDup(); return false; }
      Fn<FVDesc>(dup, 7)(dup, buf);                  // IDXGIOutputDuplication::GetDesc（没有返回值）：转了方向（28）就不用它
      int rot = Marshal.ReadInt32(buf, 28); if (rot > 1) { why = "屏幕转了方向"; CloseDup(); return false; }
      acquire = Fn<FAcquire>(dup, 8); dirtyF = Fn<FRects>(dup, 9); moveF = Fn<FRects>(dup, 10); relFrame = Fn<FRelease>(dup, 14);
      map = Fn<FMap>(ctx, 14); unmap = Fn<FUnmap>(ctx, 15); copySub = Fn<FCopySub>(ctx, 46); copyRes = Fn<FCopyRes>(ctx, 47);
      if (info == IntPtr.Zero) info = Marshal.AllocHGlobal(64);
      first = true; why = "";
      return true;
    } catch (Exception e) { why = "dup: " + e.Message; CloseDup(); return false; }
    finally { Rel(ref out1); Rel(ref outp); Rel(ref ad); Rel(ref fac); Marshal.FreeHGlobal(buf); }
  }
  static void CloseDup() { Rel(ref stage); Rel(ref dup); Rel(ref ctx); Rel(ref dev); }
  // 一帧：1 拿到了，0 这一会儿没变，-1 出错，-2 要重新开（分辨率变了、切到安全桌面）
  static int DupFrame() {
    IntPtr res; int hr = acquire(dup, 100, info, out res);
    if (hr == WAIT_TIMEOUT) return 0;
    if (hr < 0) return hr == ACCESS_LOST ? -2 : -1;
    IntPtr tex = IntPtr.Zero; bool mapped = false;
    try {
      // 帧信息：鼠标更新时间 8、攒了几帧 16、光标位置 28/32、看不看得见 36、附带的块有多大 40
      bool cur = false;
      if (Marshal.ReadInt64(info, 8) != 0 && Marshal.ReadInt32(info, 36) != 0) { int cx = Marshal.ReadInt32(info, 28), cy = Marshal.ReadInt32(info, 32); if (cx != curX || cy != curY) { curX = cx; curY = cy; cur = true; } }
      if (Marshal.ReadInt32(info, 16) == 0 && !first) { if (cur) lock (L) Emit(null, null, true); return 1; }
      if (QI(res, IID_Tex2D, out tex) < 0) return -1;
      var rects = new List<int[]>(); var moves = new List<int[]>();
      if (first || stage == IntPtr.Zero) {
        TEX d; Fn<FTexDesc>(tex, 10)(tex, out d);
        Rel(ref stage);
        TEX sd = d; sd.Mips = 1; sd.Arr = 1; sd.SCount = 1; sd.SQual = 0; sd.Usage = 3; sd.Bind = 0; sd.Cpu = 0x20000; sd.Misc = 0;
        if (Fn<FMkTex>(dev, 5)(dev, ref sd, IntPtr.Zero, out stage) < 0) return -1;
        lock (L) Resize((int)d.W, (int)d.H);
        copyRes(ctx, stage, tex);
        rects.Add(new int[] { 0, 0, W, H });
      } else {
        uint total = (uint)Marshal.ReadInt32(info, 40);
        if (total > metaCap) { if (meta != IntPtr.Zero) Marshal.FreeHGlobal(meta); metaCap = Math.Max(total, 4096); meta = Marshal.AllocHGlobal((int)metaCap); }
        if (total > 0) {
          uint used = 0, used2 = 0;
          if (moveF(dup, total, meta, out used) >= 0)   // 挪动块：来源点（8 字节）+ 挪到哪（16 字节）
            for (int i = 0; i < used / 24; i++) {
              int o = i * 24, sx = Marshal.ReadInt32(meta, o), sy = Marshal.ReadInt32(meta, o + 4), l = Marshal.ReadInt32(meta, o + 8), t = Marshal.ReadInt32(meta, o + 12), r = Marshal.ReadInt32(meta, o + 16), b = Marshal.ReadInt32(meta, o + 20);
              rects.Add(new int[] { l, t, r, b }); moves.Add(new int[] { l, t, r - l, b - t, l - sx, t - sy });
            }
          if (dirtyF(dup, total - used, new IntPtr(meta.ToInt64() + used), out used2) >= 0)
            for (int i = 0; i < used2 / 16; i++) { int o = (int)used + i * 16; rects.Add(new int[] { Marshal.ReadInt32(meta, o), Marshal.ReadInt32(meta, o + 4), Marshal.ReadInt32(meta, o + 8), Marshal.ReadInt32(meta, o + 12) }); }
        }
        for (int i = rects.Count - 1; i >= 0; i--) {
          int[] q = rects[i]; q[0] = Math.Max(0, q[0]); q[1] = Math.Max(0, q[1]); q[2] = Math.Min(W, q[2]); q[3] = Math.Min(H, q[3]);
          if (q[2] <= q[0] || q[3] <= q[1]) { rects.RemoveAt(i); continue; }
          BOX bx; bx.L = (uint)q[0]; bx.T = (uint)q[1]; bx.F = 0; bx.R = (uint)q[2]; bx.B = (uint)q[3]; bx.K = 1;
          copySub(ctx, stage, 0, (uint)q[0], (uint)q[1], 0, tex, 0, ref bx);
        }
        if (rects.Count == 0) { if (cur) lock (L) Emit(null, null, true); return 1; }
      }
      MAPPED m; if (map(ctx, stage, 0, 1, 0, out m) < 0) return -1;
      mapped = true;
      lock (L) {
        foreach (int[] q in rects) {
          int n = (q[2] - q[0]) * 4;
          for (int y = q[1]; y < q[3]; y++) { Marshal.Copy(new IntPtr(m.Data.ToInt64() + (long)y * m.Pitch + q[0] * 4), live, (y * W + q[0]) * 4, n); rowDirty[y] = true; }
        }
        Commit(Rehash(rects), moves, cur);
      }
      first = false;
      return 1;
    } finally {
      if (mapped) unmap(ctx, stage, 0);
      Rel(ref tex); Rel(ref res);
      relFrame(dup);
    }
  }

  // ---------- 普通截屏顶上 ----------
  static Bitmap gbmp;
  static void GdiFrame() {
    int w = Math.Max(1, GetSystemMetrics(0)), h = Math.Max(1, GetSystemMetrics(1));
    if (gbmp == null || gbmp.Width != w || gbmp.Height != h) { if (gbmp != null) gbmp.Dispose(); gbmp = new Bitmap(w, h, PixelFormat.Format32bppRgb); }
    using (var g = Graphics.FromImage(gbmp)) g.CopyFromScreen(0, 0, 0, 0, new Size(w, h), CopyPixelOperation.SourceCopy);
    POINT p; bool cur = false; if (GetCursorPos(out p) && (p.X != curX || p.Y != curY)) { curX = p.X; curY = p.Y; cur = true; }
    var d = gbmp.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
    try {
      lock (L) {
        bool reset = Resize(w, h);
        for (int y = 0; y < h; y++) Marshal.Copy(new IntPtr(d.Scan0.ToInt64() + (long)y * d.Stride), live, y * w * 4, w * 4);
        var all = new List<int[]>(); all.Add(new int[] { 0, 0, w, h });
        List<int> ch = Rehash(all);
        if (!reset) foreach (int i in ch) { int y0 = (i / cols) * tile, y1 = Math.Min(H, y0 + tile); for (int y = y0; y < y1; y++) rowDirty[y] = true; }
        Commit(ch, null, cur);
      }
    } finally { gbmp.UnlockBits(d); }
  }

  // ---------- 指纹（和 core/sight-frame.js 的 tileHashes 一模一样） ----------
  static uint TileHash(int tx, int ty) {
    int x0 = tx * tile, y0 = ty * tile, x1 = Math.Min(W, x0 + tile), y1 = Math.Min(H, y0 + tile);
    uint v = 2166136261;
    for (int y = y0; y < y1; y += stride) {
      int row = y * W * 4;
      for (int x = x0; x < x1; x += stride) {
        int i = row + x * 4;
        int g = (live[i] * 29 + live[i + 1] * 150 + live[i + 2] * 77) >> 9;
        v = unchecked((v ^ (uint)g) * 16777619u);
      }
    }
    return v;
  }
  // 这几块矩形碰到的方块重新算指纹，返回真变了的
  static List<int> Rehash(List<int[]> rects) {
    var mark = new bool[cols * rows]; var ch = new List<int>();
    foreach (int[] q in rects)
      for (int ty = q[1] / tile; ty <= (q[3] - 1) / tile && ty < rows; ty++)
        for (int tx = q[0] / tile; tx <= (q[2] - 1) / tile && tx < cols; tx++) mark[ty * cols + tx] = true;
    for (int i = 0; i < mark.Length; i++) {
      if (!mark[i]) continue;
      uint v = TileHash(i % cols, i / cols);
      if (v != hash[i] || needReset) { hash[i] = v; ch.Add(i); }
    }
    return ch;
  }
  // 尺寸变了（或第一次）：重新分配，所有行都算变过，下一帧整个从头报
  static bool Resize(int w, int h) {
    if (live != null && w == W && h == H) return false;
    W = w; H = h; cols = (w + tile - 1) / tile; rows = (h + tile - 1) / tile;
    live = new byte[w * h * 4]; shot = new byte[w * h * 4]; hash = new uint[cols * rows]; rowDirty = new bool[h];
    for (int y = 0; y < h; y++) rowDirty[y] = true;
    if (fs != null) { try { fs.SetLength((long)w * h * 4); } catch { } }
    needReset = true;
    return true;
  }
  // 一帧算完（拿着锁）：要从头报就报整张，不然只报变了的
  static void Commit(List<int> ch, List<int[]> moves, bool cur) {
    if (needReset) { needReset = false; seq++; Out("LGFR " + StateJson("r")); ready.Set(); return; }
    if (ch.Count > 0 || (moves != null && moves.Count > 0)) seq++;
    Emit(ch, moves, cur);
  }
  static void Emit(List<int> ch, List<int[]> moves, bool cur) {
    bool any = (ch != null && ch.Count > 0) || (moves != null && moves.Count > 0) || cur;
    if (!any) return;
    var sb = new StringBuilder("LGFR {\"k\":\"f\",\"s\":"); sb.Append(seq);
    if (ch != null && ch.Count > 0) {
      var b = new byte[ch.Count * 8];
      for (int k = 0; k < ch.Count; k++) { int i = ch[k]; uint v = hash[i]; Put(b, k * 8, (uint)i); Put(b, k * 8 + 4, v); }
      sb.Append(",\"c\":\"").Append(Convert.ToBase64String(b)).Append('"');
    }
    if (moves != null && moves.Count > 0) {
      sb.Append(",\"m\":[");
      for (int k = 0; k < moves.Count; k++) { int[] q = moves[k]; sb.Append(k > 0 ? ",[" : "[").Append(q[0]).Append(',').Append(q[1]).Append(',').Append(q[2]).Append(',').Append(q[3]).Append(',').Append(q[4]).Append(',').Append(q[5]).Append(']'); }
      sb.Append(']');
    }
    if (cur) sb.Append(",\"p\":[").Append(curX).Append(',').Append(curY).Append(']');
    Out(sb.Append('}').ToString());
  }
  static void Put(byte[] b, int o, uint v) { b[o] = (byte)(v & 0xFF); b[o + 1] = (byte)((v >> 8) & 0xFF); b[o + 2] = (byte)((v >> 16) & 0xFF); b[o + 3] = (byte)((v >> 24) & 0xFF); }
  static void Out(string s) { try { Console.Out.WriteLine(s); Console.Out.Flush(); } catch { } }
  static string StateJson(string k) {
    var b = new byte[hash.Length * 4]; for (int i = 0; i < hash.Length; i++) Put(b, i * 4, hash[i]);
    return "{\"k\":\"" + k + "\",\"s\":" + seq + ",\"w\":" + W + ",\"h\":" + H + ",\"tile\":" + tile + ",\"cols\":" + cols + ",\"rows\":" + rows + ",\"hb\":\"" + Convert.ToBase64String(b) + "\",\"src\":" + LgEye.Js(src) + "}";
  }
  static void Src(string s) { if (src == s) return; src = s; Out("LGFR {\"k\":\"src\",\"src\":" + LgEye.Js(s) + ",\"why\":" + LgEye.Js(why) + "}"); }

  // ---------- 线程：桌面复制拿得到就用它，拿不到就普通截屏，隔 3 秒再试 ----------
  static void Loop() {
    int nextDup = Tick();
    while (run) {
      try {
        if (dup == IntPtr.Zero && Tick() - nextDup >= 0) { if (TryDup()) Src("dup"); else nextDup = Tick() + 3000; }
        if (dup != IntPtr.Zero) {
          int r = DupFrame();
          if (r < 0) { CloseDup(); nextDup = Tick() + (r == -2 ? 200 : 3000); }
          continue;
        }
        Src("gdi");
        int t0 = Tick(); GdiFrame(); int cost = Tick() - t0;
        wake.WaitOne(Math.Max(Tick() - hotUntil < 0 ? 33 : 250, cost * 2));
      } catch (Exception e) { why = e.Message; if (dup != IntPtr.Zero) { CloseDup(); nextDup = Tick() + 3000; } wake.WaitOne(500); }   // 安全桌面（管理员确认框）时截不到：等一下再来；桌面复制出错就先用普通截屏
    }
    CloseDup();
  }

  // ---------- JS 调的 ----------
  public static string Start(string f, int t, int s) {
    lock (L) {
      if (!run) {
        file = f; tile = t >= 8 && t <= 256 ? t : 32; stride = s >= 1 && s <= 16 ? s : 2;
        live = null; ready.Reset(); run = true;
        th = new Thread(Loop); th.IsBackground = true; th.Priority = ThreadPriority.BelowNormal; th.Start();   // 和截屏线程一样低一档：电脑忙的时候先让要操作的软件跑
      }
    }
    if (!ready.WaitOne(4000)) { Stop(); throw new Exception("retina: 4 秒没拿到第一帧 " + why); }
    lock (L) { for (int y = 0; y < H; y++) rowDirty[y] = true; return StateJson("r"); }
  }
  public static string Stop() {
    Thread t; lock (L) { run = false; t = th; th = null; }
    wake.Set();
    if (t != null) t.Join(1500);
    lock (L) { if (fs != null) { try { fs.Dispose(); } catch { } fs = null; } src = ""; }
    return "true";
  }
  public static string Hot(int ms) { hotUntil = Tick() + Math.Max(0, Math.Min(10000, ms)); wake.Set(); return "true"; }
  // 上次以来变过的行（full：整张）：拷进快照、写进共享文件；回答哪几段、是哪一帧
  public static string Snap(bool full) {
    lock (L) {
      if (live == null) throw new Exception("retina: 还没有画面");
      if (fs == null) { fs = new FileStream(file, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.ReadWrite | FileShare.Delete); fs.SetLength((long)W * H * 4); full = true; }
      var sb = new StringBuilder(); int y = 0, n = 0, stride4 = W * 4;
      while (y < H) {
        if (!(full || rowDirty[y])) { y++; continue; }
        int y0 = y; while (y < H && (full || rowDirty[y])) { rowDirty[y] = false; y++; }
        int off = y0 * stride4, len = (y - y0) * stride4;
        Buffer.BlockCopy(live, off, shot, off, len);
        fs.Seek(off, SeekOrigin.Begin); fs.Write(shot, off, len);
        sb.Append(n++ > 0 ? ",[" : "[").Append(y0).Append(',').Append(y).Append(']');
      }
      fs.Flush();
      return "{\"seq\":" + seq + ",\"w\":" + W + ",\"h\":" + H + ",\"file\":" + LgEye.Js(file) + ",\"bands\":[" + sb.ToString() + "]}";
    }
  }
  // OCR 用：从快照里裁一块（和 JS 看到的是同一张）
  public static Bitmap Crop(int x, int y, int w, int h) {
    lock (L) {
      if (shot == null) throw new Exception("retina: 还没有快照");
      x = Math.Max(0, Math.Min(W - 1, x)); y = Math.Max(0, Math.Min(H - 1, y));
      w = Math.Max(1, Math.Min(W - x, w)); h = Math.Max(1, Math.Min(H - y, h));
      var b = new Bitmap(w, h, PixelFormat.Format32bppRgb);
      var d = b.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.WriteOnly, PixelFormat.Format32bppRgb);
      try { for (int r = 0; r < h; r++) Marshal.Copy(shot, ((y + r) * W + x) * 4, new IntPtr(d.Scan0.ToInt64() + (long)r * d.Stride), w * 4); }
      finally { b.UnlockBits(d); }
      return b;
    }
  }
  public static string Source() { return src; }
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
  // 独占：捞小智动手时，老师的鼠标键盘先不往下传（捞小智发的模拟输入照常走）；连按两下 Esc 马上交还（报「brake」）；
  //   到点没续（JS 卡住、忘了关）自己松开（报「grab-end」）；松开按键、松开鼠标键照常放过，免得 Ctrl 之类的卡在按下
  static volatile bool grab;
  static int grabUntil, escAt;
  public static string Hold(bool on, int ms) {
    grabUntil = Environment.TickCount + Math.Max(1000, Math.Min(120000, ms));
    escAt = 0; grab = on;
    if (on) Start();
    return "true";
  }
  static bool Held() {
    if (!grab) return false;
    if (unchecked(Environment.TickCount - grabUntil) > 0) { grab = false; Push("{\"k\":\"grab-end\"}"); return false; }
    return true;
  }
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
          if (msg != 0x202 && msg != 0x205 && msg != 0x208 && Held()) return new IntPtr(1);   // 独占：老师的手先不往下传（松开放过）
          double sw = Math.Max(1, GetSystemMetrics(0) - 1), sh = Math.Max(1, GetSystemMetrics(1) - 1);
          string xy = ",\"x\":" + N(d.x / sw) + ",\"y\":" + N(d.y / sh);
          if (msg == 0x200) {                      // 移动：60 毫秒最多报一次，或者一下挪了 40 像素以上
            int t = Environment.TickCount;
            if (unchecked(t - lastMt) >= 60 || Math.Abs(d.x - lastMx) + Math.Abs(d.y - lastMy) > 40) { lastMt = t; lastMx = d.x; lastMy = d.y; Push("{\"k\":\"m\"" + xy + "}"); }
          }
          else if (msg == 0x201 || msg == 0x204 || msg == 0x207) Push("{\"k\":\"d\",\"b\":" + (msg == 0x201 ? 0 : msg == 0x204 ? 2 : 1) + xy + "}");
          else if (msg == 0x202 || msg == 0x205 || msg == 0x208) Push("{\"k\":\"u\"" + xy + "}");
          else if (msg == 0x20A || msg == 0x20E) Push("{\"k\":\"w\",\"d\":" + unchecked((short)(d.data >> 16)) + (msg == 0x20E ? ",\"h\":1" : "") + xy + "}");   // 滚轮：滚了多少、在哪儿（教结构：老师在这块滚过）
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
          if (down && Held()) {                     // 独占：按下的键先不往下传；连按两下 Esc（0.7 秒内）马上交还
            int t0 = Environment.TickCount;
            if (vk == 27) { if (escAt != 0 && unchecked(t0 - escAt) < 700) { grab = false; escAt = 0; Push("{\"k\":\"brake\"}"); } else escAt = t0; }
            return new IntPtr(1);
          }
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
  // ---------- 投递点击：自己画界面的软件（酷狗、微信）有时不认 SendInput 的按下 / 松开——鼠标移过去有反应、点下去没反应。
  //   这时把按下 / 松开直接放进光标下面那个窗口的消息队列（和系统送给它的是同一种消息）。光标已经用正常的输入挪到了这一点（悬停照常），
  //   坐标换成那个窗口自己的客户区坐标：线程临时按物理像素看（每个显示器各算各的），再用客户区两个角在屏幕上的位置换算——
  //   软件认不认高分屏缩放都对。回 1 投出去了 / 0 被拦下（管理员身份的窗口）/ -1 落点下面没有能投的（是捞小智自己的窗口）
  [StructLayout(LayoutKind.Sequential)] public struct PT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] public struct RC { public int L; public int T; public int R; public int B; }
  [DllImport("user32.dll")] static extern bool GetCursorPos(out PT p);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(PT p);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref PT p);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out RC r);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll", SetLastError = true)] static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetDoubleClickTime();
  [DllImport("user32.dll", EntryPoint = "GetClassLongPtrW")] static extern IntPtr GetClassLong64(IntPtr h, int i);
  [DllImport("user32.dll", EntryPoint = "GetClassLongW")] static extern uint GetClassLong32(IntPtr h, int i);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  [DllImport("kernel32.dll")] static extern uint GetCurrentProcessId();
  static IntPtr postH = IntPtr.Zero, postL = IntPtr.Zero;
  static int postB = -1, postAt, postX, postY;
  static IntPtr PerMonitor() { try { return SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch (EntryPointNotFoundException) { return IntPtr.Zero; } }
  static long ClassStyle(IntPtr h) { return IntPtr.Size == 8 ? GetClassLong64(h, -26).ToInt64() : GetClassLong32(h, -26); }
  public static int Post(int b, bool down) {
    uint dn = b == 2 ? 0x204u : b == 1 ? 0x207u : 0x201u, mk = b == 2 ? 0x2u : b == 1 ? 0x10u : 0x1u;
    if (!down) {                                   // 松开：投给按下时的那个窗口、同一点（像系统按住时的「捕获」）
      if (postH == IntPtr.Zero || postB != b || !IsWindow(postH)) return -1;
      return PostMessage(postH, dn + 1, IntPtr.Zero, postL) ? 1 : 0;
    }
    IntPtr old = PerMonitor();
    try {
      PT p; if (!GetCursorPos(out p)) return -1;
      IntPtr h = WindowFromPoint(p); if (h == IntPtr.Zero) return -1;
      uint pid; GetWindowThreadProcessId(h, out pid); if (pid == GetCurrentProcessId()) return -1;
      IntPtr root = GetAncestor(h, 2);
      if (root != IntPtr.Zero && GetForegroundWindow() != root) Focus(root.ToInt64());   // 前台换过去（打字框要有焦点才认）
      RC r; PT o; o.X = 0; o.Y = 0; PT e;
      if (!GetClientRect(h, out r) || !ClientToScreen(h, ref o)) return -1;
      e.X = r.R; e.Y = r.B; if (!ClientToScreen(h, ref e)) return -1;
      double sx = r.R > 0 && e.X > o.X ? (double)(e.X - o.X) / r.R : 1, sy = r.B > 0 && e.Y > o.Y ? (double)(e.Y - o.Y) / r.B : 1;
      int cx = (int)Math.Round((p.X - o.X) / sx), cy = (int)Math.Round((p.Y - o.Y) / sy);
      IntPtr lp = new IntPtr((long)(uint)(((cy & 0xFFFF) << 16) | (cx & 0xFFFF)));
      int t = Environment.TickCount; uint msg = dn;
      // 第二下落在同一个窗口、同一点、双击间隔以内，而且这个窗口认双击：投「双击」（系统自己送也是这样）
      if (h == postH && b == postB && unchecked(t - postAt) <= (int)GetDoubleClickTime() && Math.Abs(cx - postX) <= 4 && Math.Abs(cy - postY) <= 4 && (ClassStyle(h) & 0x8) != 0) { msg = dn + 2; t = 0; }   // 双击过的不再算进下一次双击
      postH = h; postL = lp; postB = b; postAt = t; postX = cx; postY = cy;
      PostMessage(h, 0x200u, IntPtr.Zero, lp);      // WM_MOUSEMOVE：先让它知道鼠标在这儿
      return PostMessage(h, msg, new IntPtr(mk), lp) ? 1 : 0;
    } finally { if (old != IntPtr.Zero) SetThreadDpiAwarenessContext(old); }
  }
  public static int ReleaseHeld() {
    int n = 0;
    int[] ks = new int[] { 160, 161, 162, 163, 164, 165, 91, 92 };
    foreach (int k in ks) { if ((GetAsyncKeyState(k) & 0x8000) != 0) { Key(k, false); n++; } }
    return n;
  }
}
`;

// 摸一摸（鼠标形状、系统光标、这个点上的东西能干什么）和听（系统输出的回环录音 + 每个软件的音量表）：各自单独编译，编不过只是少了这个本事
const PROBE = String.raw`
using System;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Automation;

// 摸一摸（LgProbe，单独编译：编不过只是少了这个本事）：鼠标现在是什么形状（「I」= 写字的地方、手 = 链接）、系统光标在哪、
// 这个点上的东西 UI Automation 说它能干什么（能滚 / 能打字 / 能点）
public static class LgProbe {
  [StructLayout(LayoutKind.Sequential)] struct POINT { public int x; public int y; }
  [StructLayout(LayoutKind.Sequential)] struct CURSORINFO { public int cbSize; public int flags; public IntPtr hCursor; public POINT pt; }
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int l; public int t; public int r; public int b; }
  [StructLayout(LayoutKind.Sequential)] struct GUITHREADINFO { public int cbSize; public int flags; public IntPtr hwndActive; public IntPtr hwndFocus; public IntPtr hwndCapture; public IntPtr hwndMenuOwner; public IntPtr hwndMoveSize; public IntPtr hwndCaret; public RECT rcCaret; }
  [DllImport("user32.dll")] static extern bool GetCursorInfo(ref CURSORINFO ci);
  [DllImport("user32.dll")] static extern IntPtr LoadCursor(IntPtr hinst, IntPtr id);
  [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint tid, ref GUITHREADINFO gi);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int idx);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  // 输入法（中文输入法开着时，按 Unicode 送的字会被它截去拼音、变成乱码）：打字前关掉、打完按原样恢复
  [DllImport("imm32.dll")] static extern IntPtr ImmGetDefaultIMEWnd(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h, uint msg, IntPtr w, IntPtr l, uint flags, uint timeout, out IntPtr result);
  static IntPtr ImeWnd() {
    var gi = new GUITHREADINFO(); gi.cbSize = Marshal.SizeOf(typeof(GUITHREADINFO));
    IntPtr fg = GetForegroundWindow(); uint pid; uint tid = GetWindowThreadProcessId(fg, out pid);
    IntPtr t = fg; if (tid != 0 && GetGUIThreadInfo(tid, ref gi) && gi.hwndFocus != IntPtr.Zero) t = gi.hwndFocus;
    return t == IntPtr.Zero ? IntPtr.Zero : ImmGetDefaultIMEWnd(t);
  }
  // 返回原来开没开：1 开着（已经关掉）、0 本来就关着、-1 不知道（没有输入法窗口、软件没响应）
  public static int ImeOff() {
    IntPtr w = ImeWnd(); if (w == IntPtr.Zero) return -1;
    IntPtr r; if (SendMessageTimeout(w, 0x283, new IntPtr(5), IntPtr.Zero, 2, 300, out r) == IntPtr.Zero) return -1;   // WM_IME_CONTROL / IMC_GETOPENSTATUS，SMTO_ABORTIFHUNG
    int open = r.ToInt64() != 0 ? 1 : 0;
    if (open == 1) SendMessageTimeout(w, 0x283, new IntPtr(6), IntPtr.Zero, 2, 300, out r);                           // IMC_SETOPENSTATUS 关
    return open;
  }
  public static bool ImeSet(int open) {
    IntPtr w = ImeWnd(); if (w == IntPtr.Zero) return false;
    IntPtr r; return SendMessageTimeout(w, 0x283, new IntPtr(6), new IntPtr(open), 2, 300, out r) != IntPtr.Zero;
  }
  static readonly int[] IDS = { 32512, 32513, 32649, 32514, 32650, 32515, 32645, 32644, 32646, 32648 };
  static readonly string[] NAMES = { "arrow", "ibeam", "hand", "wait", "busy", "cross", "sizens", "sizewe", "sizeall", "no" };
  static string N(double v) { return v.ToString("0.####", CultureInfo.InvariantCulture); }
  static string Box(System.Windows.Rect r, double sw, double sh) {
    if (r.IsEmpty || double.IsInfinity(r.Width)) return "null";
    return "{\"x\":" + N(r.X / sw) + ",\"y\":" + N(r.Y / sh) + ",\"w\":" + N(r.Width / sw) + ",\"h\":" + N(r.Height / sh) + "}";
  }
  public static string At(double x, double y, bool uia) {
    var sb = new StringBuilder("{");
    double sw = Math.Max(1, GetSystemMetrics(0) - 1), sh = Math.Max(1, GetSystemMetrics(1) - 1);
    sb.Append("\"shape\":\"").Append(Shape()).Append('"');
    // 系统光标：用系统光标的软件才有（记事本、大多数输入框）；自己画光标的（微信）这里没有，要靠看它闪不闪
    var gi = new GUITHREADINFO(); gi.cbSize = Marshal.SizeOf(typeof(GUITHREADINFO));
    uint pid; uint tid = GetWindowThreadProcessId(GetForegroundWindow(), out pid);
    if (tid != 0 && GetGUIThreadInfo(tid, ref gi) && gi.hwndCaret != IntPtr.Zero) {
      var p = new POINT(); p.x = gi.rcCaret.l; p.y = gi.rcCaret.t; ClientToScreen(gi.hwndCaret, ref p);
      sb.Append(",\"caret\":{\"x\":").Append(N(p.x / sw)).Append(",\"y\":").Append(N(p.y / sh)).Append(",\"w\":").Append(N(Math.Max(1, gi.rcCaret.r - gi.rcCaret.l) / sw)).Append(",\"h\":").Append(N((gi.rcCaret.b - gi.rcCaret.t) / sh)).Append('}');
    }
    if (uia && x >= 0 && y >= 0) {
      try {
        var el = AutomationElement.FromPoint(new System.Windows.Point(x * sw, y * sh));
        if (el != null) {
          object o;
          var ct = el.Current.ControlType;
          string ctn = ct != null ? ct.ProgrammaticName.Replace("ControlType.", "") : "";
          bool edit = ct == ControlType.Edit || ct == ControlType.Document;
          if (!edit && el.TryGetCurrentPattern(ValuePattern.Pattern, out o)) edit = !((ValuePattern)o).Current.IsReadOnly && (ct == ControlType.ComboBox || ct == ControlType.Custom || ct == ControlType.Pane);
          bool inv = el.TryGetCurrentPattern(InvokePattern.Pattern, out o) || el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out o);
          // 能滚：这个点上的东西、或者往上几层里有能竖着滚的
          string sbox = "null"; bool scroll = false;
          var walker = TreeWalker.ControlViewWalker; var cur = el;
          for (int k = 0; k < 8 && cur != null; k++) {
            if (cur.TryGetCurrentPattern(ScrollPattern.Pattern, out o) && ((ScrollPattern)o).Current.VerticallyScrollable) { scroll = true; sbox = Box(cur.Current.BoundingRectangle, sw, sh); break; }
            cur = walker.GetParent(cur);
          }
          sb.Append(",\"uia\":{\"type\":\"").Append(ctn).Append("\",\"edit\":").Append(edit ? "true" : "false").Append(",\"invoke\":").Append(inv ? "true" : "false")
            .Append(",\"scroll\":").Append(scroll ? "true" : "false").Append(",\"sbox\":").Append(sbox).Append(",\"box\":").Append(Box(el.Current.BoundingRectangle, sw, sh)).Append('}');
        }
      } catch { }
    }
    return sb.Append('}').ToString();
  }
  static string Shape() {
    var ci = new CURSORINFO(); ci.cbSize = Marshal.SizeOf(typeof(CURSORINFO));
    if (!GetCursorInfo(ref ci)) return "other";
    if (ci.hCursor == IntPtr.Zero || (ci.flags & 1) == 0) return "hidden";
    for (int i = 0; i < IDS.Length; i++) if (LoadCursor(IntPtr.Zero, new IntPtr(IDS[i])) == ci.hCursor) return NAMES[i];
    return "other";
  }
  static string Js(string s) {
    if (s == null) return "\"\"";
    var b = new StringBuilder("\"");
    foreach (char c in s) {
      if (c == '"') b.Append("\\\""); else if (c == '\\') b.Append("\\\\");
      else if (c < 32) b.Append("\\u").Append(((int)c).ToString("x4"));
      else b.Append(c);
    }
    return b.Append('"').ToString();
  }
  static string Clip(string s, int n) { if (s == null) return ""; return s.Length > n ? s.Substring(0, n) : s; }
  static string TgName(ToggleState t) { return t == ToggleState.On ? "on" : t == ToggleState.Off ? "off" : "mixed"; }
  static string ExName(ExpandCollapseState e) { return e == ExpandCollapseState.Collapsed ? "c" : e == ExpandCollapseState.Expanded ? "e" : e == ExpandCollapseState.PartiallyExpanded ? "p" : "l"; }

  // ---------- 手的本体感觉：按下去之前，落点下面是谁 ----------
  //   那一点最上面的顶层窗口：哪个进程的（LastPid 给 PowerShell 查是不是管理员身份）、是不是置顶、是不是前台那个软件的、标题和类名；
  //   鼠标现在什么形状（等待的沙漏 = 软件在忙）；uia=true 再问 UI Automation 这一点上的控件：能不能用、
  //   往上最多三层里能读回状态的（开关 tg、选中 sel、展开 ex）和能直接按的（inv）——最多等 250 毫秒，慢的软件不拖住手
  public static uint LastPid = 0; public static long LastRoot = 0;
  public static string Hit(double x, double y, bool uia) {
    double sw = Math.Max(1, GetSystemMetrics(0) - 1), sh = Math.Max(1, GetSystemMetrics(1) - 1);
    var p = new POINT(); p.x = (int)Math.Round(x * sw); p.y = (int)Math.Round(y * sh);
    IntPtr h = WindowFromPoint(p);
    IntPtr root = h == IntPtr.Zero ? IntPtr.Zero : GetAncestor(h, 2);
    uint pid = 0; if (root != IntPtr.Zero) GetWindowThreadProcessId(root, out pid);
    IntPtr fg = GetForegroundWindow(); uint fpid = 0; if (fg != IntPtr.Zero) GetWindowThreadProcessId(fg, out fpid);
    LastPid = pid; LastRoot = root.ToInt64();
    var t = new StringBuilder(256); var c = new StringBuilder(128);
    if (root != IntPtr.Zero) { GetWindowText(root, t, 256); GetClassName(root, c, 128); }
    bool top = root != IntPtr.Zero && (GetWindowLong(root, -20) & 0x8) != 0;
    bool isFg = root != IntPtr.Zero && fg != IntPtr.Zero && root == GetAncestor(fg, 2);
    var sb = new StringBuilder("{");
    sb.Append("\"hwnd\":").Append(root.ToInt64()).Append(",\"pid\":").Append(pid).Append(",\"fg\":").Append(isFg ? "true" : "false")
      .Append(",\"fgSame\":").Append(pid != 0 && pid == fpid ? "true" : "false").Append(",\"top\":").Append(top ? "true" : "false")
      .Append(",\"title\":").Append(Js(Clip(t.ToString(), 60))).Append(",\"cls\":").Append(Js(Clip(c.ToString(), 60))).Append(",\"shape\":\"").Append(Shape()).Append('"');
    if (uia) { string u = UiaAt(p.x, p.y, sw, sh); if (u != null) sb.Append(",\"uia\":").Append(u); }
    return sb.Append('}').ToString();
  }
  static string UiaAt(int px, int py, double sw, double sh) {
    string res = null;
    var th = new System.Threading.Thread(new System.Threading.ThreadStart(delegate () { try { res = UiaAt0(px, py, sw, sh); } catch { res = null; } }));
    th.IsBackground = true; th.Start();
    return th.Join(250) ? res : null;
  }
  static string UiaAt0(int px, int py, double sw, double sh) {
    var pt = new System.Windows.Point(px, py);
    var el = AutomationElement.FromPoint(pt);
    if (el == null) return null;
    var ct = el.Current.ControlType;
    var sb = new StringBuilder("{\"type\":\"");
    sb.Append(ct != null ? ct.ProgrammaticName.Replace("ControlType.", "") : "").Append("\",\"name\":").Append(Js(Clip(el.Current.Name, 40)))
      .Append(",\"en\":").Append(el.Current.IsEnabled ? "true" : "false").Append(",\"box\":").Append(Box(el.Current.BoundingRectangle, sw, sh));
    var w = TreeWalker.ControlViewWalker; var cur = el; object o; bool any = false;
    for (int k = 0; k < 4 && cur != null; k++) {
      var r = cur.Current.BoundingRectangle;
      if (r.IsEmpty || !r.Contains(pt)) break;
      bool hit = false;
      if (cur.TryGetCurrentPattern(TogglePattern.Pattern, out o)) { sb.Append(",\"tg\":\"").Append(TgName(((TogglePattern)o).Current.ToggleState)).Append('"'); hit = true; }
      if (cur.TryGetCurrentPattern(SelectionItemPattern.Pattern, out o)) { sb.Append(",\"sel\":").Append(((SelectionItemPattern)o).Current.IsSelected ? "true" : "false"); hit = true; }
      if (cur.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out o)) { sb.Append(",\"ex\":\"").Append(ExName(((ExpandCollapsePattern)o).Current.ExpandCollapseState)).Append('"'); hit = true; }
      if (cur.TryGetCurrentPattern(InvokePattern.Pattern, out o)) { sb.Append(",\"inv\":true"); hit = true; }
      if (hit) { sb.Append(",\"pbox\":").Append(Box(r, sw, sh)); any = true; break; }
      cur = w.GetParent(cur);
    }
    if (!any) sb.Append(",\"pbox\":null");
    return sb.Append('}').ToString();
  }
  // ---------- 不动鼠标，直接让控件做：toggle 拨开关、select 选中、expand / collapse 展开收起、invoke 按下；做完读回状态 ----------
  //   只认落点上（往上最多三层、而且还包着这一点）的那个控件；最多等 1.5 秒（没响应的软件不拖住手）
  public static string Do(double x, double y, string act) {
    double sw = Math.Max(1, GetSystemMetrics(0) - 1), sh = Math.Max(1, GetSystemMetrics(1) - 1);
    var pt = new System.Windows.Point(Math.Round(x * sw), Math.Round(y * sh));
    string res = null;
    var th = new System.Threading.Thread(new System.Threading.ThreadStart(delegate () {
      try { res = Do0(pt, act, sw, sh); } catch (Exception e) { res = "{\"ok\":false,\"err\":" + Js(Clip(e.Message, 80)) + "}"; }
    }));
    th.IsBackground = true; th.Start();
    return th.Join(1500) && res != null ? res : "{\"ok\":false,\"err\":\"timeout\"}";
  }
  static string Do0(System.Windows.Point pt, string act, double sw, double sh) {
    AutomationPattern pat = act == "toggle" ? TogglePattern.Pattern : act == "select" ? SelectionItemPattern.Pattern : (act == "expand" || act == "collapse") ? ExpandCollapsePattern.Pattern : act == "invoke" ? InvokePattern.Pattern : null;
    if (pat == null) return "{\"ok\":false,\"err\":\"act\"}";
    var w = TreeWalker.ControlViewWalker; var cur = AutomationElement.FromPoint(pt); object o = null;
    for (int k = 0; k < 4 && cur != null; k++) {
      var r = cur.Current.BoundingRectangle;
      if (r.IsEmpty || !r.Contains(pt)) { cur = null; break; }
      if (cur.TryGetCurrentPattern(pat, out o)) break;
      o = null; cur = w.GetParent(cur);
    }
    if (cur == null || o == null) return "{\"ok\":false,\"err\":\"none\"}";
    if (!cur.Current.IsEnabled) return "{\"ok\":false,\"err\":\"disabled\"}";
    string before = St(cur, act);
    if (act == "toggle") ((TogglePattern)o).Toggle();
    else if (act == "select") ((SelectionItemPattern)o).Select();
    else if (act == "expand") ((ExpandCollapsePattern)o).Expand();
    else if (act == "collapse") ((ExpandCollapsePattern)o).Collapse();
    else ((InvokePattern)o).Invoke();
    System.Threading.Thread.Sleep(80);
    return "{\"ok\":true,\"before\":" + Js(before) + ",\"after\":" + Js(St(cur, act)) + ",\"box\":" + Box(cur.Current.BoundingRectangle, sw, sh) + "}";
  }
  static string St(AutomationElement e, string act) {
    object o;
    try {
      if (act == "toggle" && e.TryGetCurrentPattern(TogglePattern.Pattern, out o)) return TgName(((TogglePattern)o).Current.ToggleState);
      if (act == "select" && e.TryGetCurrentPattern(SelectionItemPattern.Pattern, out o)) return ((SelectionItemPattern)o).Current.IsSelected ? "selected" : "unselected";
      if ((act == "expand" || act == "collapse") && e.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out o)) return ExName(((ExpandCollapsePattern)o).Current.ExpandCollapseState);
    } catch { }
    return "";
  }
  // ---------- 大块的打字区（记事本的正文、写字板、代码编辑器……）：画面上一整块白、没边没字，世界引擎看不出是个东西 ----------
  //   问 UI Automation：这个窗口里能键盘聚焦（IsKeyboardFocusable）、够大（占窗口一成以上、至少 160×80）、真能打字的 Document / Pane / Edit。
  //   「真能打字」要有证据：值能改（ValuePattern 不是只读），或者是常见编辑控件的类名（RichEdit、Scintilla、Edit、TextBox……）——
  //   自己画界面的软件（酷狗）只有一个能聚焦的大 Pane、没有这些证据，不算；网页（Chrome 的 Document 是只读的）也不算。
  //   一次缓存请求取回；最多等 ms 毫秒（慢的软件不拖住手）；最多报 6 个。坐标是 0～1（和 At / Hit 一样）
  public static string Editors(long hwnd, int ms) {
    IntPtr h = hwnd != 0 ? new IntPtr(hwnd) : GetForegroundWindow();
    if (h == IntPtr.Zero) return "{\"items\":[]}";
    double sw = Math.Max(1, GetSystemMetrics(0) - 1), sh = Math.Max(1, GetSystemMetrics(1) - 1);
    string res = null;
    var th = new System.Threading.Thread(new System.Threading.ThreadStart(delegate () { try { res = Editors0(h, sw, sh); } catch { res = null; } }));
    th.IsBackground = true; th.Start();
    if (!th.Join(Math.Max(200, Math.Min(3000, ms)))) return "{\"items\":[],\"timeout\":true}";
    return res ?? "{\"items\":[]}";
  }
  static readonly string[] EDIT_CLS = { "RichEdit", "Scintilla", "TextBox", "EditBox", "_WwG", "Edit" };
  static string Editors0(IntPtr h, double sw, double sh) {
    var root = AutomationElement.FromHandle(h);
    if (root == null) return "{\"items\":[]}";
    var wr = root.Current.BoundingRectangle;
    double wa = (wr.IsEmpty || double.IsInfinity(wr.Width)) ? 0 : wr.Width * wr.Height;
    var cr = new CacheRequest();
    cr.Add(AutomationElement.NameProperty); cr.Add(AutomationElement.ControlTypeProperty); cr.Add(AutomationElement.BoundingRectangleProperty);
    cr.Add(AutomationElement.ClassNameProperty); cr.Add(AutomationElement.HasKeyboardFocusProperty); cr.Add(AutomationElement.IsPasswordProperty);
    cr.Add(AutomationElement.RuntimeIdProperty); cr.Add(AutomationElement.IsValuePatternAvailableProperty); cr.Add(ValuePattern.IsReadOnlyProperty);
    cr.AutomationElementMode = AutomationElementMode.None;
    var types = new OrCondition(new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document), new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Pane), new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit));
    var cond = new AndCondition(types, new PropertyCondition(AutomationElement.IsKeyboardFocusableProperty, true), new PropertyCondition(AutomationElement.IsOffscreenProperty, false));
    AutomationElementCollection all;
    using (cr.Activate()) { all = root.FindAll(TreeScope.Descendants, cond); }
    var sb = new StringBuilder("{\"items\":["); int n = 0;
    foreach (AutomationElement el in all) {
      if (n >= 6) break;
      try {
        var c = el.Cached;
        var r = c.BoundingRectangle;
        if (r.IsEmpty || double.IsInfinity(r.Width) || r.Width < 160 || r.Height < 80) continue;
        if (wa > 0 && r.Width * r.Height < wa * 0.1) continue;
        if (c.IsPassword) continue;
        string cls = c.ClassName ?? "";
        object vpa = el.GetCachedPropertyValue(AutomationElement.IsValuePatternAvailableProperty);
        object ro = el.GetCachedPropertyValue(ValuePattern.IsReadOnlyProperty, true);
        bool writable = (vpa is bool) && (bool)vpa && (ro is bool) && !(bool)ro;
        bool editCls = false;
        foreach (string k in EDIT_CLS) if (cls.IndexOf(k, StringComparison.OrdinalIgnoreCase) >= 0) { editCls = true; break; }
        if (!writable && !editCls) continue;
        int[] rid = el.GetCachedPropertyValue(AutomationElement.RuntimeIdProperty) as int[];
        string ridS = "";
        if (rid != null) { var rb = new StringBuilder(); for (int i = 0; i < rid.Length; i++) { if (i > 0) rb.Append('.'); rb.Append(rid[i]); } ridS = rb.ToString(); }
        string ctn = c.ControlType != null ? c.ControlType.ProgrammaticName.Replace("ControlType.", "") : "";
        if (n > 0) sb.Append(',');
        sb.Append("{\"type\":").Append(Js(ctn)).Append(",\"cls\":").Append(Js(Clip(cls, 40))).Append(",\"name\":").Append(Js(Clip(c.Name, 40)))
          .Append(",\"focus\":").Append(c.HasKeyboardFocus ? "true" : "false").Append(",\"rid\":").Append(Js(ridS))
          .Append(",\"box\":").Append(Box(r, sw, sh)).Append('}');
        n++;
      } catch { }
    }
    return sb.Append("]}").ToString();
  }
}
`;
const EARCS = String.raw`
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

// 听（LgEar，单独编译：编不过只是听不到）：系统输出的回环录音（Windows 自带的 WASAPI loopback，不是麦克风），
// 换成 16k 单声道放在内存里最近 30 秒；每 20 毫秒读一次每个软件自己的音量表（谁在出声）；总音量、静音没有。不存文件、不上传
public static class LgEar {
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCo { }
  [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator {
    void EnumAudioEndpoints(int dataFlow, int stateMask, out IntPtr devices);
    void GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice endpoint);
  }
  [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice {
    void Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
  }
  [ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioClient {
    void Initialize(int shareMode, int streamFlags, long bufferDuration, long periodicity, IntPtr format, IntPtr sessionGuid);
    void GetBufferSize(out uint frames);
    void GetStreamLatency(out long latency);
    void GetCurrentPadding(out uint padding);
    void IsFormatSupported(int shareMode, IntPtr format, out IntPtr closest);
    void GetMixFormat(out IntPtr format);
    void GetDevicePeriod(out long defPeriod, out long minPeriod);
    void Start();
    void Stop();
    void Reset();
    void SetEventHandle(IntPtr handle);
    void GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object service);
  }
  [ComImport, Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioCaptureClient {
    void GetBuffer(out IntPtr data, out uint frames, out uint flags, out ulong devPos, out ulong qpcPos);
    void ReleaseBuffer(uint frames);
    void GetNextPacketSize(out uint frames);
  }
  [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionManager2 {
    void GetAudioSessionControl(IntPtr sessionGuid, int flags, out IntPtr ctl);
    void GetSimpleAudioVolume(IntPtr sessionGuid, int flags, out IntPtr vol);
    void GetSessionEnumerator(out IAudioSessionEnumerator e);
  }
  [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionEnumerator {
    void GetCount(out int n);
    void GetSession(int i, [MarshalAs(UnmanagedType.IUnknown)] out object s);
  }
  [ComImport, Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionControl2 {
    void GetState(out int state);
    void GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string name);
    void SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string name, IntPtr ctx);
    void GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string path);
    void SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string path, IntPtr ctx);
    void GetGroupingParam(out Guid g);
    void SetGroupingParam(IntPtr g, IntPtr ctx);
    void RegisterAudioSessionNotification(IntPtr n);
    void UnregisterAudioSessionNotification(IntPtr n);
    void GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
    void GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
    void GetProcessId(out uint pid);
    [PreserveSig] int IsSystemSoundsSession();
  }
  [ComImport, Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioMeterInformation { void GetPeakValue(out float peak); }
  [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioEndpointVolume {
    void RegisterControlChangeNotify(IntPtr n);
    void UnregisterControlChangeNotify(IntPtr n);
    void GetChannelCount(out uint n);
    void SetMasterVolumeLevel(float db, IntPtr ctx);
    void SetMasterVolumeLevelScalar(float v, IntPtr ctx);
    void GetMasterVolumeLevel(out float db);
    void GetMasterVolumeLevelScalar(out float v);
    void SetChannelVolumeLevel(uint ch, float db, IntPtr ctx);
    void SetChannelVolumeLevelScalar(uint ch, float v, IntPtr ctx);
    void GetChannelVolumeLevel(uint ch, out float db);
    void GetChannelVolumeLevelScalar(uint ch, out float v);
    void SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, IntPtr ctx);
    void GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
  }

  const int RATE = 16000;
  static readonly object L = new object();
  static Thread th; static volatile bool run; static string err = "";
  static readonly short[] ring = new short[RATE * 70]; static long wpos = 0, rpos = 0;
  static readonly Dictionary<string, List<byte>> meters = new Dictionary<string, List<byte>>(); static int blk = 0;
  static float vol = -1; static int mute = -1;
  static int srcRate = 48000, srcCh = 2, bits = 32; static bool isFloat = true;
  static double resStep = 3, frac = 0, acc = 0; static int accN = 0;
  static float[] fbuf = new float[0]; static short[] sbuf = new short[0];
  static readonly List<KeyValuePair<string, IAudioMeterInformation>> sess = new List<KeyValuePair<string, IAudioMeterInformation>>();
  static readonly Dictionary<uint, string> pname = new Dictionary<uint, string>();
  static string Js(string s) { return "\"" + (s ?? "").Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", " ").Replace("\n", " ") + "\""; }

  public static string Start() {
    lock (L) {
      if (run) return "{\"ok\":true}";
      run = true; err = ""; wpos = 0; rpos = 0; meters.Clear(); blk = 0;
      th = new Thread(Loop); th.IsBackground = true; th.SetApartmentState(ApartmentState.MTA); th.Start();
    }
    for (int i = 0; i < 30 && run && err == "" && wpos == 0 && blk == 0; i++) Thread.Sleep(20);
    return "{\"ok\":" + (err == "" ? "true" : "false") + ",\"err\":" + Js(err) + ",\"rate\":" + srcRate + ",\"ch\":" + srcCh + ",\"bits\":" + bits + "}";
  }
  public static string Stop() { run = false; var t = th; if (t != null) t.Join(1500); th = null; return "{\"ok\":true}"; }
  public static string Read() {
    lock (L) {
      long n = wpos - rpos; if (n > RATE * 10) { rpos = wpos - RATE * 10; n = RATE * 10; }
      var b = new byte[n * 2];
      for (long i = 0; i < n; i++) { short s = ring[(rpos + i) % ring.Length]; b[i * 2] = (byte)(s & 0xFF); b[i * 2 + 1] = (byte)((s >> 8) & 0xFF); }
      rpos = wpos;
      var sb = new StringBuilder();
      sb.Append("{\"rate\":").Append(RATE).Append(",\"n\":").Append(n).Append(",\"pcm\":\"").Append(Convert.ToBase64String(b)).Append("\",\"blk\":").Append(blk).Append(",\"sess\":{");
      bool first = true;
      foreach (var kv in meters) { if (!first) sb.Append(','); first = false; sb.Append(Js(kv.Key)).Append(":\"").Append(Convert.ToBase64String(kv.Value.ToArray())).Append('"'); }
      sb.Append("},\"vol\":").Append(vol.ToString("0.###", CultureInfo.InvariantCulture)).Append(",\"mute\":").Append(mute).Append(",\"on\":").Append(run ? "true" : "false").Append(",\"err\":").Append(Js(err)).Append('}');
      meters.Clear(); blk = 0;
      return sb.ToString();
    }
  }
  static void Push(double v) {
    int s = (int)Math.Round(v * 32767); if (s > 32767) s = 32767; else if (s < -32768) s = -32768;
    lock (L) { ring[wpos % ring.Length] = (short)s; wpos++; }
  }
  // 混音格式（一般是 32 位浮点、48k、双声道）→ 16k 单声道：几个声道取平均，按比例每 resStep 个点取一次平均
  static void Take(IntPtr data, int n, bool silent) {
    int cnt = n * srcCh;
    if (!silent) {
      if (isFloat && bits == 32) { if (fbuf.Length < cnt) fbuf = new float[cnt]; Marshal.Copy(data, fbuf, 0, cnt); }
      else if (!isFloat && bits == 16) { if (sbuf.Length < cnt) sbuf = new short[cnt]; Marshal.Copy(data, sbuf, 0, cnt); }
      else silent = true;
    }
    for (int i = 0; i < n; i++) {
      double v = 0;
      if (!silent) { for (int c = 0; c < srcCh; c++) v += isFloat ? fbuf[i * srcCh + c] : sbuf[i * srcCh + c] / 32768.0; v /= srcCh; }
      acc += v; accN++; frac += 1.0;
      if (frac >= resStep) { frac -= resStep; Push(acc / accN); acc = 0; accN = 0; }
    }
  }
  static string ProcName(uint pid) {
    string s; if (pname.TryGetValue(pid, out s)) return s;
    try { s = Process.GetProcessById((int)pid).ProcessName; } catch { s = "pid" + pid; }
    pname[pid] = s; return s;
  }
  static void Sessions(IAudioSessionManager2 sm) {
    foreach (var kv in sess) { try { Marshal.ReleaseComObject(kv.Value); } catch { } }
    sess.Clear();
    IAudioSessionEnumerator en = null;
    try {
      sm.GetSessionEnumerator(out en); int n; en.GetCount(out n);
      for (int i = 0; i < n; i++) {
        object o; en.GetSession(i, out o);
        var c2 = o as IAudioSessionControl2; var mi = o as IAudioMeterInformation;
        if (c2 == null || mi == null) continue;
        uint pid = 0; try { c2.GetProcessId(out pid); } catch { }
        string name = c2.IsSystemSoundsSession() == 0 ? "System" : ProcName(pid);
        sess.Add(new KeyValuePair<string, IAudioMeterInformation>(name, mi));
      }
    } catch { }
    finally { if (en != null) { try { Marshal.ReleaseComObject(en); } catch { } } }
  }
  static void Meter(IAudioEndpointVolume ev, bool volNow) {
    var val = new Dictionary<string, byte>();
    foreach (var kv in sess) {
      float p = 0; try { kv.Value.GetPeakValue(out p); } catch { }
      byte bv = (byte)Math.Min(255, Math.Max(0, (int)(p * 255))); byte old;
      if (!val.TryGetValue(kv.Key, out old) || bv > old) val[kv.Key] = bv;
    }
    lock (L) {
      foreach (var kv in val) { List<byte> l; if (!meters.TryGetValue(kv.Key, out l)) { l = new List<byte>(); for (int i = 0; i < blk; i++) l.Add(0); meters[kv.Key] = l; } l.Add(kv.Value); }
      foreach (var kv in meters) if (!val.ContainsKey(kv.Key)) kv.Value.Add(0);
      blk++;
    }
    if (volNow && ev != null) { try { float v; ev.GetMasterVolumeLevelScalar(out v); vol = v; bool m; ev.GetMute(out m); mute = m ? 1 : 0; } catch { } }
  }
  static void Loop() {
    IAudioClient ac = null; IAudioCaptureClient cc = null; IAudioSessionManager2 sm = null; IAudioEndpointVolume ev = null;
    try {
      var en = (IMMDeviceEnumerator)new MMDeviceEnumeratorCo();
      IMMDevice dev; en.GetDefaultAudioEndpoint(0, 1, out dev);          // eRender, eMultimedia
      object o;
      Guid iac = typeof(IAudioClient).GUID; dev.Activate(ref iac, 23, IntPtr.Zero, out o); ac = (IAudioClient)o;
      Guid ism = typeof(IAudioSessionManager2).GUID; try { dev.Activate(ref ism, 23, IntPtr.Zero, out o); sm = (IAudioSessionManager2)o; } catch { sm = null; }
      Guid iev = typeof(IAudioEndpointVolume).GUID; try { dev.Activate(ref iev, 23, IntPtr.Zero, out o); ev = (IAudioEndpointVolume)o; } catch { ev = null; }
      IntPtr pf; ac.GetMixFormat(out pf);
      int tag = Marshal.ReadInt16(pf, 0) & 0xFFFF; srcCh = Marshal.ReadInt16(pf, 2); srcRate = Marshal.ReadInt32(pf, 4); bits = Marshal.ReadInt16(pf, 14);
      isFloat = tag == 3 || (tag == 0xFFFE && Marshal.ReadInt32(pf, 24) == 3);
      resStep = srcRate / (double)RATE;
      ac.Initialize(0, 0x00020000, 2000000, 0, pf, IntPtr.Zero);         // 共享模式 + 回环（AUDCLNT_STREAMFLAGS_LOOPBACK），缓冲 200 毫秒
      Marshal.FreeCoTaskMem(pf);
      Guid icc = typeof(IAudioCaptureClient).GUID; ac.GetService(ref icc, out o); cc = (IAudioCaptureClient)o;
      ac.Start();
      var sw = Stopwatch.StartNew(); long lastMeter = -100, lastSess = -5000, tick = 0;
      while (run) {
        Thread.Sleep(5);
        uint pk; cc.GetNextPacketSize(out pk);
        while (pk > 0 && run) {
          IntPtr data; uint n, flags; ulong p1, p2;
          cc.GetBuffer(out data, out n, out flags, out p1, out p2);
          Take(data, (int)n, (flags & 2) != 0);                            // AUDCLNT_BUFFERFLAGS_SILENT
          cc.ReleaseBuffer(n);
          cc.GetNextPacketSize(out pk);
        }
        long t = sw.ElapsedMilliseconds;
        if (sm != null && t - lastSess >= 1000) { lastSess = t; Sessions(sm); }
        while (t - lastMeter >= 20) { lastMeter = lastMeter < 0 ? t : lastMeter + 20; Meter(ev, (tick++ % 25) == 0); }
      }
      try { ac.Stop(); } catch { }
    } catch (Exception e) { err = e.Message; }
    finally {
      run = false;
      foreach (var kv in sess) { try { Marshal.ReleaseComObject(kv.Value); } catch { } }
      sess.Clear();
      foreach (var c in new object[] { cc, ac, sm, ev }) { if (c != null) { try { Marshal.ReleaseComObject(c); } catch { } } }
    }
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
# 系统媒体（Windows 的媒体会话：音乐软件、浏览器放东西都会报）：谁在放、放的什么、在放还是暂停、放到哪了
#   给 GCA 当「系统状态」：放歌做没做到看它，不靠认屏幕上的字（v1 真机测试里搜索结果有歌名就以为放起来了）
function Lg-Media {
  Init-Ocr
  if ($script:asTask -eq $null) { return 'null' }
  try { $null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime] } catch { return 'null' }
  $mgr = Lg-Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
  $out = New-Object System.Collections.ArrayList
  foreach ($s in $mgr.GetSessions()) {
    $p = $null; try { $p = Lg-Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]) } catch { }
    $st = ''; try { $st = [string]$s.GetPlaybackInfo().PlaybackStatus } catch { }
    $pos = -1; $dur = -1; try { $tl = $s.GetTimelineProperties(); $pos = [int]$tl.Position.TotalSeconds; $dur = [int]$tl.EndTime.TotalSeconds } catch { }
    $t = ''; $a = ''; if ($p -ne $null) { $t = [string]$p.Title; $a = [string]$p.Artist }
    [void]$out.Add('{"app":' + (Lg-Js ([string]$s.SourceAppUserModelId)) + ',"title":' + (Lg-Js $t) + ',"artist":' + (Lg-Js $a) + ',"status":' + (Lg-Js $st) + ',"pos":' + $pos + ',"dur":' + $dur + '}')
  }
  return '[' + ($out -join ',') + ']'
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
  $pb = 'false'; if ($script:LgProbeOk) { $pb = 'true' }
  $er = 'false'; if ($script:LgEarOk) { $er = 'true' }
  return '{"eye":' + $e + ',"ocr":' + $o + ',"safe":' + $sf + ',"probe":' + $pb + ',"ear":' + $er + ',"lang":' + (Lg-Js $script:ocrLang) + ',"max":' + [int]$script:ocrMax + ',"err":' + (Lg-Js (($script:eyeErr + ' ' + $script:ocrErr + ' ' + $script:safeErr).Trim())) + '}'
}
`;
const psq = (v) => String(v == null ? "" : v).replace(/'/g, "''");
const PS_EYE = (pid, f = {}) => PS_EYE_SRC.replace("__PID__", String(Number(pid) || 0)).replace("__EYECS__", psq(f.eyeCs)).replace("__EYEDLL__", psq(f.eyeDll));

// 一个单独编译的小工具：有编好的 DLL 就直接加载，没有就现编；编不过只是少了这个本事（$script:<类名>Ok 是 false）
const PS_UNIT = (name, cls, cs, dll, refs) => `# ---------- ${name}（${cls}，单独编译：编不过也不影响别的） ----------
$script:${cls}Ok = $false; $script:${cls}Err = ''
try {
  $ul = $false
  if ('${psq(dll)}' -and (Test-Path -LiteralPath '${psq(dll)}')) { try { Add-Type -Path '${psq(dll)}'; $ul = $true } catch { } }
  if (-not $ul) { if (-not ('${psq(cs)}' -and (Test-Path -LiteralPath '${psq(cs)}'))) { throw 'no source' }; Add-Type -Path '${psq(cs)}' ${refs} -IgnoreWarnings }
  $script:${cls}Ok = $true
} catch { $script:${cls}Err = '${cls}: ' + [string]$_.Exception.Message }`;

// opt.hand：手的那个小程序（第二个进程）——只管鼠标键盘、前台窗口、光标、摸一摸：不带视网膜 / 认字 / 听，线程优先级正常
const PS = (pid, f = {}, opt = {}) => `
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
${opt.hand ? "$script:eyeOk = $false; $script:eyeErr = 'hand'" : PS_EYE(pid, f)}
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
${PS_UNIT("摸一摸", "LgProbe", f.probeCs, f.probeDll, "-ReferencedAssemblies $refs")}
${opt.hand ? "$script:LgEarOk = $false; $script:LgEarErr = 'hand'" : PS_UNIT("听", "LgEar", f.earCs, f.earDll, "")}
# 截屏、认字、读控件都在这个线程上：让它比别的软件低一档，电脑忙的时候先让要操作的软件跑（钩子线程另外是最高）；手的那个小程序照常
try { [System.Threading.Thread]::CurrentThread.Priority = [System.Threading.ThreadPriority]::${opt.hand ? "Normal" : "BelowNormal"} } catch { }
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
      'windows' { Reply $q.id $true ([LgPc]::Windows([bool]$q.all)) }
      'show'    { Reply $q.id $true ([string]([LgPc]::Show([long]$q.hwnd))).ToLower() }
      'wincmd'  { Reply $q.id $true ([string]([LgPc]::WinCmd([long]$q.hwnd, [int]$q.cmd))).ToLower() }
      'focus'   { if ($script:safeOk) { Reply $q.id $true ([string]([LgSafe]::Focus([long]$q.hwnd))).ToLower() } else { Reply $q.id $true ([string]([LgPc]::Focus([long]$q.hwnd))).ToLower() } }
      'place'   { if ($script:safeOk) { Reply $q.id $true ([string]([LgSafe]::Place([long]$q.hwnd, [int]$q.x, [int]$q.y, [int]$q.w, [int]$q.h))).ToLower() } else { Reply $q.id $true 'false' } }
      'alive'   { if ($script:safeOk) { Reply $q.id $true ([string]([LgSafe]::Alive([long]$q.hwnd, [int]$q.ms))) } else { Reply $q.id $true '1' } }
      'ui'      { Reply $q.id $true ([LgPc]::Ui([long]$q.hwnd, [int]$q.max, [string]$q.find, [int]$q.ms)) }
      'uiall'   { Reply $q.id $true ([LgPc]::UiAll([int]$q.max)) }
      'winrect' { Reply $q.id $true ([LgPc]::Rect([long]$q.hwnd)) }
      'caps'    { Reply $q.id $true (Lg-Caps) }
      'stream'  { if (-not $script:eyeOk) { throw 'eye unavailable' }; if ([bool]$q.on) { Reply $q.id $true ([LgRetina]::Start([string]$q.file, [int]$q.tile, [int]$q.stride)) } else { Reply $q.id $true ([LgRetina]::Stop()) } }
      'streamhot' { if ($script:eyeOk) { Reply $q.id $true ([LgRetina]::Hot([int]$q.ms)) } else { Reply $q.id $true 'false' } }
      'snap'    { Reply $q.id $true ([LgRetina]::Snap([bool]$q.full)) }
      'ocr'     { Reply $q.id $true (Lg-Ocr $q) }
      'media'   { Reply $q.id $true (Lg-Media) }
      'uifast'  { Reply $q.id $true ([LgEye]::UiFast([long]$q.hwnd, [int]$q.max, [int]$q.scopes, [int]$q.ms)) }
      'watch'   { if ([bool]$q.on) { Reply $q.id $true ([LgHook]::Start()) } else { Reply $q.id $true ([LgHook]::Stop()) } }
      'cursor'  { Reply $q.id $true ([LgPc]::Stat()) }
      'imeoff'  { if ($script:LgProbeOk) { Reply $q.id $true ([string]([LgProbe]::ImeOff())) } else { Reply $q.id $true '-1' } }
      'imeset'  { if ($script:LgProbeOk) { Reply $q.id $true ($(if ([LgProbe]::ImeSet([int]$q.open)) { 'true' } else { 'false' })) } else { Reply $q.id $true 'false' } }
      'probe'   { if ($script:LgProbeOk) { Reply $q.id $true ([LgProbe]::At([double]$q.x, [double]$q.y, [bool]$q.uia)) } else { Reply $q.id $false ('probe: ' + $script:LgProbeErr) } }
      'hit'     { if ($script:LgProbeOk) { $j = [LgProbe]::Hit([double]$q.x, [double]$q.y, [bool]$q.uia); Reply $q.id $true ($j.Substring(0, $j.Length - 1) + ',"elev":' + [LgPc]::ElevOf([long][LgProbe]::LastPid) + ',"uipi":' + [LgPc]::Uipi([long][LgProbe]::LastRoot) + ',"selfElev":' + [LgPc]::SelfElev() + '}') } else { Reply $q.id $false ('probe: ' + $script:LgProbeErr) } }
      'uiado'   { if ($script:LgProbeOk) { Reply $q.id $true ([LgProbe]::Do([double]$q.x, [double]$q.y, [string]$q.act)) } else { Reply $q.id $false ('probe: ' + $script:LgProbeErr) } }
      'editors' { if ($script:LgProbeOk) { Reply $q.id $true ([LgProbe]::Editors([long]$q.hwnd, [int]$q.ms)) } else { Reply $q.id $false ('probe: ' + $script:LgProbeErr) } }
      'hold'    { Reply $q.id $true ([LgHook]::Hold([bool]$q.on, [int]$q.ms)) }
      'ear'     { if ($script:LgEarOk) { if ([bool]$q.on) { Reply $q.id $true ([LgEar]::Start()) } else { Reply $q.id $true ([LgEar]::Stop()) } } else { Reply $q.id $false ('ear: ' + $script:LgEarErr) } }
      'audio'   { if ($script:LgEarOk) { Reply $q.id $true ([LgEar]::Read()) } else { Reply $q.id $false ('ear: ' + $script:LgEarErr) } }
      'clipfiles' { Reply $q.id $true (Lg-ClipFiles $q.paths) }
      'input'   {
        $slept = 0; $sf = 0; $po = 0; $pm = 0; $held = @{}
        [LgPc]::ResetStat()
        try {
          foreach ($e in $q.ev) {
            switch ($e.t) {
              'move'  { [LgPc]::Move([double]$e.x, [double]$e.y) }
              'moveq' { if ($script:safeOk) { if (-not [LgSafe]::MoveQ([double]$e.x, [double]$e.y)) { $sf++ } } else { [LgPc]::Move([double]$e.x, [double]$e.y) } }
              'down'  { [LgPc]::Move([double]$e.x, [double]$e.y); if ($e.via -eq 'post' -and $script:safeOk) { if ([LgSafe]::Post([int]$e.b, $true) -eq 1) { $po++ } else { $pm++ } } else { [LgPc]::Btn([int]$e.b, $true) } }
              'up'    { [LgPc]::Move([double]$e.x, [double]$e.y); if ($e.via -eq 'post' -and $script:safeOk) { if ([LgSafe]::Post([int]$e.b, $false) -eq 1) { $po++ } else { $pm++ } } else { [LgPc]::Btn([int]$e.b, $false) }; Start-Sleep -Milliseconds 12 }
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
        Reply $q.id $true ([LgPc]::Stat().Replace('{"failed":', '{"safeFailed":' + $sf + ',"posted":' + $po + ',"postMiss":' + $pm + ',"failed":'))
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

// 注入器的回报 → { sent, failed, err, moveMiss, cursor, fgElev, fgUipi, selfElev }（fgUipi：前台窗口收不收得到我们发的东西，1 收不到）；老版本注入器只回 true，就当不知道（不报错）
function statOf(r, sent) {
  if (!r || typeof r !== "object") return { sent, failed: 0, moveMiss: 0, unknown: true };
  const num = (v) => (Number.isFinite(+v) ? +v : 0);
  const cur = r.cx != null && r.cy != null && Number.isFinite(+r.cx) && Number.isFinite(+r.cy) ? { x: +r.cx, y: +r.cy } : null;
  return { sent, failed: num(r.failed) + num(r.safeFailed), err: num(r.err), moveMiss: num(r.moveMiss), ...(num(r.posted) || num(r.postMiss) ? { posted: num(r.posted), postMiss: num(r.postMiss) } : {}), cursor: cur, fgElev: r.fgElev == null ? -1 : num(r.fgElev), fgUipi: r.fgUipi == null ? -1 : num(r.fgUipi), selfElev: r.selfElev == null ? -1 : num(r.selfElev) };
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
const BUILTIN = { 记事本: "notepad.exe", 计算器: "calc.exe", 画图: "mspaint.exe", 命令提示符: "cmd.exe", 终端: "wt.exe", 任务管理器: "taskmgr.exe", 资源管理器: "explorer.exe", 文件资源管理器: "explorer.exe", 文件管理器: "explorer.exe", 我的电脑: "explorer.exe", 此电脑: "explorer.exe", 文件夹: "explorer.exe", 控制面板: "control.exe", 设置: "ms-settings:", 截图工具: "ms-screenclip:", 声音设置: "ms-settings:sound", 蓝牙: "ms-settings:bluetooth", wifi: "ms-settings:network-wifi", 显示设置: "ms-settings:display" };

// 编译缓存：C# 源码写成 .cs（带 BOM：中文系统上编译器才按 UTF-8 读），按源码指纹起名；DLL 编好以后下次直接加载
function cachePaths(dir) {
  const fs = require("fs"), path = require("path"), crypto = require("crypto");
  const H = (t) => crypto.createHash("sha1").update(t).digest("hex").slice(0, 12);
  const hp = H(CS), he = H(EYE), hs = H(SAFE), hb = H(PROBE), ha = H(EARCS);
  const f = { dir, pcCs: path.join(dir, `lgpc-${hp}.cs`), pcDll: path.join(dir, `lgpc-${hp}.dll`), eyeCs: path.join(dir, `lgeye-${he}.cs`), eyeDll: path.join(dir, `lgeye-${he}.dll`), safeCs: path.join(dir, `lgsafe-${hs}.cs`), safeDll: path.join(dir, `lgsafe-${hs}.dll`),
    probeCs: path.join(dir, `lgprobe-${hb}.cs`), probeDll: path.join(dir, `lgprobe-${hb}.dll`), earCs: path.join(dir, `lgear-${ha}.cs`), earDll: path.join(dir, `lgear-${ha}.dll`) };
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {}
  for (const [k, src] of [["pcCs", CS], ["eyeCs", EYE], ["safeCs", SAFE], ["probeCs", PROBE], ["earCs", EARCS]]) { try { if (!fs.existsSync(f[k])) fs.writeFileSync(f[k], "\ufeff" + src, "utf8"); } catch (e) {} }
  return f;
}
// 后台把 C# 编成 DLL（另开一个 PowerShell，编到临时名字，JS 等它退出再改成正式名字：编到一半断了也不会留下坏的 DLL）
function buildScript(jobs) {
  const lines = ["$ErrorActionPreference = 'Stop'", "Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase, System.Drawing",
    "$refs = @([System.Windows.Automation.AutomationElement].Assembly.Location, [System.Windows.Automation.ControlType].Assembly.Location, [System.Windows.Rect].Assembly.Location)"];
  for (const j of jobs) lines.push(`try { Add-Type -Path '${psq(j.cs)}' -ReferencedAssemblies ($refs${j.drawing ? " + @([System.Drawing.Bitmap].Assembly.Location)" : ""}) -OutputAssembly '${psq(j.tmp)}' -OutputType Library -IgnoreWarnings } catch { }`);
  return lines.join("\r\n") + "\r\n";
}

// 回环录音取回来的一段 → { rate, t0, t1, pcm: Float32Array, sess: { 软件: Float32Array(每 20 毫秒的峰值) }, vol }
//   没有声音时回环录音不给数据：按时间补上安静（不然声音和时间对不上）
// 捞小智自己的进程名（Electron 的 exe）：自己放出来的声音（控制大屏里你开的视频、它念的话）不算「别的软件在出声」
const SELF_PROC = (() => { try { return require("path").basename(process.execPath).replace(/\.exe$/i, "").toLowerCase(); } catch (e) { return ""; } })();
function decodeAudioWith(r, state, nowMs, skip) {
  if (!r || typeof r !== "object") return null;
  const raw = Buffer.from(String(r.pcm || ""), "base64"), n = raw.length >> 1, rate = +r.rate || 16000;
  const t1 = nowMs, dur = n / rate * 1000, gap = state.last ? Math.max(0, Math.min(10000, t1 - state.last - dur)) : 0;
  const pad = gap > 60 ? Math.round(gap / 1000 * rate) : 0, pcm = new Float32Array(pad + n);
  for (let i = 0; i < n; i++) pcm[pad + i] = raw.readInt16LE(i * 2) / 32768;
  const sess = {}, blk = Math.ceil(pcm.length / (rate * 0.02)), padB = Math.round(pad / (rate * 0.02));
  for (const [k, v] of Object.entries(r.sess || {})) { if (skip && skip.has(String(k).toLowerCase())) continue; const b = Buffer.from(String(v), "base64"), a = new Float32Array(blk); for (let i = 0; i < b.length && padB + i < blk; i++) a[padB + i] = b[i] / 255; sess[k] = a; }
  state.last = t1;
  return { rate, t0: t1 - pcm.length / rate * 1000, t1, pcm, sess, vol: { level: r.vol >= 0 ? +r.vol : null, mute: r.mute === 1 ? true : r.mute === 0 ? false : null }, err: r.err || "" };
}

// 视网膜推过来的一行（LGFR）→ core/sight-stream.js 的统一格式：
//   r 从头来（整张指纹 hb）；f 一帧（c：变了的方块，每块 8 字节 = 编号 + 新指纹，小端；m：挪动块 [x,y,w,h,dx,dy]；p：光标）；src 换了来源
function decodeFrame(j) {
  if (!j || typeof j !== "object") return null;
  const u32 = (b64) => { const b = Buffer.from(String(b64 || ""), "base64"), a = new Uint32Array(b.length >> 2); for (let i = 0; i < a.length; i++) a[i] = b.readUInt32LE(i * 4); return a; };
  if (j.k === "r") return { k: "r", seq: +j.s >>> 0, w: +j.w, h: +j.h, tile: +j.tile, cols: +j.cols, rows: +j.rows, hash: u32(j.hb), src: String(j.src || "") };
  if (j.k === "src") return { k: "src", src: String(j.src || ""), why: String(j.why || "") };
  const c = u32(j.c), n = c.length >> 1, tiles = new Uint32Array(n), hashes = new Uint32Array(n);
  for (let i = 0; i < n; i++) { tiles[i] = c[i * 2]; hashes[i] = c[i * 2 + 1]; }
  const moves = Array.isArray(j.m) ? j.m.filter((q) => Array.isArray(q) && q.length === 6).map(([x, y, w, h, dx, dy]) => ({ x, y, w, h, dx, dy })) : [];
  return { k: "f", seq: +j.s >>> 0, tiles, hashes, moves, cur: Array.isArray(j.p) ? { x: +j.p[0], y: +j.p[1] } : null };
}

function create(o = {}) {
  const log = o.log || (() => {});
  let earLast = 0; const earState = { get last() { return earLast; }, set last(v) { earLast = v; } };
  const selfSkip = new Set([SELF_PROC, ...(o.selfProcs || [])].filter(Boolean).map((x) => String(x).toLowerCase()));
  const decodeAudio = (r) => decodeAudioWith(r, earState, Date.now(), selfSkip);
  const isWin = (o.platform || process.platform) === "win32";
  let p = null, buf = "", seq = 0, ready = null, lastSize = null, cache = null, capsP = null, ocrSeq = 0;
  const wait = new Map();
  const userCbs = new Set(), frameCbs = new Set();
  const vs = { file: "", fd: null, hotUntil: 0, starts: 0, frames: 0, snaps: 0, rows: 0, src: "" };   // 视网膜
  const closeFd = () => { if (vs.fd != null) { try { fsx.closeSync(vs.fd); } catch (e) {} vs.fd = null; } };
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
    for (const k of ["probe", "ear"]) if (f[k + "Dll"] && !fsx.existsSync(f[k + "Dll"])) jobs.push({ cs: f[k + "Cs"], dll: f[k + "Dll"], tmp: f[k + "Dll"] + "." + process.pid + ".tmp.dll" });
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
          if (line.startsWith("LGFR ")) { let ev; try { ev = decodeFrame(JSON.parse(line.slice(5))); } catch (e) { continue; } vs.frames++; if (ev.k === "src") vs.src = ev.src; for (const cb of frameCbs) { try { cb(ev); } catch (e) {} } continue; }   // 视网膜推过来的一帧
          if (line.startsWith("LGEV ")) { let ev; try { ev = JSON.parse(line.slice(5)); } catch (e) { continue; } if (ev && ev.k === "d" && onSelf(ev.x, ev.y)) ev.self = true; for (const cb of userCbs) { try { cb(ev); } catch (e) {} } continue; }   // 老师的手（钩子推过来的）；self：点在捞小智自己的窗口上（老师回来跟它说话了）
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
  async function reqMain(op, body = {}, ms = 20000) {
    await start();
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { wait.delete(id); reject(new Error("没响应（" + op + "）")); }, ms);
      wait.set(id, { resolve, reject, t });
      p.stdin.write(JSON.stringify({ id, op, ...body }) + "\n");
    });
  }
  // ---------- 手（第二个小程序）：动鼠标键盘、问前台窗口和光标，不排在认字、截屏、取窗口列表后面 ----------
  //   以前只有一个 PowerShell 小程序、一问一答排着队：认一块字几十到几百毫秒，这时候鼠标那一小段只能等着（鼠标走走停停、半天不动）。
  //   手的小程序只做这几样（线程优先级正常；认字那个低一档）。第一次启动 DLL 还没编好时先不开（不另外现编一遍），照旧走一个；
  //   3 分钟没动手就关掉（省内存），要动手再开
  const HAND_OPS = new Set(["input", "cursor", "winrect", "alive", "focus", "show", "place", "imeoff", "imeset", "hit", "probe"]);
  let hp = null, hbuf = "", hready = null, hseq = 0, hfail = 0, hidleT = null, hok = false;
  const hwait = new Map(), hs = { reqs: 0, fallbacks: 0, starts: 0 };
  const handCan = () => o.handWorker !== false && hfail < 2 && (!!o.spawn || (() => { try { const f = paths(); return fsx.existsSync(f.pcDll) && fsx.existsSync(f.safeDll) && fsx.existsSync(f.probeDll); } catch (e) { return false; } })());
  function handStop() { clearTimeout(hidleT); hidleT = null; const q = hp; hp = null; hready = null; hok = false; if (q) { try { q.stdin.end(); } catch (e) {} setTimeout(() => { try { q.kill(); } catch (e) {} }, 1500); } }
  function handStart() {
    if (hready) return hready;
    hready = new Promise((resolve, reject) => {
      const fs = require("fs"), path = require("path"), os = require("os");
      const file = path.join(os.tmpdir(), `lgpc-hand-${process.pid}.ps1`);
      try { fs.writeFileSync(file, "\ufeff" + PS(process.pid, paths(), { hand: true }), "utf8"); } catch (e) { reject(e); return; }
      const q = (o.spawn || spawn)("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
      hp = q; hs.starts++; let up = false;
      const t = setTimeout(() => reject(new Error("手的小程序 20 秒没启动起来")), 20000);
      q.stdout.on("data", (d) => {
        hbuf += d.toString("utf8");
        let i;
        while ((i = hbuf.indexOf("\n")) >= 0) {
          const line = hbuf.slice(0, i).trim(); hbuf = hbuf.slice(i + 1);
          if (line === "LGPC_READY") { clearTimeout(t); up = true; if (hp === q) hok = true; resolve(); continue; }
          if (!line.startsWith("LGPC ")) continue;
          let r; try { r = JSON.parse(line.slice(5)); } catch (e) { continue; }
          const w = hwait.get(r.id); if (!w) continue;
          hwait.delete(r.id); clearTimeout(w.t);
          r.ok ? w.resolve(r.data) : w.reject(new Error(r.err || "出错了"));
        }
      });
      q.stderr.on("data", (d) => log("手的小程序：" + String(d).trim().slice(0, 300)));
      q.on("error", (e) => { clearTimeout(t); reject(e); });
      // 没起来就退出了（脚本出错）：马上算失败，不干等 20 秒
      q.on("exit", () => { if (!up) { clearTimeout(t); reject(new Error("手的小程序没起来就退出了")); } if (hp === q) { hp = null; hready = null; hok = false; } for (const w of hwait.values()) w.reject(Object.assign(new Error("手的小程序退出了"), { handDead: true })); hwait.clear(); });
      q.stdin.on("error", () => {});
    });
    hready.catch(() => { hready = null; hp = null; hfail++; });
    return hready;
  }
  async function reqHand(op, body = {}, ms = 20000) {
    await handStart();
    clearTimeout(hidleT); hidleT = setTimeout(handStop, o.handIdleMs || 180000); if (hidleT.unref) hidleT.unref();
    const id = ++hseq, q = hp; hs.reqs++;
    if (!q) throw Object.assign(new Error("手的小程序不在了"), { handDead: true });
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { hwait.delete(id); reject(new Error("没响应（" + op + "）")); }, ms);
      hwait.set(id, { resolve, reject, t });
      q.stdin.write(JSON.stringify({ id, op, ...body }) + "\n");
    });
  }
  // 手的那几样：手的小程序开好了就走它；还在开（一两秒）就这一下照旧走原来那个、不等它，顺手把它开起来
  async function req(op, body = {}, ms = 20000) {
    if (HAND_OPS.has(op) && handCan()) {
      if (hok && hp) {
        try { return await reqHand(op, body, ms); }
        catch (e) { if (!(e && (e.handDead || /手的小程序/.test(e.message || "")))) throw e; hs.fallbacks++; log("手的小程序不在了，这一下照旧走一个：" + e.message); }
      } else { hs.fallbacks++; handStart().catch(() => {}); }
    }
    return reqMain(op, body, ms);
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
  let grabShown = false;   // 意图层底部那条「捞小智在操作，鼠标键盘先交给它」亮着没有（世界引擎不看那一块）
  // ---------- 意图层画在哪：世界引擎不看这些地方（截屏看得见意图层的时候） ----------
  //   画之前先按这一下要画什么估一块（目标框、圈、标签、轨迹，宁大勿小），页面画完报回准确的；收起以后再留 0.4 秒（淡出的动画）。
  //   世界引擎每喂一帧都问一次 mask：画上去之前就已经不看了，收起之前也一直不看——画的东西一帧都漏不进去
  let iRects = [], iPre = [], iPreUntil = 0, iGraceUntil = 0, iGrace = [], iPollT = null, iActiveUntil = 0;
  function iPreOf(ev) {
    if (!ev || !ev.op) return [];
    if (ev.op === "show" && (ev.x != null || ev.box)) {
      const out = [], cx = ev.x != null ? ev.x : ev.box.x + ev.box.w / 2, cy = ev.y != null ? ev.y : ev.box.y + ev.box.h / 2;
      const bx = ev.box ? ev.box : { x: cx, y: cy, w: 0, h: 0 }, gx = 0.03, gy = 0.05;
      out.push({ x: Math.min(bx.x, cx) - gx, y: Math.min(bx.y, cy) - gy, w: Math.max(bx.w, 0) + 2 * gx, h: Math.max(bx.h, 0) + 2 * gy });
      out.push({ x: cx - 0.16, y: cy - 0.09, w: 0.32, h: 0.18 });   // 标签（右、上、下、左哪边放得下放哪边）
      if (ev.from) { const n = 12; for (let k = 0; k <= n; k++) { const t = k / n, x = ev.from.x + (cx - ev.from.x) * t, y = ev.from.y + (cy - ev.from.y) * t; out.push({ x: x - 0.05, y: y - 0.06, w: 0.1, h: 0.12 }); } }
      return out;
    }
    if (ev.op === "fire" || ev.op === "clear") return [];
    if (ev.op === "grab") return ev.on ? [{ x: 0.3, y: 0.88, w: 0.4, h: 0.12 }] : [];
    return [{ x: 0, y: 0, w: 1, h: 1 }];   // 倒数、提示、计划、对照、它眼里的这一屏：页面报回来之前整屏先不看（几十毫秒）
  }
  function iPoll() {
    if (iPollT || o.intentLayer) return;
    const tick = () => {
      iPollT = null;
      if (!intentWin || intentWin.isDestroyed() || !intentReady) return;
      intentWin.webContents.executeJavaScript("window.lgRects ? window.lgRects() : []").then((r) => { iRects = Array.isArray(r) ? r : []; iPreUntil = 0; }).catch(() => {});
      if (Date.now() < iActiveUntil || iRects.length) { iPollT = setTimeout(tick, 60); if (iPollT.unref) iPollT.unref(); }
    };
    tick();
  }
  function iNote(ev) {
    if (captureSafe()) return;
    const pre = iPreOf(ev);
    if (ev && (ev.op === "clear" || ev.op === "hide" || (ev.op === "grab" && !ev.on))) { iGrace = iRects.concat(Date.now() < iPreUntil ? iPre : []); iGraceUntil = Date.now() + 400; iRects = []; iPre = []; iPreUntil = 0; }
    if (pre.length) { iPre = pre; iPreUntil = Date.now() + 1500; }
    iActiveUntil = Date.now() + 1500; iPoll();
  }
  // 现在不看的地方（意图层）
  function iMask() {
    const vis = o.intentLayer ? true : !!(intentWin && !intentWin.isDestroyed() && intentWin.isVisible());
    if (captureSafe() || !vis) return Date.now() < iGraceUntil ? iGrace : [];
    const t = Date.now();
    return iRects.concat(t < iPreUntil ? iPre : [], t < iGraceUntil ? iGrace : []);
  }
  function intent(ev) {
    // 一句话提醒（「你接手了，我先停下」）：有灵动条就显示在灵动条上，不再在屏幕上方另弹一个框
    if (ev && ev.op === "toast" && o.toast) { try { o.toast(ev.text, ev.tone); } catch (e) {} return true; }
    if (ev && ev.op === "grab") grabShown = !!ev.on; else if (ev && ev.op === "hide") grabShown = false;
    if (dashOn()) { try { dash.put("intent", ev); } catch (e) {} if (intentWin && !intentWin.isDestroyed() && intentWin.isVisible()) { iNote({ op: "hide" }); intentWin.hide(); } return true; }
    iNote(ev);
    const w = intentLayer(); if (!w) return false;
    if (o.intentLayer) { try { w.send(ev); } catch (e) {} return true; }
    const js = `window.lgIntent && window.lgIntent(${JSON.stringify(ev)})`;
    if (!intentReady) { intentQ.push(js); if (intentQ.length > 30) intentQ.shift(); return true; }
    if (!w.isVisible()) w.showInactive();
    w.webContents.executeJavaScript(js).catch(() => {});
    return true;
  }
  function intentHide() { iNote({ op: "hide" }); if (o.intentLayer) { try { o.intentLayer.send({ op: "clear", all: true }); } catch (e) {} return; } if (intentWin && !intentWin.isDestroyed()) { if (intentReady) intentWin.webContents.executeJavaScript("window.lgIntent && window.lgIntent({op:'clear',all:true})").catch(() => {}); intentWin.hide(); } }

  // 动手的时候：捞小智缩下去、上方提示条；一会儿没动作恢复（core/pc.js 调）
  // ---------- 「它眼里的样子」：右下角一个小窗，实时画出捞小智理解的软件界面 ----------
  //   · 点不到（鼠标穿过去）、不抢焦点、不在任务栏、不在 pc_windows 的列表里（是捞小智自己的窗口）
  //   · 它自己看不见：Windows 10 2004（19041）以后设「截屏看不见」（小、不透明，没有全屏透明窗口那种发黑的问题）；
  //     更老的 Windows 截得进去——慧眼不看它那一块（mask），截整屏给看图模型时先把它藏起来
  //   · 画什么由 core/mind.js 算好（在另一个线程里），这里只管显示；o.mind === false 不开
  let mindWin = null, mindReady = false, mindLast = null, mindOff = o.mind === false ? "关掉了" : "", mindDims = null;
  // 控制大屏（app/dash.js）开着时：它眼里的样子、意图层要画的、上方提示条的字都交给大屏画（大屏盖着整个屏幕，屏幕上的红圈、小窗、提示条没意义）
  let dash = o.dash || null;
  const dashOn = () => { try { return !!(dash && dash.isOpen && dash.isOpen()); } catch (e) { return false; } };
  const dashWin = () => { try { return dash && dash.win ? dash.win() : null; } catch (e) { return null; } };
  const mindProtected = () => winBuild() >= 19041 || o.mindProtect === true;
  // 小的、不透明的窗口（上方的提示条、大屏）：Windows 10 2004 以后都设「截屏看不见」——你屏幕上照常看得见，世界引擎截到的是底下软件的干净画面
  const smallProtected = () => (o.smallProtect != null ? !!o.smallProtect : winBuild() >= 19041);
  function mindBounds(aspect) {
    const E = Elec(), wa = E.screen.getPrimaryDisplay().workArea, W = 340, ar = Math.max(0.5, Math.min(3, Number(aspect) || 1.6));
    const H = Math.round(Math.max(150, Math.min(300, W / ar)) + 64);
    return { x: wa.x + wa.width - W - 12, y: wa.y + wa.height - H - 12, width: W, height: H };
  }
  function mindLayer(aspect) {
    if (mindOff || !isWin) return null;
    const E = Elec(); if (!E || !E.BrowserWindow) return null;
    if (!overlayCheck()) return null;
    const B = mindBounds(aspect);
    if (mindWin && !mindWin.isDestroyed()) { const b = mindWin.getBounds(); if (b.height !== B.height || b.x !== B.x || b.y !== B.y) mindWin.setBounds(B); mindDims = B; return mindWin; }
    mindWin = new E.BrowserWindow({ ...B, frame: false, transparent: false, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
      focusable: false, skipTaskbar: true, hasShadow: true, alwaysOnTop: true, show: false, backgroundColor: "#10151c", title: "捞小智 · 它眼里的样子",
      webPreferences: { contextIsolation: true, sandbox: true } });
    mindWin.setAlwaysOnTop(true, "screen-saver");
    mindWin.setIgnoreMouseEvents(true);
    if (mindProtected()) { try { mindWin.setContentProtection(true); } catch (e) {} }
    mindDims = B;
    mindWin.on("closed", () => { mindWin = null; mindReady = false; });
    mindWin.loadFile(path.join(__dirname, "renderer", "mind.html")).then(() => { mindReady = true; if (mindWin && !mindWin.isDestroyed()) { mindWin.showInactive(); if (mindLast) put(mindLast); } }).catch(() => {});
    const put = (m) => { if (mindWin && !mindWin.isDestroyed() && mindReady) mindWin.webContents.executeJavaScript(`window.draw && window.draw(${JSON.stringify(m)})`).catch(() => {}); };
    mindWin._put = put;
    return mindWin;
  }
  function mind(m) {
    if (m == null) { mindLast = null; if (mindWin && !mindWin.isDestroyed()) mindWin.hide(); return true; }
    mindLast = m;
    if (dashOn()) { try { dash.put("mind", m); } catch (e) {} if (mindWin && !mindWin.isDestroyed() && mindWin.isVisible()) mindWin.hide(); return true; }
    const w = mindLayer(m.aspect); if (!w) return false;
    if (!w.isVisible() && mindReady) w.showInactive();
    if (w._put) w._put(m);
    return true;
  }
  // 这一点是不是在捞小智自己的窗口上（主窗口、操控台……；点不到的小窗、意图层不算）
  function onSelf(x, y) {
    try {
      const E = Elec(); if (!E || !E.BrowserWindow) return false;
      const B = E.screen.getPrimaryDisplay().bounds, px = B.x + x * B.width, py = B.y + y * B.height;
      const dw = dashWin();
      return E.BrowserWindow.getAllWindows().some((w) => { if (!w || w.isDestroyed() || !w.isVisible() || w.isMinimized() || w === mindWin || w === intentWin || w === dw) return false; const b = w.getBounds(); return px >= b.x && px <= b.x + b.width && py >= b.y && py <= b.y + b.height; });
    } catch (e) { return false; }
  }
  let hidden = false, barWin = null, barText = "";
  const W = () => (o.win ? o.win() : null);
  const hideSelf = o.hideSelf || (() => { const w = W(); if (w && !w.isDestroyed() && !w.isMinimized()) w.minimize(); });
  const showSelf = o.showSelf || (() => { const w = W(); if (w && !w.isDestroyed()) { if (w.isMinimized()) w.restore(); w.show(); } });
  // 屏幕上方的小条：「捞小智正在操作电脑：点「播放」· 停下」。不抢焦点（不然键盘会打到它身上）
  function bar(text) {
    if (o.bar) return o.bar(text);
    if (dashOn() && text != null) { try { dash.put("bar", text); } catch (e) {} if (barWin && !barWin.isDestroyed()) { barWin.destroy(); barWin = null; } return; }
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
    if (smallProtected()) { try { barWin.setContentProtection(true); } catch (e) {} }
    barWin.loadFile(path.join(__dirname, "renderer", "pc-bar.html")).then(() => { put(); if (barWin && !barWin.isDestroyed()) barWin.showInactive(); }).catch(() => {});
  }
  try { require("electron").ipcMain.on("pc-stop", (ev) => { if (barWin && !barWin.isDestroyed() && ev.sender === barWin.webContents) { try { o.onStop && o.onStop(); } catch (e) {} idle(); } }); } catch (e) {}
  //   opt.quiet：主动帮忙（老师在忙自己的）时不把捞小智缩下去，做完也不弹回来
  // 开始操作电脑：手的小程序先开起来（一两秒，和别的准备一起做），第一下点的时候就不用等它
  function busy(say, opt) { if (!hidden && !(opt && opt.quiet)) { hidden = true; try { hideSelf(); } catch (e) {} } try { bar(say || "操作中"); } catch (e) {} if (isWin && !hp && handCan()) handStart().catch(() => {}); }
  function idle() { try { bar(null); } catch (e) {} try { intentHide(); } catch (e) {} if (hidden) { hidden = false; try { showSelf(); } catch (e) {} } }
  // 提示条让开的次数（点的地方真在提示条上才让开）
  const gs = { asides: 0, asideSkips: 0 };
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
    const m = !mindProtected() && mindWin && !mindWin.isDestroyed() && mindWin.isVisible() ? mindWin : null;   // 老 Windows：截整屏给看图模型前把小窗藏一下
    if (b) b.hide(); if (m) m.hide();
    try { return await fn(); } finally { if (b && !b.isDestroyed()) b.showInactive(); if (m && !m.isDestroyed()) m.showInactive(); }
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

  // 截一张真的（老办法，慢一点，但一定是现在的画面）
  let lastTap = null, tapBad = false;
  const shotReal = o.shotReal || ((opt = {}) => aside(async () => {
    const { desktopCapturer, screen } = require("electron");
    const d = screen.getPrimaryDisplay(), FW = Math.round(d.size.width * d.scaleFactor), W = opt.maxW ? Math.min(FW, Math.round(opt.maxW)) : FW, H = Math.round((W * d.size.height) / d.size.width);
    const srcs = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: W, height: H } });
    const src = srcs.find((x) => x.display_id === String(d.id)) || srcs[0];
    if (!src || src.thumbnail.isEmpty()) throw new Error("截不到屏幕");
    const sz = src.thumbnail.getSize(); lastSize = sz;
    return { w: sz.width, h: sz.height, data: src.thumbnail.toBitmap() };
  }));
  // 两张图（BGRA，大小可以不一样）差多少：按比例取 32×18 个点的亮度，平均差（0～255）
  function tapDiff(a, b) {
    if (!a || !b || !a.w || !b.w) return 0;
    let sum = 0, n = 0;
    for (let gy = 0; gy < 18; gy++) for (let gx = 0; gx < 32; gx++) {
      const px = (im) => { const x = Math.min(im.w - 1, Math.floor(((gx + 0.5) / 32) * im.w)), y = Math.min(im.h - 1, Math.floor(((gy + 0.5) / 18) * im.h)), i = (y * im.w + x) * 4; return (im.data[i] + im.data[i + 1] + im.data[i + 2]) / 3; };
      sum += Math.abs(px(a) - px(b)); n++;
    }
    return sum / n;
  }

  return {
    available: () => isWin,
    windows: async (o) => { const r = await req("windows", o && o.all ? { all: 1 } : undefined); return (Array.isArray(r) ? r : r ? [r] : []); },
    show: async (id) => !!(await req("show", { hwnd: Number(id) || 0 })),
    // 窗口最小化 / 最大化 / 还原：how = "min" | "max" | "restore"
    winCmd: async (id, how) => { const cmd = { min: 6, max: 3, restore: 9 }[how]; if (!cmd || !(Number(id) > 0)) return false; return !!(await req("wincmd", { hwnd: Number(id), cmd })); },
    // 工作区（屏幕去掉任务栏），0～1：窗口最大化、贴半边以后应该占的地方
    workArea: async () => { try { const d = require("electron").screen.getPrimaryDisplay(), B = d.bounds, a = d.workArea; return { fx: (a.x - B.x) / B.width, fy: (a.y - B.y) / B.height, fw: a.width / B.width, fh: a.height / B.height }; } catch (e) { return null; } },
    setDash: (d) => { dash = d || null; return !!dash; }, dashOn,
    mind, mindOn: () => !mindOff && isWin, setMind: (on) => { mindOff = on ? "" : "关掉了"; if (!on && mindWin && !mindWin.isDestroyed()) mindWin.destroy(); return !!on; },
    focus: async (id) => !!(await req("focus", { hwnd: Number(id) || 0 })),
    // 把窗口放进一块地方（屏幕像素；操控台的舞台）：只挪位置和大小，不抢焦点
    place: async (id, r) => { const c = await capsFn(); if (!c.safe || !r || !(r.w > 0 && r.h > 0)) return false; return !!(await req("place", { hwnd: Number(id) || 0, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) })); },
    // a.ms：最多读多久（直驱每一步顺手读，给 800 毫秒；读不完就交读到的）
    ui: async (a = {}) => req("ui", { hwnd: 0, max: Math.min(200, a.max || 120), find: String(a.find || ""), ...(a.ms ? { ms: Math.max(100, Math.min(5000, a.ms | 0)) } : {}) }, 30000),
    uiAll: async (a = {}) => req("uiall", { max: Math.min(250, a.max || 200) }, 40000),
    // 原样大小的截图（BGRA，主屏幕的实际像素）：找位置时在上面裁、画格子、标号（core/raster.js）
    // 截主屏幕：maxW 给了就只要这么宽（直驱看屏幕 / 比两眼变没变用小图，省电脑，屏幕不卡）
    grab: async (opt = {}) => {
      // 先走录屏流（显卡出力、不卡）；录屏开不起来才用老办法截一张
      if (o.tap && !tapBad && !opt.fresh) { try { const f = await o.tap.frame(opt); if (f && f.w) { lastSize = { width: f.w, height: f.h }; lastTap = f; return f; } } catch (e) { log("录屏没拿到画面，改用截屏：" + e.message); } }
      const real = await shotReal(opt);
      // 和上一帧差得多，也可能是画面刚好在动（在放视频）：再取一帧，帧数在往前走、或者和真截图对得上，就不是卡住
      let frozen = !!(opt.fresh && lastTap && !tapBad && tapDiff(lastTap, real) > 12);
      if (frozen && lastTap.frames != null) { try { const again = await o.tap.frame(opt); if (again && (again.frames !== lastTap.frames || tapDiff(again, real) <= 12)) { frozen = false; lastTap = again; } } catch (e) {} }
      if (frozen) { tapBad = true; log("录屏流卡在旧画面上了，这次改成每次截屏"); try { o.tap.stop && o.tap.stop(); } catch (e) {} }
      return real;
    },
    aspect: () => (lastSize ? lastSize.width / lastSize.height : 16 / 9),
    winRect: async (id = 0) => req("winrect", { hwnd: Number(id) || 0 }),
    // ---------- 慧眼 ----------
    caps: () => capsFn(),
    // ---------- 手 ----------
    handCaps: async () => { const c = await capsFn(); let el = !!o.intentLayer; if (!el) { try { require("electron"); el = true; } catch (e) {} } return { overlay: isWin && el && overlayCheck(), captureSafe: captureSafe(), hooks: !!c.eye && !hooksOff, hold: !!c.eye && !hooksOff }; },
    // 排查用：单独关掉 / 打开意图层、钩子（core/pc.js 的 pc_health）
    setOverlay: (on) => { if (on) { if (/关掉了/.test(overlayOff)) overlayOff = ""; } else { overlayOff = "关掉了"; intentHide(); } return !overlayOff; },
    setHooks: (on) => { hooksOff = !on; if (hooksOff) req("watch", { on: false }, 6000).catch(() => {}); return !hooksOff; },
    alive: async (id = 0, ms = 250) => { const c = await capsFn(); if (!c.safe) return 1; const v = +(await req("alive", { hwnd: Number(id) || 0, ms: Math.max(20, Math.min(2000, ms | 0)) }, ms + 4000)); return Number.isFinite(v) ? v : 1; },
    health: () => ({ stream: { ...vs }, overlay: overlayOff || "开着", captureSafe: captureSafe(), hooks: hooksOff ? "关掉了" : "开着", asideSkips: gs.asideSkips, asides: gs.asides, hand: { on: !!hp, ready: hok, can: handCan(), ...hs } }),
    intent: (ev) => intent(ev),
    watch: async (on) => req("watch", { on: !!on }, 6000),
    onUser: (cb) => { if (typeof cb === "function") userCbs.add(cb); },
    clipFiles: async (paths) => req("clipfiles", { paths: (paths || []).map(String).slice(0, 20) }, 10000),
    // 打字前关掉输入法、打完恢复（返回原来开没开：1 / 0 / -1）
    imeOff: async () => { try { return Number(await req("imeoff", {}, 2000)); } catch (e) { return -1; } },
    imeRestore: async (v) => { if (Number(v) !== 1) return false; try { return !!(await req("imeset", { open: 1 }, 2000)); } catch (e) { return false; } },
    // 粘贴打字：先记下剪贴板里原来的东西（字、网页格式、图片），放进要打的字；用完放回去（老师的剪贴板不被弄丢）
    clipText: async (text) => {
      const { clipboard } = require("electron"), fm = clipboard.availableFormats() || [];
      const keep = { text: fm.some((f) => /text\/plain/.test(f)) ? clipboard.readText() : null, html: fm.some((f) => /text\/html/.test(f)) ? clipboard.readHTML() : null, image: fm.some((f) => /image\//.test(f)) ? clipboard.readImage() : null, files: fm.some((f) => /FileNameW|uri-list/i.test(f)) };
      clipboard.writeText(String(text));
      return keep;
    },
    clipRestore: async (keep) => {
      if (!keep || keep.files) return false;   // 原来是复制的文件：放不回去（只记得字、网页格式、图片），就别动它
      const { clipboard } = require("electron");
      if (keep.image && !keep.image.isEmpty()) clipboard.write({ image: keep.image, ...(keep.text != null ? { text: keep.text } : {}) });
      else if (keep.html) clipboard.write({ html: keep.html, ...(keep.text != null ? { text: keep.text } : {}) });
      else if (keep.text != null) clipboard.writeText(keep.text);
      else clipboard.clear();
      return true;
    },
    cursor: async () => statOf(await req("cursor", {}, 5000), 0),
    // 摸一摸：鼠标现在什么形状、系统光标在哪、（uia）这个点上的东西能不能滚 / 打字 / 点
    probe: async (p = {}) => { const c = await capsFn(); if (!c.probe) return null; return req("probe", { x: Number.isFinite(+p.x) ? +p.x : -1, y: Number.isFinite(+p.y) ? +p.y : -1, uia: !!p.uia }, 5000); },
    // 手的本体感觉：落点下面是谁（窗口、进程是不是管理员身份、置顶、是不是前台那个软件的、鼠标形状；uia 时加上那一点的控件和它的状态）
    //   落点下面是捞小智自己的窗口（意图层、小窗）：标 self，不当成「被别的软件挡着」
    // 大块的打字区（记事本的正文这类）：前面那个窗口里能键盘聚焦、真能打字的 Document / Pane / Edit（LgProbe.Editors，编不过就没有这个本事）
    editors: async (a = {}) => { const c = await capsFn(); if (!c.probe) return null; const ms = Math.max(200, Math.min(3000, +a.ms || 800)); return req("editors", { hwnd: Number(a.hwnd) || 0, ms }, ms + 3000); },
    hit: async (p = {}) => { const c = await capsFn(); if (!c.probe) return null; const r = await req("hit", { x: +p.x || 0, y: +p.y || 0, uia: !!p.uia }, 3000); return r && r.pid === process.pid ? { ...r, self: true } : r; },
    // 投递点击（LgSafe.Post）：down / up 带 via: "post" 就直接放进落点下面那个窗口的消息队列（不认 SendInput 点击的软件用）
    canPost: async () => !!(await capsFn()).safe,
    // 不动鼠标、直接让控件做（toggle / select / expand / collapse / invoke），回做之前和之后的状态
    uiaDo: async (p = {}) => { const c = await capsFn(); if (!c.probe) return null; return req("uiado", { x: +p.x || 0, y: +p.y || 0, act: String(p.act || "") }, 4000); },
    // 独占：捞小智动手时老师的鼠标键盘先不往下传（ms 内没续自己松开）；连按两下 Esc 马上交还
    hold: async (on, ms) => { const c = await capsFn(); if (!c.eye || hooksOff) return false; return !!(await req("hold", { on: !!on, ms: Math.max(1000, Math.min(120000, ms | 0 || 20000)) }, 4000)); },
    // 听：开 / 关系统输出的回环录音；audio 取回上次以后的声音（16k 单声道）和每个软件的音量表
    listen: async (on) => { const c = await capsFn(); if (!c.ear) return { ok: false, why: "这台电脑上回环录音没编出来" }; earLast = 0; return req("ear", { on: !!on }, 8000); },
    audio: async () => decodeAudio(await req("audio", {}, 8000)),
    // 视网膜（LgRetina）：屏幕当视频流看——画面变了才推一帧（core/sight-stream.js 收）。start 回答起点；
    //   pixels 回答上次以来变过的行（像素走共享文件，C# 那边先拷进快照，OCR 也从同一张快照裁）
    stream: isWin ? {
      start: async (a = {}) => { vs.file = pathx.join(tmp(), `lgretina-${process.pid}.raw`); closeFd(); const r = decodeFrame(await req("stream", { on: true, file: vs.file, tile: a.tile || 32, stride: a.stride || 2 }, 15000)); vs.starts++; vs.src = r.src; return r; },
      stop: async () => { closeFd(); try { await req("stream", { on: false }, 5000); } catch (e) {} return true; },
      on: (cb) => { frameCbs.add(cb); return () => frameCbs.delete(cb); },
      hot: (ms) => { const until = Date.now() + ms; if (until - vs.hotUntil < 250) return; vs.hotUntil = until; req("streamhot", { ms: Math.round(ms) }, 3000).catch(() => {}); },
      pixels: async (a = {}) => {
        const r = await req("snap", { full: !!a.full }, 15000);
        if (vs.fd == null) vs.fd = fsx.openSync(r.file, "r");
        const bands = (r.bands || []).map(([y0, y1]) => { const data = Buffer.allocUnsafe((y1 - y0) * r.w * 4); fsx.readSync(vs.fd, data, 0, data.length, y0 * r.w * 4); return { y0, y1, data }; });
        vs.snaps++; vs.rows += bands.reduce((n, b) => n + b.y1 - b.y0, 0);
        return { seq: r.seq, w: r.w, h: r.h, bands };
      },
    } : null,
    // 系统媒体会话（谁在放什么、在放还是暂停）；这台电脑没有（老系统）回 null
    media: async () => { try { const r = await req("media", {}, 6000); return Array.isArray(r) ? r : null; } catch (e) { return null; } },
    ocr: async (rect, scale = 1) => req("ocr", { file: pathx.join(tmp(), `lgocr-${process.pid}-${ocrSeq++ % 2}.bmp`), x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.w), h: Math.round(rect.h), scale: Number(scale) || 1 }, 30000),
    ocrFile: async (file) => req("ocr", { file: String(file) }, 30000),
    uiFast: async (a = {}) => { const ms = Math.max(500, Math.min(8000, a.ms || 2500)); return req("uifast", { hwnd: Number(a.hwnd) || 0, max: Math.min(600, a.max || 300), scopes: a.scopes || 1, ms }, ms + 8000); },
    // 屏幕上不看的地方（0～1，对应主屏幕）：捞小智自己的窗口——世界引擎看到的应该只有别的软件。
    //   主窗口露着（一轮做完弹回来、正在缩下去）的时候也不看：以前它一露脸，底下的酷狗、桌面就被换成捞小智自己的聊天内容，
    //   下一眼又整片换回来——整片重新认字、整片发新编号（录屏里一步新造七百多个编号、看一眼十几秒）。盖着的地方原来认出的东西留着，等它让开再对上
    mask: () => {
      const out = [];
      try {
        const d = require("electron").screen.getPrimaryDisplay(), B = d.bounds;
        const put = (b) => out.push({ x: (b.x - B.x) / B.width, y: (b.y - B.y) / B.height, w: b.width / B.width, h: b.height / B.height });
        if (barWin && !barWin.isDestroyed() && !smallProtected()) put(barWin.getBounds());
        const mw = W(); if (mw && !mw.isDestroyed() && mw.isVisible() && !mw.isMinimized()) put(mw.getBounds());
        // 意图层底部「鼠标键盘先交给它 · 连按两下 Esc 马上拿回」：截屏看得见时那一条不看（它跟着每一段程序亮、灭）
        if (grabShown && !captureSafe()) out.push({ x: 0.5 - 380 / B.width, y: (B.height - 80) / B.height, w: 760 / B.width, h: 80 / B.height });
        // 老 Windows 上「它眼里的样子」小窗也截得进去：那一块不看（它一直在变，不挡着的话画面永远「没稳」）
        if (!mindProtected() && mindWin && !mindWin.isDestroyed() && mindWin.isVisible()) put(mindWin.getBounds());
      } catch (e) {}
      // 意图层画的东西（AI 的鼠标轨迹、要点的红圈、说明条、倒数……）：截屏看得见意图层的时候，画在哪就不看哪
      for (const r of iMask()) out.push(r);
      return out;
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
      // 常见的叫法 → 开始菜单里的名字
      const ALIAS = { 谷歌浏览器: "Google Chrome", 谷歌: "Google Chrome", chrome: "Google Chrome", 浏览器: "Microsoft Edge", edge: "Microsoft Edge", 微软浏览器: "Microsoft Edge", 酷狗: "酷狗音乐", 网易云: "网易云音乐", qq音乐: "QQ音乐", word: "Word", excel: "Excel", ppt: "PowerPoint", powerpoint: "PowerPoint" };
      const t2 = ALIAS[t.replace(/\s/g, "").toLowerCase()] || ALIAS[t] || t;
      const a = bestApp(await apps(""), t2) || (t2 !== t ? bestApp(await apps(""), t) : null);
      if (!a) throw new Error(`开始菜单里没找到「${t}」：可能没装。用 pc_apps 看看装了哪些，或者装一个`);
      if (/\.lnk$/i.test(a.id)) { const e = await openPath(a.id); if (e) throw new Error(e); }
      else spawn("explorer.exe", ["shell:AppsFolder\\" + a.id], { detached: true, stdio: "ignore" }).unref();
      return { ok: true, kind: "app", opened: a.name };
    },
    busy, idle,
    close() {
      idle(); handStop(); if (p) { try { p.stdin.end(); } catch (e) {} const q = p; setTimeout(() => { try { q.kill(); } catch (e) {} }, 1500); }
      closeFd(); for (const f of [`lgretina-${process.pid}.raw`, `lgocr-${process.pid}-0.bmp`, `lgocr-${process.pid}-1.bmp`]) { try { fsx.rmSync(pathx.join(tmp(), f), { force: true }); } catch (e) {} }
    },
  };
}

module.exports = { create, bestApp, clean, statOf, BUILTIN, CS, PS, EYE, SAFE, PROBE, EARCS, PS_EYE, PS_UNIT, cachePaths, buildScript, decodeAudioWith, decodeFrame };
