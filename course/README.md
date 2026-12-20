# 我的课（course/）

把一门课的课件、录音、复习题、群通知丢进来，自动对到每个知识点上，按考试日期排每天学什么。

- 网页：`index.html` `app.js`（界面）`api.js`（接口、示例课程）`extract.js`（在用户设备上读 PDF / PPT / Word / 文字稿）`plan.js`（和 `grid/server/course/plan.js` 是同一份，改了要一起换）
- 服务器：`grid/server/course/`。`text.js` 拆题、对齐、认老师强调（不用大模型）；`brain.js` 整理流程和答疑；`asr-worker.js` 录音转文字；`index.js` 接口和权限；`store.js` 数据
- 一天怎么过：`day.js` 上半部分只算（课表周次、空档、排时间），下半部分读首页那几份数据（课表、班级事项、我的事项），勾完成写回同一个地方。周次和调课规则与 `courses.js` 一致，改了要一起换
- 同班进课：建课的人可以把课开放给一个班，班级由账号服务器的 `my_classes` 说了算，一周要重新核对一次
- 上课：网页 `live.js`（标记先记本机、网页录音每 10 秒存一次）；服务器 `live.js` 按「录音几点开始」把标记对到那句话和知识点。老师只看人数，不到 3 人不显示
- 公式：`formula.js` 在用户设备上把 Word 自带公式、MathType（MTEF 3、5 版）还原成 LaTeX；没有源数据的 wmf 照画图命令画成图片。还原不全就整个不要，改用图片。文字里图片的记号是「〔图:资料/第几张:宽x高〕」，发出去时换成带签名的地址
- 布置练习：`tasks.js`。每道题第一次做的对错算数；老师默认只看合计，名单要在布置时打开、同学做之前会看到说明、事后不能再打开
- 认字：`ocr.js` 管小进程（一次一张、闲 90 秒关、内存不够不硬来），`ocr-worker.js` 认字和排版。照片认完就删
- 讲一遍：`brain.js` 的 `lecture()` 照课件和录音写讲稿，声音走 `readaloud.js`；真人声音的讲稿只有老师账号能改，开关 `GRID_COURSE_VOICE=0`
- 开通：`sudo bash grid/server/course-setup.sh`；看情况加 `--status`
- 错题本：`#/wrong`，这里做错的和「课内学习」里自己记的合成一份（网站根目录 `course-wrong.js`）。题目不复制：课内学习把没复习好的写进本人账号的 `/meta/wrong.json`，这里做完写 `/meta/wrong-done.json`，课内学习下次打开时按它自己的步骤补记。不经过课程服务器，老师的统计里没有
- 示例课程：`demo/src.json` 是原文，`demo/demo.json` 是用真的服务器程序跑出来的结果（全班数据、AI 讲解是手写的示例）
- 测试：`cd grid && node test/course.test.js && node test/coursemore.test.js && node test/courseday.test.js && node test/coursetask.test.js && node test/courselive.test.js && node test/coursepaper.test.js && node test/courseformula.test.js && node test/coursewrong.test.js`

原则：对应关系只能从真的存在的页码、录音段、知识点里选；对不上就不配；老师只看合计；人改过的，重新整理时不覆盖。
