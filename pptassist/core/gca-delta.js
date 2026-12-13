// GCA v1.0 · 只认变了的那几条（gca-delta）：两帧比一比，窗口里哪几条横带变了，只把那几条送去认字，其余沿用上一次的结果。
//   用横带不用小方块：字是一行一行横着排的，整条宽度送去认，不会把一行字切成两半。
//   变的地方太多（超过窗口 45% 高、或者散成 4 条以上）就整窗重认——这时候多半是换了一页。
"use strict";

// prev / im：整屏图（BGRA）；R：窗口（整屏像素）；返回窗口里的横带 [{ y0, y1 }]（窗口坐标），null = 整窗重认，[] = 没变
function bands(prev, im, R, o = {}) {
  if (!prev || !im || prev.w !== im.w || prev.h !== im.h) return null;
  const T = o.tile || 24, thr = o.thr || 6, x0 = Math.max(0, Math.round(R.x)), y0 = Math.max(0, Math.round(R.y)), x1 = Math.min(im.w, Math.round(R.x + R.w)), y1 = Math.min(im.h, Math.round(R.y + R.h));
  const rows = [];
  for (let ty = y0; ty < y1; ty += T) {
    let dirty = false;
    for (let tx = x0; tx < x1 && !dirty; tx += T) {
      let d = 0, n = 0;
      for (let y = ty; y < Math.min(y1, ty + T); y += 3) for (let x = tx; x < Math.min(x1, tx + T); x += 3) { const q = (y * im.w + x) * 4; d += Math.abs(im.data[q] - prev.data[q]) + Math.abs(im.data[q + 1] - prev.data[q + 1]) + Math.abs(im.data[q + 2] - prev.data[q + 2]); n++; }
      if (n && d / n > thr) dirty = true;
    }
    if (dirty) rows.push([ty - y0, Math.min(y1, ty + T) - y0]);
  }
  if (!rows.length) return [];
  const pad = o.pad != null ? o.pad : 10, gap = o.gap != null ? o.gap : 24, out = [];
  for (const [a, b] of rows) { const A = Math.max(0, a - pad), B = Math.min(y1 - y0, b + pad); const l = out[out.length - 1]; if (l && A - l.y1 <= gap) l.y1 = Math.max(l.y1, B); else out.push({ y0: A, y1: B }); }
  const H = y1 - y0, tot = out.reduce((s, b) => s + b.y1 - b.y0, 0);
  if (out.length > (o.maxBands || 4) || tot > H * (o.maxFrac || 0.45)) return null;
  return out;
}

// 上一次整窗的字（窗口坐标 × k）+ 这几条横带新认的字（横带坐标 × k）→ 新的整窗的字
//   新认的行：贴着横带上下边的多半被切了一半，不要；其余换进来
//   旧的行：横带外的原样留着；横带里的，被新认的行盖住的丢掉，没被盖住的——在横带正中（离边一行高以上）说明它真没了，丢掉；
//     贴着横带边的（新认的那份被切掉了）留着旧的，不让一行字凭空消失
function merge(prevLines, parts, k) {
  const add = [];
  for (const p of parts) for (const ln of (p.ocr && p.ocr.lines) || []) {
    const dy = p.y0 * k;
    if ((ln.y <= 1 && p.y0 > 0) || (ln.y + ln.h >= (p.y1 - p.y0) * k - 1 && !p.atEnd)) continue;
    add.push({ ...ln, y: ln.y + dy, ws: (ln.ws || []).map((w) => [w[0], w[1], w[2] + dy, w[3], w[4]]) });
  }
  const over = (a, b) => Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > Math.min(a.h, b.h) * 0.5 && Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0;
  const keep = (prevLines || []).filter((ln) => {
    const cy = (ln.y + ln.h / 2) / k, p = parts.find((q) => cy >= q.y0 && cy <= q.y1);
    if (!p) return true;
    if (add.some((n) => over(n, ln))) return false;
    const m = ln.h / k;
    return (cy - p.y0 < m && p.y0 > 0) || (p.y1 - cy < m && !p.atEnd);
  });
  return { lines: [...keep, ...add].sort((a, b) => a.y - b.y || a.x - b.x) };
}

module.exports = { bands, merge };
