// 捞小智的手 · 看懂老师为什么打断我：老师在我动手的时候碰了鼠标键盘，我马上停下、在旁边看着；
//   老师停手以后，把「我刚才要做什么」和「老师做了什么」放在一起比，说出最可能的原因和接下来怎么办。
//   纯规则（不调模型，毫秒级）；拿不准就照实说「不太确定」，把看到的整理好交给大模型 / 问老师。
//
//   常见的几种：
//     · 纠正：我要点「张珊」，老师点了旁边的「张三」→ 要的是张三（记下来：以后说张珊先找张三）
//     · 帮我点了：老师点的就是我正要点的 → 我太慢了，接着往下做
//     · 取消：老师按了 Esc / Ctrl+Z / 点了「取消」「关闭」→ 我要做的这一步不对，先不做了
//     · 自己打字：我正要打字，老师自己打了 → 这一步老师做了，跳过
//     · 插队：老师切到别的窗口忙别的 → 等老师忙完
//
//   隐私：只知道老师按了哪种键（回车、Esc、Ctrl+Z…）和「打了几个字」，不知道打的是什么字；
//         打出来的字要是显示在屏幕上，从屏幕上看（和截图一样），不记键盘
"use strict";
const TXT = require("./sight-text");

const VKNAME = { 8: "退格", 9: "Tab", 13: "回车", 27: "Esc", 32: "空格", 33: "PgUp", 34: "PgDn", 35: "End", 36: "Home", 37: "←", 38: "↑", 39: "→", 40: "↓", 46: "Delete", 91: "Win", 92: "Win" };
const vkName = (vk) => VKNAME[vk] || (vk >= 112 && vk <= 123 ? "F" + (vk - 111) : vk >= 65 && vk <= 90 ? String.fromCharCode(vk) : vk >= 48 && vk <= 57 ? String.fromCharCode(vk) : "键" + vk);
const CANCELISH = /^(取消|关闭|×|x|✕|返回|后退|不用了?|算了|撤销|否|no|cancel|close)$/i;
const KN = { text: "字", button: "按钮", input: "输入框", icon: "图标", item: "列表项", tab: "标签页", menu: "菜单", link: "链接", check: "勾选框", combo: "下拉框" };

// 一次按键 → 名字（带修饰键）；可打印的字不说是什么
function keyText(e) {
  if (!e.vk) return null;
  const mods = (e.mods || []).filter(Boolean);
  const k = vkName(e.vk);
  return mods.length ? mods.join("+") + "+" + k : k;
}
const sameEl = (a, b) => !!(a && b && ((a.id && b.id && a.id === b.id) || (a.label && b.label && TXT.norm(a.label) === TXT.norm(b.label) && Math.abs((a.box ? a.box.y : 0) - (b.box ? b.box.y : 0)) < 0.02)));
const nearPt = (c, it) => Math.hypot(c.x - it.x, c.y - it.y) < 0.012;
const kindOk = (a, b) => !a || !b || a === b || ["text", "item", "button", "link", "icon"].includes(a) && ["text", "item", "button", "link", "icon"].includes(b);

