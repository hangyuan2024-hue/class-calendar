"use strict";
// 论文实验：预测下一屏（node bench/predict.js）——假酷狗上连着点歌，看「点了会弹框、白跑」学得多快、省下多少冤枉点击
//   曲库 10 首，其中 4 首「暂无音源」（歌名是灰的，点了弹「歌曲暂无音源」、背后压暗）；「告白气球」另有一个能放的「(变速)」版
//   一个照提示办事的「大模型」（脚本）：搜歌名 → 看屏幕 → 双击那首；被拦下就照提示换同名的别的版本，没有就说放不了；
//     弹框了就照提示点关闭（关闭是几号），有同名的别的版本再试
//   三种做法比：
//     旧做法：看不出弹窗、也不预测（工具不说弹框、不拦）——像截图里那样，弹框以后接着去点背后那一行（最多 3 次），然后按 Esc
//     只看得出弹窗：知道弹框了、关掉，但不预测（每首灰的都要自己点一次才知道）
//     看得出弹窗 + 预测：现在的做法
//   REQ（默认 16）首点歌请求，SEEDS（默认 3）组；结果写到 bench/predict.json
const PC = require("../core/pc");
const FD = require("../test/fake-desktop");
const fs = require("fs"), os = require("os"), path = require("path");

const REQ = +process.env.REQ || 16, SEEDS = +process.env.SEEDS || 3;
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
const by = (T, n) => T.find((t) => t.name === n);
const nOf = (screen, name) => { const m = screen.match(new RegExp("(\\d+) \\[字\\] " + name.replace(/[()]/g, "\\$&") + "(?=（| @)")); return m ? +m[1] : null; };
const GRAY = ["告白气球", "晴天", "夜曲", "搁浅"];
const VARIANT = { 告白气球: "告白气球 ( 变速 )" };   // 识别出来的字中间带空格

async function session(mode, seed) {
  const r = rng(seed * 7717 + 3);
  const d = FD.create({ gray: GRAY, extraSongs: [["告白气球 (变速)", "金生", "告白气球", "02:09"]] });
  const pc = PC.create({ driver: d.drv, workdir: fs.mkdtempSync(path.join(os.tmpdir(), "bp-")), rng: () => 0.5, sight: true, debugFind: false });
  const T = pc.tools({ look: null });
  const cat = FD.SONGS.map((s) => s[0]);
  const st = { dialogs: 0, wasted: 0, clicks: 0, refused: 0, played: 0, wantPlayable: 0, variantPlayed: 0, predChecked: 0, predMatched: 0, perReq: [], ms: 0 };
  const force = mode !== "ours";
  for (let q = 0; q < REQ; q++) {
    // 一半请求点灰的（没音源），一半点能放的；「告白气球」多点几次（有能放的版本）
    const want = r() < 0.5 ? (r() < 0.4 ? "告白气球" : GRAY[(r() * GRAY.length) | 0]) : (() => { const ok = cat.filter((x) => !GRAY.includes(x)); return ok[(r() * ok.length) | 0]; })();
    if (!GRAY.includes(want)) st.wantPlayable++;
    const t0 = Date.now(), d0 = st.dialogs, w0 = st.wasted;
    await by(T, "pc_find").run({ what: "搜索框" }); await by(T, "pc_type").run({ text: want, enter: true }); await d.waitIdle(); d.st.focused = false; await d.waitIdle();
    let see = await by(T, "pc_see").run({});
    const click = async (n, extra = {}) => { st.clicks++; const res = await by(T, "pc_click").run({ n, double: true, force, ...extra }); await d.waitIdle(); if (res && /和经验预料的一样/.test(res.note || "")) { st.predChecked++; st.predMatched++; } else if (res && /和以前不一样/.test(res.note || "")) st.predChecked++; return res; };
    let res = await click(nOf(see.screen, want));
    const tryVariant = async () => { const v = VARIANT[want]; if (!v) return; see = await by(T, "pc_see").run({}); const n = nOf(see.screen, v); if (n) { const r2 = await click(n); if (d.st.playing && d.st.playing[0] === "告白气球 (变速)") st.variantPlayed++; return r2; } };
    if (res && res.refused) { st.refused++; await tryVariant(); }
    else if (d.st.modal) {
      st.dialogs++; st.wasted++;
      if (mode === "old") {
        // 看不出弹框：接着点背后那一行（被罩子挡着，点了没用），最多 3 次，再按 Esc
        for (let k = 0; k < 3 && d.st.modal; k++) { const w = d.where((x) => x.kind === "text" && x.text === want); st.clicks++; st.wasted++; await by(T, "pc_click").run({ x: Math.round((w.x / (FD.W - 1)) * 1000), y: Math.round((w.y / (FD.H - 1)) * 1000), double: true, force: true }); await d.waitIdle(); }
        await by(T, "pc_keys").run({ keys: "esc" }); await d.waitIdle(); st.wasted++;
      } else {
        const m = /关闭是 (\d+) 号/.exec((res && res.note) || "");
        if (m) { st.clicks++; st.wasted++; await by(T, "pc_click").run({ n: +m[1] }); await d.waitIdle(); }
        else { await by(T, "pc_keys").run({ keys: "esc" }); await d.waitIdle(); st.wasted++; }
      }
      await tryVariant();
    } else if (d.st.playing && d.st.playing[0] === want) st.played++;   // 要的那首在放（本来就在放也算）
    if (d.st.modal) { d.st.modal = null; await d.waitIdle(); }
    st.perReq.push({ want, gray: GRAY.includes(want), dialogs: st.dialogs - d0, wasted: st.wasted - w0, ms: Date.now() - t0 });
    st.ms += Date.now() - t0;
  }
  return st;
}

