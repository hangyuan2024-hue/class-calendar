// 捞小智 · 电脑的潜在语言：人会用电脑，不是因为读过说明书，而是懂一堆没写出来的规矩——
//   放大镜是搜索、齿轮是设置、右上角的 × 是关掉；鼠标移上去变亮了多半能点、变成小手是链接、变成「I」能打字；
//   灰掉的按钮现在点不了；红点是有新消息；图片角上写着「广告」的是广告，别点，要关就点它角上那个小 ×。
//   这里把这些规矩一条条写下来交给它（看得懂的一句话 + 引擎能算的检查），它用的时候再一条条验证、记下对了几次错了几次：
//     · ICONS：图标的样子 → 意思。样子用 24×24 的格子画（像图标字体那样）——只是「原型」，真软件画得不一样，
//       认不准的靠鼠标移上去看提示（软件自己说它叫什么）、点一下看结果（实践验证）来学，学到的按软件记住（core/exp.js）
//     · CUES：能不能点、现在是什么状态（悬停变化、鼠标形状、灰掉、选中、红点、开关、勾选……）
//     · ADS：广告的标识（「广告」「推广」「赞助」、跳过倒计时、图片角上的小 ×、醒目的「立即下载」）
//     · LAYOUT：东西通常在哪（关闭在右上角、返回在左上角、设置常藏在 ≡ / ⋯ 菜单里……）
//   手册（handbook）可以原样给人看；每条规矩在经验本里有自己的验证次数（经验地图「潜在语言」一栏）
"use strict";

// ---------- 画图标原型用的小工具（24×24 格子，y 朝下，角度顺时针、0 度朝右）----------
const rad = (a) => (a * Math.PI) / 180;
function arcPts(cx, cy, r, a0, a1, n = 18) { const out = []; for (let i = 0; i <= n; i++) { const a = rad(a0 + ((a1 - a0) * i) / n); out.push(+(cx + r * Math.cos(a)).toFixed(2), +(cy + r * Math.sin(a)).toFixed(2)); } return out; }
function heartPts(cx, cy, s, n = 40) {
  const out = [];
  for (let i = 0; i < n; i++) { const t = (i / n) * Math.PI * 2, x = 16 * Math.pow(Math.sin(t), 3), y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t); out.push(+(cx + (x / 17) * s).toFixed(2), +(cy - (y / 17) * s - s * 0.08).toFixed(2)); }
  return out;
}
function starPts(cx, cy, R, r) { const out = []; for (let i = 0; i < 10; i++) { const a = rad(-90 + i * 36), k = i % 2 ? r : R; out.push(+(cx + k * Math.cos(a)).toFixed(2), +(cy + k * Math.sin(a)).toFixed(2)); } return out; }
function gearPts(cx, cy, R, r, teeth) {
  const out = [], step = 360 / teeth;
  for (let i = 0; i < teeth; i++) { const a = -90 + i * step; for (const [d, k] of [[-0.3, r], [-0.18, R], [0.18, R], [0.3, r]]) { const b = rad(a + d * step); out.push(+(cx + k * Math.cos(b)).toFixed(2), +(cy + k * Math.sin(b)).toFixed(2)); } }
  return out;
}

