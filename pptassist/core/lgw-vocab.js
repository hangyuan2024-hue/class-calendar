// 世界引擎 lg-world 1.0.0（scripts/vendor-lg.js 拷来的，别在这里改：改源仓库再拷一次）
"use strict";
// lg.world/1 的词表。kind 是封闭的（v1 不再加）；role、anim.kind、motion.model 是开放的：
// 这里列的是引擎自己会给的值，使用方遇到不认识的值要能照常处理（当成没有）。

const KINDS = Object.freeze(["screen", "window", "panel", "control", "text", "icon", "image", "line", "cursor", "unknown"]);

const ROLES = Object.freeze([
  "screen", "cursor", "sidebar", "header", "footer", "panel", "list", "card", "shape",
  "button", "input", "toggle", "knob", "checkbox", "radio", "slider", "progress",
  "title", "text", "label", "placeholder", "link", "listitem", "icon", "image", "video", "separator", "caret",
]);

const OPS = Object.freeze(["add", "remove", "move", "update", "sound"]);
const MOTION = Object.freeze(["jump", "linear", "ease-out", "ease-in-out", "spring"]);
const ANIM = Object.freeze(["blink", "spin", "fade", "progress", "video", "change"]);
const TIERS = Object.freeze(["idle", "incremental", "full", "hint", "audio", "provider"]);

module.exports = { KINDS, ROLES, OPS, MOTION, ANIM, TIERS };
