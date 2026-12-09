// 通话字典 lg-dict 2.0.0（scripts/vendor-lg.js 拷来的，别在这里改：改源仓库再拷一次）
// lg-dict · 桌面视觉智能体的标准化底层交互语言（ABI，lg.dict/2）
//   一套状态词 + 8 个原子动作原语，五个地方都只说这一种话：
//     感官压缩      世界引擎的一帧 → 几十行字典词（frame）
//     云端与端侧    云端只派任务 { goal, scope, done_condition }，条件用字典里的词（parseTask / prompt）
//     本机低延迟    本机小模型 = 单步状态转移函数，输出一行字典语：1 个原子动作，或 GOAL_DONE / DISMISS_MODAL（parseAction）
//     跨软件经验    经验只用字典词记（「行 灰的」被双击 → 弹出了一块），不带软件、不带字，换个软件照样用（frame.keyOf / lg.fact/1）
//     微调数据规范  样本 = 目标 + 这一帧 + 最近 3 下 → 一行动作（stepfmt，lg.step/1）
//   执行器 run 是 30 毫秒一拍的实时状态机（OODA），没有步骤列表
"use strict";
const V = require("./lgd-vocab");
const P = require("./lgd-parse");
const K = require("./lgd-check");
const E = require("./lgd-explain");
const { parseTask } = require("./lgd-task");
const { run, DEF } = require("./lgd-run");
const { prompt } = require("./lgd-prompt");
const F = require("./lgd-frame");
const SF = require("./lgd-stepfmt");
const select = require("./lgd-select");
// 任务 → { ok, task, plan, errors }（plan：讲给人听的三行）
function compile(src) {
  const r = parseTask(src);
  return { ok: r.ok, task: r.task, plan: r.task ? E.task(r.task) : "", errors: r.errors };
}
module.exports = {
  SPEC: V.SPEC, VERSION: "2.0.0", vocab: V,
  parseTask, compile, parseCond: P.parseCondText, parseAction: P.parseAction, parseTarget: P.parseTarget, checkCond: K.checkCond,
  explain: E, run, TICK: DEF.tick, prompt, frame: F.frame, keyOf: F.keyOf, step: SF, select,
};
