// 由 core/ui-lang.js 生成「潜在语言手册.md」（给人看的那一份）：手册改了就跑一遍 node scripts/handbook.js
//   test/lang.test.js 会核对这份文件和代码里的手册一样，忘了重新生成会报出来
"use strict";
const fs = require("fs");
const path = require("path");
const LANG = require("../core/ui-lang");
const HEAD = "<!-- 这份文件由 scripts/handbook.js 从 core/ui-lang.js 生成，别手改：改 ui-lang.js 再重新生成 -->\n\n";
const text = () => HEAD + LANG.handbook().replace(/\s*$/, "\n");
if (require.main === module) { fs.writeFileSync(path.join(__dirname, "..", "潜在语言手册.md"), text()); console.log("写好了：潜在语言手册.md"); }
module.exports = { text };
