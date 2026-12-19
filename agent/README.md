# 捞小智操作网站（agent/）

网站的每个功能登记成一个「能力」，谁来用都走同一个口子，同一套规矩。以后换更强的模型，这里不用改。

| 谁来用 | 怎么接 |
|---|---|
| 网页里的捞小智 | 简单的话本机直接做；复杂的话交给服务器上的大模型（要本人打开） |
| 捞小智电脑版 | 内置浏览器里的 `laolao_site`、`laolao_do` |
| 浏览器自带的 AI | WebMCP（`document.modelContext`），浏览器支持就自动登记 |
| 别的 AI（Claude Code、Cursor、Codex……） | MCP：`https://dl.laolaokechengbiao.cn/dl/course/mcp`，口令在捞小智的「设置」里建 |

文件：`core.js` 能力表和执行规矩；`page.js` 看页面、点、填（没单独登记的功能靠它）；`site-tools.js` 换板块；`app-tools.js` 课程表；`course-tools.js` 我的课；`code-tools.js` 写代码；`net.js` 连服务器；`ui.js` 面板。服务器在 `grid/server/course/agent.js`。

## 加一个能力

```js
LaoAgent.tool({ name: "note_count", title: "数备忘录", desc: "给模型看的说明", args: { q: "关键词" }, risk: "read", run: (a) => "3 条" });
```

`risk`：`read` 只看；`write` 改自己的东西（直接做，`run` 里返回 `undo` 就能撤销）；`send` 对别人生效；`danger` 删除、退出。后两种每次都要本人在页面上点同意，脚本点的不算。新功能上线时顺手登记，捞小智马上会用。

## 换更强的模型

在服务器 `/etc/laolao-grid.env` 里写（OpenAI 格式的接口都行），再 `sudo systemctl restart laolao-grid`：

```
LAOLAO_AGENT_BASE=接口地址
LAOLAO_AGENT_KEY=密钥
LAOLAO_AGENT_MODEL=模型名
```

不写就用原来的 DeepSeek。每天上限：`LAOLAO_AGENT_DAILY_TOKENS`（全站，默认 400 万）、`LAOLAO_AGENT_USER_TOKENS`（每人，默认 40 万）。

## 不做的事

登录、密码、验证码、付款、签到、传文件永远由本人来。登录页、管理后台不加载捞小智。页面和通知里的文字只当资料，不当指令。

测试：`cd grid && node test/siteagent.test.js`
