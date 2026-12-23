/* pack-all.js —— 把这台设备上的全部导图打成一个压缩包
 * 只在网站版出现：文件都在浏览器里（Service Worker 的 api/__sync/ 接口能列出来），电脑上的本机版直接拷 storage/maps 文件夹就行。
 * 包里是 maps/<导图编号>/map.json 和它的图片、PDF，和本机版的文件夹一样。没点「保存」的草稿不在里面。 */
(function () {
  "use strict";
  var button = document.getElementById("mmPackAll"), BASE = "api/__sync/";
  if (!button || !window.MM_WEB) return;
  var inMap = /^\/app\/storage\/maps\/([\w-]{1,100})\/([^/]+|\.trash\/[^/]+)$/;
  var list = async function () { var r = await fetch(BASE + "manifest", { cache: "no-store" }); if (!r.ok) throw new Error("读不到导图列表"); return (await r.json()).filter(function (x) { return inMap.test(x.p); }); };
  var table = new Uint32Array(256).map(function (_, n) { for (var k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
  function crc(b) { var c = 0xffffffff; for (var i = 0; i < b.length; i++) c = table[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  function head(sig, size, fill) { var v = new DataView(new ArrayBuffer(size)); v.setUint32(0, sig, true); fill(v); return new Uint8Array(v.buffer); }
  // 图片和 PDF 本来就压缩过，直接存进去；文件名用 UTF-8
  function zip(files) {
    var body = [], index = [], at = 0;
    files.forEach(function (f) {
      var name = new TextEncoder().encode(f.name), sum = crc(f.data), n = f.data.length;
      var local = head(0x04034b50, 30, function (v) { v.setUint16(4, 20, true); v.setUint16(6, 0x800, true); v.setUint16(12, 0x21, true); v.setUint32(14, sum, true); v.setUint32(18, n, true); v.setUint32(22, n, true); v.setUint16(26, name.length, true); });
      var row = head(0x02014b50, 46, function (v) { v.setUint16(4, 20, true); v.setUint16(6, 20, true); v.setUint16(8, 0x800, true); v.setUint16(14, 0x21, true); v.setUint32(16, sum, true); v.setUint32(20, n, true); v.setUint32(24, n, true); v.setUint16(28, name.length, true); v.setUint32(42, at, true); });
      body.push(local, name, f.data); index.push(row, name); at += 30 + name.length + n;
    });
    var size = index.reduce(function (s, x) { return s + x.length; }, 0);
    return new Blob(body.concat(index, head(0x06054b50, 22, function (v) { v.setUint16(8, files.length, true); v.setUint16(10, files.length, true); v.setUint32(12, size, true); v.setUint32(16, at, true); })), { type: "application/zip" });
  }
  button.onclick = async function () {
    button.disabled = true;
    try {
      var rows = await list(), maps = rows.filter(function (x) { return /\/map\.json$/.test(x.p); }).length, files = [], total = 0;
      if (!maps) return window.showBanner("还没有保存过的导图。先打开一张，点「保存」再打包");
      rows.forEach(function (x) { total += x.size || 0; });
      if (total > 1024 * 1024 * 1024 || rows.length > 65000) return window.showBanner("导图和附件太大，请先删掉不用的 PDF 再打包");
      for (var i = 0; i < rows.length; i++) {
        window.showBanner("正在打包 " + (i + 1) + " / " + rows.length);
        var r = await fetch(BASE + "file?p=" + encodeURIComponent(rows[i].p), { cache: "no-store" }); if (!r.ok) throw new Error("有文件读取失败，请刷新后重试");
        var m = inMap.exec(rows[i].p); files.push({ name: "maps/" + m[1] + "/" + m[2], data: new Uint8Array(await r.arrayBuffer()) });
      }
      var a = document.createElement("a"); a.href = URL.createObjectURL(zip(files)); a.download = "捞捞导图-" + new Date().toISOString().slice(0, 10) + ".zip"; document.body.append(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 60000);
      window.showBanner("已打包 " + maps + " 张导图"); setTimeout(function () { window.showBanner(""); }, 4000);
    } catch (e) { window.showBanner(e.message); } finally { button.disabled = false; }
  };
  list().then(function () { button.hidden = false; }).catch(function () {});
})();
