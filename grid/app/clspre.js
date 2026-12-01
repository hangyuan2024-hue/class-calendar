// 上课时投影那层（overlay.html）和工具栏（pentools.html）的桥：只能收发「cls」这一种消息
"use strict";
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("cls", {
  send: (msg) => ipcRenderer.send("cls", msg),
  on: (fn) => ipcRenderer.on("cls", (_e, d) => fn(d)),
});
