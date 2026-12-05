// 操控台窗口的桥（app/console.js）：只能看几条线的进度、管线（暂停 / 接着 / 停下 / 接手 / 还回来）、报舞台位置
"use strict";
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("lgConsole", {
  hello: () => ipcRenderer.invoke("console-hello"),
  act: (op, a) => ipcRenderer.invoke("console-act", String(op), a || {}),
  stage: (r, big) => ipcRenderer.send("console-stage", r || null, big || null),
  on: (fn) => {
    ipcRenderer.on("console-ev", (_e, ev) => fn("ev", ev));
    ipcRenderer.on("console-thumbs", (_e, t) => fn("thumbs", t));
  },
});
