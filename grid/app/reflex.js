// 捞小智 · 实时模式的「反射」：上课最常用的那几句话，听到就按键，不经过大模型（几十毫秒）
//   · 翻页：下一页 / 上一页 / 第 5 页 / 开始放映 / 从这页放 / 结束放映 / 黑屏 / 白屏
//   · 媒体：暂停 / 播放 / 继续 / 下一首 / 上一首 / 音量大一点 / 小一点 / 静音
//   · 窗口：回桌面 / 切换窗口 / 全屏 / 关掉这个窗口（这个要倒数确认，见 hand.js 的 RISKY）
//   · 页面：往下翻 / 往上翻 / 撤销 / 保存 / 全选 / 复制 / 粘贴 / 确定 / 取消
//   · 方向键：「左 下 左 上」这种一串方向（玩 2048、翻图片），每听到一个就按一个
//   边听边做（流式听写一直在出字）：
//   · 一句话里的命令一个一个认：认出一个、后面还有别的字（「下一页 下一页」「下一页然后暂停」）就马上做；
//     在句尾的等它稳住一小会儿（STABLE 毫秒字没再变）或者这句话说完再做——免得「下一页的标题改一下」刚听到「下一页」就翻了
//   · 命令后面跟的不是命令（「下一页的标题……」「暂停一下音乐然后打开微信」里的「打开微信」）：这句剩下的交给大模型（rest）
//   · 方向键：这句话里已经有两个方向了（或者上一句就是方向）就进「方向模式」，之后每个方向一出来就按
"use strict";

