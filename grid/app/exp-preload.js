// 经验地图窗口的桥（app/expmap.js）：只能看经验、判对错、开关分享、在真窗口上对照，别的都碰不到
"use strict";
const { contextBridge, ipcRenderer } = require("electron");
const call = (op, a) => ipcRenderer.invoke("exp-map", op, a || {});
contextBridge.exposeInMainWorld("lgExp", {
  label: "这台电脑的经验库",
  local: true,
  list: () => call("list"),
  summary: (app) => call("summary", { app }),
  audit: (app) => call("audit", { app }),
  verdict: (app, key, ok) => call("verdict", { app, key, ok: !!ok }),
  skills: (app) => call("skills", { app }),
  share: (on) => call("share", { on: !!on }),
  ghost: (app) => call("ghost", { app }),
});
