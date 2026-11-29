// 按意思挑工具（core/xiaozhi.js pickSmart）：云端小模型判断这句话要做哪几类事；没有云端 / 超时 / 乱答就退回关键词
//   以及内置浏览器的工具什么时候带
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path");
const XZ = require("../core/xiaozhi");
const BROWSE = require("../core/browse");
const ok = (m) => console.log("✓ " + m);
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "route-"));
  const asked = [];
  let answer = '{"kinds":["office"]}', slow = 0;
  const cloud = { active: () => true, workerModel: () => "deepseek-chat", info: () => ({ workerName: "DeepSeek" }) };
  const llm = { cloud, start: async () => {}, chat: async (m, opt) => {
    if (opt && opt.maxTokens === 40) { asked.push({ sys: m[0].content, user: m[1].content, model: opt.model }); if (slow) await new Promise((r) => setTimeout(r, slow)); if (answer instanceof Error) throw answer; return { content: answer }; }
    return { content: "好", tool_calls: [] };
  } };
  const fakeOff = { available: () => true, live: () => true, summary: async () => "Excel 开着：成绩单.xlsx（当前）",
    tools: () => ["office_status", "office_read", "office_edit"].map((name) => ({ name, desc: name, params: {}, run: async () => ({}) })) };
  const browser = BROWSE.create({ adapter: { open: async () => {}, exec: async () => ({}), back: async () => {}, shot: async () => "", show: async () => {} } });
  const x = XZ.create({ dir, llm, office: fakeOff, browser, routerTimeout: 300 });
  await x.ready();

  // 「表格」没出现 Word / Excel，但电脑上开着 Excel：模型判断是改 Excel
  let n = await x.pickSmart("把第二列标红");
  assert.ok(n.has("office_edit") && !n.has("browser_open"));
  assert.equal(asked[0].model, "deepseek-chat");
  assert.match(asked[0].user, /成绩单\.xlsx/, "告诉分类器电脑上开着什么");
  assert.match(asked[0].sys, /browse/);
  ok("按意思：没说软件名，电脑上开着 Excel，判断成改 Excel");

  // 关键词会误判的：句子里有「表格」「文档」，但说的是上网查
  answer = '{"kinds":["browse"]}';
  n = await x.pickSmart("帮我查一下教育部最新的文档要求，做个表格那种总结");
  assert.ok(n.has("browser_search") && n.has("browser_read") && !n.has("office_edit"), [...n].join(","));
  assert.ok(x.pick("帮我查一下教育部最新的文档要求，做个表格那种总结").has("office_edit"), "（光看关键词会带上 Office）");
  ok("按意思：说「文档」「表格」但其实是让上网查 → 只带浏览器，不带 Office");

  // 接着上一句：分类器看得到上一句
  answer = '{"kinds":["browse"]}';
  await x.pickSmart("再往下看看");
  assert.match(asked[asked.length - 1].user, /上一句：「帮我查一下/);
  ok("分类器看得到上一句和当时的判断（「再往下看看」接着上网）");

  // 闲聊：什么都不带（只有常用的几个）
  answer = '{"kinds":["chat"]}';
  n = await x.pickSmart("讲一下勾股定理");
  assert.ok(!n.has("office_edit") && !n.has("browser_open"));
  ok("闲聊、讲题：不带 Office、浏览器");

  // 乱答 / 超时 / 出错：退回关键词
  answer = "我觉得是这个"; n = await x.pickSmart("把这个 Word 文档的标题加粗"); assert.ok(n.has("office_edit"));
  answer = '{"kinds":["office"]}'; slow = 1000; n = await x.pickSmart("上网搜一下明天北京天气"); assert.ok(n.has("browser_search"), "超时退回关键词"); slow = 0;
  answer = new Error("断网"); n = await x.pickSmart("打开 www.moe.gov.cn 看看"); assert.ok(n.has("browser_open"));
  answer = '{"kinds":["nonsense"]}'; n = await x.pickSmart("把这个 Word 文档的标题加粗"); assert.ok(n.has("office_edit"), "答了不认识的类别也退回关键词");
  ok("分类器乱答、超时、出错：退回关键词，不耽误干活");

  // 没有云端模型：不问，直接关键词
  const x2 = XZ.create({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "route-")), llm: { start: async () => {}, chat: async () => { throw new Error("不该问"); } }, browser });
  await x2.ready();
  assert.ok((await x2.pickSmart("上网查查最近的流感")).has("browser_search"));
  ok("没有云端模型：用关键词（不拖慢本机模型）");

  // 系统提示词里有浏览器的规矩
  const tools = x.tools.map ? x.tools.map((t) => t.name) : [];
  assert.ok(tools.includes("browser_search") && tools.includes("browser_click"));
  ok("浏览器工具接进了捞小智");
  console.log("按意思挑工具：全部通过");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