const STABLE = 350;
const FILL = "(?:请|麻烦|帮我|给我|帮忙|你|捞小智|小智|那个|嗯|呃|啊|哦|好|好的|快|再)*";
const TAIL = "(?:一下|一点|吧|啊|呀|了|哈|呢|嘛|好吗|谢谢)*";
const CN = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
// 中文数字（一百以内，页码够用）→ 数字
function cnNum(s) {
  s = String(s || "");
  if (/^\d+$/.test(s)) return +s;
  if (s === "十") return 10;
  const m = /^([一二两三四五六七八九])?十([一二三四五六七八九])?$/.exec(s);
  if (m) return (m[1] ? CN[m[1]] : 1) * 10 + (m[2] ? CN[m[2]] : 0);
  if (/^[零〇一二两三四五六七八九]+$/.test(s)) return +s.split("").map((c) => CN[c]).join("");
  return NaN;
}
const NUM = "(\\d{1,3}|[零〇一二两三四五六七八九十]{1,4})";
const R = (src) => new RegExp("^" + FILL + "(?:" + src + ")" + TAIL);
// 每条：正则（从这句当前位置开始匹配）、做什么、屏幕上怎么说
// final：要等这句话说完才做（后面跟的是开放的内容：点什么、打开什么、打什么字）；act 返回 null = 不归反射管，整句交给大模型
const cut = (x) => String(x || "").split(/然后|接着|再|并且|，|,|。/)[0].replace(/(一下|吧|啊|呀|了)+$/, "").trim();
const RULES = [
  // 上课的技能（小精灵上显示）
  { re: R("随机点名|点个名|点一个名|点名|抽(?:一)?个(?:同学|人)|抽人|随机抽(?:一)?个"), act: () => ({ kind: "skill", name: "rollcall" }), say: () => "随机点名" },
  { re: R(`(?:计时|倒计时|定时)${NUM}(分钟|分|秒钟|秒)|${NUM}(分钟|分|秒钟|秒)(?:的)?(?:倒计时|计时)`), act: (m) => { const n = cnNum(m[1] || m[3]), u = m[2] || m[4]; const sec = /秒/.test(u) ? n : n * 60; return sec > 0 && sec <= 3 * 3600 ? { kind: "skill", name: "timer", sec } : null; }, say: (a) => (a.sec >= 60 && a.sec % 60 === 0 ? `计时 ${a.sec / 60} 分钟` : `计时 ${a.sec} 秒`) },
  { re: R("停止计时|取消计时|不计时了|计时结束|关掉计时"), act: () => ({ kind: "skill", name: "timerStop" }), say: () => "停止计时" },
  // 老师自己教的口令：「记住，以后说『上课』就打开第三课的 PPT 并开始放映」「忘掉口令上课」
  { final: true, re: R("记住(?:了)?[，,\\s]*(?:以后)?(?:我|老师)?(?:一)?说[「“\"']?([^「“\"'」”，,]{1,12}?)[」”\"']?(?:的时候)?[，,\\s]*(?:你)?(?:就是|就|是)(?:要|去|帮我)?(.+)"),
    act: (m) => { const p = String(m[1] || "").trim(), d = String(m[2] || "").replace(/[。.！!]+$/, "").trim(); return p && d.length >= 2 ? { kind: "skill", name: "learn", phrase: p, todo: d } : null; }, say: (a) => `记住口令「${a.phrase}」` },
  { final: true, re: R("(?:忘掉|删掉|删除|不要)(?:这个)?口令[「“\"']?([^「“\"'」”]{1,12}?)[」”\"']?$"), act: (m) => ({ kind: "skill", name: "forget", phrase: String(m[1] || "").trim() }), say: (a) => `删掉口令「${a.phrase}」` },
  // 看我做一遍：老师示范，捞小智记下来
  { re: R("(?:你)?看我(?:怎么)?(?:做|操作|弄)一?遍|我(?:来)?教你(?!们)(?:怎么做|一下)?|跟我学(?:一下)?|看着我(?:做|操作)|学一下我怎么(?:做|弄)|我做一遍给你看"), act: () => ({ kind: "skill", name: "teach" }), say: () => "看你做一遍" },
  // 老师接手完了，交回给捞小智：接着上一件停在半路的事做（单说「继续」还是继续播放）
  { re: R("(?:好了|行了|可以了|弄好了)?[，,\\s]*(?:你接着做|你继续做|你继续|接着做|继续做|交给你了|你来吧|你接着来)"), act: () => ({ kind: "skill", name: "resume" }), say: () => "接着做" },
  // 学会的做法不对：忘掉（下次重新看屏幕做）
  { re: R("忘掉(?:刚才|上次|这个)?(?:学的|学会的|记住的)?做法|(?:刚才|上次)那样做不对|别照(?:上次|以前)的做"), act: () => ({ kind: "skill", name: "unlearn" }), say: () => "忘掉上次的做法" },
  // 关音乐（做事做到一半也能说，不打断手上的事）：发「停止」媒体键
  { re: R("(?:先)?(?:把)?(?:音乐|歌|歌曲|视频|声音)(?:先)?(?:关了|关掉|停了|停掉|别放了|不要放了)|(?:关掉|关闭|停止|停掉)(?:音乐|歌曲|歌|播放|视频)|别放了"), act: () => ({ kind: "media", action: "stop" }), say: () => "停止播放" },
  // 窗口：最大化 / 最小化 / 放左边右边（系统快捷键）；放大缩小、放中间（量好了挪）
  // 最小化 / 最大化 / 还原：「最小化」「把微信最小化」「网易云的窗口最大化」「窗口还原」（说了哪个软件就找它的窗口，没说就是最前面那个）
  { final: true, re: R("(?:把)?([^，,。把]{0,12}?)(?:的)?(?:窗口)?(最小化|缩到任务栏(?:里)?|缩下去|收起来|藏起来|最大化|放到最大|开到最大|撑满屏幕|还原|恢复(?:原来的?)?大小|变回原来(?:的)?大小)(?:窗口)?$"),
    act: (m) => ({ kind: "win", op: /最小|任务栏|缩下|收起|藏起/.test(m[2]) ? "min" : /最大|撑满/.test(m[2]) ? "max" : "restore", app: winApp(m[1]) }),
    say: (a) => `${a.app ? a.app + "的" : ""}窗口${{ min: "最小化", max: "最大化", restore: "还原" }[a.op]}` },
  { re: R("(?:把)?(?:这个)?窗口(?:放|挪|移|靠)到?(左边|右边|左半边|右半边)"), act: (m) => ({ kind: "keys", combo: /左/.test(m[1]) ? "win+left" : "win+right" }), say: (a) => (a.combo === "win+left" ? "窗口放左边" : "窗口放右边") },
  { re: R("(?:把)?(?:这个)?窗口(?:再)?(放大|大一点|变大|缩小|小一点|变小)(?:一点|一些)?"), act: (m) => ({ kind: "win", op: /大/.test(m[1]) ? "bigger" : "smaller" }), say: (a) => (a.op === "bigger" ? "窗口放大" : "窗口缩小") },
  { re: R("(?:把)?(?:这个)?窗口(?:放|挪|移)?到?(?:中间|正中间)|窗口居中"), act: () => ({ kind: "win", op: "center" }), say: () => "窗口放中间" },
  // 讲解板：叫出来、收起、放大缩小、挪地方、字大字小、把刚才的话写上去
  { re: R("(?:打开|显示|放上|拿出|调出|来一?个|弄一?个)(?:一个)?(?:讲解板|讲解版|讲解班|讲板|白板)"), act: () => ({ kind: "board", op: "show" }), say: () => "打开讲解板" },
  { re: R("(?:关掉|关闭|收起|拿掉|去掉|隐藏)(?:这个)?(?:讲解板|讲解版|讲解班|讲板|白板)|(?:讲解板|讲解版|讲解班|讲板|白板)(?:关掉|收起来|收起|不要了)"), act: () => ({ kind: "board", op: "hide" }), say: () => "收起讲解板" },
  { re: R("(?:把)?(?:讲解板|讲解版|讲解班|讲板|白板)(?:再)?(放大|大一点|变大|缩小|小一点|变小)(?:一点|一些)?"), act: (m) => ({ kind: "board", op: /大/.test(m[1]) ? "bigger" : "smaller" }), say: (a) => (a.op === "bigger" ? "讲解板放大" : "讲解板缩小") },
  { re: R("(?:把)?(?:讲解板|讲解版|讲解班|讲板|白板)(?:放|挪|移)?到?(左边|右边|上面|下面|中间|上边|下边|顶上|底下)"), act: (m) => ({ kind: "board", op: "pos", pos: /左/.test(m[1]) ? "left" : /右/.test(m[1]) ? "right" : /上|顶/.test(m[1]) ? "top" : /下|底/.test(m[1]) ? "bottom" : "center" }), say: () => "挪讲解板" },
  { re: R("(?:(?:讲解板|讲解版|讲解班|讲板|白板)(?:上的)?)?(?:字|字体)(?:再)?(大一点|放大|大点|变大|小一点|缩小|小点|变小)(?:一点|一些)?"), act: (m) => ({ kind: "board", op: "font", d: /大/.test(m[1]) ? 1 : -1 }), say: (a) => (a.d > 0 ? "字放大" : "字缩小") },
  { re: R("(?:把)?(?:你)?(?:刚才|刚刚)(?:说的|那句|那段|的话|讲的)?(?:话)?(?:放大|放到(?:讲解板|讲解版|讲解班|讲板|白板)上?|写到(?:讲解板|讲解版|讲解班|讲板|白板)上?|写出来|显示出来)"), act: () => ({ kind: "board", op: "last" }), say: () => "写到讲解板上" },
  { re: R("(?:灵动条|灵动岛|对话框|小条)(?:再)?(放大|大一点|变大|缩小|小一点|变小)(?:一点|一些)?"), act: (m) => ({ kind: "board", op: "zoom", d: /大/.test(m[1]) ? 1 : -1 }), say: (a) => (a.d > 0 ? "灵动条放大" : "灵动条缩小") },
  // 打断：捞小智正在做的那件事不要了（没在做就当没说）
  { re: R("算了|不用了|别做了|不要做了|取消任务|停下来别做了|不对不对|搞错了"), act: () => ({ kind: "skill", name: "abort" }), say: () => "不做了" },
  // 屏幕记忆（说完再做）：刚弹出来的那个、关掉弹窗、第几个
  { final: true, re: R("(?:关掉|关闭|关了|叉掉|去掉|取消)(?:一下)?(?:这个|那个|刚才的|刚才那个|刚弹出来的|弹出来的)?(?:弹窗|对话框|提示框|提示|广告|弹出来的(?:东西|窗口|框)?)"), act: () => ({ kind: "screen", what: "close" }), say: () => "关掉弹窗" },
  { final: true, re: R("(?:点|点一下|点击|单击)(?:一下)?(?:刚才|刚刚)?(?:弹出来|跳出来|冒出来|出来)的(?:那个|东西|窗口|按钮|框)?|点(?:一下)?它"), act: () => ({ kind: "screen", what: "pop" }), say: () => "点刚弹出来的" },
  { final: true, re: R(`(?:点|点一下|点击|选|选择|打开)(?:一下)?(?:第${NUM}个|最后一个)`), act: (m) => { const n = m[1] ? cnNum(m[1]) : -1; return n === -1 || (n > 0 && n <= 50) ? { kind: "screen", what: "nth", n } : null; }, say: (a) => (a.n === -1 ? "点最后一个" : `点第 ${a.n} 个`) },
  // 直接用手（说完再做）：点什么、打开什么、打什么字——不经过大模型，捞小智的眼睛（本机认字 + 控件）找到就点
  { final: true, re: R("(?:点击|点一下|单击|双击|点)(?:一下)?(?:那个|这个|上面的|下面的|右边的|左边的)?([^\\s，。,]{1,24})"),
    act: (m) => { const w = cut(m[1]); return w.length >= 1 && !/^(名|个名|头|赞)$/.test(w) && !/^(第.{1,4}个|最后一个|刚才|它$)/.test(w) ? { kind: "tool", name: "pc_find", args: { what: w, ...(/^双击/.test(m[0].replace(new RegExp("^" + FILL), "")) ? { double: true } : {}) } } : null; }, say: (a) => `点「${a.args.what}」` },
  { final: true, re: R("(?:打开|启动|运行)([^\\s，。,]{1,16})"),
    act: (m) => { const w = cut(m[1]); return w && w.length <= 10 && !/上次|刚才|那个|这个|昨天|最近|的|给|发|找|搜|里|并|放|播|听|看|写|做|改|查/.test(w) ? { kind: "tool", name: "pc_open", args: { target: w } } : null; }, say: (a) => `打开「${a.args.target}」` },
  { final: true, re: R("(?:输入|打字|打上|写上)[：:]?([^。]{1,60})"), act: (m) => { const w = String(m[1] || "").trim(); return w ? { kind: "tool", name: "pc_type", args: { text: w } } : null; }, say: (a) => `打字「${a.args.text.slice(0, 12)}」` },
  { re: R(`(?:翻|跳|切|转|去|到)?(?:到)?第${NUM}(?:页|张)|(?:翻|跳|切|转)(?:到)?${NUM}(?:页|张)`), act: (m) => { const n = cnNum(m.slice(1).find((x) => x)); return n > 0 && n < 1000 ? { kind: "goto", n } : null; }, say: (a) => `翻到第 ${a.n} 页` },
  { re: R("(?:翻|翻到|到|去|切到|换到)?(?:下一页|下页|下一张|后一页)|往后翻一页|往后一页|翻页|翻一页|next"), act: () => ({ kind: "keys", combo: "pagedown" }), say: () => "下一页" },
  { re: R("(?:翻|翻到|到|回到|回|去|切到|返回)?(?:上一页|上页|上一张|前一页)|往前翻一页|往回翻一页|往前一页"), act: () => ({ kind: "keys", combo: "pageup" }), say: () => "上一页" },
  { re: R("从(?:这|当前|本)(?:一)?(?:页|张)(?:开始)?(?:放|放映|播放)"), act: () => ({ kind: "keys", combo: "shift+f5" }), say: () => "从这页开始放映" },
  { re: R("开始放映|放映(?:幻灯片|PPT|ppt)?|从头(?:开始)?放(?:映)?|全屏放映|播放幻灯片"), act: () => ({ kind: "keys", combo: "f5" }), say: () => "开始放映" },
  { re: R("结束放映|退出放映|停止放映|不放了|退出全屏"), act: () => ({ kind: "keys", combo: "esc" }), say: () => "结束放映" },
  { re: R("黑屏"), act: () => ({ kind: "keys", combo: "b" }), say: () => "黑屏（再说一次「黑屏」恢复）" },
  { re: R("白屏"), act: () => ({ kind: "keys", combo: "w" }), say: () => "白屏（再说一次「白屏」恢复）" },
  { re: R("下一首|下一曲|切歌|换一首"), act: () => ({ kind: "media", action: "next" }), say: () => "下一首" },
  { re: R("上一首|上一曲"), act: () => ({ kind: "media", action: "prev" }), say: () => "上一首" },
  { re: R("(?:把)?(?:音量|声音)(?:调|开)?(?:大|高)(?:一点|点|些)?|大声(?:一)?点|大点声"), act: () => ({ kind: "media", action: "volume_up", n: 3 }), say: () => "音量大一点" },
  { re: R("(?:把)?(?:音量|声音)(?:调|开)?(?:小|低)(?:一点|点|些)?|小声(?:一)?点|小点声"), act: () => ({ kind: "media", action: "volume_down", n: 3 }), say: () => "音量小一点" },
  { re: R("静音|关掉声音|把声音关了"), act: () => ({ kind: "media", action: "mute" }), say: () => "静音" },
  { re: R("暂停|停一下|先停|停下来|继续播放|继续放|接着放|继续|播放"), act: () => ({ kind: "media", action: "play_pause" }), say: () => "播放 / 暂停" },
  { re: R("回到桌面|回桌面|显示桌面|返回桌面"), act: () => ({ kind: "keys", combo: "win+d" }), say: () => "回到桌面" },
  { re: R("切换窗口|换个窗口|切到上一个窗口|切窗口"), act: () => ({ kind: "keys", combo: "alt+tab" }), say: () => "切换窗口" },
  { re: R("全屏"), act: () => ({ kind: "keys", combo: "f11" }), say: () => "全屏" },
  { re: R("关掉(?:这个)?窗口|关闭(?:这个)?窗口|把这个(?:窗口)?关(?:掉|了)"), act: () => ({ kind: "keys", combo: "alt+f4", risky: true }), say: () => "关掉这个窗口" },
  { re: R("往下(?:翻|滚|滑|拉)|向下(?:翻|滚|滑|拉)(?:动)?|下滑|下拉"), act: () => ({ kind: "wheel", d: -600 }), say: () => "往下翻" },
  { re: R("往上(?:翻|滚|滑|拉)|向上(?:翻|滚|滑|拉)(?:动)?|上滑|上拉"), act: () => ({ kind: "wheel", d: 600 }), say: () => "往上翻" },
  { re: R("撤销|撤回刚才的|恢复刚才的"), act: () => ({ kind: "keys", combo: "ctrl+z" }), say: () => "撤销" },
  { re: R("保存"), act: () => ({ kind: "keys", combo: "ctrl+s" }), say: () => "保存" },
  { re: R("全选"), act: () => ({ kind: "keys", combo: "ctrl+a" }), say: () => "全选" },
  { re: R("复制"), act: () => ({ kind: "keys", combo: "ctrl+c" }), say: () => "复制" },
  { re: R("粘贴"), act: () => ({ kind: "keys", combo: "ctrl+v" }), say: () => "粘贴" },
  { re: R("确定|回车|确认"), act: () => ({ kind: "keys", combo: "enter" }), say: () => "确定" },
  { re: R("取消"), act: () => ({ kind: "keys", combo: "esc" }), say: () => "取消" },
  // 把某个软件放到前面：「切到微信」「回到 PPT」「把网易云放到前台」「显示浏览器的窗口」（没开着就打开它）
  { final: true, re: R("(?:切到|切换到|换到|回到|跳到|转到|调出|叫出)([^，,。]{1,12}?)(?:的)?(?:窗口|那里|那边|上面|里面|里)?$|(?:把)?([^，,。把]{1,12}?)(?:的)?(?:窗口)?(?:放到|拿到|调到|拉到|切到|弄到|放在|摆到)(?:最)?(?:前台|前面|上面|最上面|最前面|最前)(?:来)?$|显示([^，,。]{1,12}?)的窗口$"),
    act: (m) => { const a = winApp(m[1] || m[2] || m[3]); return a && !/^(?:下一|上一|第|桌面|窗口$)/.test(a) ? { kind: "win", op: "front", app: a } : null; }, say: (a) => `切到${a.app}` },
];
// 「把微信最小化」里的软件名：这个 / 当前 / 它 = 最前面那个窗口（空）
function winApp(x) { const t = String(x || "").replace(/^(?:这个|那个|当前的?|现在的?|它|这|那)/, "").replace(/(?:软件|程序|应用|app)$/i, "").trim(); return /^(?:窗口)?$/.test(t) ? "" : t; }
// 方向：一个字一个键
const DIR = { 上: "up", 下: "down", 左: "left", 右: "right" };
const DIR_RE = /^(?:向|往)?([上下左右])(?:边|面)?/;
// 连接词、停顿（流式听写不出标点，可能有空格）
const SEP = /^(?:[\s,，。.、;；!！?？]+|然后|接着|再来|再|和|跟|还有)+/;

