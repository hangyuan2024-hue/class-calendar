# 3D 小人的模型（Hunyuan3D-2，造型约 5G、上色约 7G）自己下：卡住了换地址、有进度、全下完才改名、下好了不再联网
import contextlib
import hashlib
import http.server
import io
import json
import os
import socketserver
import sys
import tempfile
import threading
import time
import unittest

HERE = os.path.dirname(__file__)
sys.path.insert(0, os.path.join(HERE, ".."))
import lao3d.fetch as F  # noqa: E402

BIG = os.urandom(3_000_000)
FILES = {"tencent/Hunyuan3D-2/hunyuan3d-dit-v2-0/model.fp16.safetensors": BIG, "tencent/Hunyuan3D-2/hunyuan3d-dit-v2-0/config.yaml": b'{"a":1}'}
HITS = []


class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        HITS.append(self.path)
        if self.path.startswith("/stall/"):   # 发了头、给一点点就不动了：卡住
            self.send_response(200); self.send_header("content-length", str(len(BIG))); self.end_headers()
            self.wfile.write(BIG[:1000]); self.wfile.flush(); time.sleep(2.5); return
        if self.path.startswith("/api/models/tencent/Hunyuan3D-2/tree/main/hunyuan3d-dit-v2-0"):
            body = json.dumps([{"type": "file", "path": k[len("tencent/Hunyuan3D-2/"):], "size": len(v),
                                **({"lfs": {"size": len(v), "oid": hashlib.sha256(v).hexdigest()}} if len(v) > 100 else {})} for k, v in FILES.items()]).encode()
            self.send_response(200); self.send_header("content-length", str(len(body))); self.end_headers(); self.wfile.write(body); return
        k = self.path.replace("/tencent/Hunyuan3D-2/resolve/main/", "tencent/Hunyuan3D-2/")
        if k in FILES:
            b, rng = FILES[k], self.headers.get("Range")
            st = int(rng.split("=")[1].split("-")[0]) if rng else 0
            self.send_response(206 if rng else 200); self.send_header("content-length", str(len(b) - st)); self.end_headers(); self.wfile.write(b[st:]); return
        self.send_response(404); self.end_headers()


class FetchTest(unittest.TestCase):
    def test_stall_switch_progress_atomic(self):
        srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), H); srv.daemon_threads = True
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        B = "http://127.0.0.1:%d" % srv.server_address[1]
        tmp = tempfile.mkdtemp()
        old = {k: os.environ.get(k) for k in ("HY3DGEN_MODELS", "LAO3D_MIRROR")}
        stall, eps = F.STALL, F._endpoints
        try:
            os.environ["HY3DGEN_MODELS"] = os.path.join(tmp, "models")
            mf = os.path.join(tmp, "m.json")
            with open(mf, "w") as fh:
                json.dump({"tencent/Hunyuan3D-2/hunyuan3d-dit-v2-0/model.fp16.safetensors": {"urls": [B + "/stall/x"], "size": len(BIG), "sha256": ""}}, fh)
            os.environ["LAO3D_MIRROR"] = mf
            F.STALL, F._endpoints = 1, (lambda: [B])
            out = io.StringIO()
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
                root = F.ensure("tencent/Hunyuan3D-2", ["hunyuan3d-dit-v2-0"], "造型模型")
            d = os.path.join(root, "hunyuan3d-dit-v2-0")
            with open(os.path.join(d, "model.fp16.safetensors"), "rb") as fh:
                self.assertEqual(fh.read(), BIG)
            self.assertFalse(os.path.exists(d + ".part"), "全下完才改成正式的名字")
            self.assertTrue(any(h.startswith("/stall/") for h in HITS) and any("resolve" in h for h in HITS), "国内存储卡住了就换下一个地址")
            msgs = [json.loads(l[2:]) for l in out.getvalue().splitlines() if l.startswith("@@")]
            self.assertTrue(any("下载造型模型" in m.get("msg", "") and "每秒" in m["msg"] for m in msgs), "界面上看得到下了多少、多快")
            n = len(HITS)
            with contextlib.redirect_stdout(io.StringIO()):
                F.ensure("tencent/Hunyuan3D-2", ["hunyuan3d-dit-v2-0"], "造型模型")
            self.assertEqual(len(HITS), n, "下好了再来：不联网")
            # 半截的文件夹（以前从卡住的缓存拷过来的：有 config、缺大文件、没有完成记号）：认出来，只补缺的那个
            os.remove(os.path.join(d, F.OK)); os.remove(os.path.join(d, "model.fp16.safetensors"))
            n = len(HITS)
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                F.ensure("tencent/Hunyuan3D-2", ["hunyuan3d-dit-v2-0"], "造型模型")
            got = HITS[n:]
            self.assertTrue(os.path.isfile(os.path.join(d, F.OK)) and os.path.getsize(os.path.join(d, "model.fp16.safetensors")) == len(BIG))
            self.assertFalse(any("config.yaml" in h for h in got), "已经有的不重下：" + str(got))
            # Hugging Face 缓存里有下全的：拷过来当底子，不联网下文件
            import shutil
            shutil.rmtree(d)
            snap = os.path.join(tmp, "snap"); os.makedirs(os.path.join(snap, "hunyuan3d-dit-v2-0"))
            for k, v in FILES.items():
                with open(os.path.join(snap, k[len("tencent/Hunyuan3D-2/"):]), "wb") as fh:
                    fh.write(v)
            old_c = F._cached; F._cached = lambda repo, sub: snap
            n = len(HITS)
            try:
                with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                    F.ensure("tencent/Hunyuan3D-2", ["hunyuan3d-dit-v2-0"], "造型模型")
            finally:
                F._cached = old_c
            self.assertFalse(any("resolve" in h for h in HITS[n:]), "缓存里全有：不下文件")
            self.assertTrue(os.path.isfile(os.path.join(d, F.OK)))
        finally:
            F.STALL, F._endpoints = stall, eps
            for k, v in old.items():
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v
            srv.shutdown()


if __name__ == "__main__":
    unittest.main()
