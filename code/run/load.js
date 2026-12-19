// 边下边解压：大文件都用 zstd 压过（104 MB 的编译器 → 15 MB）
import { Decompress } from "./vendor/zstd.js";
export const V = "1";
const MIN = { "engine/clang.zst": 15263769, "engine/sysroot.zst": 1619779, "engine/std-pch.zst": 11036460, "py/python.zst": 2889821, "py/python_stdlib.zip": 2545550, "py/pyodide.asm.mjs": 1250259 };
export const SIZE = MIN;
// 返回一个 ReadableStream（解压后的），onBytes(这次下了多少压缩字节)
export async function zst(path, onBytes) {
  let r;
  for (let i = 0; ; i++) { try { r = await fetchRaw(new URL(path + "?v=" + V, import.meta.url)); if (r.ok) break; throw new Error("HTTP " + r.status); } catch (e) { if (i >= 2) throw new Error("没下载下来（" + path.split("/").pop() + "）：" + (e.message || e)); await new Promise((k) => setTimeout(k, 800 * (i + 1))); } }
  const rd = r.body.getReader(); let d, q = [];
  return new ReadableStream({
    start() { d = new Decompress((c) => { if (c.length) q.push(c); }); },
    async pull(ctl) {
      while (!q.length) { const { done, value } = await rd.read(); if (done) { ctl.close(); return; } onBytes && onBytes(value.length); d.push(value); }
      for (const c of q) ctl.enqueue(c); q = [];
    },
    cancel() { rd.cancel(); },
  }, { highWaterMark: 1 });
}
export const fetchRaw = self.fetch.bind(self);
export async function bytes(stream) { return new Uint8Array(await new Response(stream).arrayBuffer()); }
