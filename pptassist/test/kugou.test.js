// 真酷狗上的两个毛病（core/sight.js 的 find、core/pc.js 的 pc_type）
//   1. 「点搜索框点不动」：真酷狗的搜索框自己不写「搜索」（灰字是一会儿一换的热搜词），框里只有放大镜认得出「搜索」——以前按意思找到放大镜就点它，
//      框里没字时点放大镜什么都不发生，还被当成「软件不认模拟点击」换一种点法再点一次放大镜；pc_type 照样回「打好了」
//   （好几首同名的歌挑哪一首：不再写规则，交给本地视觉语言模型按描述认——见 test/task.test.js）
"use strict";
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path");
const PC = require("../core/pc"), FD = require("./fake-desktop");
const ok = (m) => console.log("✓ " + m);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "kugou-"));
const DUPS = [["晴天", "刘瑞琦", "晴天", "04:20"], ["晴天", "魏如萱", "晴天", "03:58"], ["晴天 (Live)", "周杰伦", "地表最强", "04:40"]];
const mk = (opt = {}) => { const d = FD.create({ mind: false, realSearch: true, glyphs: "line", rowHover: true, extraSongs: DUPS, ...opt }); const pc = PC.create({ driver: d.drv, workdir: tmp(), rng: () => 0.5, sight: true, debugFind: false }); const T = pc.tools({ look: null }); return { d, pc, by: (n) => T.find((t) => t.name === n) }; };

(async () => {
  {
    const { d, by } = mk();
    const f = await by("pc_find").run({ what: "搜索框" });
    assert.ok(f.found && !/放大镜/.test(String(f.name || "")) && /框里打字的地方/.test(String(f.how || f.note || "")), "找「搜索框」找到的是框，不是框里的放大镜：" + JSON.stringify(f).slice(0, 300));
    const r = await by("pc_type").run({ text: "晴天", into: "搜索框", enter: true }); await d.waitIdle();
    assert.ok(r.ok && d.st.search === "晴天" && d.st.page === "results" && !d.st.glassClicks, "点进框里打字、回车搜到了，一次也没点放大镜：" + JSON.stringify({ r, search: d.st.search, glass: d.st.glassClicks }).slice(0, 300));
    ok("真酷狗那样的搜索框（没名字、灰字是热搜、放大镜在框里）：点的是框里打字的地方，不是放大镜，打得进去");
  }
  {
    const { d, by } = mk({ deadBox: true });
    const r = await by("pc_type").run({ text: "晴天", into: "搜索框", enter: true }); await d.waitIdle();
    assert.ok(r.ok === false && /没看到|不对/.test(r.note || "") && d.st.page !== "results", "点不进框：照实说没打进去、不按回车（以前回「打好了」）：" + JSON.stringify(r).slice(0, 300));
    ok("点了框却没点进去：屏幕上哪儿都没有打的字，照实说没打进去，不按回车");
  }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
