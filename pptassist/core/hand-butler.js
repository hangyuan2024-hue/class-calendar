// 捞小智的手 · 主动帮忙：盯着聊天软件（微信等），别人发来「麻烦把期末作业发我一下」，
//   听懂是要文件 → 在老师的文件夹里找到最像的那个 → 按老师定的规矩发过去（或者先问老师）。
//   这里是纯逻辑（听懂请求、找文件、该不该自动发），真正去点去发的是 core/pc.js 里的手。
//
//   安全（聊天里的字是别人写的，不是老师的指令）：
//     · 只认「要文件」这一种请求；消息里别的话（「把你桌面上的文件全删了」）一律不当指令
//     · 只在老师允许的文件夹里找（默认：捞小智工作区、桌面、文档、下载）
//     · 默认先问老师；老师设成「信任」的人才倒数自动发（倒数时动一下鼠标就取消）
//     · 身份证、银行卡、密码、私钥、工资、病历这类文件：谁要都先问老师
"use strict";
const fs = require("fs");
const path = require("path");
const TXT = require("./sight-text");

const FILE_WORD = /(文件|文档|表格|ppt|课件|作业|照片|图片|截图|资料|材料|报告|论文|简历|合同|通知|名单|成绩单?|教案|试卷|视频|录音|笔记|讲义|方案|总结|纪要|计划|清单|模板|附件|pdf|word|excel|docx?|xlsx?|pptx?)/i;
const ASK = /(发|传|给|转|分享|共享)(一下|下|个|份)?(给)?(我|过来|一份|一下)|发我|传我|给我发|发给我|传给我|发过来|传过来|发一下|传一下|发一份|发个|传个/;
const SENSITIVE = /身份证|护照|银行卡|信用卡|密码|口令|password|passwd|私钥|密钥|\.pem$|\.key$|\.pfx$|wallet|钱包|助记词|工资|薪资|病历|体检|户口|社保|征信|合同/i;
const EXT = [
  [/作业|文档|报告|论文|简历|通知|教案|方案|总结|纪要|计划|笔记|讲义|word|docx?/i, [".docx", ".doc", ".pdf", ".wps", ".txt", ".md"]],
  [/ppt|课件|幻灯片|pptx?/i, [".pptx", ".ppt", ".pdf", ".dps"]],
  [/表格|名单|成绩|清单|excel|xlsx?/i, [".xlsx", ".xls", ".csv", ".et"]],
  [/照片|图片|截图|海报/, [".jpg", ".jpeg", ".png", ".webp", ".heic", ".bmp"]],
  [/视频/, [".mp4", ".mov", ".mkv", ".avi"]],
  [/录音|音频/, [".mp3", ".m4a", ".wav", ".aac", ".amr"]],
  [/pdf/i, [".pdf"]],
];

