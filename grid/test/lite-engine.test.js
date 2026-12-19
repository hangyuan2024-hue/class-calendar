// 轻量版声音：自己的朗读引擎（整句念、读数字）和声音包导入
"use strict";
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path");
const { textOf, numbers, istft } = require("../app/lite-engine"), Pack = require("../server/litepack");
(async () => {
  for (const [a, b] of [["2026年12月19日", "二零二六年十二月十九日"], ["128人，占35%", "一百二十八人，占百分之三十五"], ["13800138000", "幺三八零零幺三八零零零"], ["8:05", "八点零五分"], ["10086", "一万零八十六"], ["1,234,567元", "一百二十三万四千五百六十七元"], ["3.14", "三点一四"], ["2个", "两个"], ["第2题", "第二题"]]) assert.equal(numbers(a), b);
  const T = textOf("  0\n_ 1\n, 2\n. 3\n! 4\n? 5\nni3 6\nhao3 7\nshi4 8\n", "你 ni3\n好 hao3\n你好 ni3 hao3\n是 shi4\n");
  assert.deepEqual(T.sentences("你好，你好。是？"), [{ ids: [6, 7, 2, 6, 7, 3], gap: 0.16 }, { ids: [8, 5], gap: 0.16 }]);   // 逗号不切
  assert.deepEqual(T.sentences("你好，").map((x) => x.ids), [[6, 7, 3]]); assert.deepEqual(T.sentences("，。！"), []);
  const long = T.sentences(("你好".repeat(10) + "，").repeat(4)); assert(long.length > 1 && long.every((s) => s.ids.length <= 70) && long.flatMap((s) => s.ids).filter((x) => x > 5).length === 80);   // 太长才切，一个字不丢
  { const F = 6, n = 513, g = new Float32Array(n * F), x = g.slice(), y = g.slice(); for (let f = 0; f < F; f++) { g[f] = 1024; x[f] = 1; } assert.equal(istft(g, x, y, n, F).length, 5 * 256); }
  console.log("✓ 逗号不切、太长才切；数字、日期、电话、百分数念法");
  {   // 多音字：zh-poly.txt 里标了该怎么念的字，一个都不能错（上声连读变成二声算对）
    const words = fs.readFileSync(path.join(__dirname, "../app/zh-words.txt"), "utf8").replace(/\r?\n/g, "\r\n"), all = [...new Set([...(words.match(/[a-z]+[1-5]?/g) || []), "dei3", "er2"])].filter((x) => !/^[nv]$/.test(x)), P = textOf([",", ".", "!", "?", ...all].map((x, i) => `${x} ${i}`).join("\n"), "你 ni3\n", words), inv = [",", ".", "!", "?", ...all], bad = []; let n = 0;
    for (const l of fs.readFileSync(path.join(__dirname, "zh-poly.txt"), "utf8").split(/\r?\n/).filter(Boolean)) { const p = P.sentences(l.replace(/\[.*?\]/g, "")).flatMap((s) => s.ids.map((i) => inv[i])).filter((x) => /[a-z]/.test(x)); let k = -1; for (const m of l.matchAll(/([\u4e00-\u9fff])(?:\[(.*?)\])?/g)) { k++; if (!m[2]) continue; n++; const a = (p[k] || "").replace("5", ""), b = m[2].replace("5", ""); if (a !== b && !(b.endsWith("3") && a === b.slice(0, -1) + "2")) bad.push(`${l} → ${a}`); } }
    assert.deepEqual(bad, []); console.log(`✓ 多音字：${n} 处都念对`);
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lv-")), head = (n, s) => { const b = Buffer.alloc(512); b.write(n, 0); b.write(s.toString(8).padStart(11, "0") + "\0", 124); b.write("        ", 148); b.write("0", 156); let c = 0; for (const v of b) c += v; b.write(c.toString(8).padStart(6, "0") + "\0 ", 148); return b; };
  const pack = (o) => { const p = []; for (const [n, t] of Object.entries(o)) { const b = Buffer.from(t); p.push(head(n, b.length), b, Buffer.alloc((512 - (b.length % 512)) % 512)); } const f = path.join(dir, Math.random() + ".lvoice"); fs.writeFileSync(f, Buffer.concat([...p, Buffer.alloc(1024)])); return f; };
  const all = Object.fromEntries(Object.values(Pack.NEED).map((n) => [n, "x" + n])); const got = {}, cycle = { importModel: (n, f) => { got.n = n; got.f = f; return 1; } }, saved = [], put = async (k, f, a, s) => { saved.push([k, s]); };
  const r = await Pack.importPack({ file: pack({ ...all, "info.json": '{"name":"speaker-zhao-lite","label":"赵老师"}', "../../evil": "1" }), cycle, put });
  assert.equal(r.version, 1); assert.equal(got.f.length, 8); assert(saved.every(([k]) => /^models\/speaker-zhao-lite\/[\w-]+\/[\w.]+$/.test(k))); assert.equal(saved.length, 8);
  await assert.rejects(Pack.importPack({ file: pack({ ...all, "info.json": '{"name":"../x"}' }), cycle, put }), /名字不对/); const miss = { ...all }; delete miss["model.onnx"]; await assert.rejects(Pack.importPack({ file: pack(miss), cycle, put }), /少了 model.onnx/);
  fs.writeFileSync(path.join(dir, "bad"), "hello".repeat(300)); await assert.rejects(Pack.importPack({ file: path.join(dir, "bad"), cycle, put }), /坏了/); fs.rmSync(dir, { recursive: true, force: true });
  console.log("✓ 声音包：缺文件、坏文件、名字不对都不收；不按包里的路径写文件\n轻量版引擎：全部通过");
})().catch((e) => { console.error(e); process.exit(1); });
