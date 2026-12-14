// 腾讯云 API 3.0 调用（TC3-HMAC-SHA256 签名），不装 SDK：混元生3D（ai3d）、混元生图（aiart）
//   密钥只在服务器上：/etc/laolao-grid.env 里的 TC_SECRET_ID、TC_SECRET_KEY（可选 TC_REGION，默认 ap-guangzhou）
//   签名按腾讯云文档「签名方法 v3」：规范请求 → 待签字符串 → 派生密钥（日期 → 服务 → tc3_request）→ HMAC
"use strict";
const crypto = require("crypto");

const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");
const hmac = (k, s, enc) => crypto.createHmac("sha256", k).update(s).digest(enc);

function sign({ id, key, service, host, action, version, region, body, ts }) {
  const date = new Date(ts * 1000).toISOString().slice(0, 10);
  const ct = "application/json; charset=utf-8";
  const canon = ["POST", "/", "", `content-type:${ct}\nhost:${host}\n`, "content-type;host", sha256(body)].join("\n");
  const scope = `${date}/${service}/tc3_request`;
  const toSign = ["TC3-HMAC-SHA256", String(ts), scope, sha256(canon)].join("\n");
  const kSign = hmac(hmac(hmac("TC3" + key, date), service), "tc3_request");
  const sig = hmac(kSign, toSign, "hex");
  return {
    Authorization: `TC3-HMAC-SHA256 Credential=${id}/${scope}, SignedHeaders=content-type;host, Signature=${sig}`,
    "Content-Type": ct, Host: host, "X-TC-Action": action, "X-TC-Timestamp": String(ts), "X-TC-Version": version, ...(region ? { "X-TC-Region": region } : {}),
  };
}

function create(o = {}) {
  const id = o.id || process.env.TC_SECRET_ID, key = o.key || process.env.TC_SECRET_KEY, region = o.region || process.env.TC_REGION || "ap-guangzhou";
  const doFetch = o.fetch || fetch, now = o.now || (() => Math.floor(Date.now() / 1000));
  const base = o.base || null;   // 测试：把所有请求发到本地假服务
  async function call(service, action, version, payload) {
    if (!id || !key) throw Object.assign(new Error("服务器上还没配腾讯云密钥（TC_SECRET_ID / TC_SECRET_KEY）"), { code: "NOKEY" });
    const host = `${service}.tencentcloudapi.com`, body = JSON.stringify(payload || {});
    const headers = sign({ id, key, service, host, action, version, region, body, ts: now() });
    const r = await doFetch(base ? `${base}/${service}` : `https://${host}/`, { method: "POST", headers, body, signal: AbortSignal.timeout(o.timeoutMs || 60000) });
    let j = null; try { j = await r.json(); } catch (e) {}
    const R = j && j.Response;
    if (!R) throw new Error(`腾讯云没回应（${r.status}）`);
    if (R.Error) throw Object.assign(new Error(`腾讯云：${R.Error.Message || R.Error.Code}`), { code: R.Error.Code });
    return R;
  }
  return { call, ok: () => !!(id && key), region };
}

module.exports = { create, sign };