// 画法（原型）：一组笔画
//   ["line",x1,y1,x2,y2] / ["pl",[x,y,…]] 折线 / ["pg",[x,y,…]] 封闭的线 / ["fpg",[…]] 实心多边形 / ["ring",cx,cy,r] 圆圈 / ["disk",cx,cy,r] 实心圆 /
//   ["arc",cx,cy,r,a0,a1] 弧 / ["rr",x,y,w,h,r] 圆角框 / ["frr",…] 实心圆角块；前面加「-」是挖掉（实心图标里镂空的眼睛、嘴、门）
// draw 是线条版（最常见的细线图标）；solid 是实心版（没写就把线条加粗当实心版）；alts 是同一个意思的另一种画法
// risk：safe 只是打开 / 展开（能退回）、nav 换一页、close 关掉、window 窗口最小化 / 最大化、toggle 切换状态（点赞、播放）、
//       outward 往外发（发送、分享、打电话）、capture 录音录像截图、lock 锁定、destructive 删除 / 退出 / 关机、money 花钱、none 不是按钮
// expect：点了以后应该看到什么（实践验证用）：page 换一页 / overlay 弹框挡住 / popup 冒出一个菜单或面板 / local 只是它自己变了 /
//         closed 框关掉 / focus 光标进了输入框 / sound 出声 / quiet 声音停 / gone 窗口没了 / any 有反应就行
// where：只在这个位置才是这个意思（titleRight = 窗口标题栏右边）
const ICONS = [
  { id: "search", cn: "搜索", say: "放大镜", draw: [["ring", 10.5, 10.5, 6.5], ["line", 15.3, 15.3, 20.5, 20.5]], words: /搜索|搜一搜|查找|search|find/i, risk: "safe", expect: ["focus", "page", "popup", "overlay", "local"], role: "search" },
  { id: "settings", cn: "设置", say: "齿轮", draw: [["pg", gearPts(12, 12, 9.6, 7.2, 8)], ["ring", 12, 12, 3]], solid: [["fpg", gearPts(12, 12, 9.6, 7.2, 8)], ["-disk", 12, 12, 3]], words: /设置|选项|偏好|setting|option|preference/i, risk: "safe", expect: ["page", "overlay", "popup"], hint: /设置|选项|偏好|setting/i, role: "settings" },
  { id: "close", cn: "关闭", say: "叉", draw: [["line", 6, 6, 18, 18], ["line", 18, 6, 6, 18]], words: /关闭|关掉|close|取消|cancel|×/i, risk: "close", expect: ["closed", "page", "gone"], role: "close" },
  { id: "menu", cn: "菜单 / 更多", say: "三条横线", draw: [["line", 4, 6.5, 20, 6.5], ["line", 4, 12, 20, 12], ["line", 4, 17.5, 20, 17.5]], words: /菜单|更多|主菜单|menu|more/i, risk: "safe", expect: ["popup", "overlay"], role: "menu" },
  { id: "more", cn: "更多", say: "三个点", draw: [["disk", 5, 12, 1.9], ["disk", 12, 12, 1.9], ["disk", 19, 12, 1.9]], alts: [[["disk", 12, 5, 1.9], ["disk", 12, 12, 1.9], ["disk", 12, 19, 1.9]]], words: /更多|more|…|\.\.\./i, risk: "safe", expect: ["popup", "overlay", "page"], role: "more" },
  { id: "back", cn: "返回", say: "向左的尖角 / 箭头", draw: [["pl", [15, 5, 8, 12, 15, 19]]], alts: [[["line", 19, 12, 5, 12], ["pl", [11, 6, 5, 12, 11, 18]]]], words: /返回|后退|back/i, risk: "nav", expect: ["page"], where: "left", role: "back" },
  { id: "forward", cn: "前进 / 进入", say: "向右的尖角 / 箭头", draw: [["pl", [9, 5, 16, 12, 9, 19]]], alts: [[["line", 5, 12, 19, 12], ["pl", [13, 6, 19, 12, 13, 18]]]], words: /前进|进入|下一步|forward|next page/i, risk: "nav", expect: ["page"] },
  { id: "add", cn: "添加 / 新建", say: "加号", draw: [["line", 12, 5, 12, 19], ["line", 5, 12, 19, 12]], alts: [[["ring", 12, 12, 9], ["line", 12, 8, 12, 16], ["line", 8, 12, 16, 12]]], words: /添加|新建|新增|发起|创建|加号|add|new|create/i, risk: "safe", expect: ["popup", "overlay", "page"], role: "new" },
  { id: "minimize", cn: "最小化", say: "一道横线（窗口右上角）", draw: [["line", 5, 12, 19, 12]], words: /最小化|minimize/i, risk: "window", expect: ["gone"], where: "titleRight" },
  { id: "maximize", cn: "最大化", say: "方框（窗口右上角）", draw: [["rr", 5, 5, 14, 14, 1]], words: /最大化|还原|maximize|restore/i, risk: "window", expect: ["page"], where: "titleRight" },
  { id: "minus", cn: "减少 / 收起", say: "一道横线", draw: [["line", 5, 12, 19, 12]], words: /减少|减|收起|minus|remove/i, risk: "safe", expect: ["local", "away"] },
  { id: "send", cn: "发送", say: "纸飞机", draw: [["pg", [3, 11, 21, 3, 13, 21, 11, 13]], ["line", 11, 13, 21, 3]], solid: [["fpg", [3, 11, 21, 3, 13, 21, 11, 13]]], words: /发送|send/i, risk: "outward", expect: ["local", "away"], role: "send" },
  { id: "delete", cn: "删除", say: "垃圾桶", draw: [["line", 4, 6.5, 20, 6.5], ["pl", [9.5, 6.5, 9.5, 4, 14.5, 4, 14.5, 6.5]], ["pg", [6, 6.5, 18, 6.5, 17, 21, 7, 21]], ["line", 10, 10, 10, 17.5], ["line", 14, 10, 14, 17.5]], solid: [["fpg", [6, 7.5, 18, 7.5, 17, 21, 7, 21]], ["frr", 4, 4.5, 16, 2.5, 1], ["frr", 9.5, 2.8, 5, 2.4, 0.6], ["-frr", 9.3, 10, 1.6, 7.5, 0.5], ["-frr", 13.1, 10, 1.6, 7.5, 0.5]], words: /删除|移除|清空|垃圾|delete|remove|trash/i, risk: "destructive", expect: ["popup", "overlay", "local"] },
  { id: "edit", cn: "编辑", say: "铅笔", draw: [["pg", [4, 20, 5, 15.5, 15.5, 5, 19, 8.5, 8.5, 19]], ["line", 13.5, 7, 17, 10.5]], solid: [["fpg", [4, 20, 5, 15.5, 15.5, 5, 19, 8.5, 8.5, 19]]], words: /编辑|修改|重命名|写|edit|rename|compose/i, risk: "safe", expect: ["focus", "popup", "overlay", "page"] },
  { id: "like", cn: "喜欢 / 收藏", say: "心", draw: [["pg", heartPts(12, 12.5, 9.2)]], solid: [["fpg", heartPts(12, 12.5, 9.2)]], words: /喜欢|红心|收藏|like|favorite|love/i, risk: "toggle", expect: ["local"], role: "like" },
  { id: "star", cn: "收藏 / 评分", say: "星", draw: [["pg", starPts(12, 12.6, 9.8, 4.1)]], solid: [["fpg", starPts(12, 12.6, 9.8, 4.1)]], words: /收藏|星标|评分|star|favorite/i, risk: "toggle", expect: ["local"], role: "like" },
  { id: "bookmark", cn: "收藏 / 书签", say: "书签", draw: [["pg", [6, 3.5, 18, 3.5, 18, 20.5, 12, 15.8, 6, 20.5]]], solid: [["fpg", [6, 3.5, 18, 3.5, 18, 20.5, 12, 15.8, 6, 20.5]]], words: /收藏|书签|稍后|bookmark|save/i, risk: "toggle", expect: ["local"] },
  { id: "bell", cn: "通知", say: "铃铛", draw: [["pg", [4.5, 17, 6.5, 14.5, ...arcPts(12, 10.5, 5.5, 180, 360, 12), 17.5, 14.5, 19.5, 17]], ["arc", 12, 17.6, 2.4, 0, 180]], solid: [["fpg", [4.5, 17, 6.5, 14.5, ...arcPts(12, 10.5, 5.5, 180, 360, 12), 17.5, 14.5, 19.5, 17]], ["disk", 12, 19, 2.1]], words: /通知|提醒|消息提醒|notification|alert/i, risk: "safe", expect: ["popup", "overlay", "page"] },
  { id: "home", cn: "首页", say: "小房子", draw: [["pl", [3, 11.5, 12, 4, 21, 11.5]], ["pl", [5.5, 9.5, 5.5, 20, 18.5, 20, 18.5, 9.5]], ["pl", [10, 20, 10, 14.5, 14, 14.5, 14, 20]]], solid: [["fpg", [12, 3.5, 21.5, 11.8, 19, 11.8, 19, 20.5, 5, 20.5, 5, 11.8, 2.5, 11.8]], ["-frr", 10, 14.2, 4, 6.5, 0.6]], words: /首页|主页|home/i, risk: "nav", expect: ["page"], role: "home" },
  { id: "user", cn: "我的 / 联系人", say: "人像", draw: [["ring", 12, 8, 4], ["pl", arcPts(12, 21.5, 7.6, 200, 340, 14)]], solid: [["disk", 12, 8, 4.4], ["fpg", [4.2, 21, ...arcPts(12, 21, 7.8, 180, 360, 14)]]], words: /我的|个人|账号|头像|联系人|通讯录|用户|profile|account|contacts|user/i, risk: "safe", expect: ["page", "popup", "overlay"], role: "mine" },
  { id: "mail", cn: "邮件 / 私信", say: "信封", draw: [["rr", 3, 5.5, 18, 13, 1.5], ["pl", [3.6, 6.6, 12, 13, 20.4, 6.6]]], solid: [["frr", 3, 5.5, 18, 13, 1.5], ["-pl", [3.6, 6.6, 12, 13, 20.4, 6.6]]], words: /邮件|邮箱|私信|mail|inbox|email/i, risk: "safe", expect: ["page", "popup", "overlay"] },
  { id: "chat", cn: "聊天 / 评论", say: "对话气泡", draw: [["rr", 3, 4, 18, 12.5, 3], ["pl", [7, 16.5, 7, 20.5, 11.5, 16.5]]], solid: [["frr", 3, 4, 18, 12.5, 3], ["fpg", [7, 16, 7, 20.5, 12, 16]]], words: /聊天|消息|会话|评论|留言|chat|message|comment/i, risk: "safe", expect: ["page", "popup", "overlay"] },
  { id: "phone", cn: "语音通话 / 打电话", say: "话筒", draw: [["pg", [4.5, 5, 8.5, 3.8, 10.8, 8.2, 8.6, 10.2, 13.8, 15.4, 15.8, 13.2, 20.2, 15.5, 19, 19.8, 16, 20.5, 10.5, 18, 6, 13.5, 3.8, 8.5]]], solid: [["fpg", [4.5, 5, 8.5, 3.8, 10.8, 8.2, 8.6, 10.2, 13.8, 15.4, 15.8, 13.2, 20.2, 15.5, 19, 19.8, 16, 20.5, 10.5, 18, 6, 13.5, 3.8, 8.5]]], words: /通话|电话|呼叫|拨打|call|phone/i, risk: "outward", expect: ["overlay", "page"] },
  { id: "video", cn: "视频通话 / 录像", say: "摄像机", draw: [["rr", 3, 7, 12, 10, 2], ["pg", [15, 10.5, 21, 7, 21, 17, 15, 13.5]]], solid: [["frr", 3, 7, 12, 10, 2], ["fpg", [15, 10.5, 21, 7, 21, 17, 15, 13.5]]], words: /视频通话|视频聊天|录像|video call|camera/i, risk: "outward", expect: ["overlay", "page"] },
  { id: "camera", cn: "拍照", say: "相机", draw: [["pg", [3, 8, 7.5, 8, 9.5, 5, 14.5, 5, 16.5, 8, 21, 8, 21, 19, 3, 19]], ["ring", 12, 13, 3.5]], solid: [["fpg", [3, 8, 7.5, 8, 9.5, 5, 14.5, 5, 16.5, 8, 21, 8, 21, 19, 3, 19]], ["-disk", 12, 13, 4.2], ["disk", 12, 13, 2.4]], words: /拍照|相机|照相|camera|photo/i, risk: "capture", expect: ["overlay", "page"] },
  { id: "mic", cn: "语音输入 / 录音", say: "麦克风", draw: [["rr", 9, 3, 6, 11, 3], ["pl", arcPts(12, 10.5, 6.5, 0, 180, 12)], ["line", 12, 17, 12, 21]], solid: [["frr", 9, 3, 6, 11, 3], ["pl", arcPts(12, 10.5, 6.5, 0, 180, 12)], ["line", 12, 17, 12, 21]], words: /语音|录音|麦克风|话筒|mic|voice|record/i, risk: "capture", expect: ["overlay", "popup"] },
  { id: "volume", cn: "音量", say: "喇叭", draw: [["pg", [4, 9, 8, 9, 13, 5, 13, 19, 8, 15, 4, 15]], ["pl", arcPts(13, 12, 4, -50, 50, 8)], ["pl", arcPts(13, 12, 7.5, -50, 50, 10)]], solid: [["fpg", [4, 9, 8, 9, 13, 5, 13, 19, 8, 15, 4, 15]], ["pl", arcPts(13, 12, 4, -50, 50, 8)], ["pl", arcPts(13, 12, 7.5, -50, 50, 10)]], words: /音量|声音|静音|喇叭|volume|sound|mute/i, risk: "toggle", expect: ["popup", "local"] },
  { id: "play", cn: "播放", say: "向右的三角", draw: [["pg", [8, 5, 19, 12, 8, 19]]], solid: [["fpg", [8, 5, 19, 12, 8, 19]]], alts: [[["ring", 12, 12, 9.5], ["fpg", [10, 8, 16.5, 12, 10, 16]]]], words: /播放|继续|play|resume/i, risk: "toggle", expect: ["sound", "local", "away"], role: "play" },
  { id: "pause", cn: "暂停", say: "两道竖线", draw: [["rr", 7, 5, 3.5, 14, 0.8], ["rr", 13.5, 5, 3.5, 14, 0.8]], solid: [["frr", 7, 5, 3.5, 14, 0.8], ["frr", 13.5, 5, 3.5, 14, 0.8]], alts: [[["ring", 12, 12, 9.5], ["frr", 9, 8, 2.2, 8, 0.4], ["frr", 12.8, 8, 2.2, 8, 0.4]]], words: /暂停|pause/i, risk: "toggle", expect: ["quiet", "local"], role: "pause" },
  { id: "next", cn: "下一个", say: "三角加一道竖线（朝右）", draw: [["pg", [5, 6, 15, 12, 5, 18]], ["line", 17.5, 6, 17.5, 18]], solid: [["fpg", [5, 6, 15, 12, 5, 18]], ["frr", 16.4, 6, 2.6, 12, 0.5]], words: /下一首|下一曲|下一个|next/i, risk: "toggle", expect: ["sound", "away", "local"], role: "next" },
  { id: "prev", cn: "上一个", say: "三角加一道竖线（朝左）", draw: [["pg", [19, 6, 9, 12, 19, 18]], ["line", 6.5, 6, 6.5, 18]], solid: [["fpg", [19, 6, 9, 12, 19, 18]], ["frr", 5, 6, 2.6, 12, 0.5]], words: /上一首|上一曲|上一个|previous|prev/i, risk: "toggle", expect: ["sound", "away", "local"], role: "prev" },
  { id: "download", cn: "下载", say: "向下的箭头落到一道线上", draw: [["line", 12, 4, 12, 15], ["pl", [7, 10, 12, 15, 17, 10]], ["line", 5, 20, 19, 20]], words: /下载|保存到|download/i, risk: "safe", expect: ["popup", "overlay", "local", "away"], role: "download" },
  { id: "upload", cn: "上传 / 导出", say: "向上的箭头", draw: [["line", 12, 16, 12, 5], ["pl", [7, 10, 12, 5, 17, 10]], ["line", 5, 20, 19, 20]], words: /上传|导出|upload|export/i, risk: "outward", expect: ["overlay", "popup"] },
  { id: "share", cn: "分享 / 转发", say: "三个点连成的分叉", draw: [["ring", 18, 5.5, 2.6], ["ring", 6, 12, 2.6], ["ring", 18, 18.5, 2.6], ["line", 8.3, 10.7, 15.7, 6.8], ["line", 8.3, 13.3, 15.7, 17.2]], solid: [["disk", 18, 5.5, 3], ["disk", 6, 12, 3], ["disk", 18, 18.5, 3], ["line", 8.3, 10.7, 15.7, 6.8], ["line", 8.3, 13.3, 15.7, 17.2]], alts: [[["pl", [9, 9, 6, 9, 6, 20, 18, 20, 18, 9, 15, 9]], ["line", 12, 15, 12, 3.5], ["pl", [8.5, 7, 12, 3.5, 15.5, 7]]]], words: /分享|转发|share|forward/i, risk: "outward", expect: ["popup", "overlay"] },
  { id: "refresh", cn: "刷新", say: "转圈的箭头", draw: [["pl", arcPts(12, 12, 7.6, -40, 260, 24)], ["fpg", [16.4, 2.6, 20.6, 7.6, 14.2, 8.2]]], words: /刷新|重新加载|重试|refresh|reload|retry/i, risk: "safe", expect: ["page", "local", "away"] },
  { id: "folder", cn: "文件夹 / 文件", say: "文件夹", draw: [["pg", [3, 5.5, 9.5, 5.5, 11.5, 8, 21, 8, 21, 19.5, 3, 19.5]]], solid: [["fpg", [3, 5.5, 9.5, 5.5, 11.5, 8, 21, 8, 21, 19.5, 3, 19.5]]], words: /文件夹|^文件$|聊天文件|folder|files?$/i, risk: "safe", expect: ["overlay", "popup", "page"], role: "attach" },
  { id: "attach", cn: "附件", say: "回形针", draw: [["pl", [15.5, 7.5, 15.5, 16]], ["pl", arcPts(12.25, 16, 3.25, 0, 180, 10)], ["pl", [9, 16, 9, 6.5]], ["pl", arcPts(11.25, 6.5, 2.25, 180, 360, 8)], ["pl", [13.5, 6.5, 13.5, 15]]], words: /附件|添加文件|attach/i, risk: "safe", expect: ["overlay", "popup"], role: "attach" },
  { id: "emoji", cn: "表情", say: "笑脸", draw: [["ring", 12, 12, 9], ["disk", 9, 10, 1.3], ["disk", 15, 10, 1.3], ["pl", arcPts(12, 13, 4.6, 25, 155, 10)]], solid: [["disk", 12, 12, 9.5], ["-disk", 9, 10, 1.4], ["-disk", 15, 10, 1.4], ["-pl", arcPts(12, 13, 4.6, 25, 155, 10)]], words: /表情|emoji|sticker/i, risk: "safe", expect: ["popup", "overlay"], role: "emoji" },
  { id: "scissors", cn: "截图 / 剪切", say: "剪刀", draw: [["ring", 7, 17, 2.8], ["ring", 17, 17, 2.8], ["line", 8.8, 14.8, 17, 4], ["line", 15.2, 14.8, 7, 4]], words: /截图|截屏|剪切|screenshot|cut/i, risk: "capture", expect: ["overlay"] },
  { id: "lock", cn: "锁定 / 隐私", say: "锁", draw: [["rr", 5, 10.5, 14, 10.5, 2], ["pl", [7.5, 10.5, 7.5, 8, ...arcPts(12, 8, 4.5, 180, 360, 10), 16.5, 10.5]]], solid: [["frr", 5, 10.5, 14, 10.5, 2], ["pl", [7.5, 10.5, 7.5, 8, ...arcPts(12, 8, 4.5, 180, 360, 10), 16.5, 10.5]]], words: /锁定|锁|隐私|密码|lock|privacy/i, risk: "lock", expect: ["overlay", "page"] },
  { id: "eye", cn: "显示 / 隐藏", say: "眼睛", draw: [["pg", [...arcPts(12, 19.5, 11.6, 220, 320, 10), ...arcPts(12, 4.5, 11.6, 40, 140, 10)]], ["ring", 12, 12, 3]], words: /显示|隐藏|查看|预览|show|hide|view|preview/i, risk: "toggle", expect: ["local"] },
  { id: "info", cn: "说明 / 详情", say: "圈里一个 i", draw: [["ring", 12, 12, 9], ["line", 12, 10.5, 12, 17], ["disk", 12, 7.3, 1.2]], solid: [["disk", 12, 12, 9.5], ["-frr", 11, 10.3, 2, 7, 0.5], ["-disk", 12, 7.3, 1.3]], words: /说明|详情|信息|关于|info|details|about/i, risk: "safe", expect: ["popup", "overlay", "page"] },
  { id: "help", cn: "帮助", say: "圈里一个问号", draw: [["ring", 12, 12, 9], ["pl", [9.3, 9.4, 9.8, 7.6, 12, 6.8, 14.3, 7.6, 14.8, 9.5, 13.6, 11.2, 12, 12.3, 12, 14]], ["disk", 12, 17, 1.2]], words: /帮助|客服|help|support|faq/i, risk: "safe", expect: ["popup", "overlay", "page"] },
  { id: "warn", cn: "警告（不是按钮）", say: "三角里一个感叹号", draw: [["pg", [12, 3.5, 21.5, 20, 2.5, 20]], ["line", 12, 9.5, 12, 14.5], ["disk", 12, 17.2, 1.1]], solid: [["fpg", [12, 3.5, 21.5, 20, 2.5, 20]], ["-frr", 11, 9, 2, 6, 0.5], ["-disk", 12, 17.2, 1.2]], words: /警告|注意|warning|caution/i, risk: "none", expect: [] },
  { id: "check", cn: "确定 / 完成", say: "对勾", draw: [["pl", [4.5, 12.5, 9.5, 17.5, 19.5, 6.5]]], alts: [[["ring", 12, 12, 9.5], ["pl", [7.5, 12.3, 10.8, 15.5, 16.5, 9]]]], words: /确定|确认|完成|好的|ok|done|confirm/i, risk: "close", expect: ["closed", "page", "local"], role: "ok" },
  { id: "expand", cn: "展开 / 下拉", say: "向下的尖角", draw: [["pl", [6, 9, 12, 15, 18, 9]]], alts: [[["fpg", [7, 9.5, 17, 9.5, 12, 15]]]], words: /展开|下拉|更多选项|expand|dropdown/i, risk: "safe", expect: ["popup", "local", "away"] },
  { id: "collapse", cn: "收起", say: "向上的尖角", draw: [["pl", [6, 15, 12, 9, 18, 15]]], words: /收起|折叠|collapse/i, risk: "safe", expect: ["local", "away"] },
  { id: "fullscreen", cn: "全屏", say: "四个角", draw: [["pl", [4, 9, 4, 4, 9, 4]], ["pl", [15, 4, 20, 4, 20, 9]], ["pl", [20, 15, 20, 20, 15, 20]], ["pl", [9, 20, 4, 20, 4, 15]]], words: /全屏|放大|fullscreen|expand/i, risk: "window", expect: ["page"] },
  { id: "filter", cn: "筛选", say: "漏斗", draw: [["pg", [3, 5, 21, 5, 14, 13, 14, 20, 10, 18, 10, 13]]], solid: [["fpg", [3, 5, 21, 5, 14, 13, 14, 20, 10, 18, 10, 13]]], words: /筛选|过滤|filter/i, risk: "safe", expect: ["popup", "local", "away"] },
  { id: "sliders", cn: "调节 / 设置", say: "两道横线上各一个圆钮", draw: [["line", 4, 7, 20, 7], ["line", 4, 17, 20, 17], ["disk", 9, 7, 2.4], ["disk", 15, 17, 2.4]], words: /调节|调整|设置|筛选|adjust|tune|settings/i, risk: "safe", expect: ["popup", "overlay", "page"] },
  { id: "grid", cn: "应用 / 切换视图", say: "四个小方块", draw: [["rr", 4, 4, 7, 7, 1], ["rr", 13, 4, 7, 7, 1], ["rr", 4, 13, 7, 7, 1], ["rr", 13, 13, 7, 7, 1]], solid: [["frr", 4, 4, 7, 7, 1], ["frr", 13, 4, 7, 7, 1], ["frr", 4, 13, 7, 7, 1], ["frr", 13, 13, 7, 7, 1]], words: /应用|小程序|视图|宫格|apps|grid|view/i, risk: "safe", expect: ["popup", "page", "local"] },
  { id: "list", cn: "列表视图", say: "三行前面带点", draw: [["line", 9, 6, 20, 6], ["line", 9, 12, 20, 12], ["line", 9, 18, 20, 18], ["disk", 5, 6, 1.3], ["disk", 5, 12, 1.3], ["disk", 5, 18, 1.3]], words: /列表|list/i, risk: "safe", expect: ["local", "away"] },
  { id: "location", cn: "定位 / 地址", say: "图钉", draw: [["pg", [12, 21, ...arcPts(12, 9.5, 6.5, 145, 395, 18)]], ["ring", 12, 9.5, 2.5]], solid: [["fpg", [12, 21, ...arcPts(12, 9.5, 6.5, 145, 395, 18)]], ["-disk", 12, 9.5, 2.6]], words: /定位|位置|地址|地图|location|map/i, risk: "safe", expect: ["popup", "overlay", "page"] },
  { id: "calendar", cn: "日历 / 日期", say: "日历", draw: [["rr", 3.5, 5, 17, 15.5, 2], ["line", 3.5, 9.5, 20.5, 9.5], ["line", 8, 3, 8, 7], ["line", 16, 3, 16, 7]], words: /日历|日期|日程|calendar|date|schedule/i, risk: "safe", expect: ["popup", "page", "overlay"] },
  { id: "clock", cn: "历史 / 最近", say: "钟", draw: [["ring", 12, 12, 9], ["pl", [12, 7, 12, 12, 15.5, 14]]], words: /历史|最近|时间|记录|history|recent|time/i, risk: "safe", expect: ["page", "popup"], role: "recent" },
  { id: "image", cn: "图片", say: "山和太阳的框", draw: [["rr", 3, 4.5, 18, 15, 2], ["pl", [3.5, 17, 9, 11.5, 13, 15.5, 15.5, 13, 20.5, 18]], ["disk", 16, 9, 1.6]], words: /图片|相册|照片|image|photo|picture/i, risk: "safe", expect: ["overlay", "popup", "page"] },
  { id: "file", cn: "文档", say: "折了角的纸", draw: [["pg", [6, 3, 14, 3, 19, 8, 19, 21, 6, 21]], ["pl", [14, 3, 14, 8, 19, 8]]], words: /文档|文件|file|document/i, risk: "safe", expect: ["overlay", "popup", "page"] },
  { id: "cart", cn: "购物车", say: "小推车", draw: [["pl", [2.5, 4, 5.5, 4, 8, 15.5, 18.5, 15.5, 20.5, 7.5, 6.5, 7.5]], ["disk", 9, 19.5, 1.5], ["disk", 17, 19.5, 1.5]], words: /购物车|购买|结算|cart|buy|checkout/i, risk: "money", expect: ["page", "overlay"] },
  { id: "power", cn: "关机 / 退出", say: "电源", draw: [["pl", arcPts(12, 12.5, 8, -55, 235, 22)], ["line", 12, 2.5, 12, 11]], words: /关机|电源|退出|power|shutdown|quit/i, risk: "destructive", expect: ["overlay", "gone"] },
  { id: "logout", cn: "退出登录", say: "箭头从门里出来", draw: [["pl", [10, 4, 4, 4, 4, 20, 10, 20]], ["line", 9, 12, 20, 12], ["pl", [16, 8, 20, 12, 16, 16]]], words: /退出登录|注销|登出|logout|sign out/i, risk: "destructive", expect: ["overlay", "page"] },
];
const ICON = Object.fromEntries(ICONS.map((x) => [x.id, x]));
// 风险：哪些能「点一下看看」学它的意思（只点只是打开、能退回的；往外发、录音录像、删除、花钱、锁定、切换状态的一律不试）
const TRY_OK = new Set(["safe"]);
const RISKY = new Set(["outward", "destructive", "money", "capture", "lock"]);
const RISKCN = { safe: "点了只是打开，能退回", nav: "换一页", close: "关掉", window: "窗口大小", toggle: "切换状态", outward: "会往外发（要老师点头）", capture: "会录音 / 录像 / 截图", lock: "会锁定", destructive: "会删掉 / 退出（要老师点头）", money: "会花钱（要老师点头）", none: "不是按钮" };
const EXPECTCN = { page: "换了一页", overlay: "弹出一个框", popup: "冒出一个菜单 / 面板", local: "它自己变了样", closed: "框关掉了", focus: "光标进了输入框", sound: "出了声", quiet: "声音停了", gone: "窗口没了", away: "别处变了", any: "有反应" };