const clean = (t) => String(t || "").replace(/[\s,，。.、;；!！?？“”"'：:]+/g, " ").trim();

// 一个流（一次实时模式）：feed(这句话听写到现在的全部文字, 这句说完了没有, 现在的时间) → { acts: [要做的事], rest: 这句里要交给大模型的话（说完了才给）}
function stream(o = {}) {
  const stable = o.stable == null ? STABLE : o.stable;
  let text = "", pos = 0, llm = false, arrow = !!o.arrow, arrowT = null, last = 0, pend = null, said = [];
  const ARROW_KEEP = o.arrowKeep || 8000;   // 方向模式：8 秒没再说方向就退出（免得之后说「左边那个按钮」被当成方向键）
  function reset() { text = ""; pos = 0; llm = false; pend = null; said = []; }
  // 从 pos 往后认：能认的都认出来（atEnd = 这句话说完了，句尾的也算数）
  function scan(now, atEnd) {
    const out = [];
    const s = text.replace(/\s+/g, "");
    while (!llm && pos < s.length) {
      const sep = SEP.exec(s.slice(pos)); if (sep) { pos += sep[0].length; continue; }
      const rest = s.slice(pos);
      // 方向键
      const d = DIR_RE.exec(rest);
      const dirRun = /^(?:(?:向|往)?[上下左右](?:边|面)?(?:[\s,，、]|然后|再|和)*)+$/.test(rest);
      if (d && (arrow || (dirRun && rest.replace(/[^上下左右]/g, "").length >= 2) || (atEnd && dirRun))) {
        // 「上一页」「下一首」「下滑」这种不是方向
        if (!/^(?:向|往)?[上下](?:一|滑|拉|翻|滚)/.test(rest) && !/^(?:往|向)?[上下](?:页|张|首|曲)/.test(rest)) {
          arrow = true; arrowT = now; pos += d[0].length; out.push({ kind: "keys", combo: DIR[d[1]], say: { up: "↑", down: "↓", left: "←", right: "→" }[DIR[d[1]]], arrow: true }); continue;
        }
      }
      let hit = null;
      for (const r of RULES) { const m = r.re.exec(rest); if (m && m[0].length && (!hit || m[0].length > hit.m[0].length)) hit = { r, m }; }
      if (!hit) {
        // 句首就不是命令（「帮我打开微信」）：等句子长一点再决定（刚出两个字可能还没说到命令）
        if (atEnd || rest.length >= 6 || pos > 0) { llm = true; break; }
        break;
      }
      if (hit.r.final && !atEnd) break;   // 开放内容（点什么、打开什么）：等这句说完
      const end = hit.r.final ? s.length : pos + hit.m[0].length, after = s.slice(end);
      if (!after.length && !atEnd) {
        // 在句尾：等字稳住
        const key = pos + ":" + hit.m[0];
        if (!pend || pend.key !== key) { pend = { key, at: now }; break; }
        if (now - pend.at < stable) break;
      } else if (after.length && !SEP.test(after) && !RULES.some((r) => r.re.test(after)) && !DIR_RE.test(after)) {
        // 后面跟的不是命令、不是连接词：可能是「下一页的标题改一下」——等多听几个字：长了还是这样就整句交给大模型
        if (!atEnd && after.length < 2) break;
        llm = true; break;
      }
      const a = hit.r.act(hit.m);
      if (!a) { llm = true; break; }   // 不归反射管：整句交给大模型
      pos = end; pend = null;
      a.say = hit.r.say(a); out.push(a);
    }
    return out;
  }
  return {
    // 这句话到现在的全部文字（流式听写的 partial / final）
    feed(t, final = false, now = Date.now()) {
      t = clean(t);
      if (arrow && arrowT != null && now - arrowT > ARROW_KEEP && !text) arrow = false;
      // 听写改了前面的字（流式听写偶尔会改）：已经做了的不重做，只从没做的地方接着认
      if (!t.replace(/\s+/g, "").startsWith(text.replace(/\s+/g, "").slice(0, pos))) { /* 前面被改写：按新的接着认 */ pos = Math.min(pos, t.replace(/\s+/g, "").length); }
      text = t; last = now;
      const acts = scan(now, final);
      said.push(...acts);
      let rest = "";
      if (final) {
        const s = text.replace(/\s+/g, "");
        rest = llm ? (said.length ? s.slice(pos) : s) : "";
        if (rest && !said.length) rest = text;   // 整句都给大模型：用原文（带空格）
        const done = { acts, rest, all: said.slice() };
        // 一句话里全是方向：下一句也接着按方向模式听
        arrow = said.length > 0 && said.every((x) => x.arrow);
        reset();
        return done;
      }
      return { acts, rest: "" };
    },
    // 没有新字进来也要定时叫一下：句尾的命令稳住了就做
    tick(now = Date.now()) { if (!text || llm) return []; const acts = scan(now, false); said.push(...acts); return acts; },
    get arrow() { return arrow; },
    set arrow(v) { arrow = !!v; },
    reset,
  };
}

// 一句完整的话（不是流式）：认出全部命令 + 剩下要交给大模型的
function parse(t) { const s = stream({ stable: 0 }); return s.feed(t, true, 0); }

module.exports = { stream, parse, cnNum, RULES, STABLE, FILL, TAIL };
