// 慧眼 · 量体裁衣：第一次看屏幕时顺手量一下这台电脑的速度（截一张屏多久、认字多快、框东西多快），按结果定怎么看——
//   配置好的电脑：一开始整屏认字，看得全；低配电脑（老笔记本、没独立显卡）：只认要操作的那个窗口、只认变了的地方，
//   沉降检测间隔放长一点（少截几次屏），看图模型的预算按它真实的速度来（sight-gaze.js 自己会再调）
//   量的是真实耗时，不是猜配置；之后每次看屏幕都在更新（取滑动平均），电脑忙起来也会跟着调
"use strict";

function create(o = {}) {
  const m = { capMs: null, hashMs: null, ocrMsPerMp: null, cvMsPerMp: null, uiaMs: null };
  const ema = (old, v, a = 0.3) => (old == null ? v : old * (1 - a) + v * a);
  function record(kind, ms, px) {
    if (!(ms >= 0)) return;
    if (kind === "cap") m.capMs = ema(m.capMs, ms);
    else if (kind === "hash") m.hashMs = ema(m.hashMs, ms);
    else if (kind === "uia") m.uiaMs = ema(m.uiaMs, ms);
    else if ((kind === "ocr" || kind === "cv") && px > 20000) { const v = ms / (px / 1e6); if (kind === "ocr") m.ocrMsPerMp = ema(m.ocrMsPerMp, v); else m.cvMsPerMp = ema(m.cvMsPerMp, v); }
  }
  // 现在该怎么看
  function plan() {
    const slowOcr = m.ocrMsPerMp != null && m.ocrMsPerMp > (o.slowOcr || 900);   // 一百万像素（约半屏）认字超过 0.9 秒
    const slowCap = m.capMs != null && m.capMs > (o.slowCap || 120);
    const slowCv = m.cvMsPerMp != null && m.cvMsPerMp > (o.slowCv || 400);
    const tier = slowOcr || slowCap || slowCv ? "low" : m.ocrMsPerMp == null ? "unknown" : "normal";
    return {
      tier,
      ocrScope: tier === "low" ? "window" : "screen",               // 低配只认要操作的窗口
      cvWorkWidth: slowCv ? 800 : 1100,
      settle: { interval: slowCap ? 180 : 100, quiet: slowCap ? 300 : 220 },   // 等画面稳时多久截一次指纹：截得太勤，低配电脑的显卡会被拖住
      fullFrac: tier === "low" ? 0.5 : 0.35,                         // 变了多少才整块重看
      uiaMaxAge: m.uiaMs != null && m.uiaMs > 600 ? 9000 : 4000,
    };
  }
  return { record, plan, metrics: () => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v == null ? null : Math.round(v)])) };
}

module.exports = { create };