// ---------- 能不能点、是什么状态（引擎用的检查写在 test 里：f 是一个东西的特征）----------
//   f：{ kind, text, hover:{changed,how}, cursor, caret, tone, container:{shape,fill,border}, style:{underline,link,weight}, badge, selected, sat, ... }
const CUES = [
  { id: "hover", cn: "鼠标移上去，它变亮 / 变暗 / 出现底色或边框", means: "能点", how: "鼠标移上去比一比", p: 0.9, test: (f) => !!(f.hover && f.hover.changed) },
  { id: "hand", cn: "鼠标移上去变成小手", means: "能点（多半是链接）", how: "鼠标移上去看形状", p: 0.92, test: (f) => f.cursor === "hand" },
  { id: "ibeam", cn: "鼠标移上去变成「I」", means: "能打字", how: "鼠标移上去看形状", p: 0.88, test: (f) => f.cursor === "ibeam" },
  { id: "caret", cn: "点进去，有一根细竖线一闪一闪", means: "能打字（光标在这里）", how: "点进去看几眼", p: 0.95, test: (f) => !!f.caret },
  { id: "tooltip", cn: "鼠标停一会儿，旁边冒出一小条字", means: "这条字就是它的名字", how: "鼠标移上去等一秒", p: 0.9, test: (f) => !!(f.hover && f.hover.tip) },
  { id: "filled", cn: "彩色实心的圆角块里写着几个字", means: "主要按钮（这一步该点的）", how: "看", p: 0.85, test: (f) => !!(f.container && f.container.fill && f.container.sat && f.text && f.text.length <= 8) },
  { id: "outlined", cn: "有边框的圆角块里写着几个字", means: "按钮", how: "看", p: 0.75, test: (f) => !!(f.container && f.container.border && f.container.shape !== "rect" && f.text && f.text.length <= 8) },
  { id: "link", cn: "蓝色的字、带下划线的字", means: "链接：能点，会跳到别处", how: "看", p: 0.8, test: (f) => !!(f.style && (f.style.underline || f.style.link)) },
  { id: "disabled", cn: "同一排里别的字都是黑的，它是灰的", means: "现在点不了（或者没有内容）", how: "看", p: 0.7, test: (f) => f.tone === "gray" && f.toneNote },
  { id: "placeholder", cn: "框里一行浅灰色的字", means: "输入框：灰字是提示，不是里面的内容", how: "看", p: 0.85, test: (f) => f.kind === "input" && f.tone === "gray" },
  { id: "chevron", cn: "一行的最右边有个 ›", means: "点这一行会进到下一层", how: "看", p: 0.8, test: (f) => f.icon === "forward" && f.rowEnd },
  { id: "dropdown", cn: "字后面跟着一个 ▾", means: "点开是下拉选择", how: "看", p: 0.8, test: (f) => f.icon === "expand" && f.afterText },
  { id: "badge", cn: "红点、红圈里的数字", means: "有新消息（数字是未读数）", how: "看", p: 0.9, test: (f) => !!f.badge },
  { id: "selected", cn: "一排里只有一个颜色不同、加粗或者下面有横线", means: "现在选中的是它", how: "看", p: 0.75, test: (f) => !!f.selected },
  { id: "toggle", cn: "胶囊形状里一个圆点", means: "开关：圆点在右边、底色是彩色多半是开", how: "看", p: 0.75, test: (f) => !!(f.container && f.container.shape === "pill" && f.knob) },
  { id: "checkbox", cn: "小方框（里面有勾 = 选中）", means: "勾选框", how: "看", p: 0.8, test: (f) => f.kind === "check" },
  { id: "radio", cn: "小圆圈（中间实心 = 选中）", means: "单选：一组里只能选一个", how: "看", p: 0.8, test: (f) => f.kind === "radio" },
  { id: "scrollbar", cn: "一块的边上有一根细长条", means: "这一块能滚", how: "看", p: 0.85, test: (f) => !!f.scrollbar },
  { id: "empty", cn: "一大片平的空白挨着「发送 / 提交」", means: "写字的地方（没有框也能打字）", how: "看 + 点进去看光标", p: 0.8, test: (f) => !!f.compose },
];

