// 世界引擎 lg-world 1.3.0（scripts/vendor-lg.js 拷来的，别在这里改：改源仓库再拷一次）
"use strict";
// lg.world/1 的词表。kind 是封闭的（v1 不再加）；role、anim.kind、motion.model 是开放的：
// 这里列的是引擎自己会给的值，使用方遇到不认识的值要能照常处理（当成没有）。

const KINDS = Object.freeze(["screen", "window", "panel", "control", "text", "icon", "image", "line", "cursor", "unknown"]);

const ROLES = Object.freeze([
  "screen", "cursor", "sidebar", "header", "footer", "panel", "list", "card", "shape",
  "button", "input", "toggle", "knob", "checkbox", "radio", "slider", "progress",
  "title", "text", "label", "placeholder", "link", "listitem", "icon", "image", "video", "separator", "caret",
  // 1.3 起：大块的打字区（记事本的正文、写字板、代码编辑器）。一整块白的正文区画面上没边没字，多半靠无障碍信息（hint a11y）给出来
  "editor",
]);

const OPS = Object.freeze(["add", "remove", "move", "update", "sound"]);
const MOTION = Object.freeze(["jump", "linear", "ease-out", "ease-in-out", "spring"]);
const ANIM = Object.freeze(["blink", "spin", "fade", "progress", "video", "change"]);
const TIERS = Object.freeze(["idle", "incremental", "full", "hint", "audio", "provider"]);
// 动静（flow.kind）：stream 高频连续变化（在播放的视频、直播），static 静止或一下一下变的界面（按钮、输入框、表格）
const FLOW = Object.freeze(["stream", "static"]);

module.exports = { KINDS, ROLES, OPS, MOTION, ANIM, TIERS, FLOW };
