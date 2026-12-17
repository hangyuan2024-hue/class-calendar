// 电脑端（show.js）和服务器朗读（server/readaloud.js）共用
"use strict";
// ---------- 数字怎么念：交给声音之前先换成汉字（不让语音模型自己猜，有时会念成「1 百二十 3」） ----------
//   学号、电话、编号这种长数字（5 位以上，或者 0 开头）一位一位念：「二零二五零一…」；年份也一位一位念：「二零二六年」；
//   日期「2026-11-27」→「二零二六年十一月二十七日」；时间「8:30」→「八点三十分」；百分数、小数；别的 4 位以内按数值念：「35」→「三十五」
const DIG = "零一二三四五六七八九";
const digitsZh = (x) => [...String(x)].map((c) => DIG[+c]).join("");
function natZh(n) {
  n = Math.floor(+n);
  if (!(n >= 0) || n > 9999) return digitsZh(n);
  if (n === 0) return "零";
  const u = ["", "十", "百", "千"], str = String(n);
  let out = "", zero = false;
  for (let i = 0; i < str.length; i++) { const d = +str[i], pos = str.length - 1 - i; if (!d) { zero = true; continue; } if (zero && out) out += "零"; zero = false; out += DIG[d] + u[pos]; }
  return out.replace(/^一十/, "十");
}
const numZh = (x) => (x.length >= 5 || (x.length > 1 && x[0] === "0") ? digitsZh(x) : natZh(+x));
function speakNums(t) {
  return String(t)
    .replace(/(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?/g, (_, y, m, d) => `${digitsZh(y)}年${natZh(m)}月${natZh(d)}日`)
    .replace(/(\d{1,2})月(\d{1,2})[日号]/g, (_, m, d) => `${natZh(m)}月${natZh(d)}日`)
    .replace(/(\d{4})\s*年/g, (_, y) => digitsZh(y) + "年")
    // 编号类的数字不管几位都一位一位念：「教室 301」「301 教室」「学号 2025…」「验证码 0815」
    .replace(/(学号|工号|编号|电话|手机|号码|验证码|密码|代码|房间号|房号|房间|教室|座位号|座位|车次|课程号|班级号)(\s*[:：]?\s*[A-Za-z]?)(\d+)/g, (_, a, b, d) => a + b + digitsZh(d))
    .replace(/(\d{3,4})(?=\s*(?:教室|室|房|号楼|号房|班))/g, (d) => digitsZh(d))
    .replace(/(\d{1,2}):(\d{2})/g, (_, h, m) => natZh(h) + "点" + (+m ? natZh(m) + "分" : ""))
    .replace(/(\d+)(?:\.(\d+))?\s*%/g, (_, a, b) => "百分之" + numZh(a) + (b ? "点" + digitsZh(b) : ""))
    .replace(/(\d+)\.(\d+)/g, (_, a, b) => numZh(a) + "点" + digitsZh(b))
    .replace(/\d+/g, numZh)
    .replace(/(^|[^一-龥])二(?=[个位次天本张条门节只件块种周年月人])/g, "$1两");
}
module.exports = { speakNums, numZh, natZh, digitsZh };