// ---------- 广告 ----------
const ADS = [
  { id: "ad-label", cn: "图片或卡片的角上写着「广告」「推广」「赞助」「AD」", means: "这是广告：别点它（点了会跳到广告页）。不算的：一句话里带着「广告」两个字、设置菜单里一项就叫「广告」（一列左对齐的菜单项）", p: 0.92, re: /^(广告|推广|赞助|商业推广|品牌广告|广告投放|AD|Ad|ad|Sponsored|SPONSORED|Promoted|广告\s*[|·]?\s*关闭)$/ },
  { id: "ad-skip", cn: "「跳过 5」「5 秒后关闭」「关闭广告」", means: "开屏或弹窗广告：点「跳过」/「关闭」，或者等它自己消失。光写「跳过」没有倒数的，要在那一块的上角才算；挨着「下一步 / 完成」的是安装向导的跳过，不是广告", p: 0.95, re: /^(跳过|跳过广告|skip|skip ad)\s*\d{0,2}\s*s?$|^\d{1,2}\s*s?\s*(跳过|后关闭|秒后关闭)$|^关闭广告$|^\d{1,2}\s*秒后(关闭|跳过)$/i },
  { id: "ad-cta", cn: "图片上一个醒目的「立即下载」「了解详情」「立即领取」「去看看」", means: "广告的点击按钮：不要点", p: 0.7, re: /^(立即下载|立即安装|了解详情|了解更多|立即领取|马上领取|免费领取|去看看|立即购买|立即抢购|马上抢|点击下载|立即体验)$/ },
  { id: "ad-close", cn: "广告图片角上一个很小的 ×（常常是浅灰色）", means: "广告自己的关闭按钮：要关广告就点这个小 ×，别点图片", p: 0.85 },
  { id: "ad-mark", cn: "图片角上一个小三角或圈里的 i", means: "广告标识（点它是「为什么看到这个广告」）", p: 0.6 },
];

