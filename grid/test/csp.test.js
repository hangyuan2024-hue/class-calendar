// 界面页的安全策略（Content-Security-Policy）：connect-src 'none' 的页面里，我们自己的脚本不能用 fetch / XMLHttpRequest
//   （会被挡掉：之前用 fetch("data:…") 解 3D 形象，结果形象一直「读不出来」）。第三方的 three.js 不查（它的 loader 在这里不走 fetch）
const assert = require("assert"), fs = require("fs"), path = require("path");
const pages = ["app/renderer/index.html", "xz/renderer/index.html"].map((p) => path.join(__dirname, "..", p));
let n = 0;
for (const page of pages) {
  const html = fs.readFileSync(page, "utf8");
  const csp = (html.match(/Content-Security-Policy"\s+content="([^"]+)"/) || [])[1] || "";
  if (!/connect-src 'none'/.test(csp)) continue;
  for (const m of html.matchAll(/<script src="([^"]+)"/g)) {
    if (/vendor\//.test(m[1])) continue;
    const f = path.join(path.dirname(page), m[1]);
    if (!fs.existsSync(f)) continue;
    const code = fs.readFileSync(f, "utf8").split("\n");
    code.forEach((line, i) => {
      const c = line.replace(/\/\/.*$/, "");
      assert.ok(!/\bfetch\s*\(|new XMLHttpRequest/.test(c), `${path.relative(path.join(__dirname, ".."), f)}:${i + 1} 用了 fetch / XMLHttpRequest，但 ${path.relative(path.join(__dirname, ".."), page)} 的安全策略不许（connect-src 'none'）`);
    });
    n++;
  }
}
assert.ok(n > 5, "查到的脚本太少：" + n);
console.log(`✓ 界面页不许联网（connect-src 'none'）：${n} 个我们自己的脚本都没用 fetch / XMLHttpRequest`);
console.log("界面安全策略：全部通过");
