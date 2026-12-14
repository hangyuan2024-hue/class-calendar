# 捞捞 · 3D 形象工坊：先把 Hunyuan3D-2 的模型下到本机（造型约 5G、上色约 7G），再交给 hy3dgen 用
#   以前直接让 hy3dgen 自己下（huggingface_hub.snapshot_download）：
#     · 界面上一直停在「准备造型模型（5%）」，下到哪儿、多快、是不是卡死了都看不出来
#     · 国内连 huggingface.co 常常连上了却不出数据：一直干等，不报错、不换地址
#   现在自己下：
#     · 地址按顺序试：捞捞的国内存储（清单里有就用，PPT 助手 / 捞小智通过 LAO3D_MIRROR 告诉这里）→ hf-mirror.com → huggingface.co
#     · 一个文件一个文件下，断了接着下（.part）；30 秒一点数据都没有就算卡住，换一个连接 / 换下一个地址
#     · 每秒报一次：下了多少 G、一共多少、每秒多少 M
#     · 先下到「名字.part」文件夹，全部下完、大小对上了才改成正式的名字（hy3dgen 只看文件夹在不在，不能让它读到一半的）
#   放的地方和 hy3dgen 自己找的地方一样：HY3DGEN_MODELS/<仓库>/<子文件夹>（hy3dgen 看到这个文件夹就直接用，不再联网）
import hashlib
import json
import os
import shutil
import time
import urllib.parse
import urllib.request

from .util import say, log

STALL = float(os.environ.get("LAO3D_STALL") or 30)   # 这么多秒一点数据都没有：算卡住
TRIES = 3           # 一个地址最多试几次（每次都从断的地方接着下）
UA = {"User-Agent": "laolao-3d"}


def models_dir():
    return os.path.expanduser(os.environ.get("HY3DGEN_MODELS") or os.path.join("~", ".cache", "hy3dgen"))


def _mirror():
    """捞捞国内存储的清单（PPT 助手 / 捞小智写好的 JSON）：{"仓库/路径": {"urls": [...], "size": n, "sha256": "..."}}"""
    f = os.environ.get("LAO3D_MIRROR")
    if not f or not os.path.isfile(f):
        return {}
    try:
        with open(f, "r", encoding="utf-8") as fh:
            return json.load(fh) or {}
    except Exception as e:
        log("读不了国内存储的清单：", e)
        return {}


def _endpoints():
    out = []
    for e in (os.environ.get("HF_ENDPOINT"), "https://hf-mirror.com", "https://huggingface.co"):
        if e and e.rstrip("/") not in out:
            out.append(e.rstrip("/"))
    return out


def _list(repo, sub, mirror):
    """这个子文件夹里有哪些文件（路径、大小、sha256）：国内存储的清单里有就用它，没有就问 Hugging Face（或镜像）"""
    pre = repo + "/" + sub + "/"
    got = [{"path": k[len(repo) + 1:], "size": v.get("size") or 0, "sha256": v.get("sha256") or ""} for k, v in mirror.items() if k.startswith(pre)]
    if got:
        return got
    for ep in _endpoints():
        try:
            u = "%s/api/models/%s/tree/main/%s?recursive=true" % (ep, repo, urllib.parse.quote(sub))
            with urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=20) as r:
                items = json.loads(r.read().decode("utf-8"))
            files = [{"path": x["path"], "size": (x.get("lfs") or {}).get("size") or x.get("size") or 0, "sha256": (x.get("lfs") or {}).get("oid") or ""}
                     for x in items if x.get("type") == "file"]
            if files:
                return files
        except Exception as e:
            log("问 %s 要文件列表没成：%s" % (ep, e))
    return None


def _cached(repo, sub):
    """以前 hy3dgen 自己下过的（Hugging Face 的缓存里）：返回那份快照的文件夹。可能没下全（下到一半卡住过），只拿来当底子"""
    try:
        from huggingface_hub import snapshot_download
        p = snapshot_download(repo_id=repo, allow_patterns=[sub + "/*"], local_files_only=True)
        return p if os.path.isdir(os.path.join(p, sub)) else None
    except Exception:
        return None