// ---------- 东西通常在哪 ----------
const LAYOUT = [
  { id: "win-ctrl", cn: "窗口右上角三个：— 最小化、□ 最大化、× 关闭", means: "× 关掉的是整个窗口（软件可能还在后台）", p: 0.95 },
  { id: "close-tr", cn: "弹框、面板的右上角那个 ×", means: "关掉这个框（和按 Esc 差不多）", p: 0.9 },
  { id: "back-tl", cn: "左上角向左的尖角 ‹ 或箭头 ←", means: "返回上一层", p: 0.85 },
  { id: "search-top", cn: "顶部的放大镜、写着「搜索」的框", means: "这个软件的搜索", p: 0.9 },
  { id: "settings-hide", cn: "设置常藏在 ≡（更多）、⋯、齿轮、或者头像点开的菜单里", means: "找不到「设置」：先点 ≡ / ⋯ / 头像看看", p: 0.8, hides: { settings: ["menu", "more", "user", "sliders"], help: ["menu", "more"], logout: ["menu", "more", "user"] } },
  { id: "primary-right", cn: "弹框下面一排按钮：彩色实心的是「确定 / 下一步」，白底的是「取消」", means: "不想做就点取消或右上角的 ×", p: 0.8 },
  { id: "tabs-row", cn: "一排挨着的几个字或图标，只有一个颜色不同", means: "标签页：点一个换到那一页", p: 0.75 },
  { id: "sidebar-icons", cn: "最左边一竖排图标", means: "这个软件的几大块（聊天、联系人、文件……）；鼠标移上去会说名字", p: 0.8 },
  { id: "player-bar", cn: "底部一条：⏮ ▶ ⏭、进度条、音量", means: "播放控制", p: 0.9 },
  { id: "list-chevron", cn: "列表每一行右边有 ›", means: "点这一行进到详情", p: 0.8 },
];

