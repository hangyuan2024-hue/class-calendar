// GCA v2 · 本机眼手（gca-actor）：看着截图决定「点哪里、怎么点」的那一方
//   v1 的根本问题：决定点哪里的云端大模型看不到屏幕（只读文字清单），看得到屏幕的本机 2B 又是通用小模型、没学过认软件界面——
//     「会想的看不见，看得见的不会认界面」。结果：小电视当播放键、返回箭头叫「小于号」、真正的播放键（悬停才出现）找不到。
//   v2 分工：云端只说「做什么」（一小段子任务，用人话写，例如「播放搜索结果里阎维文唱的《强军战歌》」），
//     本机眼手看着截图一下一下做完这一小段：它是专门拿软件界面操作数据训练过的模型（GUI-Owl-1.5，MIT，基于 Qwen3-VL，
//     和以前的 2B 同一架构、同一个看图引擎），原生会出 computer_use 工具调用、坐标是 0～1000 归一化。截图不出这台电脑。
//   这里只管：拼提示、解析它的回答、把坐标换回屏幕像素。真正动手、等画面、核对都在 gca.js。
"use strict";

// 提示：照 Qwen3-VL / GUI-Owl-1.5 的 computer_use 工具格式写（它们训练时见的就是这个）；屏幕当成 1000×1000
const TOOL = {
  type: "function",
  function: {
    name: "computer_use",
    description: "Use a mouse and keyboard to interact with a computer, and take screenshots.\n* This is an interface to a desktop GUI. You only see one application window.\n* The screen's resolution is 1000x1000.\n* Make sure to click any buttons, links, icons, etc with the cursor tip in the center of the element.\n* Some buttons only appear when the mouse hovers over a list row: use mouse_move on the row first, then look again.",
    parameters: {
      properties: {
        action: { type: "string", enum: ["key", "type", "mouse_move", "left_click", "right_click", "double_click", "scroll", "wait", "terminate", "answer"],
          description: "* `key`: press keys, e.g. [\"ctrl\",\"a\"].\n* `type`: type a string into the focused input.\n* `mouse_move`: move the cursor to a coordinate without clicking (hover).\n* `left_click` / `right_click` / `double_click`: click at a coordinate.\n* `scroll`: scroll at a coordinate; pixels > 0 up, < 0 down.\n* `wait`: wait a moment.\n* `terminate`: the sub-task is finished (success) or impossible (failure).\n* `answer`: report something you read on the screen." },
        keys: { type: "array" }, text: { type: "string" }, coordinate: { type: "array" }, pixels: { type: "number" }, time: { type: "number" },
        status: { type: "string", enum: ["success", "failure"] },
      },
      required: ["action"], type: "object",
    },
  },
};
const SYSTEM = `# Tools

You may call one or more functions to assist with the user query.

You are provided with function signatures within <tools></tools> XML tags:
<tools>
${JSON.stringify(TOOL)}
</tools>

For each function call, return a json object with function name and arguments within <tool_call></tool_call> XML tags:
<tool_call>
{"name": <function-name>, "arguments": <args-json-object>}
</tool_call>

# Response format
Action: one short sentence in Chinese saying what you do and why (describe the target by what you SEE: its shape, text, position).
<tool_call>...</tool_call>
Do exactly what the query says, nothing more: one tool call per reply. If the target only appears on hover, mouse_move first. If the query is already satisfied on the screen, call terminate with status success.`;

const clip = (s, n) => (String(s || "").length > n ? String(s).slice(0, n) + "…" : String(s || ""));
// 用户那一段：子任务 + 这一段里已经做过的几下（带效果），图在前
function prompt(r) {
  const his = (r.history || []).slice(-6).map((h, i) => `Step ${i + 1}: ${clip(h.said, 60)} → ${clip(h.effect, 80)}`).join("\n");
  // 只给这一下要做的事（不给总目标：给了它会自己去追总目标，点了搜索框不收手、接着点放大镜）
  return `The user query: ${r.task}
Task progress (operations already done for this query):
${his || "(none yet)"}${r.note ? `\nNote: ${clip(r.note, 160)}` : ""}`;
}

