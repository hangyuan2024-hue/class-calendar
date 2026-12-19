// 内置浏览器（core/browse.js）：网页里跑的脚本在真的 Chrome 里试（读正文、编号、点、填、回车搜索、不填密码、危险按钮先问）
//   要 playwright + Chrome；没有就跳过（CI 上一般没有）
let chromium = null;
try { ({ chromium } = require("playwright")); } catch (e) {}
const CHROME = ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", process.env.CHROME_PATH].find((f) => f && require("fs").existsSync(f));
if (!chromium || !CHROME) { console.log("内置浏览器：没有 playwright / Chrome，跳过"); process.exit(0); }
const http = require("http");
const assert = require("assert");
const B = require("../core/browse");
const pages = {
  "/": `<html><head><title>首页</title></head><body><nav><a href="/a">关于我们</a> <a href="/b" target="_blank">新闻</a></nav>
   <main><h1>捞捞学校</h1><p>${"这是正文。".repeat(30)}校历：12 月 31 日放假。</p>
   <form action="/s"><input name="q" placeholder="搜索"><input type="password" name="pw"><select name="t"><option>全部</option><option>通知</option></select><button>搜索</button></form>
   <button onclick="document.title='已删除'">删除这条</button><div style="display:none"><a href="/x">藏着的</a></div></main></body></html>`,
  "/a": `<html><head><title>关于</title></head><body><article>学校成立于 1950 年。</article><a href="/">回首页</a></body></html>`,
  "/b": `<html><head><title>新闻</title></head><body><main>今天新闻：运动会。</main></body></html>`,
};
const srv = http.createServer((q, r) => { const u = new URL(q.url, "http://x"); r.writeHead(200, { "content-type": "text/html; charset=utf-8" }); r.end(u.pathname === "/s" ? `<html><head><title>结果</title></head><body><main>搜到「${u.searchParams.get("q")}」类型 ${u.searchParams.get("t")}</main></body></html>` : pages[u.pathname] || "404"); });
(async () => {
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + srv.address().port;
  const br = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  const page = await br.newPage();
  // playwright 截图和跳转同时做会卡住（Electron 的 capturePage 不会），测试里排个队
  let q = Promise.resolve();
  const one = (f) => { const p = q.then(f, f); q = p.catch(() => {}); return p; };
  const A = { open: (u) => one(() => page.goto(u)), exec: (js) => one(() => page.evaluate(js)), back: () => one(() => page.goBack()),
    shot: () => one(async () => "data:image/png;base64," + (await page.screenshot({ timeout: 5000 })).toString("base64")),
    info: () => one(async () => ({ url: page.url(), title: await page.title() })), show: async () => {} };
  const shots = [], asked = [];
  const b = B.create({ adapter: A, onPreview: (e) => shots.push(e) });
  const T = Object.fromEntries(b.tools({ permit: { check: async (q) => { asked.push(q); return "once"; } } }).map((t) => [t.name, t]));
  let r = await T.browser_open.run({ url: base + "/" });
  assert.equal(r.title, "首页"); assert.ok(r.text.includes("捞捞学校") && r.more === false);
  const it = (t) => r.items.find((x) => (x.text || "").includes(t) || x.type === t);
  assert.ok(it("关于我们") && it("password") && !r.items.some((x) => x.text === "藏着的"), JSON.stringify(r.items));
  assert.ok(r.items.find((x) => x.tag === "select").options.includes("通知"));
  r = await T.browser_click.run({ id: it("关于我们").id });
  assert.equal(r.title, "关于"); assert.ok(r.text.includes("1950"));
  r = await T.browser_back.run({});
  assert.equal(r.title, "首页");
  r = await T.browser_read.run({});
  await assert.rejects(T.browser_type.run({ id: it("password").id, text: "123" }), /密码框/);
  await T.browser_type.run({ id: r.items.find((x) => x.tag === "select").id, text: "通知" });
  r = await T.browser_type.run({ id: r.items.find((x) => x.text === "搜索" && x.tag === "input").id, text: "运动会", enter: true });
  assert.ok(r.text.includes("搜到「运动会」类型 通知"), r.text);
  await T.browser_back.run({}); r = await T.browser_read.run({});
  r = await T.browser_click.run({ id: r.items.find((x) => (x.text || "").includes("新闻")).id });
  assert.equal(r.title, "新闻", "target=_blank 的链接也在这个窗口里打开");
  await T.browser_back.run({}); r = await T.browser_read.run({});
  assert.equal(asked.length, 0);
  await T.browser_click.run({ id: r.items.find((x) => (x.text || "").includes("删除")).id });
  assert.equal(asked.length, 1); assert.match(asked[0].title, /删除这条/);
  r = await T.browser_read.run({ max: 50 });
  assert.ok(r.more && /offset=/.test(r.note));
  const f = await T.browser_find.run({ text: "校历" }); assert.equal(f.count, 1); assert.match(f.hits[0], /12 月 31 日/);
  await new Promise((r) => setTimeout(r, 1500));   // 截图是边做边截的（不等它）
  const good = shots.filter((x) => x.url);
  assert.ok(good.length >= 3 && good[0].url.startsWith("data:image/png") && good.every((x) => x.page.startsWith(base)), JSON.stringify(shots.map((x) => x.step)));
  // 捞捞网站的能力表：只在那个网站上用；要同意的会把窗口拿出来；网页换了说清楚
  { const vm = require("vm"), core = require("fs").readFileSync(require("path").join(__dirname, "../../agent/core.js"), "utf8"); let shown = 0, card = null;
    const mk = (host) => { const w = { location: { hostname: host, protocol: "https:" }, console, setTimeout, document: { title: "首页", querySelector: () => card } }; w.window = w; vm.createContext(w); vm.runInContext(core, w); w.LaoAgent.ui = {}; vm.runInContext('LaoAgent.tool({name:"item_add",desc:"记",args:{t:"字"},need:["t"],risk:"write",run:(a)=>"记了"+a.t});LaoAgent.tool({name:"send_it",desc:"发",risk:"send",run:()=>"发了"})', w); return w; };
    let w = mk("www.laolaokechengbiao.cn"); w.LaoAgent.confirm = async () => { card = {}; await new Promise((r) => setTimeout(r, 700)); card = null; return true; };
    const S = Object.fromEntries(B.create({ adapter: { open: async () => {}, exec: async (js) => vm.runInContext(js, w), shot: async () => "", show: async () => { shown++; } } }).tools().map((t) => [t.name, t]));
    assert((await S.laolao_site.run({})).can.length === 2); assert.equal((await S.laolao_do.run({ name: "item_add", args: { t: "</script>'\"`x" } })).text, "记了</script>'\"`x"); assert.equal((await S.laolao_do.run({ name: "send_it" })).text, "发了"); assert.equal(shown, 1); await assert.rejects(S.laolao_do.run({ name: "item_add", args: {} }), /还缺/);
    w = mk("laolaokechengbiao.cn.evil.com"); await assert.rejects(S.laolao_do.run({ name: "item_add", args: { t: "x" } }), /不在捞捞网站/); }
  console.log("内置浏览器：全部通过");
  await br.close(); srv.close();
})().catch((e) => { console.error(e); process.exit(1); });
