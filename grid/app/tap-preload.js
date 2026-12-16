// 录屏小窗口的桥：把取到的那一帧交回主进程
"use strict";
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("tap", { send: (id, r) => ipcRenderer.send("tap-frame", id, r) });