const KEYMAP = { control: "ctrl", ctl: "ctrl", return: "enter", esc: "escape", del: "delete", win: "win", super: "win", cmd: "win", command: "win", option: "alt", pgup: "pageup", pgdn: "pagedown", arrowup: "up", arrowdown: "down", arrowleft: "left", arrowright: "right" };
const keyName = (k) => { const s = String(k || "").trim().toLowerCase(); return KEYMAP[s] || s; };
// 坐标：0～1000（相对送进去的那张图）。有的回 [x,y]，有的回框 [x1,y1,x2,y2]（取中心）
function pt(v) {
  if (!Array.isArray(v) || v.length < 2) return null;
  const n = v.slice(0, 4).map(Number);
  if (!n.slice(0, 2).every(Number.isFinite)) return null;
  const p = n.length >= 4 && n.every(Number.isFinite) ? { x: (n[0] + n[2]) / 2, y: (n[1] + n[3]) / 2 } : { x: n[0], y: n[1] };
  return { x: Math.max(0, Math.min(1000, p.x)), y: Math.max(0, Math.min(1000, p.y)) };
}
function grabJson(s) {
  for (let i = s.indexOf("{"); i >= 0; i = s.indexOf("{", i + 1)) {
    let d = 0, q = false, esc = false;
    for (let j = i; j < s.length; j++) {
      const c = s[j];
      if (q) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') q = false; continue; }
      if (c === '"') q = true; else if (c === "{") d++; else if (c === "}") { if (--d === 0) { try { return JSON.parse(s.slice(i, j + 1)); } catch (e) { break; } } }
    }
  }
  return null;
}
// 不是 JSON 的写法 → 同样的 { action, coordinate, text, keys }
function loose(t) {
  const fn = t.match(/\b(?:pyautogui\.)?(left_click|double_click|right_click|mouse_move|click|doubleClick|rightClick|moveTo|hover|type|typewrite|write|key|press|hotkey|scroll|wait|terminate|finished|answer)\s*\(([^)]*\)?[^)]*)\)/i);
  const pnt = t.match(/<point>\s*\(?\s*(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)\s*\)?\s*<\/point>/i);
  if (!fn && !pnt) return null;
  const name = fn ? fn[1] : "left_click", args = fn ? fn[2] : "";
  const nums = (args.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
  const str = (args.match(/(?:text|content|keys?|status)\s*=\s*['"]([^'"]*)['"]/i) || args.match(/^\s*['"]([^'"]*)['"]/) || [])[1];
  const o = { action: name };
  if (pnt) o.coordinate = [+pnt[1], +pnt[2]];
  else if (nums.length >= 2 && !/^(type|typewrite|write|key|press|hotkey|wait|terminate|finished|answer)$/i.test(name)) o.coordinate = nums.slice(0, nums.length >= 4 ? 4 : 2);
  if (/^(type|typewrite|write|answer)$/i.test(name)) o.text = str != null ? str : "";
  if (/^(key|press|hotkey)$/i.test(name)) o.keys = str != null ? str.split(/[+\s]+/) : (args.match(/['"]([^'"]+)['"]/g) || []).map((x) => x.slice(1, -1));
  if (/^scroll$/i.test(name)) { const d = (args.match(/direction\s*=\s*['"](\w+)/i) || [])[1]; o.direction = d; o.pixels = d ? (/up/i.test(d) ? 3 : -3) : nums.length === 1 || nums.length === 3 ? nums[nums.length - 1] : -3; if (nums.length >= 2) o.coordinate = nums.slice(0, 2); }
  if (/^(terminate|finished)$/i.test(name)) { o.action = "terminate"; o.status = /fail/i.test(args) ? "failure" : "success"; }
  if (/^wait$/i.test(name)) o.time = nums[0] || 1;
  return o;
}

// 它的回答 → 一下动作：{ do, at:{x,y}（0～1000）, double, button, text, keys, dir, n, ms, status, value, said }
function parse(text) {
  const t = String(text || "").replace(/<think>[\s\S]*?<\/think>/g, "");
  const said = ((t.match(/Action\s*[:：]\s*([^\n<]+)/i) || [])[1] || "").trim().slice(0, 80);
  const m = t.match(/<tool_call>([\s\S]*?)(<\/tool_call>|$)/);
  let j = grabJson(m ? m[1] : t);
  // 不是 JSON：认几种常见的写法（各家 GUI 模型的习惯）——left_click(x=512, y=300)、click(start_box='(512,300)')、pyautogui.click(512, 300)、<point>512 300</point>
  if (!j) j = loose(t);
  if (!j) return { ok: false, why: "本机眼手的回答看不懂：" + clip(t.replace(/\s+/g, " "), 60) };
  const A = j.arguments && typeof j.arguments === "object" ? j.arguments : typeof j.arguments === "string" ? (() => { try { return JSON.parse(j.arguments); } catch (e) { return {}; } })() : j;
  // 动作名有的写在 arguments.action，有的直接当函数名（{"name":"left_click","arguments":{"coordinate":[…]}}）
  const act = String(A.action || (j.name && j.name !== "computer_use" ? j.name : "") || "").toLowerCase().replace(/^pyautogui\./, "").replace(/^click$/, "left_click").replace(/^doubleclick$/, "double_click").replace(/^rightclick$/, "right_click").replace(/^moveto$/, "mouse_move").replace(/^(typewrite|write)$/, "type").replace(/^(press|hotkey)$/, "key");
  const at = pt(A.coordinate || A.coordinates || A.point || A.point_2d);
  const x = { ok: true, said };
  if (act === "left_click" || act === "click" || act === "tap") { if (!at) return { ok: false, why: "要点却没给位置" }; return { ...x, do: "click", at }; }
  if (act === "double_click") { if (!at) return { ok: false, why: "要双击却没给位置" }; return { ...x, do: "click", at, double: true }; }
  if (act === "right_click") { if (!at) return { ok: false, why: "要右键却没给位置" }; return { ...x, do: "click", at, button: "right" }; }
  if (act === "mouse_move" || act === "hover") { if (!at) return { ok: false, why: "要悬停却没给位置" }; return { ...x, do: "hover", at }; }
  if (act === "type") { const s = String(A.text != null ? A.text : ""); if (!s) return { ok: false, why: "要打字却没给字" }; return { ...x, do: "type", text: s, ...(at ? { at } : {}) }; }
  if (act === "key" || act === "hotkey" || act === "press") { const ks = (Array.isArray(A.keys) ? A.keys : String(A.keys || A.key || A.text || "").split(/[+\s]+/)).map(keyName).filter(Boolean); if (!ks.length) return { ok: false, why: "要按键却没说哪个键" }; return { ...x, do: "keys", keys: ks.join("+") }; }
  if (act === "scroll" || act === "vscroll") { const px = Number(A.pixels != null ? A.pixels : A.amount != null ? A.amount : -3); const dir = /up/.test(String(A.direction || "")) || (A.direction == null && px > 0) ? "up" : "down"; return { ...x, do: "scroll", dir, n: Math.max(1, Math.min(10, Math.round(Math.abs(px) >= 50 ? Math.abs(px) / 120 : Math.abs(px) || 3))), ...(at ? { at } : {}) }; }
  if (act === "wait") return { ...x, do: "wait", ms: Math.max(200, Math.min(3000, Math.round((Number(A.time) || 1) * 1000))) };
  if (act === "terminate") return { ...x, do: "end", status: /fail/i.test(String(A.status || "")) ? "failure" : "success" };
  if (act === "answer") return { ...x, do: "end", status: "success", value: String(A.text != null ? A.text : A.answer || "") };
  return { ok: false, why: `本机眼手给了不认识的动作「${clip(act, 20)}」` };
}
// 0～1000（相对窗口那张图）→ 屏幕像素
const toScreen = (at, win) => ({ x: win.x + (at.x / 1000) * win.w, y: win.y + (at.y / 1000) * win.h });

// 落点下面是什么（本机认出来的字 / 控件 / 图标）：给云端写成客观的「点在了…上」，也拿来判断撤不回
function under(S, p) {
  if (!S || !S.els) return null;
  const inside = S.els.filter((e) => e.box && p.x >= e.box.x - 2 && p.x <= e.box.x + e.box.w + 2 && p.y >= e.box.y - 2 && p.y <= e.box.y + e.box.h + 2);
  if (inside.length) return inside.sort((a, b) => a.box.w * a.box.h - b.box.w * b.box.h)[0];
  // 紧挨着（16 像素内）最近的一个，标成「旁边」
  let best = null, bd = 16;
  for (const e of S.els) { if (!e.box) continue; const d = Math.hypot(Math.max(e.box.x - p.x, 0, p.x - (e.box.x + e.box.w)), Math.max(e.box.y - p.y, 0, p.y - (e.box.y + e.box.h))); if (d < bd) { bd = d; best = e; } }
  return best ? { ...best, near: true } : null;
}
function where(S, p) {
  const e = under(S, p);
  const W = S && S.win ? S.win : null;
  const pos = W ? `（窗口里 ${Math.round(((p.x - W.x) / W.w) * 100)}%, ${Math.round(((p.y - W.y) / W.h) * 100)}% 处）` : "";
  if (!e) return `一处没有字的地方${pos}`;
  const t = e.src === "icon" ? "一个没字的图标" : `「${clip(e.text, 16)}」`;
  return `${e.near ? t + "旁边" : t}${pos}`;
}

module.exports = { SYSTEM, TOOL, prompt, parse, toScreen, under, where, keyName };
