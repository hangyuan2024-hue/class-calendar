// 操作电脑之前先问老师：捞小智（或者经捞小智接进来的外面的 AI）要动电脑上的东西时，弹一个确认框
//   选项：允许这一次 / 这段时间都允许（30 分钟，或者到捞小智关掉）/ 始终允许（以后不再问，设置 → 安全里能改回来）/ 不允许
//   每一类单独记：在 Blender 里动手、打开电脑上的程序、外面的 AI 操作 Blender……以后新加的「操作电脑」的本事也走这里
//   定时任务（老师自己建的，到点时人可能不在）：除非设成「不允许」，不再弹框
//   设置存在 permits.json：{ kinds: { blender: "ask" | "always" | "never", ... } }
"use strict";
const fs = require("fs");
const path = require("path");

const KINDS = {
  blender: { label: "在 Blender 里动手", desc: "执行代码建模、改场景、做动画，存盘 / 导入导出文件，渲染", def: "ask" },
  office: { label: "改 Word / Excel / PPT（WPS）里的文件", desc: "在开着的文档、表格、演示文稿里改内容和格式，执行代码，存盘 / 另存 / 导出 PDF", def: "ask" },
  browser: { label: "在网页上点「付款 / 删除 / 发送 / 提交」", desc: "捞小智用内置浏览器查东西时，点这类会花钱、删东西、替你发东西的按钮", def: "ask" },
  app: { label: "打开电脑上的程序", desc: "比如打开 Blender", def: "ask" },
  mcp: { label: "外面的 AI 经捞小智操作电脑", desc: "Cursor、Claude 这些通过捞小智的 MCP 接口操作 Blender", def: "ask" },
  pc: { label: "模拟鼠标键盘操作电脑", desc: "看屏幕、切窗口、点按钮、打字、按键、打开程序、放音乐切歌（同意一次，这件事接着做的几步不再问）", def: "ask" },
  cmd: { label: "在电脑上执行命令", desc: "装环境（pip、npm、winget）、跑代码、写工作区外面的文件；每条命令都给你看原文。删一大片、改注册表、关机这种就算设了「始终允许」也每次问", def: "ask" },
};
const POLICIES = ["ask", "always", "never"];
const SESSION_MS = 30 * 60e3;

function create(o = {}) {
  const FILE = typeof o.file === "function" ? o.file : () => o.file;
  const now = o.now || (() => Date.now());
  let st = { kinds: {} };
  try { const j = JSON.parse(fs.readFileSync(FILE(), "utf8")); if (j && j.kinds) st = j; } catch (e) {}
  const save = () => { try { const f = FILE(); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(st, null, 1)); } catch (e) {} };
  const session = new Map();   // kind → 到什么时候都允许（「这段时间都允许」）
  const waiting = new Map();   // id → { resolve, req }
  let seq = 0;
  const policy = (k) => (POLICIES.includes(st.kinds[k]) ? st.kinds[k] : (KINDS[k] || {}).def || "ask");

  // 要动手之前调：允许就返回，不允许就抛错（错误里说清楚怎么改）
  //   req：{ kind, title, detail?, code?, auto?（定时任务这种没人在的） }
  async function check(req) {
    const k = req.kind || "blender", pol = policy(k), label = (KINDS[k] || { label: k }).label;
    if (pol === "never") throw Object.assign(new Error(`「${label}」在设置 → 安全里设成了不允许：要用的话去那里改成「每次问我」或「始终允许」`), { code: "DENIED" });
    // strict：要小心的（删一大片、改系统）——就算「始终允许」「这段时间都允许」、定时任务，也每次问
    if (pol === "always" && !req.strict) return "always";
    if (req.auto && !req.strict) return "auto";   // 老师自己建的定时任务：建的时候就同意了
    if (!req.strict && (session.get(k) || 0) > now()) return "session";
    if (!o.ask) throw Object.assign(new Error(`要先问一下老师才能「${label}」，可这里没法弹确认框`), { code: "DENIED" });
    const id = "p" + Date.now().toString(36) + (++seq);
    const ans = await new Promise((resolve) => {
      const t = setTimeout(() => { waiting.delete(id); resolve("timeout"); }, o.timeoutMs || 3 * 60e3);
      if (t.unref) t.unref();
      waiting.set(id, { resolve: (c) => { clearTimeout(t); waiting.delete(id); resolve(c); }, req });
      try { o.ask({ id, kind: k, strict: !!req.strict, label, desc: (KINDS[k] || {}).desc || "", title: req.title || label, detail: req.detail || "", code: req.code ? String(req.code).slice(0, 4000) : "", who: req.who || "捞小智" }); }
      catch (e) { waiting.get(id) && waiting.get(id).resolve("deny"); }
    });
    if (ans === "once") return "once";
    if (ans === "session") { if (!req.strict) session.set(k, now() + SESSION_MS); return "session"; }
    if (ans === "always") { if (!req.strict) { st.kinds[k] = "always"; save(); } return "always"; }
    throw Object.assign(new Error(ans === "timeout" ? `等了 3 分钟老师没确认，没有「${label}」` : `老师没同意「${label}」，没有做`), { code: "DENIED" });
  }
  // 界面上点了确认框的按钮
  function answer(id, choice) {
    const w = waiting.get(id); if (!w) return false;
    w.resolve(["once", "session", "always", "deny"].includes(choice) ? choice : "deny");
    return true;
  }
  // 设置 → 安全
  const list = () => Object.keys(KINDS).map((k) => ({ kind: k, label: KINDS[k].label, desc: KINDS[k].desc, policy: policy(k), session: (session.get(k) || 0) > now() }));
  function set(k, p) {
    if (!KINDS[k]) throw new Error("没有这一类：" + k);
    if (!POLICIES.includes(p)) throw new Error("只能是 ask / always / never");
    st.kinds[k] = p; session.delete(k); save(); return list();
  }
  function reset() { st.kinds = {}; session.clear(); save(); return list(); }
  // 关掉时：还在等的一律当「不允许」
  function close() { for (const w of [...waiting.values()]) w.resolve("deny"); }
  const pending = () => [...waiting.entries()].map(([id, w]) => ({ id, kind: w.req.kind }));
  return { check, answer, list, set, reset, close, pending, policy };
}

module.exports = { create, KINDS };
