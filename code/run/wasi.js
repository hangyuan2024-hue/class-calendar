// 网页里运行编译好的 C / C++ 程序：一个小型 WASI（标准输入输出、内存里的文件、时间、随机数）
// 不碰网络、不碰你设备上的文件；输入不够时有两种办法：
//   1. 能用共享内存：程序原地等你打字（和真的终端一样）
//   2. 不能用（个别 App 内置浏览器）：抛出 NeedInput，网页拿到输入后从头重放一遍（时间、随机数也重放，结果一样）
export class ProcExit { constructor(code) { this.code = code; } }
export class NeedInput { }
export class OutputLimit { }

const E = { OK: 0, ACCES: 2, BADF: 8, EXIST: 20, INVAL: 28, ISDIR: 31, NOENT: 44, NOSYS: 52, NOTDIR: 54, NOTEMPTY: 55, SPIPE: 70, NOTCAPABLE: 76 };
const te = new TextEncoder(), td = new TextDecoder();
const ALL = 0x1fffffffn;

// host: { write(fd, Uint8Array), read(max) → Uint8Array（长度 0 = 没有更多输入）, key(wait) → 数, ub(line, col, msg, fatal), sleep(ms), now() → ms, random(Uint8Array) }
export function makeWasi({ args = ["main"], files = new Map(), host, maxOutput = Infinity }) {
  let mem, inst, outBytes = 0, dead = false;   // dead：程序已经结束，展开调用栈时析构函数里再打印的不算
  const dv = () => new DataView(mem.buffer), u8 = () => new Uint8Array(mem.buffer);
  const str = (p, n) => td.decode(u8().subarray(p, p + n).slice());
  // 文件：Map<路径, { data: Uint8Array, len }>；目录用 null
  const fds = [{ tty: 0 }, { tty: 1 }, { tty: 2 }, { dir: "", pre: true }];
  const norm = (base, p) => { const o = []; for (const s of (p.startsWith("/") ? p : base + "/" + p).split("/")) { if (!s || s === ".") continue; if (s === "..") o.pop(); else o.push(s); } return o.join("/"); };
  const isDir = (p) => p === "" || files.get(p) === null;
  const fd_ = (n) => fds[n] || null;
  const flush = () => { try { inst && inst.exports.laolao_flush && inst.exports.laolao_flush(); } catch (e) { if (e instanceof OutputLimit) throw e; } };
  function iovs(p, n) { const d = dv(), r = []; for (let i = 0; i < n; i++) r.push([d.getUint32(p + i * 8, true), d.getUint32(p + i * 8 + 4, true)]); return r; }
  function put(f, at, bytes) {
    const end = at + bytes.length;
    if (end > f.data.length) { const b = new Uint8Array(Math.max(end, f.data.length * 2, 256)); b.set(f.data.subarray(0, f.len)); f.data = b; }
    f.data.set(bytes, at); f.len = Math.max(f.len, end);
  }
  function write(fd, ip, n, at) {
    if (dead) return 0;
    const h = fd_(fd); if (!h) return -E.BADF;
    let tot = 0;
    for (const [p, l] of iovs(ip, n)) {
      if (!l) continue;
      const b = u8().slice(p, p + l);
      if (h.tty != null) { if (h.tty === 0) return -E.BADF; outBytes += l; host.write(h.tty, b); if (outBytes > maxOutput) { dead = true; throw new OutputLimit(); } }
      else if (h.file) { const pos = at != null ? at + tot : h.append ? h.file.len : h.pos; put(h.file, pos, b); if (at == null) h.pos = pos + l; }
      else return -E.BADF;
      tot += l;
    }
    return tot;
  }
  function read(fd, ip, n, at) {
    if (dead) return 0;
    const h = fd_(fd); if (!h) return -E.BADF;
    let tot = 0;
    for (const [p, l] of iovs(ip, n)) {
      if (!l) continue;
      if (h.tty === 0) { flush(); let b; try { b = host.read(l); } catch (e) { dead = true; throw e; } u8().set(b, p); return tot + b.length; }
      if (!h.file) return h.dir != null ? -E.ISDIR : -E.BADF;
      const pos = at != null ? at + tot : h.pos, k = Math.max(0, Math.min(l, h.file.len - pos));
      u8().set(h.file.data.subarray(pos, pos + k), p); if (at == null) h.pos += k; tot += k;
      if (k < l) break;
    }
    return tot;
  }
  const ret = (r, p) => { if (r < 0) return -r; dv().setUint32(p, r, true); return 0; };
  function stat(p, type, size) { const d = dv(); for (let i = 0; i < 64; i += 8) d.setBigUint64(p + i, 0n, true); d.setUint8(p + 16, type); d.setBigUint64(p + 24, 1n, true); d.setBigUint64(p + 32, BigInt(size), true); }
  const av = args.map((a) => te.encode(a + "\0"));
  const env = ["LANG=zh_CN.UTF-8", "TERM=xterm-256color", "HOME=/", "PWD=/"].map((a) => te.encode(a + "\0"));
  const vget = (list) => (pp, bp) => { const d = dv(); for (const a of list) { d.setUint32(pp, bp, true); pp += 4; u8().set(a, bp); bp += a.length; } return 0; };
  const vsize = (list) => (a, b) => { dv().setUint32(a, list.length, true); dv().setUint32(b, list.reduce((x, y) => x + y.length, 0), true); return 0; };
  const t0 = host.now();
  const p1 = {
    args_get: vget(av), args_sizes_get: vsize(av), environ_get: vget(env), environ_sizes_get: vsize(env),
    clock_res_get: (id, p) => { dv().setBigUint64(p, 1000n, true); return 0; },
    clock_time_get: (id, prec, p) => { const t = host.now(); dv().setBigUint64(p, BigInt(Math.round((id === 0 ? t : t - t0 + 1) * 1e3)) * 1000n, true); return 0; },
    random_get: (p, n) => { const b = new Uint8Array(n); host.random(b); u8().set(b, p); return 0; },
    sched_yield: () => 0, proc_raise: () => E.NOSYS,
    proc_exit: (c) => { dead = true; throw new ProcExit(c); },
    poll_oneoff: (ip, op, n, np) => {
      const d = dv(); let ms = Infinity, ev = 0;
      const subs = []; for (let i = 0; i < n; i++) { const b = ip + i * 48; const tag = d.getUint8(b + 8); subs.push([d.getBigUint64(b, true), tag]);
        if (tag === 0) { const abs = d.getUint16(b + 40, true) & 1; let t = Number(d.getBigUint64(b + 24, true)) / 1e6; if (abs) t -= d.getUint32(b + 16, true) === 0 ? host.now() : host.now() - t0 + 1; ms = Math.min(ms, Math.max(0, t)); } else ms = 0; }
      if (ms > 0 && ms < Infinity) { flush(); host.sleep(ms); }
      const w = dv(); for (const [u, tag] of subs) { const o = op + ev++ * 32; w.setBigUint64(o, u, true); w.setUint16(o + 8, 0, true); w.setUint8(o + 10, tag); }
      w.setUint32(np, ev, true); return 0;
    },
    fd_advise: () => 0, fd_allocate: () => 0, fd_datasync: () => 0, fd_sync: () => 0, fd_filestat_set_times: () => 0, path_filestat_set_times: () => 0, fd_fdstat_set_rights: () => 0,
    fd_close: (f) => { if (!fd_(f)) return E.BADF; fds[f] = null; return 0; },
    fd_renumber: (a, b) => { if (!fd_(a)) return E.BADF; fds[b] = fds[a]; fds[a] = null; return 0; },
    fd_fdstat_get: (f, p) => { const h = fd_(f); if (!h) return E.BADF; const d = dv(); d.setBigUint64(p, 0n, true); d.setUint8(p, h.tty != null ? 2 : h.dir != null ? 3 : 4); d.setUint16(p + 2, h.append ? 1 : 0, true);
      const r = h.tty != null ? ALL & ~0x24n : ALL; d.setBigUint64(p + 8, r, true); d.setBigUint64(p + 16, ALL, true); return 0; },   // 终端不能 seek：标准库据此按行输出
    fd_fdstat_set_flags: (f, fl) => { const h = fd_(f); if (!h) return E.BADF; h.append = !!(fl & 1); return 0; },
    fd_filestat_get: (f, p) => { const h = fd_(f); if (!h) return E.BADF; stat(p, h.tty != null ? 2 : h.dir != null ? 3 : 4, h.file ? h.file.len : 0); return 0; },
    fd_filestat_set_size: (f, n) => { const h = fd_(f); if (!h || !h.file) return E.BADF; n = Number(n); if (n > h.file.len) put(h.file, h.file.len, new Uint8Array(n - h.file.len)); h.file.len = n; return 0; },
    fd_seek: (f, off, wh, p) => { const h = fd_(f); if (!h) return E.BADF; if (!h.file) return E.SPIPE; const v = (wh === 0 ? 0 : wh === 1 ? h.pos : h.file.len) + Number(off); if (v < 0) return E.INVAL; h.pos = v; dv().setBigUint64(p, BigInt(v), true); return 0; },
    fd_tell: (f, p) => { const h = fd_(f); if (!h || !h.file) return E.BADF; dv().setBigUint64(p, BigInt(h.pos), true); return 0; },
    fd_write: (f, ip, n, p) => ret(write(f, ip, n), p), fd_read: (f, ip, n, p) => ret(read(f, ip, n), p),
    fd_pwrite: (f, ip, n, at, p) => ret(write(f, ip, n, Number(at)), p), fd_pread: (f, ip, n, at, p) => ret(read(f, ip, n, Number(at)), p),
    fd_prestat_get: (f, p) => { const h = fd_(f); if (!h || !h.pre) return E.BADF; dv().setUint32(p, 0, true); dv().setUint32(p + 4, 1, true); return 0; },
    fd_prestat_dir_name: (f, p) => { u8()[p] = 47; return 0; },
    fd_readdir: (f, bp, bl, cookie, np) => {
      const h = fd_(f); if (!h || h.dir == null) return E.NOTDIR;
      const pre = h.dir ? h.dir + "/" : "", names = [[".", 3], ["..", 3]];
      for (const [k, v] of files) if (k.startsWith(pre) && k !== h.dir && !k.slice(pre.length).includes("/")) names.push([k.slice(pre.length), v === null ? 3 : 4]);
      const out = []; for (let i = Number(cookie); i < names.length; i++) { const nb = te.encode(names[i][0]), b = new Uint8Array(24 + nb.length), d = new DataView(b.buffer); d.setBigUint64(0, BigInt(i + 1), true); d.setBigUint64(8, BigInt(i + 1), true); d.setUint32(16, nb.length, true); d.setUint8(20, names[i][1]); b.set(nb, 24); out.push(b); }
      let n = 0; for (const b of out) { const k = Math.min(b.length, bl - n); u8().set(b.subarray(0, k), bp + n); n += k; if (n >= bl) break; }
      dv().setUint32(np, n, true); return 0;
    },
    path_open: (f, df, pp, pl, of, rb, ri, ff, op) => {
      const h = fd_(f); if (!h || h.dir == null) return E.BADF;
      const p = norm(h.dir, str(pp, pl)), creat = of & 1, dir = of & 2, excl = of & 4, trunc = of & 8;
      const open = (o) => { let i = fds.indexOf(null, 3); if (i < 0) i = fds.length; fds[i] = o; dv().setUint32(op, i, true); return 0; };
      if (isDir(p)) return excl ? E.EXIST : (BigInt(rb) & 64n) && !dir ? E.ISDIR : open({ dir: p });
      let x = files.get(p);
      if (dir) return x ? E.NOTDIR : E.NOENT;
      if (x && creat && excl) return E.EXIST;
      if (!x) { if (!creat) return E.NOENT; const up = p.split("/").slice(0, -1).join("/"); if (!isDir(up)) return E.NOENT; x = { data: new Uint8Array(0), len: 0, made: true }; files.set(p, x); }
      if (trunc) x.len = 0;
      if (BigInt(rb) & 64n) x.made = true;
      return open({ file: x, pos: 0, append: !!(ff & 1) });
    },
    path_filestat_get: (f, fl, pp, pl, out) => { const h = fd_(f); if (!h || h.dir == null) return E.BADF; const p = norm(h.dir, str(pp, pl)); if (isDir(p)) { stat(out, 3, 0); return 0; } const x = files.get(p); if (!x) return E.NOENT; stat(out, 4, x.len); return 0; },
    path_create_directory: (f, pp, pl) => { const p = norm(fd_(f).dir, str(pp, pl)); if (isDir(p) || files.has(p)) return E.EXIST; files.set(p, null); return 0; },
    path_remove_directory: (f, pp, pl) => { const p = norm(fd_(f).dir, str(pp, pl)); if (files.get(p) !== null) return E.NOENT; for (const k of files.keys()) if (k.startsWith(p + "/")) return E.NOTEMPTY; files.delete(p); return 0; },
    path_unlink_file: (f, pp, pl) => { const p = norm(fd_(f).dir, str(pp, pl)); if (isDir(p)) return E.ISDIR; return files.delete(p) ? 0 : E.NOENT; },
    path_rename: (f, pp, pl, g, qp, ql) => { const a = norm(fd_(f).dir, str(pp, pl)), b = norm(fd_(g).dir, str(qp, ql)); if (!files.has(a)) return E.NOENT; files.set(b, files.get(a)); files.delete(a); return 0; },
    path_link: () => E.NOSYS, path_symlink: () => E.NOSYS, path_readlink: () => E.INVAL,
    sock_accept: () => E.NOSYS, sock_recv: () => E.NOSYS, sock_send: () => E.NOSYS, sock_shutdown: () => E.NOSYS,
  };
  const laolao = {
    ub: (line, col, p, n, fatal) => { if (!dead) host.ub(line, col, str(p, n), !!fatal); },
    key: (wait) => { if (dead) return -1; try { return host.key(wait); } catch (e) { dead = true; throw e; } },
  };
  return { imports: { wasi_snapshot_preview1: p1, laolao }, files, flush,
    start(instance) {
      inst = instance; mem = instance.exports.memory;
      let code = 0;
      const go = instance.exports.laolao_start || instance.exports._start;
      try { go(); } catch (e) { if (e instanceof ProcExit) code = e.code; else { if (!(e instanceof NeedInput) && !(e instanceof OutputLimit)) { try { flush(); } catch (x) { /* 已经崩了 */ } } throw e; } }
      return code;
    } };
}

