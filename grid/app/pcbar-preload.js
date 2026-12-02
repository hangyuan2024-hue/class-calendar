// 捞小智操作电脑时屏幕上方那条提示的桥：只有一个「停下」
"use strict";
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("pcbar", { stop: () => ipcRenderer.send("pc-stop") });
