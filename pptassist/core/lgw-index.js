// 世界引擎 lg-world 1.0.0（scripts/vendor-lg.js 拷来的，别在这里改：改源仓库再拷一次）
"use strict";
// 世界引擎 lg-world：对外只有这些。接口定义见 SPEC.md（lg.world/1）。
const { createEngine, SCHEMA, VERSION } = require("./lgw-engine");
const { validate, validateEntity, validateChange } = require("./lgw-validate");
const V = require("./lgw-vocab");
module.exports = { createEngine, validate, validateEntity, validateChange, SCHEMA, VERSION, ...V };