// ---------- 文字 → 意思（悬停提示、读控件的名字、大模型要找的东西）----------
//   一段字对得上哪个图标的意思（「设置」→ settings；「发送(S)」→ send）。对不上返回 null
function meaningOfWords(s) {
  const t = String(s || "").replace(/[（(][^）)]{0,6}[)）]$/, "").trim();
  if (!t || t.length > 12) return null;
  // 对得上好几个的，取对上的字最长的那个（「聊天文件」是文件夹，不是聊天）
  let best = null, bl = 0;
  for (const ic of ICONS) { if (!ic.words) continue; const m = t.match(ic.words); if (m && m[0].length > bl) { bl = m[0].length; best = ic.id; } }
  return best;
}
// 要找的东西里提到了哪些意思（「打开微信的设置」→ [settings]；「点右上角的叉」→ [close]）
const WHOLE = new Map();
const wholeOf = (ic) => { let r = WHOLE.get(ic.id); if (!r) { r = new RegExp("^(?:" + ic.words.source + ")$", ic.words.flags.replace("g", "")); WHOLE.set(ic.id, r); } return r; };
function meaningsIn(q) {
  const s = String(q || ""); if (!s) return [];
  const out = [];
  // 要找的整个就是这个意思才算（「聊天」「设置按钮」「右上角的设置」）；只是含着这个字的另一样东西不算
  //   （「消息通知」不是聊天图标，「发送文件」不是文件夹，「播放全部」不是播放键）。说了画的是什么（「对话气泡」）照样算
  const core = s.split("的").pop().replace(/\s+/g, "").replace(/(按钮|图标|键|框|栏|那个|这个|一下)+$/g, "") || s;
  for (const ic of ICONS) if ((ic.words && wholeOf(ic).test(core)) || (ic.say && s.includes(ic.say))) out.push(ic.id);
  if (/叉|×|✕/.test(s) && !out.includes("close")) out.push("close");
  if (/齿轮/.test(s) && !out.includes("settings")) out.push("settings");
  if (/放大镜/.test(s) && !out.includes("search")) out.push("search");
  if (/三条(横)?线|≡|汉堡/.test(s) && !out.includes("menu")) out.push("menu");
  if (/三个点|⋯|⋮/.test(s) && !out.includes("more")) out.push("more");
  return out;
}
// 找不到 X 的时候，X 常藏在哪几种图标后面
function hidesBehind(id) { const L = LAYOUT.find((x) => x.hides); return (L && L.hides[id]) || []; }