(async () => {
  const modes = ["old", "seeOnly", "ours"], out = {};
  for (const m of modes) {
    const runs = [];
    for (let s = 1; s <= SEEDS; s++) runs.push(await session(m, s));
    const sum = (k) => runs.reduce((a, x) => a + x[k], 0);
    const grayReqs = runs.flatMap((x) => x.perReq.filter((p) => p.gray));
    const half = (arr, h) => { const n = Math.floor(arr.length / 2); return h ? arr.slice(n) : arr.slice(0, n); };
    const dlgHalf = (h) => runs.reduce((a, x) => a + half(x.perReq.filter((p) => p.gray), h).reduce((b, p) => b + p.dialogs, 0), 0);
    out[m] = { requests: REQ * SEEDS, grayRequests: grayReqs.length, dialogs: sum("dialogs"), wastedClicks: sum("wasted"), clicks: sum("clicks"), refusedBeforeClick: sum("refused"),
      playedWanted: sum("played"), wantPlayable: sum("wantPlayable"), variantPlayed: sum("variantPlayed"), dialogsFirstHalfGray: dlgHalf(false), dialogsSecondHalfGray: dlgHalf(true),
      predChecked: sum("predChecked"), predMatched: sum("predMatched"), msPerRequest: Math.round(sum("ms") / (REQ * SEEDS)) };
    console.log(`${{ old: "旧做法（看不出弹窗）", seeOnly: "只看得出弹窗", ours: "看得出弹窗 + 预测" }[m]}：${out[m].requests} 次请求（灰的 ${out[m].grayRequests} 次），弹框 ${out[m].dialogs} 次（前一半灰的请求 ${out[m].dialogsFirstHalfGray}、后一半 ${out[m].dialogsSecondHalfGray}），冤枉点击 ${out[m].wastedClicks}，点之前拦下 ${out[m].refusedBeforeClick}，能放的放起来 ${out[m].playedWanted}/${out[m].wantPlayable}，变速版放起来 ${out[m].variantPlayed}，预测核对 ${out[m].predMatched}/${out[m].predChecked}，每次请求 ${out[m].msPerRequest} 毫秒`);
  }
  fs.writeFileSync(process.env.OUT || path.join(__dirname, "predict.json"), JSON.stringify(out, null, 2));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
