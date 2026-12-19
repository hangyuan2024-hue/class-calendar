// 导入一个训练好的轻量版声音（.lvoice，就是一个不压缩的 tar）：检查 → 放进模型仓库 → 发布
//   用在：显卡机器没法再开、但模型已经训好验过的时候。包里要有 NEED 这几样和 info.json（{ name, label, … }）
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const NEED = { model: "model.onnx", vocoder: "vocoder.onnx", tokens: "tokens.txt", lexicon: "lexicon.txt", phonefst: "phone.fst", datefst: "date.fst", numberfst: "number.fst", info: "info.json" };

function list(file) {
  const fd = fs.openSync(file, "r"), size = fs.fstatSync(fd).size, out = {}, h = Buffer.alloc(512); let p = 0;
  try {
    while (p + 512 <= size) {
      if (fs.readSync(fd, h, 0, 512, p) < 512 || !h[0]) break;
      const name = h.toString("utf8", 0, 100).replace(/\0.*$/s, ""), n = parseInt(h.toString("ascii", 124, 136).replace(/\0.*$/s, "").trim(), 8);
      let sum = 0; for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : h[i];
      if (!(n >= 0) || sum !== parseInt(h.toString("ascii", 148, 156), 8)) throw new Error("这个文件坏了或者不是声音包，重新下载再传");
      if (p + 512 + n > size) throw new Error("文件没传完整，再传一次");
      if (Object.values(NEED).includes(name) || Object.values(MORE).includes(name)) out[name] = { at: p + 512, size: n };   // 别的名字一概不理，不按包里的路径写文件
      p += 512 + Math.ceil(n / 512) * 512;
    }
  } finally { fs.closeSync(fd); }
  return out;
}
const MORE = { vocoderfast: "vocoder-fast.onnx" };   // 可以没有：人多、电脑慢时换用的快声码器
const read = (file, e) => { const fd = fs.openSync(file, "r"); try { const b = Buffer.alloc(e.size); fs.readSync(fd, b, 0, e.size, e.at); return b; } finally { fs.closeSync(fd); } };

// → { name, label, version }；put(key, 源文件, 起点, 长度) 负责存
async function importPack({ file, cycle, put }) {
  const L = list(file);
  for (const f of Object.values(NEED)) if (!L[f] || !L[f].size) throw new Error(`声音包里少了 ${f}`);
  let info; try { info = JSON.parse(read(file, L["info.json"]).toString("utf8")); } catch (e) { throw new Error("声音包里的 info.json 读不了"); }
  const name = String(info.name || ""); if (!/^(laolao-voice|speaker-[a-z0-9-]{1,40})-lite$/.test(name)) throw new Error("声音包里的名字不对：" + name.slice(0, 60));
  const label = String(info.label || "").replace(/[<>&"'\s]/g, "").slice(0, 20);
  const dir = `models/${name}/${Date.now()}-${crypto.randomBytes(3).toString("hex")}`, files = [];
  for (const [k, f] of [...Object.entries(NEED), ...Object.entries(MORE).filter((x) => L[x[1]] && L[x[1]].size)]) {
    const e = L[f], h = crypto.createHash("sha256"); await new Promise((ok, bad) => fs.createReadStream(file, { start: e.at, end: e.at + e.size - 1 }).on("data", (c) => h.update(c)).on("end", ok).on("error", bad));
    const key = `${dir}/${f}`; await put(key, file, e.at, e.size); files.push({ name: k, key, size: e.size, sha256: h.digest("hex") });
  }
  const metrics = { ...(label ? { label } : {}), ...(+info.cer ? { cer: +info.cer } : {}), ...(+info.epoch ? { epoch: +info.epoch } : {}) };
  return { name, label, version: cycle.importModel(name, files, metrics, "从声音包导入") };
}
module.exports = { importPack, list, NEED };