// ---------- 原型 → SVG 路径（经验地图、手册里画出来给人看）----------
//   线条用 stroke 画；实心的、挖空的用 fill + evenodd 近似（挖空画成底色）
function toSvg(ops, o = {}) {
  const sw = o.sw || 2, fg = o.fg || "currentColor", bg = o.bg || "transparent", parts = [];
  const pts = (a) => { const s = []; for (let i = 0; i < a.length; i += 2) s.push(`${a[i]},${a[i + 1]}`); return s.join(" "); };
  for (const op of ops) {
    const cut = op[0][0] === "-", k = cut ? op[0].slice(1) : op[0], col = cut ? bg : fg;
    if (k === "line") parts.push(`<line x1="${op[1]}" y1="${op[2]}" x2="${op[3]}" y2="${op[4]}" stroke="${col}" stroke-width="${sw}" stroke-linecap="round"/>`);
    else if (k === "pl") parts.push(`<polyline points="${pts(op[1])}" fill="none" stroke="${col}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/>`);
    else if (k === "pg") parts.push(`<polygon points="${pts(op[1])}" fill="none" stroke="${col}" stroke-width="${sw}" stroke-linejoin="round"/>`);
    else if (k === "fpg") parts.push(`<polygon points="${pts(op[1])}" fill="${col}"/>`);
    else if (k === "ring") parts.push(`<circle cx="${op[1]}" cy="${op[2]}" r="${op[3]}" fill="none" stroke="${col}" stroke-width="${sw}"/>`);
    else if (k === "disk") parts.push(`<circle cx="${op[1]}" cy="${op[2]}" r="${op[3]}" fill="${col}"/>`);
    else if (k === "arc") { const p = arcPts(op[1], op[2], op[3], op[4], op[5], 16); parts.push(`<polyline points="${pts(p)}" fill="none" stroke="${col}" stroke-width="${sw}" stroke-linecap="round"/>`); }
    else if (k === "rr") parts.push(`<rect x="${op[1]}" y="${op[2]}" width="${op[3]}" height="${op[4]}" rx="${op[5] || 0}" fill="none" stroke="${col}" stroke-width="${sw}"/>`);
    else if (k === "frr") parts.push(`<rect x="${op[1]}" y="${op[2]}" width="${op[3]}" height="${op[4]}" rx="${op[5] || 0}" fill="${col}"/>`);
  }
  return parts.join("");
}

