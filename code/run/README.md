# 捞捞编程 · 在线版（`/code/run/`）

由队员的 C Lab 改造。C / C++（Clang 22）和 Python（CPython 3.14）都在用户自己的设备里编译、运行，服务器只发静态文件。

| 文件 | 做什么 |
|---|---|
| `app.js` `style.css` `index.html` | 界面 |
| `engine.js` | 调度三个线程：编译 `cc-worker.js`、运行 `run-worker.js`、Python `py-worker.js` |
| `flags.js` | 编译参数；「带检查」用 UBSan + 自己写的小运行库 |
| `wasi.js` `io.js` | 程序的输入输出、内存里的文件。能用共享内存就原地等输入；不能用（App 内置浏览器）就拿到输入后从头重放 |
| `explain.js` | 报错翻成中文、给改法 |
| `sw.js` | 大文件只下一次，断网可用；补上跨源隔离的响应头（GitHub Pages、对象存储都不用配置） |
| `engine/*.zst` `py/` | 编译器、标准库、Python（zstd 压过） |
| `problems.json` | 和 `coder/core/exercises.js` 同一套 74 题 |
| `src/` | 编辑器打包入口；`src/toolchain/` 是重新编标准库、打包工具链用的脚本（路径按当时的构建机写的） |

换了 `engine/` 或 `py/` 里的文件：改 `load.js` 的大小和版本号 `V`、`sw.js` 的 `BIG`。

限制：没有多线程、网络、图形窗口；C 和 C++ 按 32 位编译（long、指针 4 字节）；单文件。
