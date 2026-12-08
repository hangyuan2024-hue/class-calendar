// 把世界引擎（lg-world）和通话字典（lg-dict）拷进 core/：打包只带 core/ 下面一层的 .js（grid/scripts/prepare.js），
//   所以拷成平的文件：lg-world 的 src/x.js → core/lgw-x.js，lg-dict 的 src/x.js → core/lgd-x.js，字典的 JSON 合成 core/lgd-data.js。
//   用法：node scripts/vendor-lg.js --world ../lg-world --dict ../lg-dict      （两个都在另外的仓库里改，改完再拷一次）
"use strict";
const fs = require("fs"), path = require("path");
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const core = path.join(__dirname, "..", "core");
function copy(srcDir, prefix, label) {
  const src = path.join(srcDir, "src"), files = fs.readdirSync(src).filter((f) => /\.js$/.test(f));
  // 源仓库里已经没有的文件，这边也删掉（拷来的平文件以源仓库为准）
  for (const f of fs.readdirSync(core)) if (f.startsWith(prefix) && f !== prefix + "data.js" && !files.includes(f.slice(prefix.length))) fs.unlinkSync(path.join(core, f));
  for (const f of files) {
    let s = fs.readFileSync(path.join(src, f), "utf8");
    s = s.replace(/require\("\.\/([\w-]+)"\)/g, (m0, n) => `require("./${prefix}${n}")`);
    fs.writeFileSync(path.join(core, prefix + f), `// ${label}（scripts/vendor-lg.js 拷来的，别在这里改：改源仓库再拷一次）\n` + s);
  }
  return files.length;
}
const W = arg("--world"), D = arg("--dict");
if (W) console.log("lg-world →", copy(W, "lgw-", "世界引擎 lg-world " + JSON.parse(fs.readFileSync(path.join(W, "package.json"), "utf8")).version), "个文件");
if (D) {
  console.log("lg-dict →", copy(D, "lgd-", "通话字典 lg-dict " + JSON.parse(fs.readFileSync(path.join(D, "package.json"), "utf8")).version), "个文件");
  const core0 = JSON.parse(fs.readFileSync(path.join(D, "dict", "core.json"), "utf8"));
  fs.writeFileSync(path.join(core, "lgd-data.js"), "// 通话字典 lg-dict 的词表（dict/core.json，scripts/vendor-lg.js 生成，别在这里改）\n\"use strict\";\nmodule.exports = " + JSON.stringify({ core: core0 }) + ";\n");
}
if (!W && !D) console.log("用法：node scripts/vendor-lg.js --world <lg-world 目录> --dict <lg-dict 目录>");