// ---------- 手册：原样给人看的一份（经验地图里、说明文档里）----------
function handbook() {
  const L = ["# 电脑的潜在语言", "", "人会用电脑，是因为懂这些没写出来的规矩。捞小智先照着这份认，用的时候一条条验证（经验地图里能看到每条对了几次、错了几次）；软件画得不一样的，鼠标移上去看提示、点一下看结果，学会了按软件记住。", ""];
  L.push("## 图标：样子 → 意思", "", "| 样子 | 意思 | 点了会怎样 | 能不能点一下试试 |", "|---|---|---|---|");
  for (const ic of ICONS) L.push(`| ${ic.say} | ${ic.cn}${ic.where === "titleRight" ? "（只在窗口右上角）" : ""} | ${(ic.expect || []).map((e) => EXPECTCN[e]).join(" / ") || "—"} | ${TRY_OK.has(ic.risk) ? "可以（只是打开，能退回）" : RISKCN[ic.risk] || ic.risk} |`);
  L.push("", "## 能不能点、现在是什么状态", "");
  for (const c of CUES) L.push(`- **${c.cn}** → ${c.means}（怎么确认：${c.how}）`);
  L.push("", "## 广告", "");
  for (const a of ADS) L.push(`- **${a.cn}** → ${a.means}`);
  L.push("", "## 东西通常在哪", "");
  for (const l of LAYOUT) L.push(`- **${l.cn}** → ${l.means}`);
  return L.join("\n");
}
// 所有规矩的编号 → 一句话（经验本里记验证次数用的编号）
function rules() {
  const out = {};
  for (const ic of ICONS) out["icon:" + ic.id] = { cn: `${ic.say} = ${ic.cn}`, kind: "icon" };
  for (const c of CUES) out["cue:" + c.id] = { cn: `${c.cn} → ${c.means}`, kind: "cue" };
  for (const a of ADS) out["ad:" + a.id] = { cn: `${a.cn} → ${a.means}`, kind: "ad" };
  for (const l of LAYOUT) out["layout:" + l.id] = { cn: `${l.cn} → ${l.means}`, kind: "layout" };
  return out;
}

module.exports = { ICONS, ICON, CUES, ADS, LAYOUT, TRY_OK, RISKY, RISKCN, EXPECTCN, meaningOfWords, meaningsIn, hidesBehind, toSvg, handbook, rules, arcPts };
