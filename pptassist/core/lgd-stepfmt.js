// 通话字典 lg-dict 2.5.0（scripts/vendor-lg.js 拷来的，别在这里改：改源仓库再拷一次）
// 单步状态转移函数的输入输出（lg.step/1）：本机小模型推理、微调样本都用这一种，格式固定
//   输入 = 【目标】+【这一帧】（世界引擎的一帧压成的字典词，见 frame.js；画面本身另外作为图给）+【最近 3 下】（字典语，带结果）
//   输出 = 一行：8 个原语之一（点 / 双击 / 右键 / 拖 / 按 / 输入 / 滚 / 等），或者 GOAL_DONE / DISMISS_MODAL
"use strict";
const FMT = "lg.step/1";
const OUT = '只回一行：点 #编号｜双击 #编号｜右键 #编号｜拖 #编号 到 #编号｜按 键｜输入 "字"｜滚 上/下/左/右 [N]｜等 [N 秒]｜GOAL_DONE ["读到的字"]｜DISMISS_MODAL。东西没有编号就写 (x,y)，0～1000。';
function input(g) {
  const hist = (g.history || []).slice(-3);
  return [`【目标】${g.goal}`, `【这一帧】\n${g.frame || "（没看到东西）"}`, `【最近 3 下】\n${hist.length ? hist.map((h, i) => `${i + 1}. ${h}`).join("\n") : "（还没动）"}`, OUT].join("\n");
}
// 一条微调样本：输入（三样）→ 输出（一行）+ 做了以后世界怎么样（effect，用来挑好样本）。画面不在里面（截图不存）
function sample(g) {
  return { fmt: FMT, goal: g.goal, frame: g.frame || "", history: (g.history || []).slice(-3), output: g.output, ...(g.effect ? { effect: g.effect } : {}), ...(g.ok != null ? { ok: !!g.ok } : {}) };
}
module.exports = { FMT, OUT, input, sample };
