// GCA v1.0 · 审计日志（gca-audit）：每一步写一行 JSON，只追加；每行带上一行的指纹（SHA-256 链），
//   事后有人改了、删了、插了一行，verify() 都查得出来（从哪一行开始对不上）。
//   打的字只记几个字；不存截图（严谨模式的证据小图另存，日志里只记文件名和它的指纹）。
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const GENESIS = "0".repeat(64);

function create(o = {}) {
  const dir = o.dir ? path.join(o.dir, "gca", "audit") : null;
  const now = o.now || Date.now;
  let last = null, file = null;
  const dayOf = (t) => { const d = new Date(t); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`; };
  function tail(f) { try { const s = fs.readFileSync(f, "utf8").trimEnd(); if (!s) return GENESIS; const ln = s.slice(s.lastIndexOf("\n") + 1); return JSON.parse(ln).h || GENESIS; } catch (e) { return GENESIS; } }
  function write(rec) {
    if (!dir) return null;
    const t = now(), f = path.join(dir, dayOf(t) + ".jsonl");
    try {
      if (f !== file) { fs.mkdirSync(dir, { recursive: true }); file = f; last = tail(f); }
      const body = { t, ...rec, p: last };
      const h = sha(JSON.stringify(body));
      fs.appendFileSync(f, JSON.stringify({ ...body, h }) + "\n");
      last = h;
      return h;
    } catch (e) { return null; }
  }
  return { write, dir: () => dir };
}

// 查一个日志文件：每行的指纹对不对、链有没有断
function verify(file) {
  let lines;
  try { lines = fs.readFileSync(file, "utf8").split("\n").filter((x) => x.trim()); } catch (e) { return { ok: false, why: "读不到：" + e.message }; }
  let prev = GENESIS;
  for (let i = 0; i < lines.length; i++) {
    let r; try { r = JSON.parse(lines[i]); } catch (e) { return { ok: false, line: i + 1, why: "这一行不是 JSON" }; }
    const { h, ...body } = r;
    if (body.p !== prev) return { ok: false, line: i + 1, why: "和上一行接不上（中间删了或插了行）" };
    if (sha(JSON.stringify(body)) !== h) return { ok: false, line: i + 1, why: "这一行被改过" };
    prev = h;
  }
  return { ok: true, lines: lines.length };
}

module.exports = { create, verify, sha };