// intent：被打断时我要做的（{ kind:"click"|"keys"|"type"|"scroll", label, query, x, y, el, text, combo }）
// events：老师的操作（{ k:"d"|"kd"|"w"|"m", x, y, el, vk, p, mods, win }）
// before / after：屏幕上看得到的字（打断时 / 老师停手后）；fgBefore / fgAfter：最前面的窗口标题
function analyze(inp = {}) {
  const it = inp.intent || null, ev = inp.events || [];
  const clicks = ev.filter((e) => e.k === "d");
  const keys = ev.filter((e) => e.k === "kd");
  const printable = keys.reduce((s, e) => s + (e.p ? 1 : 0), 0);
  const special = keys.map(keyText).filter(Boolean);
  const scrolled = ev.some((e) => e.k === "w");
  const before = new Set((inp.before || []).map((t) => TXT.norm(t)).filter(Boolean));
  const after = (inp.after || []).filter(Boolean);
  const appeared = [...new Set(after.filter((t) => !before.has(TXT.norm(t))))].slice(0, 8);
  const youDid = [];
  for (const c of clicks.slice(0, 6)) youDid.push(c.el && c.el.label ? `${c.double ? "双击" : c.b === 2 ? "右键点" : "点"}了「${String(c.el.label).slice(0, 20)}」${c.el.kind && KN[c.el.kind] ? "（" + KN[c.el.kind] + "）" : ""}` : `点了 (${Math.round(c.x * 1000)},${Math.round(c.y * 1000)})`);
  if (clicks.length > 6) youDid.push(`……一共点了 ${clicks.length} 下`);
  if (printable) youDid.push(`打了 ${printable} 个字`);
  if (special.length) youDid.push("按了 " + [...new Set(special)].slice(0, 6).join("、"));
  if (scrolled) youDid.push("滚动了");
  const switched = inp.fgAfter && inp.fgBefore && inp.fgAfter !== inp.fgBefore;
  if (switched) youDid.push(`切到了「${String(inp.fgAfter).slice(0, 24)}」`);
  if (appeared.length) youDid.push("屏幕上新出现：" + appeared.slice(0, 4).map((t) => "「" + String(t).slice(0, 16) + "」").join(""));
  const was = it ? describeIntent(it) : "";
  const out = (kind, understood, next, extra = {}) => ({ kind, understood, next, iWasAbout: was, youDid, appeared, ...extra });

  if (!ev.length) return out("none", "你碰了一下鼠标键盘，没有别的操作。我接着做", "resume");
  // 取消：Esc、Ctrl+Z、Alt+F4，或者点了「取消 / 关闭」
  const cancelKey = keys.find((e) => e.vk === 27 || ((e.mods || []).includes("Ctrl") && e.vk === 90) || ((e.mods || []).includes("Alt") && e.vk === 115));
  const cancelClick = clicks.find((c) => c.el && CANCELISH.test(TXT.norm(c.el.label || "") || String(c.el.label || "")));
  if (cancelKey || cancelClick) {
    return out("cancel", `你${cancelKey ? "按了 " + keyText(cancelKey) : "点了「" + cancelClick.el.label + "」"}——我刚才要${was || "做的这一步"}不对，这一步先不做了。要我换个做法，还是这件事先停下？`, "abort");
  }
  // 插队：切到别的窗口去了，回来以前不动
  if (switched && !(it && it.win && inp.fgAfter && String(inp.fgAfter).includes(it.win))) {
    return out("detour", `你切到「${String(inp.fgAfter).slice(0, 24)}」忙别的了。我先不动，等你忙完；回到原来的窗口跟我说一声「接着做」`, "wait");
  }
  if (it && it.kind === "click" && clicks.length) {
    const c0 = clicks[0];
    // 帮我点了：点的就是我正要点的
    if (sameEl(c0.el, it.el) || (it.x != null && nearPt(c0, it))) {
      return out("same", `你帮我点了我正要点的${it.label ? "「" + it.label + "」" : "地方"}（我太慢了）。我从下一步接着做`, "skip");
    }
    // 纠正：点了别的、同一类的东西（我认错了）
    if (c0.el && c0.el.label && kindOk(c0.el.kind, it.el && it.el.kind)) {
      const want = it.query || it.label || "";
      const corr = want && TXT.norm(want) !== TXT.norm(c0.el.label) ? { want, got: c0.el.label, kind: c0.el.kind || "", box: c0.el.box || null } : null;
      return out("correct", `你打断我，是因为我要点的是${it.label ? "「" + it.label + "」" : "那个位置"}，你点的是「${c0.el.label}」——要的是「${c0.el.label}」。${corr ? "我记住了：以后说「" + want + "」先找「" + c0.el.label + "」。" : ""}我从下一步接着做`, "skip", corr ? { correction: corr } : {});
    }
  }
  // 自己打字：我正要打字（或要点输入框），老师自己打了
  if (it && (it.kind === "type" || (it.kind === "click" && it.el && it.el.kind === "input")) && printable > 0) {
    return out("retype", `我正要${it.kind === "type" ? "打「" + String(it.text || "").slice(0, 20) + "」" : "点输入框"}，你自己打了 ${printable} 个字${appeared.length ? "（屏幕上新出现「" + String(appeared[0]).slice(0, 20) + "」）" : ""}。这一步你做了，我跳过${special.includes("回车") ? "；你还按了回车" : ""}`, "skip");
  }
  // 我要按键（比如回车发送），老师自己点了 / 按了别的
  if (it && it.kind === "keys" && (clicks.length || keys.length)) {
    return out("unknown", `我正要按 ${it.combo || ""}，你先${youDid[0] || "动了一下"}。不太确定你要我怎么办：说一声「接着做」或者告诉我改成什么`, "ask");
  }
  return out("unknown", `你接手做了：${youDid.join("；") || "一些操作"}。我不太确定为什么打断我，告诉我接下来怎么办，或者说「接着做」`, "ask");
}
function describeIntent(it) {
  if (it.kind === "click") return (it.double ? "双击" : it.button === "right" ? "右键点" : "点") + (it.label ? "「" + it.label + "」" : "");
  if (it.kind === "keys") return "按 " + (it.combo || "");
  if (it.kind === "type") return "打「" + String(it.text || "").slice(0, 20) + "」";
  if (it.kind === "scroll") return "滚动";
  return it.label || "";
}

module.exports = { analyze, keyText, vkName, describeIntent };
