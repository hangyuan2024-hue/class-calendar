// 声音和口型：wav 读写、响的地方张嘴安静的地方闭嘴、任意声音转 wav 能截短
"use strict";
const assert = require("assert"), fs = require("fs"), path = require("path"), os = require("os");
const M = require("../core/media");
const ok = (m) => console.log("✓ " + m);
(async () => {
  const sr = 16000, s = new Float32Array(sr * 2);
  for (let i = 0; i < sr; i++) s[i] = 0.5 * Math.sin(i / 5);   // 前 1 秒在说话，后 1 秒没声音
  const w = M.readWav(M.writeWav(s, sr));
  assert.equal(w.rate, sr); assert.equal(w.samples.length, sr * 2); assert.ok(Math.abs(w.samples[100] - s[100]) < 1e-3);
  ok("wav：写出去再读回来一样");
  const lv = M.lipLevels(w.samples, sr, 25);
  assert.equal(lv.length, 50);
  assert.ok(lv.slice(2, 23).every((v) => v > 0.8), "说话时张嘴"); assert.ok(lv.slice(27).every((v) => v === 0), "安静时闭嘴");
  assert.ok(M.lipLevels(new Float32Array(sr), sr).every((v) => v === 0), "全是静音也不出错");
  ok("口型：说话时张开、安静时闭上、全静音不出错");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "media-"));
  const long = new Float32Array(sr * 14).map((_, i) => 0.3 * Math.sin(i / 7));
  fs.writeFileSync(path.join(dir, "in.wav"), M.writeWav(long, sr));
  await M.run(["-i", path.join(dir, "in.wav"), "-c:a", "libmp3lame", path.join(dir, "in.mp3")]).catch(() => M.run(["-i", path.join(dir, "in.wav"), path.join(dir, "in.mp3")]));
  const r = await M.toWav(path.join(dir, "in.mp3"), path.join(dir, "ref.wav"), { rate: 32000, maxSec: 10 });
  assert.equal(r.rate, 32000); assert.ok(r.seconds > 9.8 && r.seconds <= 10.05, "截到 10 秒：" + r.seconds);
  ok("mp3 → wav（32k 单声道），参考录音只要前 10 秒");
  assert.throws(() => M.readWav(Buffer.from("hello world, not a wav file at all.......")), /不是 wav/);
  ok("不是 wav 的文件会说清楚");
  // 合成视频的 ffmpeg 中途退出了：送帧要报错，不能一直等着（讲课视频卡在「画视频 10%」）
  {
    const e = M.encoder(path.join(dir, "o.mp4"), { fps: 25, codec: "mjpeg", label: null });
    e.kill();
    const big = Buffer.alloc(4 << 20, 0xff);
    const t0 = Date.now();
    await assert.rejects((async () => { for (let i = 0; i < 50; i++) await e.write(big); })(), /合成视频出错/);
    assert.ok(Date.now() - t0 < 10000, "很快就报错");
  }
  ok("合成视频的程序中途退出：送帧马上报错，不会卡住");
  // 讲课视频：一帧帧先存成图片，画完再合成（不走管道，Windows 上不会卡在第 50 帧）
  {
    const jpg = require("child_process").execFileSync(M.ffmpegPath(), ["-v", "error", "-f", "lavfi", "-i", "testsrc=size=72x128", "-frames:v", "1", "-f", "mjpeg", "pipe:1"]);
    const wav = path.join(dir, "fe.wav"); fs.writeFileSync(wav, M.writeWav(new Float32Array(16000).map((_, i) => 0.2 * Math.sin(i / 5)), 16000));
    const out = path.join(dir, "fe.mp4"), e = M.frameEncoder(out, { fps: 25, wav, codec: "mjpeg", meta: M.aigc("t") });
    for (let i = 0; i < 40; i++) await e.write(jpg);
    assert.ok(fs.existsSync(out + ".frames"), "先存成图片");
    const r = await e.end();
    assert.ok(r.frames === 40 && fs.statSync(out).size > 1000 && !fs.existsSync(out + ".frames"), "合成好了、临时图片删了");
    const e2 = M.frameEncoder(path.join(dir, "fe2.mp4"), { codec: "mjpeg" }); await e2.write(jpg); e2.kill();
    assert.ok(!fs.existsSync(path.join(dir, "fe2.mp4.frames"))); await assert.rejects(e2.end(), /停了/);
  }
  ok("讲课视频：先把每一帧存成图片、画完一次合成（不会卡在半路）；停下就删掉临时图片");
  console.log("声音和视频：全部通过");
})().catch((e) => { console.error(e); process.exit(1); });