class _Prog:
    def __init__(self, total, label, p0, p1):
        self.total, self.label, self.p0, self.p1 = max(1, total), label, p0, p1
        self.done = 0
        self.t = self.t0 = time.time()
        self.mark = 0
        self.speed = 0.0

    def add(self, n):
        self.done += n
        now = time.time()
        if now - self.t >= 1:
            self.speed = (self.done - self.mark) / (now - self.t)
            self.t, self.mark = now, self.done
            self.show()

    def show(self, extra=""):
        f = min(1.0, self.done / self.total)
        say(stage="to3d", p=round(self.p0 + (self.p1 - self.p0) * f, 4),
            msg="下载%s：%.1f / %.1f G，每秒 %.1f M%s" % (self.label, self.done / 1e9, self.total / 1e9, self.speed / 1e6, extra),
            got=self.done, total=self.total)


def _one(url, dest, size, prog):
    """下一个文件到 dest（.part 接着下）。成功返回 True；这个地址不行返回 False"""
    part = dest + ".part"
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    for attempt in range(TRIES):
        have = os.path.getsize(part) if os.path.exists(part) else 0
        if size and have > size:
            os.remove(part)
            have = 0
        if size and have == size:
            os.replace(part, dest)
            return True
        h = dict(UA)
        if have:
            h["Range"] = "bytes=%d-" % have
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=STALL) as r:
                if have and r.status != 206:      # 不支持接着下：从头来
                    prog.add(-have)
                    have = 0
                with open(part, "ab" if have else "wb") as out:
                    while True:
                        b = r.read(1 << 20)        # 超过 STALL 秒没数据：抛 timeout，算卡住
                        if not b:
                            break
                        out.write(b)
                        prog.add(len(b))
            got = os.path.getsize(part)
            if size and got != size:
                raise IOError("没下完（%d / %d）" % (got, size))
            os.replace(part, dest)
            return True
        except Exception as e:
            code = getattr(e, "code", None)
            log("下载出错（%s，第 %d 次）：%s" % (urllib.parse.urlparse(url).netloc, attempt + 1, e))
            if code in (401, 403, 404, 410):     # 这个地址明确不给：直接换下一个
                return False
            time.sleep(2 * (attempt + 1))
    return False


def _sha(f):
    h = hashlib.sha256()
    with open(f, "rb") as fh:
        for b in iter(lambda: fh.read(1 << 22), b""):
            h.update(b)
    return h.hexdigest()


OK = ".laolao-ok"     # 下全了、核对过的子文件夹里放这个记号


def _prune(files):
    """官方仓库里同一份权重常放两种格式，只下用得上的那一份（上色模型能少下 4G 多）：
      · X.ckpt 和 X.safetensors 都有：要 safetensors（造型模型用 use_safetensors=True 读）
      · X.bin 和 X.safetensors 都有：要 bin（上色模型的 unet 是自己写的读法，写死读 diffusion_pytorch_model.bin；diffusers 只有 bin 也能读）
      · 说明文件（README、.gitattributes、图片）不下"""
    names = {f["path"] for f in files}
    out = []
    for f in files:
        p = f["path"]
        stem, ext = os.path.splitext(p)
        base = os.path.basename(p)
        if base in (".gitattributes",) or base.lower().startswith("readme") or ext.lower() in (".png", ".jpg", ".jpeg", ".gif", ".mp4"):
            continue
        if ext == ".ckpt" and stem + ".safetensors" in names:
            continue
        if ext == ".safetensors" and stem + ".bin" in names:
            continue
        out.append(f)
    return out


def _have(d):
    return os.path.isdir(d) and any(os.scandir(d))


def _size_ok(p, size):
    return os.path.isfile(p) and (not size or os.path.getsize(p) == size)


