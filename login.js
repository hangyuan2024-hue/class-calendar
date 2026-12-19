// 登录 / 注册 / 注册后的新手引导（男生、女生两套）
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const form = $("form");
let mode = "login";
const next = new URLSearchParams(location.search).get("next");
// 6.5 也能回到「捞捞学习」里的页面（learn/…，只许站内相对路径）
const safeNext = next && (/^[a-z0-9_-]+\.html([?#].*)?$/i.test(next) || /^(learn|course)\/[a-z0-9_\/-]*(\.html)?([?#].*)?$/i.test(next)) && !/\/\//.test(next) ? next : null;
const LS_LAST = "login_last_account_v1";
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------- 主题：选了男生 / 女生，整个页面跟着变 ----------
const STAGE = {
  "": { t: "群消息太多？<br><em>捞捞</em>帮你理清楚", l: "作业、通知、活动自动整理成日历，换手机、换浏览器登录同一个账号，你的待办都在。", fl: ["📅", "✏️", "✨", "📌"] },
  f: { t: "你好呀～<br>欢迎来到<em>你的小宇宙</em>", l: "把作业、社团、生活小事都收进一本可爱的日历里，再配一套樱花粉，每天打开都开心一点。", fl: ["🌸", "💗", "✨", "🎀", "🌷"] },
  m: { t: "准备好了吗？<br>一起<em>升级</em>这个学期", l: "作业截止、考试安排、训练计划一屏掌握，完成任务攒经验，在捞捞元宇宙里解锁成就。", fl: ["⭐", "🚀", "✨", "🪐", "⚡"] },
};
function setGender(g) {
  document.documentElement.dataset.g = g || "";
  const st = document.body.classList.contains("studio-public") ? { t: "让今天，<br>成为一个好开始。", l: "登录你的账号，把课表、作业和自己的小目标放在一起。慢慢来，每一步都算数。", fl: [] } : document.body.classList.contains("campus-public") ? { t: "校园生活有点忙，<br><em>每一天，都有方向。</em>", l: "把课表、作业和班级通知放在一起。从第一节课到每一个小目标，捞捞陪你从容安排校园生活。", fl: [] } : STAGE[g || ""];
  $("stageTitle").innerHTML = st.t; $("stageLead").textContent = st.l;
  document.querySelector('meta[name="theme-color"]').content = document.body.classList.contains("studio-public") ? "#f6f5f1" : g === "f" ? "#ffe1ec" : g === "m" ? "#d6e2ff" : "#cdeeff";
  floaties(st.fl);
}
function floaties(list) {
  const box = $("floaties"); box.innerHTML = "";
  if (reduce || !list.length) return;
  for (let i = 0; i < 10; i++) {
    const s = document.createElement("span"); s.className = "floaty"; s.textContent = list[i % list.length];
    s.style.cssText = `left:${5 + Math.random() * 85}%;bottom:-40px;animation-delay:${-Math.random() * 9}s;animation-duration:${8 + Math.random() * 6}s;font-size:${16 + Math.random() * 14}px`;
    box.appendChild(s);
  }
}

// ---------- 登录 / 注册切换 ----------
function setMode(m) {
  mode = m;
  form.classList.toggle("signup", m === "signup");
  $("tabs").classList.toggle("signup", m === "signup");
  document.querySelectorAll("#tabs button").forEach((b) => { const on = b.dataset.mode === m; b.classList.toggle("on", on); b.setAttribute("aria-selected", String(on)); b.tabIndex = on ? 0 : -1; });
  $("goText").textContent = m === "signup" ? "注册并开始" : "登录";
  $("cardTitle").textContent = m === "signup" ? "创建你的账号 ✨" : "欢迎回来 👋";
  $("cardSub").textContent = m === "signup" ? "一分钟搞定，账号不需要邮箱和手机号" : "登录后查看你的捞捞课程表";
  $("password").autocomplete = m === "signup" ? "new-password" : "current-password";
  $("note").textContent = m === "signup" ? "开发者、测试员身份由管理员在后台分配。" : "";
  $("msg").textContent = "";
  if (m === "signup" && agreeAuto && $("agree")) { $("agree").checked = false; agreeAuto = false; }
  const g = document.querySelector("input[name=gender]:checked");
  setGender(m === "signup" && g ? g.value : "");
  checkAccount(); checkPw();
  if ($("loginBox")) $("loginBox").classList.toggle("signup-mode", m === "signup");
  if (m === "signup" && typeof orgPick !== "undefined" && orgPick) orgPick.preload();   // 切到注册时提前把学校名单拉下来
}
$("tabs").onclick = (e) => { const b = e.target.closest("button[data-mode]"); if (b) setMode(b.dataset.mode); };
$("tabs").addEventListener("keydown", (e) => {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
  const buttons = [...$("tabs").querySelectorAll("button[data-mode]")];
  const i = buttons.indexOf(document.activeElement);
  if (i < 0) return;
  e.preventDefault();
  const n = e.key === "Home" ? 0 : e.key === "End" ? buttons.length - 1 : (i + (e.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
  setMode(buttons[n].dataset.mode); buttons[n].focus();
});

document.querySelectorAll("input[name=gender]").forEach((r) => r.addEventListener("change", () => { setGender(r.value); $("gHint").className = "hint"; $("gHint").textContent = r.value === "f" ? "已选女生：会用樱花粉主题，准备一套专属欢迎引导 🌸" : "已选男生：会用海军蓝主题，准备一套专属欢迎引导 🚀"; }));

// ---------- 输入时就提示 ----------
function checkAccount() {
  const v = $("account").value.trim().toLowerCase(), ok = CCAuth.ACCOUNT_RE.test(v);
  const hint = $("accHint"), inp = $("account");
  inp.classList.toggle("bad", !!v && !ok && mode === "signup"); inp.classList.toggle("good", ok && mode === "signup");
  $("accOk").classList.toggle("hidden", !(ok && mode === "signup"));
  if (mode !== "signup") { hint.textContent = ""; hint.className = "hint"; return ok; }
  if (!v) { hint.textContent = "3~20 位小写字母、数字或下划线，比如学号"; hint.className = "hint"; }
  else if (!ok) { hint.textContent = v.length < 3 ? "至少 3 位" : v.length > 20 ? "最多 20 位" : "只能用字母、数字和下划线"; hint.className = "hint err"; }
  else accCheck(v);   // 格式没问题：再去后台查一下有没有被注册
  return ok;
}
// ---------- 账号是不是已经被注册了（输入停下 0.4 秒后查一次） ----------
const accState = {};   // 账号 → "free" | "taken" | "unknown"
let accTimer = 0;
function accShow(v) {
  if (mode !== "signup" || $("account").value.trim().toLowerCase() !== v) return;
  const hint = $("accHint"), inp = $("account"), st = accState[v], upper = /[A-Z]/.test($("account").value);
  inp.classList.toggle("bad", st === "taken"); inp.classList.toggle("good", st === "free");
  $("accOk").classList.toggle("hidden", st !== "free");
  if (st === "taken") { hint.innerHTML = '这个账号已经被注册了。换一个，或者是你自己的？<a href="#" data-to-login>去登录 →</a>'; hint.className = "hint err"; }
  else if (st === "free") { hint.textContent = upper ? "这个账号可以用（大写字母会自动变成小写）" : "这个账号可以用"; hint.className = "hint"; }
  else if (st === "unknown") { hint.textContent = upper ? "格式没问题，大写字母会自动变成小写" : "格式没问题"; hint.className = upper ? "hint warn" : "hint"; }
  else { hint.textContent = "正在检查有没有被注册…"; hint.className = "hint"; }
}
function accCheck(v) {
  $("accOk").classList.add("hidden"); $("account").classList.remove("good");
  accShow(v);
  if (accState[v]) return;
  clearTimeout(accTimer);
  accTimer = setTimeout(async () => {
    try { accState[v] = (await CCAuth.rpc("account_available", { acct: v })) === false ? "taken" : "free"; }
    catch (e) { accState[v] = "unknown"; }   // 后台还没装这个检查：只看格式，注册时后台还会再拦
    accShow(v);
  }, 400);
}
$("accHint").addEventListener("click", (e) => {
  if (!e.target.closest("[data-to-login]")) return;
  e.preventDefault(); setMode("login"); setTimeout(() => $("password").focus(), 50);
});
// 选老师 / 学生：姓名框的提示跟着变
// 身份和「学校 / 单位」要对得上：学生、老师只能选学校；职场 / 个人只能选单位或个人使用
const SCHOOL_TYPES = ["university", "college", "high", "middle", "primary"], OTHER_TYPES = ["work", "personal"];
function syncRole() {
  const v = (document.querySelector("input[name=role]:checked") || {}).value || "student";
  $("name").placeholder = v === "teacher" ? "真实姓名，学生能看到" : v === "other" ? "名字或昵称，团队成员能看到" : "真实姓名，方便老师审批入班";
  if (typeof orgPick !== "undefined" && orgPick && orgPick.allow) orgPick.allow(v === "other" ? OTHER_TYPES : SCHOOL_TYPES);
}
document.querySelectorAll("input[name=role]").forEach((r) => r.addEventListener("change", syncRole));
function pwScore(p) { let s = 0; if (p.length >= 8) s++; if (p.length >= 12) s++; if (/[a-z]/i.test(p) && /\d/.test(p)) s++; if (/[^a-z0-9]/i.test(p) || /[a-z]/.test(p) && /[A-Z]/.test(p)) s++; return p ? Math.max(1, s) : 0; }
function checkPw() {
  const p = $("password").value, p2 = $("password2").value;
  if (mode === "signup") {
    const sc = pwScore(p); $("meter").className = "meter signup-only" + (sc ? " s" + sc : "");
    $("pwHint").textContent = !p ? "至少 8 位，字母 + 数字更安全" : p.length < 8 ? `还差 ${8 - p.length} 位` : ["", "有点弱", "还行", "不错", "很安全 👍"][sc];
    $("pwHint").className = "hint" + (p && p.length < 8 ? " err" : "");
    $("password2").classList.toggle("bad", !!p2 && p2 !== p); $("password2").classList.toggle("good", !!p2 && p2 === p);
    $("pw2Hint").textContent = p2 && p2 !== p ? "两次输入的不一样" : p2 && p2 === p ? "✓ 一致" : "";
    $("pw2Hint").className = "hint" + (p2 && p2 !== p ? " err" : "");
  } else { $("pwHint").textContent = ""; }
}
$("account").addEventListener("input", checkAccount);
$("password").addEventListener("input", checkPw); $("password2").addEventListener("input", checkPw);
// 大写锁定提醒
["password", "password2"].forEach((id) => $(id).addEventListener("keyup", (e) => {
  if (!e.getModifierState) return;
  const caps = e.getModifierState("CapsLock"), h = id === "password" ? $("pwHint") : $("pw2Hint");
  if (caps) { h.textContent = "⚠ 大写锁定开着"; h.className = "hint warn"; } else checkPw();
}));
document.querySelectorAll("[data-eye]").forEach((b) => b.onclick = () => {
  const inp = $(b.dataset.eye), show = inp.type === "password";
  inp.type = show ? "text" : "password"; b.classList.toggle("on", show); b.setAttribute("aria-label", show ? "隐藏密码" : "显示密码");
  const svg = b.querySelector("svg");
  if (svg) svg.innerHTML = show ? '<path d="M3 3l18 18"/><path d="M10.6 5.6A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.6 3.4M6.4 6.9A16.6 16.6 0 0 0 2.5 12S6 18.5 12 18.5c1.6 0 3-.4 4.2-1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>'
    : '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>';
  else b.textContent = show ? "🙈" : "👁";
});

// ---------- 学校 / 单位（选填） ----------
var orgPick = null;
if ($("orgPick") && window.CCOrg) {
  orgPick = CCOrg.mount($("orgPick"), {});
}
syncRole();

async function afterLogin(isNew) {
  const me = await CCAuth.me();
  const dest = "index.html";   // 不管什么身份，登录后都先到主页面（插件后台、班级管理在「我的」里进）
  if (isNew) return onboard(me);
  location.href = safeNext || dest;
}

// ---------- 用户协议、隐私政策：登录、注册前都要勾选同意 ----------
const LS_AGREE = "legal_agree_v1", LEGAL_VER = (window.LEGAL_INFO || {}).ver || "1";
let agreeAuto = false;   // 这台设备以前同意过同一版协议：登录时自动勾上（注册新账号要自己勾）
try { if ($("agree") && localStorage.getItem(LS_AGREE) === LEGAL_VER) { $("agree").checked = true; agreeAuto = true; } } catch (e) {}
if ($("agree")) $("agree").addEventListener("change", () => { agreeAuto = false; $("agreeBox").classList.remove("need"); if ($("agree").checked && /协议/.test($("msg").textContent)) $("msg").textContent = ""; });
function agreeOk() {
  if (!$("agree") || $("agree").checked) return true;
  const b = $("agreeBox"); b.classList.remove("need"); void b.offsetWidth; b.classList.add("need");
  $("msg").textContent = "请先阅读并勾选同意《用户协议》和《隐私政策》";
  $("agree").focus();
  return false;
}
function agreeSave() { try { localStorage.setItem(LS_AGREE, LEGAL_VER); } catch (e) {} }

form.onsubmit = async (e) => {
  e.preventDefault();
  $("msg").textContent = "";
  if (!agreeOk()) return;
  const account = $("account").value, password = $("password").value;
  const gender = (document.querySelector("input[name=gender]:checked") || {}).value || "";
  if (mode === "signup") {
    if (!checkAccount()) { $("msg").textContent = "账号格式不对"; $("account").focus(); return; }
    if (accState[account.trim().toLowerCase()] === "taken") { $("msg").textContent = "这个账号已经被注册了，换一个，或者切到「登录」"; $("account").focus(); return; }
    if (!gender) { $("msg").textContent = "请选择男生还是女生"; $("gHint").className = "hint err"; return; }
    if (!$("name").value.trim()) { $("msg").textContent = "请填写姓名"; $("name").focus(); return; }
    if (password.length < 8) { $("msg").textContent = "密码至少 8 位"; $("password").focus(); return; }
    if (password !== $("password2").value) { $("msg").textContent = "两次输入的密码不一样"; $("password2").focus(); return; }
  }
  $("go").disabled = true;
  try {
    if (mode === "signup") await CCAuth.signUp(account, password, $("name").value, (document.querySelector("input[name=role]:checked") || {}).value, gender, orgPick ? orgPick.value() : null);
    else if (/@/.test(account) && !/@calendar\.test$/i.test(account.trim())) {   // 7.31 用已绑定的邮箱当账号，配原来的密码
      const r = await CCAuth.rpc("email_pw_login", { p_email: account.trim(), p_password: password });
      if (!r || r.ok === false) throw new Error((r && r.why) || "邮箱或密码不对");
      await CCAuth.adoptSession(r);
    }
    else await CCAuth.signIn(account, password);
    try { localStorage.setItem(LS_LAST, account.trim().toLowerCase()); } catch (e2) {}
    agreeSave();
    await afterLogin(mode === "signup");
  } catch (err) {
    $("msg").textContent = err.message;
    if (mode === "login" && /账号或密码/.test(err.message)) { $("password").select(); }
  } finally {
    $("go").disabled = false;
  }
};

// ---------- 7.17 微信扫码登录（个体主体的小程序也能用：网页显示小程序码，手机扫码后在小程序里确认） ----------
const wxs = { gen: 0, id: 0, key: "", t0: 0 };
function uaLabel() {
  const u = navigator.userAgent || "";
  const os = /iPhone/.test(u) ? "iPhone" : /iPad/.test(u) ? "iPad" : /Android/.test(u) ? "安卓" : /Windows/.test(u) ? "Windows 电脑" : /Mac OS X/.test(u) ? "Mac 电脑" : /Linux/.test(u) ? "Linux 电脑" : "电脑";
  const br = /MicroMessenger/.test(u) ? "微信" : /Edg\//.test(u) ? "Edge" : /QQBrowser/.test(u) ? "QQ 浏览器" : /360SE|360EE/.test(u) ? "360 浏览器" : /Firefox\//.test(u) ? "Firefox" : /Chrome\//.test(u) ? "Chrome" : /Safari\//.test(u) ? "Safari" : "浏览器";
  return os + " · " + br;
}
function wxsSet(st, cls) { $("wxsSt").textContent = st; $("wxsSt").className = "wxs-st" + (cls ? " " + cls : ""); }
function wxsShow(on) {
  $("loginBox").classList.toggle("wxs-on", on);
  $("wxsBox").classList.toggle("hidden", !on);
  $("msg").textContent = "";
  if (on) wxsStart(); else wxs.gen++;
}
async function wxsStart() {
  const g = ++wxs.gen;
  $("wxsRe").classList.add("hidden");
  $("wxsQr").className = "wxs-qr"; $("wxsQr").innerHTML = '<div class="wxs-spin"></div>';
  wxsSet("正在生成二维码…");
  let r;
  try { r = await CCAuth.rpc("web_login_new", { ua: uaLabel() }); }
  catch (e) { if (g !== wxs.gen) return; wxsSet(/web_login_new|Could not find|PGRST202/i.test(e.message) ? "扫码登录还没开通，先用账号密码登录吧" : e.message, "err"); $("wxsRe").classList.remove("hidden"); return; }
  if (g !== wxs.gen) return;
  wxs.id = r.id; wxs.key = r.key; wxs.t0 = Date.now();
  let shown = false;
  for (;;) {
    await new Promise((ok) => setTimeout(ok, shown ? 1500 : 1000));
    if (g !== wxs.gen) return;
    let p;
    try { p = await CCAuth.rpc("web_login_poll", { id: wxs.id, key: wxs.key }); }
    catch (e) { if (Date.now() - wxs.t0 > 180000) break; continue; }   // 网络抖一下：继续等
    if (g !== wxs.gen) return;
    if (p.ok) {
      wxsSet("登录成功，正在进入…");
      try { await CCAuth.adoptSession(p.session); agreeSave(); await afterLogin(false); }
      catch (e) { wxsSet(e.message, "err"); $("wxsRe").classList.remove("hidden"); }
      return;
    }
    if (p.expired) { wxsSet("二维码过期了，点「刷新二维码」再扫"); break; }
    if (p.cancelled) { wxsSet("已在手机上取消，可以刷新后重新扫"); break; }
    if (p.img && !shown) { shown = true; $("wxsQr").innerHTML = '<img alt="登录小程序码" src="' + p.img + '">'; wxsSet("用微信扫一扫登录"); }
    if (p.scanned) { $("wxsQr").className = "wxs-qr dim"; if (!$("wxsQr").querySelector(".wxs-ok")) $("wxsQr").insertAdjacentHTML("beforeend", '<div class="wxs-ok">✓</div>'); wxsSet("已扫码，请在手机上点「确认登录」"); }
    if (!shown && (p.err || Date.now() - wxs.t0 > 25000)) { wxsSet("二维码没生成出来" + (p.err ? "（" + p.err + "）" : "") + "，先用账号密码登录吧", "err"); break; }
  }
  if (g === wxs.gen) { $("wxsQr").className = "wxs-qr dim"; $("wxsRe").classList.remove("hidden"); }
}
if ($("wxsBtn")) {   // 页面上有扫码登录（login.html / app.html）才接上
  $("wxsBtn").onclick = () => wxsShow(true);
  $("wxsBack").onclick = () => wxsShow(false);
  $("wxsRe").onclick = () => wxsStart();
}

// ---------- 注册后的新手引导 ----------
const PALS = {
  sakura: ["樱花粉", "#ff5f8f", "#ffb03b"], peach: ["蜜桃", "#ff7a6b", "#ffc24b"], lavender: ["薰衣草", "#8c6bff", "#ff7bc0"], rose: ["玫瑰", "#e0457b", "#8c6bff"],
  sky: ["天空蓝", "#1ea0ff", "#ff7b2e"], mint: ["薄荷绿", "#17b890", "#ff8a3d"], lemon: ["柠檬", "#e0b000", "#3c8dff"], galaxy: ["星空", "#5b5bd6", "#ff5fa2"],
  navy: ["海军蓝", "#2457d6", "#ffb020"], ocean: ["深海", "#0f8bb5", "#ff6a5c"], graphite: ["石墨", "#3d4b5c", "#ff7b2e"], orange: ["活力橙", "#ff8a1f", "#1ea0ff"], matcha: ["抹茶", "#5f9e45", "#e0a526"],
};
const OB = {
  f: {
    hi: (n) => `嗨，${n}～`, lead: "欢迎来到你的班级小宇宙 🌸<br>接下来花 30 秒，把这里布置成你喜欢的样子。",
    orbs: ["🌸", "💗", "🎀", "✨"], pals: ["sakura", "peach", "lavender", "rose", "sky", "mint", "galaxy", "lemon"], pal: "sakura", skin: "fresh", rec: "fresh",
    habits: [["📖", "阅读 20 分钟"], ["🔤", "背 30 个单词"], ["🌙", "11 点前睡觉"], ["💧", "喝 8 杯水"], ["🧘", "拉伸 10 分钟"], ["📝", "写日记"]],
    done: "布置好啦！", doneLead: "你的小宇宙已经准备好了，去看看吧 💫",
  },
  m: {
    hi: (n) => `${n}，欢迎加入！`, lead: "新学期任务已载入 🚀<br>先花 30 秒完成初始设置，解锁你的主控台。",
    orbs: ["⭐", "🚀", "🪐", "⚡"], pals: ["navy", "ocean", "sky", "galaxy", "graphite", "orange", "mint", "matcha"], pal: "navy", skin: "fresh", rec: "cyber",
    habits: [["🏃", "运动 30 分钟"], ["🔤", "背 30 个单词"], ["🧮", "刷 5 道题"], ["📖", "阅读 20 分钟"], ["🌙", "11 点前睡觉"], ["💧", "喝 8 杯水"]],
    done: "初始化完成！", doneLead: "装备已就绪，开始这个学期的第一个任务吧 ⚡",
  },
};
const SKINS = [["fresh", "清爽", "linear-gradient(135deg,#e5f0e8 55%,#157568 55%)"], ["clean", "简约", "linear-gradient(135deg,#ffffff,#eef1f5)"], ["paper", "书页", "linear-gradient(135deg,#f6efe2,#e3cfae)"], ["cyber", "元宇宙", "linear-gradient(135deg,#7a1cff,#00e5ff)"]];
let ob = null;
async function onboard(me) {
  const s = await CCAuth.session();
  const g = (document.querySelector("input[name=gender]:checked") || {}).value || "m";
  const cfg = OB[g];
  ob = { step: 0, g, cfg, me, dest: safeNext || "index.html", uid: s && s.user_id, name: (me && me.display_name) || $("name").value.trim() || "同学",
    teacher: !!(me && me.role === "teacher"), other: (document.querySelector("input[name=role]:checked") || {}).value === "other", skin: cfg.skin, pal: cfg.pal, habits: new Set([cfg.habits[0][1], cfg.habits[1][1]]), sync: "cloud" };
  setGender(g);
  $("ob").classList.remove("hidden");
  renderOb();
}
const OB_STEPS = 5;
function renderOb() {
  const { step, cfg, g } = ob;
  $("obDots").innerHTML = Array.from({ length: OB_STEPS }, (_, i) => `<i class="${i === step ? "on" : ""}"></i>`).join("");
  const mascot = `<svg class="m" viewBox="0 0 ${g ? 80 : 120} ${g ? 80 : 120}" aria-hidden="true"><use href="#${g === "f" ? "avF" : "avM"}"/></svg>`;
  let h = "";
  if (step === 0) h = `<div class="ob-art">${mascot}${cfg.orbs.map((o, i) => `<span class="orb" style="animation-delay:${-i * 1.75}s">${o}</span>`).join("")}</div>
      <h3>${esc(cfg.hi(ob.name))}</h3><p class="lead">${cfg.lead}</p>
      <div class="ob-nav"><button class="go" data-ob="next">开始布置 →</button></div>`;
  if (step === 1) {
    const p = PALS[ob.pal];
    h = `<h3>${g === "f" ? "挑一套喜欢的颜色" : "选择你的主题"}</h3><p class="lead">已经帮你选好了默认的，换一个也行，以后在「我的 → 外观」里随时改。</p>
      <div class="skinrow">${SKINS.map(([id, n, bg]) => `<button data-skin="${id}" class="${ob.skin === id ? "on" : ""}"><div class="pv" style="background:${bg}"></div>${n}${cfg.rec === id && id !== cfg.skin ? '<span class="rec">试试</span>' : ""}</button>`).join("")}</div>
      <div class="pals${ob.skin === "cyber" ? " hidden" : ""}">${cfg.pals.map((id) => `<button data-pal="${id}" class="${ob.pal === id ? "on" : ""}"><span class="dot" style="background:linear-gradient(135deg,${PALS[id][1]},${PALS[id][2]})"></span>${PALS[id][0]}</button>`).join("")}</div>
      <div class="preview" style="background:${ob.skin === "cyber" ? "#0c0a20" : ob.skin === "paper" ? "#fbf8f1" : "#fff"}">
        <div class="pvh" style="background:${ob.skin === "cyber" ? "linear-gradient(135deg,#7a1cff,#00e5ff)" : `linear-gradient(135deg,${p[1]},${p[2]})`}">${ob.skin === "cyber" ? "▶ 捞捞元宇宙" : "今天有 3 件事"}</div>
        <div class="pvb" style="background:${ob.skin === "cyber" ? "#ff2bd6" : p[1]}">＋</div></div>
      <div class="ob-nav"><button class="ghost" data-ob="back">上一步</button><button class="go" data-ob="next">就这个 →</button></div>`;
  }
  if (step === 2) h = `<h3>${g === "f" ? "想养成什么小习惯？" : "选几个每日任务"}</h3><p class="lead">选 1~3 个，每天在「成长」页打个卡，${g === "f" ? "看着小火苗一天天变旺 🔥" : "连续打卡解锁成就 🏆"}。不选也可以。</p>
      <div class="chips">${cfg.habits.map(([e, n]) => `<button data-habit="${esc(n)}" class="${ob.habits.has(n) ? "on" : ""}">${e} ${esc(n)}</button>`).join("")}</div>
      <div class="ob-nav"><button class="ghost" data-ob="back">上一步</button><button class="go" data-ob="next">${ob.habits.size ? `选好了（${ob.habits.size} 个）→` : "先跳过 →"}</button></div>`;
  if (step === 3) h = `<h3>数据存在哪里？</h3><p class="lead">「我的事项」、打卡、规划这些数据，可以跟着账号走。</p>
      <div class="opts">
        <button class="opt ${ob.sync === "cloud" ? "on" : ""}" data-sync="cloud"><span class="em">☁️</span><span><b>云端同步（推荐）</b><small>换浏览器、换手机登录同一个账号都能看到</small></span></button>
        <button class="opt ${ob.sync === "local" ? "on" : ""}" data-sync="local"><span class="em">📱</span><span><b>只存在这台设备</b><small>不上传，换浏览器就看不到了</small></span></button>
      </div>
      <div class="ob-nav"><button class="ghost" data-ob="back">上一步</button><button class="go" data-ob="next">下一步 →</button></div>`;
  if (step === 4) h = `<div class="ob-art">${mascot}</div><h3>${cfg.done}</h3><p class="lead">${cfg.doneLead}<br>${ob.teacher ? "第一步：创建你的班级，把班级码发给学生。" : ob.other ? "第一步：创建一个班级 / 团队，把邀请码发给大家；或者输入别人给你的码加入。" : "第一步：找老师要班级码，加入你的班级。"}</p>
      <div class="ob-nav"><button class="ghost" data-ob="home">先去首页看看</button><button class="go" data-ob="class">${ob.teacher || ob.other ? "去创建班级 →" : "输入班级码 / 自己建班 →"}</button></div>`;
  $("obBody").innerHTML = `<div class="ob-step${ob.shown === step ? "" : " anim"}">${h}</div>${step < OB_STEPS - 1 ? `<button class="ob-skip" data-ob="skip">跳过，直接用默认设置</button>` : ""}`;
  ob.shown = step;
}
$("obBody").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.skin) { ob.skin = b.dataset.skin; renderOb(); return; }
  if (b.dataset.pal) { ob.pal = b.dataset.pal; renderOb(); return; }
  if (b.dataset.habit) { const n = b.dataset.habit; ob.habits.has(n) ? ob.habits.delete(n) : ob.habits.size < 3 && ob.habits.add(n); renderOb(); return; }
  if (b.dataset.sync) { ob.sync = b.dataset.sync; renderOb(); return; }
  const a = b.dataset.ob;
  if (a === "next") { ob.step = Math.min(OB_STEPS - 1, ob.step + 1); if (ob.step === OB_STEPS - 1) { applyOb(); burst(); } renderOb(); }
  if (a === "back") { ob.step = Math.max(0, ob.step - 1); renderOb(); }
  if (a === "skip") { applyOb(); location.href = ob.dest; }
  if (a === "home") location.href = "index.html?welcome=1";
  if (a === "class") location.href = "class.html";
});
// 选择先记下来，主页面打开、确认是这个账号后再应用并同步到云端
function applyOb() {
  const p = PALS[ob.pal];
  const pending = { uid: ob.uid, gender: ob.g, skin: ob.skin, palette: { id: ob.pal, name: p[0], p: p[1], s: p[2] }, sync: ob.sync,
    habits: [...ob.habits].map((n) => { const x = ob.cfg.habits.find((h) => h[1] === n); return { name: n, icon: x ? x[0] : "⭐" }; }) };
  try { localStorage.setItem("onboard_apply_v1", JSON.stringify(pending)); } catch (e) {}
}
function burst() {
  if (reduce) return;
  const cols = ob.g === "f" ? ["#ff5f8f", "#ffb03b", "#ffd1e0", "#8c6bff", "#fff"] : ["#2457d6", "#ffb020", "#00c8ff", "#17b890", "#fff"];
  const cx = innerWidth / 2, cy = innerHeight / 2, R = Math.min(innerWidth, innerHeight);
  for (let i = 0; i < 70; i++) {
    const c = document.createElement("i"); c.className = "confetti"; const a = Math.random() * Math.PI * 2, v = R * (0.2 + Math.random() * 0.35);
    c.style.cssText = `left:${cx}px;top:${cy}px;background:${cols[i % cols.length]};--dx:${Math.cos(a) * v}px;--dy:${Math.sin(a) * v + R * .2}px;--r:${Math.random() * 720 - 360}deg`;
    document.body.appendChild(c); setTimeout(() => c.remove(), 1800);
  }
}

// ---------- 忘记密码 ----------
function showForgot(on) {
  $("loginBox").classList.toggle("hidden", on); $("forgotBox").classList.toggle("hidden", !on);
  if (on) { $("fgAcct").value = $("account").value.trim().toLowerCase(); $("fg1").classList.remove("hidden"); $("fg2").classList.add("hidden"); $("fgHelp").textContent = ""; $("fgMsg").textContent = ""; setTimeout(() => $("fgAcct").focus(), 50); }
}
$("forgotLink").onclick = (e) => { e.preventDefault(); showForgot(true); };
$("fgBack").onclick = () => showForgot(false);
async function fgSend() {
  const acct = $("fgAcct").value.trim().toLowerCase();
  $("fgMsg").textContent = ""; $("fgHelp").textContent = "";
  if (!CCAuth.ACCOUNT_RE.test(acct)) { $("fgMsg").textContent = "请输入正确的账号"; return; }
  $("fgSend").disabled = true;
  try {
    const r = await CCAuth.rpc("pw_reset_start", { acct });
    if (r.ok) {
      $("fg1").classList.add("hidden"); $("fg2").classList.remove("hidden");
      $("fgHelp").innerHTML = `验证码已发到你绑定的邮箱 <b>${esc(r.email)}</b>，15 分钟内有效。`;
      setTimeout(() => $("fgCode").focus(), 50);
    } else {
      $("fgHelp").innerHTML = r.why === "no_email"
        ? "这个账号<b>没有绑定邮箱</b>，没法自己找回。<br>请联系班主任：老师在你的个人主页可以给你重置一个临时密码。"
        : "网站还没开通邮件发送，暂时没法用邮箱找回。<br>请联系班主任给你重置临时密码。";
    }
  } catch (err) { $("fgMsg").textContent = err.message; }
  finally { $("fgSend").disabled = false; }
}
$("fgSend").onclick = fgSend;
$("fgAcct").addEventListener("keydown", (e) => { if (e.key === "Enter") fgSend(); });
$("fgResend").onclick = (e) => { e.preventDefault(); $("fg2").classList.add("hidden"); $("fg1").classList.remove("hidden"); fgSend(); };
$("fgDone").onclick = async () => {
  const acct = $("fgAcct").value.trim().toLowerCase(), code = $("fgCode").value.trim(), pw = $("fgPw").value;
  $("fgMsg").textContent = "";
  if (!/^\d{6}$/.test(code)) { $("fgMsg").textContent = "验证码是 6 位数字"; return; }
  if (pw.length < 8) { $("fgMsg").textContent = "新密码至少 8 位"; return; }
  if (pw !== $("fgPw2").value) { $("fgMsg").textContent = "两次输入的新密码不一样"; return; }
  $("fgDone").disabled = true;
  try {
    await CCAuth.rpc("pw_reset_finish", { acct, code, newpw: pw });
    $("fgHelp").textContent = "✓ 新密码设置好了，正在登录…";
    await CCAuth.signIn(acct, pw);
    try { localStorage.setItem(LS_LAST, acct); } catch (e2) {}
    await afterLogin(false);
  } catch (err) { $("fgMsg").textContent = err.message; }
  finally { $("fgDone").disabled = false; }
};

// ---------- 安卓 App ----------
window.ccAppBack = () => { if (!$("forgotBox").classList.contains("hidden")) { showForgot(false); return true; } return false; };
if (!window.AndroidBridge && !/iPhone|iPad|iPod/i.test(navigator.userAgent)) {
  const ctl = new AbortController(); setTimeout(() => ctl.abort(), 8000);
  fetch("download/app-version.json?t=" + Date.now(), { cache: "no-store", signal: ctl.signal }).then((r) => (r.ok ? r.json() : null)).then((v) => {
    if (!v) return;
    const a = document.createElement("a"); a.href = $("get") ? "#get" : "app.html"; a.textContent = "📱 下载安卓 App"; // 介绍页里直接滚到下载
    const foot = document.querySelector(".card > .foot:last-child"); if (foot) { foot.append("　·　", a); }
  }).catch(() => {});
}

// ---------- 打开页面 ----------
try { const last = localStorage.getItem(LS_LAST); if (last) { $("account").value = last; } } catch (e) {}
setMode(new URLSearchParams(location.search).get("mode") === "signup" ? "signup" : "login");
if (!document.body.classList.contains("studio-public")) setTimeout(() => ($("account").value ? $("password") : $("account")).focus(), 60);
(async () => {
  const s = await CCAuth.session();
  if (!s) return;
  const me = await CCAuth.me();
  if (!me) return;
  $("alreadyAv").textContent = [...(me.display_name || "?")][0];
  $("alreadyHi").textContent = `欢迎回来，${me.display_name}`;
  $("alreadyName").textContent = `${CCAuth.ROLE_NAMES[me.role] || me.role} · @${me.account || ""}`;
  $("already").classList.remove("hidden"); $("loginBox").classList.add("hidden");
  // 介绍页（app.html）顶栏的账号按钮、「进入工作台」改成直达自己的账号：都在 site-account.js 里（6.10）
  document.querySelectorAll('a[href="index.html?guest=1"]').forEach((a) => { a.href = "index.html"; });
})();
$("continueBtn").onclick = () => afterLogin(false);
// 6.10 介绍页上不再一点就退出：打开「账号管理」面板，切换账号 / 退出登录都要再确认一次
$("switchBtn").onclick = async () => {
  if (window.SiteAcct) { window.SiteAcct.open(); return; }
  if (!confirm("退出这个账号，换别的账号登录？")) return;
  await CCAuth.signOut();
  $("already").classList.add("hidden"); $("loginBox").classList.remove("hidden");
};

// 网站更新了（离线缓存在后台拿到了新版）：底部提示「有新版本，点这里刷新」
(function () {
  try {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.addEventListener("message", function (e) {
      if (e.data !== "cc-updated" || document.getElementById("ccUpd") || !document.body) return;
      var b = document.createElement("button"); b.id = "ccUpd"; b.type = "button"; b.textContent = "网站有新版本，点这里刷新";
      b.style.cssText = "position:fixed;left:50%;bottom:calc(88px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:9999;border:0;border-radius:999px;padding:10px 18px;background:#0e2240;color:#fff;font:600 14px/1.2 -apple-system,'PingFang SC','Microsoft YaHei',sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.25);cursor:pointer;white-space:nowrap";
      b.onclick = function () { location.reload(); };
      document.body.appendChild(b);
    });
  } catch (e) {}
})();

// 离线缓存：第二次打开几乎不用等
(function () {
  try {
    if ("serviceWorker" in navigator && (location.protocol === "https:" || localStorage.getItem("sw_test")))
      window.addEventListener("load", function () { navigator.serviceWorker.register("sw.js").catch(function () {}); });
  } catch (e) {}
})();


// ---------- 7.31 邮箱验证码登录：输入邮箱 → 收验证码 → 填上就登录；新邮箱填姓名直接注册 ----------
if ($("emBtn")) {
  const em = { t: 0 };
  const emMsg = (t, ok) => { $("emMsg").textContent = t || ""; $("emMsg").className = "em-msg" + (ok ? " ok" : ""); };
  const emShow = (on) => { $("loginBox").classList.toggle("em-on", on); $("emBox").classList.toggle("hidden", !on); if (on) setTimeout(() => $("emAddr").focus(), 50); };
  $("emBtn").onclick = () => { emShow(true); try { const a = $("account").value.trim(); if (/@/.test(a)) $("emAddr").value = a; } catch (e) {} };
  $("emBack").onclick = () => { emShow(false); emMsg(""); };
  const tick = () => {
    const left = Math.max(0, 60 - Math.round((Date.now() - em.t) / 1000));
    $("emSend").disabled = left > 0; $("emSend").textContent = left > 0 ? left + " 秒后重发" : "获取验证码";
    if (left > 0) setTimeout(tick, 1000);
  };
  // 服务器给的英文 / 技术报错翻成大家能看懂的话
  const emErr = (e, what) => {
    const m = String((e && e.message) || "");
    if (/email_login_(start|verify)|email_pw_login|PGRST202|Could not find the function|schema cache/i.test(m)) return "邮箱登录暂未开通，请先用账号密码或微信扫码登录";
    if (/太慢|timeout|超时/i.test(m)) return "服务器响应太慢，请稍后再试";
    return m || what;
  };
  // 最多等 25 秒，不让按钮一直卡着没反应
  const within = (p) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("服务器响应太慢，请稍后再试")), 25000))]);
  let sending = false;
  $("emSend").onclick = async () => {
    if (sending) return;
    const addr = $("emAddr").value.trim();
    if (!addr) { emMsg("请先填写邮箱"); $("emAddr").focus(); return; }
    if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(addr)) { emMsg("邮箱格式不对，比如 name@qq.com"); $("emAddr").focus(); return; }
    sending = true;
    $("emSend").disabled = true; $("emSend").textContent = "发送中…"; emMsg("正在发送验证码…", true);
    try {
      const r = await within(CCAuth.rpc("email_login_start", { p_email: addr }));
      if (r && r.ok === false) throw new Error(r.why || "发送失败");
      em.t = Date.now(); tick(); emMsg("验证码已发到 " + addr + "，10 分钟内有效（没收到看看垃圾邮件）", true);
      $("emCode").focus();
    } catch (e) { $("emSend").disabled = false; $("emSend").textContent = "获取验证码"; emMsg(emErr(e, "发送失败，请再试一次")); }
    finally { sending = false; try { $("emMsg").scrollIntoView({ block: "nearest", behavior: "smooth" }); } catch (e2) {} }
  };
  const go = async () => {
    emMsg("");   // 面板里写着「登录即表示同意」，和微信扫码登录一样
    const addr = $("emAddr").value.trim(), code = $("emCode").value.replace(/\D/g, "");
    if (!addr) { emMsg("请填写邮箱"); return; }
    if (code.length !== 6) { emMsg("请填写 6 位验证码"); $("emCode").focus(); return; }
    const needName = !$("emNew").classList.contains("hidden"), name = $("emName").value.trim();
    if (needName && !name) { emMsg("请填写真实姓名"); $("emName").focus(); return; }
    $("emGo").disabled = true;
    try {
      const r = await CCAuth.rpc("email_login_verify", { p_email: addr, p_code: code, p_name: needName ? name : null,
        p_role: (document.querySelector("input[name=emRole]:checked") || {}).value || "student" });
      if (r && r.need_name) { $("emNew").classList.remove("hidden"); emMsg("这个邮箱还没有账号，填写姓名就能直接注册", true); $("emName").focus(); return; }
      if (!r || r.ok === false) { emMsg((r && r.why) || "没登录上"); return; }
      await CCAuth.adoptSession(r);
      agreeSave();
      await afterLogin(!!r.new);
    } catch (e) { emMsg(emErr(e, "没登录上，请再试一次")); }
    finally { $("emGo").disabled = false; try { $("emMsg").scrollIntoView({ block: "nearest", behavior: "smooth" }); } catch (e2) {} }
  };
  $("emGo").onclick = go;
  $("emCode").addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  $("emName").addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  if (/[?&]email=1/.test(location.search)) emShow(true);
}