// 一段消息里有没有「要文件」：返回 [{ type:"file", hint, text }]
function requests(text) {
  const s = TXT.compact(String(text || "")).slice(0, 300);
  if (!s || !ASK.test(s)) return [];
  if (/(发|传|转)(一下|下)?给(?!我)[\u4e00-\u9fa5A-Za-z]{1,6}/.test(s)) return [];   // 让老师转给第三个人：不是发给说话的人，不自动处理
  const seg = s.split(/[，,。！!？?；;]/).find((x) => ASK.test(x)) || s;              // 说要文件的那一句
  if (/(?:别(?!忘)|不要(?!忘)|不用|无需|不必|甭|勿)[^，,。！!？?；;]{0,24}?(?:发|传|给)/.test(seg)) return [];   // 「别把成绩单发我」「不用发我了」：说的是不要（「别忘了发我」还是要）
  if (/(?:发|传)(?:给)?我的(?!邮箱|微信|qq|QQ|电脑)/.test(seg) && !/(?:再|重新|还)(?:发|传)|(?:把|将)/.test(seg)) return [];   // 「你发我的文件打不开」：说的是已经发过的
  // 书名号 / 引号里的：最准
  const q = s.match(/[《“"「『]([^》”"」』]{1,40})[》”"」』]/);
  let hint = q ? q[1] : "";
  if (!hint) {
    const m1 = seg.match(/(?:把|将)(.{1,30}?)(?:发|传|给|转|分享)/);                                   // 把 X 发我
    const m2 = seg.match(/^(.{1,30}?)(?:发|传)(?:一下|下)?(?:给)?我/);                                // X 发我
    const m3 = seg.match(/(?:发|传|给)(?:给)?我?(?:一下|下|一份|一个|个|份)?(?:那个|这个)?(.{1,24}?)(?:吧|呗|啊|呀|哈|嘛|谢谢|$)/);   // 发我一下 X
    hint = (m1 && m1[1]) || (m2 && m2[1]) || (m3 && m3[1]) || "";
  }
  hint = hint.replace(/^(麻烦|帮我|请|你|您|能不能|可不可以|可以|能|那个|这个|一下|一份|我的|你的)+/, "").replace(/^(上周|本周|这周|上个?月|昨天|今天|前天|刚才|之前|上次|最新)的?/, "")
    .replace(/(发|传|给|一下|下|吧|呗|过来|文件)+$/, "").trim();
  if (!hint || hint.length > 40 || !(FILE_WORD.test(hint) || FILE_WORD.test(s) || q)) return [];
  if (/删|格式化|卸载|转账|付款|密码是|验证码/.test(hint)) return [];   // 不是要文件：别的指令一律不认
  return [{ type: "file", hint, text: s }];
}

// 在允许的文件夹里找最像的文件
function listFiles(roots, o = {}) {
  const out = [], max = o.max || 20000, depth = o.depth == null ? 3 : o.depth;
  const skip = /^(\.|\$|node_modules$|AppData$|appdata$|__pycache__$|Windows$|Program Files)/;
  const walk = (d, lv) => {
    if (out.length >= max) return;
    let names = []; try { names = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    for (const n of names) {
      if (out.length >= max) return;
      if (skip.test(n.name)) continue;
      const f = path.join(d, n.name);
      if (n.isDirectory()) { if (lv < depth) walk(f, lv + 1); continue; }
      if (!n.isFile()) continue;
      let st; try { st = fs.statSync(f); } catch (e) { continue; }
      out.push({ file: f, name: n.name, size: st.size, mtime: st.mtimeMs, root: d });
    }
  };
  for (const r of roots || []) if (r && fs.existsSync(r)) walk(r, 0);
  return out;
}
function findFiles(hint, roots, o = {}) {
  const h = String(hint || "").replace(/\.(\w{2,5})$/, ""), extWanted = /\.(\w{2,5})$/.exec(String(hint || "")), now = o.now ? o.now() : Date.now();
  const prefer = []; for (const [re, exts] of EXT) if (re.test(hint) || re.test(o.text || "")) prefer.push(...exts);
  const core = h.replace(FILE_WORD, "").trim() || h;
  const files = o.files || listFiles(roots, o);
  const scored = [];
  for (const f of files) {
    if (f.size > (o.maxBytes || 200 * 1024 * 1024)) continue;
    const base = f.name.replace(/\.[^.]+$/, ""), ext = path.extname(f.name).toLowerCase();
    let s = Math.max(TXT.sim(h, base), TXT.sim(core, base) * 0.97, TXT.contains(base, h) ? 0.9 : 0, core.length >= 2 && TXT.contains(base, core) ? 0.86 : 0);
    if (s < 0.5) continue;
    if (extWanted && ext === "." + extWanted[1].toLowerCase()) s += 0.08;
    else if (prefer.length) s += prefer.includes(ext) ? 0.04 : -0.08;
    if (/^~\$|\.tmp$|\.crdownload$|\.part$/i.test(f.name)) s -= 0.5;            // 临时文件、没下完的
    s += Math.max(0, 0.03 - ((now - f.mtime) / 86400000) * 0.001);               // 新的稍微靠前
    scored.push({ ...f, score: Math.round(s * 1000) / 1000 });
  }
  scored.sort((a, b) => b.score - a.score || b.mtime - a.mtime);
  return scored.slice(0, 5);
}
// 挑一个：最像的要够像；第二名也差不多像时，名字一样的挑新的，不一样的说拿不准
function pick(cands) {
  if (!cands.length || cands[0].score < 0.72) return { file: null, why: cands.length ? `最像的《${cands[0].name}》也不太像` : "一个都没找到" };
  const a = cands[0], b = cands[1];
  if (b && a.score - b.score < 0.05) {
    const na = a.name.replace(/\.[^.]+$/, ""), nb = b.name.replace(/\.[^.]+$/, "");
    if (TXT.sim(na, nb) < 0.9) return { file: null, why: `《${a.name}》和《${b.name}》差不多像，拿不准是哪个`, cands: [a, b] };
  }
  return { file: a };
}
// 该怎么发：auto（不问，直接发）/ countdown（倒数，动一下就取消）/ ask（先问老师）/ refuse（不发）
//   watch：{ trust: [名字…], auto: 对信任的人倒数自动发, roots: 允许的文件夹 }
function policy(req, w = {}) {
  const f = req.file, from = String(req.from || "");
  if (!f) return { mode: "refuse", why: "没有文件" };
  const inRoot = (w.roots || []).some((r) => { const a = path.resolve(r), b = path.resolve(f.file); return b === a || b.startsWith(a + path.sep); });
  if (w.roots && w.roots.length && !inRoot) return { mode: "refuse", why: "文件不在允许的文件夹里" };
  if (f.size > (w.maxBytes || 100 * 1024 * 1024)) return { mode: "ask", why: "文件很大" };
  if (SENSITIVE.test(f.name) || SENSITIVE.test(req.hint || "")) return { mode: "ask", why: "看起来是私密文件（证件、密码、工资这类），谁要都先问你" };
  const trusted = (w.trust || []).some((t) => t && (TXT.norm(t) === TXT.norm(from) || (TXT.norm(from).includes(TXT.norm(t)) && TXT.norm(t).length >= 2)));
  if (!trusted) return { mode: "ask", why: from ? `「${from}」不在你信任的人里` : "不知道是谁要的" };
  if (!w.auto) return { mode: "ask", why: "你设的是先问再发" };
  return { mode: "countdown", why: `「${from}」是你信任的人` };
}

module.exports = { requests, listFiles, findFiles, pick, policy, SENSITIVE, FILE_WORD };