def ensure(repo, subs, label, p0=0.05, p1=0.1):
    """保证 HY3DGEN_MODELS/<repo>/ 下面这几个子文件夹都下全了（hy3dgen 按仓库名先找这里，找到就不联网），返回那个文件夹；
    文件列表都拿不到、本机又没有时返回 None（交给 hy3dgen 自己下，和以前一样）。
    「下全了」按文件列表一个个核对（名字、大小），不是看文件夹空不空：
      以前 hy3dgen 自己下到一半卡住的缓存、上一版拷过来的半截文件夹，都会被认出来，缺什么补什么"""
    root = os.path.join(models_dir(), repo)
    marked = lambda sub: os.path.isfile(os.path.join(root, sub, OK))
    if all(marked(s_) for s_ in subs):
        return root
    mirror = _mirror()
    todo = []
    for sub in subs:
        if marked(sub):
            continue
        dest, part = os.path.join(root, sub), os.path.join(root, sub + ".part")
        files = _list(repo, sub, mirror)
        files = _prune(files) if files else files
        if not files:
            if _have(dest):
                log("拿不到 %s 的文件列表，先用本机已有的" % sub)
                continue
            log("拿不到 %s 的文件列表：交给 hy3dgen 自己下" % sub)
            return None
        rel = lambda f, sub=sub: f["path"][len(sub) + 1:].split("/")
        if _have(dest):
            missing = [f["path"] for f in files if not _size_ok(os.path.join(dest, *rel(f)), f["size"])]
            if not missing:
                open(os.path.join(dest, OK), "w").close()
                continue
            log("%s 缺 %d 个文件（比如 %s）：补下" % (sub, len(missing), missing[0]))
            if os.path.isdir(part):
                shutil.copytree(dest, part, dirs_exist_ok=True)
                shutil.rmtree(dest, ignore_errors=True)
            else:
                os.replace(dest, part)
        old = _cached(repo, sub)
        if old:     # 以前下过的：大小对得上的拷过来当底子，省得重下
            n = 0
            for f in files:
                src, dst = os.path.join(old, *f["path"].split("/")), os.path.join(part, *rel(f))
                if not _size_ok(dst, f["size"]) and _size_ok(src, f["size"]):
                    os.makedirs(os.path.dirname(dst), exist_ok=True)
                    shutil.copy2(src, dst)
                    n += 1
            if n:
                say(stage="to3d", msg="把以前下过的 %d 个文件拷过来（不用重下）" % n)
        todo.append((sub, files))
    prog = _Prog(sum(f["size"] for _, fs in todo for f in fs), label, p0, p1)
    where = lambda sub, f: os.path.join(root, sub + ".part", *f["path"][len(sub) + 1:].split("/"))
    for sub, files in todo:     # 已经有的算进进度
        for f in files:
            d = where(sub, f)
            prog.done += os.path.getsize(d) if os.path.exists(d) else os.path.getsize(d + ".part") if os.path.exists(d + ".part") else 0
    if todo:
        prog.show("（只有第一次要下）")
    for sub, files in todo:
        for f in files:
            d = where(sub, f)
            if _size_ok(d, f["size"]):
                continue
            key = repo + "/" + f["path"]
            urls = list((mirror.get(key) or {}).get("urls") or [])
            urls += ["%s/%s/resolve/main/%s" % (ep, repo, urllib.parse.quote(f["path"])) for ep in _endpoints()]
            if not any(_one(u, d, f["size"], prog) for u in urls):
                raise RuntimeError("%s 下不下来（%s）：捞捞的国内存储、hf-mirror.com、huggingface.co 都试过了。看看网络，过一会儿再点，已经下的部分不会丢" % (label, f["path"]))
            if f["sha256"] and f["size"] > 50e6:
                say(stage="to3d", msg="核对 %s" % os.path.basename(d))
                if _sha(d) != f["sha256"].lower():
                    os.remove(d)
                    raise RuntimeError("%s 有个文件下坏了（%s），已经删掉，再点一次会重下这一个" % (label, f["path"]))
        part, dest = os.path.join(root, sub + ".part"), os.path.join(root, sub)
        open(os.path.join(part, OK), "w").close()
        if os.path.isdir(dest):
            shutil.rmtree(dest, ignore_errors=True)
        os.replace(part, dest)
    if todo:
        log("%s 下好了：%s" % (label, root))
    return root


def paint_subfolder(cls):
    """上色流水线用哪个子文件夹（新版 hy3dgen 默认 turbo，老版写死 hunyuan3d-paint-v2-0）"""
    try:
        import inspect
        p = inspect.signature(cls.from_pretrained).parameters.get("subfolder")
        if p is not None and isinstance(p.default, str):
            return p.default
    except Exception:
        pass
    return "hunyuan3d-paint-v2-0"
