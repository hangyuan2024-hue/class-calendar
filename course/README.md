# 我的课（course/）

把一门课的课件、录音、复习题、群通知丢进来，自动对到每个知识点上，按考试日期排每天学什么。

- 网页：`index.html` `app.js`（界面）`api.js`（接口、示例课程）`extract.js`（在用户设备上读 PDF / PPT / Word / 文字稿）`plan.js`（和 `grid/server/course/plan.js` 是同一份，改了要一起换）
- 服务器：`grid/server/course/`。`text.js` 拆题、对齐、认老师强调（不用大模型）；`brain.js` 整理流程和答疑；`asr-worker.js` 录音转文字；`index.js` 接口和权限；`store.js` 数据
- 开通：`sudo bash grid/server/course-setup.sh`；看情况加 `--status`
- 示例课程：`demo/src.json` 是原文，`demo/demo.json` 是用真的服务器程序跑出来的结果（全班数据、AI 讲解是手写的示例）
- 测试：`cd grid && node test/course.test.js`

原则：对应关系只能从真的存在的页码、录音段、知识点里选；对不上就不配；老师只看合计；人改过的，重新整理时不覆盖。