// 引擎报的英文错误 → 真机器上对应的信号和中文说明
export function explainTrap(e) {
  const m = String((e && e.message) || e);
  if (e instanceof RangeError || /call stack|too much recursion/i.test(m)) return { signal: "SIGSEGV", code: 139, name: "段错误：栈溢出", text: "函数一层套一层调用得太深，栈用完了。检查递归有没有停下来的条件。" };
  if (/divide by zero|division by zero/i.test(m)) return { signal: "SIGFPE", code: 136, name: "除以 0", text: "整数除法或取余的除数是 0。先判断一下再除。" };
  if (/integer overflow|unrepresentable|float.*(range|overflow)|invalid conversion/i.test(m)) return { signal: "SIGFPE", code: 136, name: "数值溢出", text: "算出来的数这个类型装不下。" };
  if (/out of bounds|out-of-bounds/i.test(m) && /table|call_indirect/i.test(m)) return { signal: "SIGSEGV", code: 139, name: "段错误", text: "调用了一个没有指向任何函数的函数指针。" };
  if (/out of bounds|out-of-bounds/i.test(m)) return { signal: "SIGSEGV", code: 139, name: "段错误", text: "访问了不属于这个程序的内存。常见原因：scanf 少写了 &、数组下标太大、指针没初始化。" };
  if (/signature|null function|indirect call/i.test(m)) return { signal: "SIGSEGV", code: 139, name: "段错误", text: "函数指针指错了：参数或返回值类型和真正的函数对不上。" };
  if (/unreachable/i.test(m)) return { signal: "SIGABRT", code: 134, name: "程序中止", text: "程序主动停下了（abort）。常见原因：assert 没通过、异常没有接住。" };
  if (/memory/i.test(m)) return { signal: "SIGKILL", code: 137, name: "内存不够", text: "程序要的内存太多了。" };
  return { signal: "SIGABRT", code: 134, name: "程序出错停下了", text: m };
}
