"""演说人的 3D 形象（比如 speaker-zhao-avatar：赵老师）：老师的照片 → Q版立绘 → 带贴图的 3D 公仔 → 绑骨骼、会眨眼说话 → avatar.glb
在租来的 Linux 显卡上跑（20G 显存以上；4080 32G 一次大约 40～60 分钟，第一次还要下约 45G 的模型）：
  1. 照片：控制中心「老师的声音」里传到这位老师名下的 jpg / png（params.voiceOf 是谁；录音和照片可以混在一起传）
  2. 准备：单独的 Python 环境（带着系统里的 PyTorch，不动 GPT-SoVITS 那一套）+ 捞捞形象工坊（pptassist/ai3d/lao3d）要的包、
     Hunyuan3D-2 的代码（GitHub）和它的两个显卡小程序（编译一次）；模型从 hf-mirror 下，都留在缓存里，下次不用再下
  3. 立绘（又像又 Q）：先用看图模型抓这位老师一眼能认出来的特点（发型、刘海、眼镜、眉眼、脸型），写进要求、让 Q版适度夸张；
     Qwen-Image-Edit-2509（4bit）两张照片一起看着画，多画一倍（默认 8 张）；每张对着照片评「像不像」（lao3d/likeness.py）
     + 查「适不适合做 3D」（lao3d/pick.py：太黑、头发挡下巴、被裁、头不够大），留最好的 4 张；
     最不像的地方写成修改要求再改一版，改完更像就换上；每张再画一张背面
  4. 3D：Hunyuan3D-2mv 用正面 + 背面一起长造型（头发多厚、后脑勺都有依据），每张做 2 个候选、自己查硬伤留好的
     → 上色 → 磨皮、绑骨骼、抠出眼睛和嘴（会眨眼、会说话）
  上一版的教训：黑衣服 + 黑长发垂在胸前 → 3D 里一团黑，挡住下巴的头发长成了「胡子」。现在画立绘时就要求头发拢到后面、不用纯黑、正面柔光
  5. 交：4 个 avatar.glb + 4 张立绘（控制中心能看）；发布以后老师端「换造型」就在这 4 个里换，挑最像的那个
"""
import glob
import json
import os
import re
import shutil
import subprocess
import sys
import time

import lg

t = lg.task()
p = t["job"]["params"]
work = lg.work_dir()
files = t.get("files") or {}
t0 = time.time()
N = int(p.get("count3d", 4))


def is_image(f):
    try:
        with open(f, "rb") as fh:
            h = fh.read(12)
        return h[:3] == b"\xff\xd8\xff" or h[:8] == b"\x89PNG\r\n\x1a\n" or (h[:4] == b"RIFF" and h[8:12] == b"WEBP")
    except Exception:
        return False


photos = [files[k] for k in sorted(files, key=lambda k: int(re.sub(r"\D", "", k) or 0)) if k.startswith("imp") and is_image(files[k])]
if not photos:
    raise RuntimeError("没有照片：先在控制中心「老师的声音」里选「%s」，把照片（jpg / png）传上去" % p.get("voiceOf"))
lg.log("照片：%d 张" % len(photos))

# 捞捞形象工坊（lao3d）：代码库里的 pptassist/ai3d，或者安装包里的 app/ai3d
GRID = os.path.dirname(os.path.dirname(os.path.abspath(lg.__file__)))
AI3D = next((d for d in [os.path.join(os.path.dirname(GRID), "pptassist", "ai3d"), os.path.join(GRID, "app", "ai3d")] if os.path.isdir(os.path.join(d, "lao3d"))), None)
if not AI3D:
    raise RuntimeError("这台电脑上没有捞捞形象工坊的代码（pptassist/ai3d）：用完整的代码库（git clone）启动 worker")
CACHE = lg.cache_dir("avatar3d")
FAKE = bool(os.environ.get("LG_AVATAR_FAKE"))   # 测试用：不装环境（工坊自己的 LAO3D_TEST_* 拿现成的图和模型当画好的）
need_gb = float(p.get("needGB", 45))
free = shutil.disk_usage(CACHE).free / 1e9
if not FAKE and not os.path.exists(os.path.join(CACHE, "ready.txt")) and free < need_gb:
    raise RuntimeError("放模型的盘只剩 %.0f G（第一次要约 %.0f G）：worker 加 --work 放到数据盘，或者在 AutoDL 上给数据盘扩容" % (free, need_gb))

PIP = "https://pypi.tuna.tsinghua.edu.cn/simple"
ENV = dict(os.environ, PYTHONIOENCODING="utf-8", PYTHONUTF8="1", HF_ENDPOINT=os.environ.get("HF_ENDPOINT", "https://hf-mirror.com"), HF_HOME=os.path.join(CACHE, "hf"),
           HY3DGEN_MODELS=os.path.join(CACHE, "hy3dgen"), PIP_INDEX_URL=PIP, PYTHONPATH=AI3D, PIP_DISABLE_PIP_VERSION_CHECK="1")


def turbo_env():
    env = dict(ENV)
    try:
        for ln in open("/etc/network_turbo", encoding="utf-8", errors="replace"):
            m = re.search(r"export\s+(\w+)=(\S+)", ln)
            if m and m.group(1).lower() in ("http_proxy", "https_proxy"):
                env[m.group(1)] = m.group(2).strip("\"'")
    except Exception:
        pass
    return env


def sh(args, label, cwd=None, env=None, prog=None):
    """跑一个命令；工坊的「@@{json}」消息转成进度和日志"""
    lg.log("运行：%s" % " ".join(os.path.basename(str(a)) if i < 1 else str(a) for i, a in enumerate(args))[:240])
    pr = subprocess.Popen([str(a) for a in args], cwd=cwd or work, env=env or ENV, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace")
    tail, last, done = [], 0.0, None
    for line in pr.stdout:
        line = line.rstrip()
        tail = (tail + [line])[-40:]
        if line.startswith("@@"):
            try:
                m = json.loads(line[2:])
                if m.get("msg") and time.time() - last > 5:
                    last = time.time()
                    lg.log("%s：%s" % (label, m["msg"]))
                if prog and m.get("p") is not None:
                    prog(float(m["p"]), m.get("msg") or label)
                if m.get("error"):
                    done = m
                elif m.get("done"):
                    done = m
            except Exception:
                pass
            continue
        if line and time.time() - last > 15:
            last = time.time()
            lg.log("%s：%s" % (label, line[-200:]))
    rc = pr.wait()
    if rc != 0 or (done and done.get("error")):
        raise RuntimeError("%s失败（退出码 %d）：%s\n%s" % (label, rc, (done or {}).get("error", ""), "\n".join(tail[-12:])))
    return done or {}


# ---------------- 1. 准备：单独的 Python 环境 + 工坊要的包 + Hunyuan3D-2 ----------------
VENV = os.path.join(CACHE, "venv")
VPY = sys.executable if FAKE else os.path.join(VENV, "bin", "python")
if not os.path.exists(VPY):
    lg.progress(0.01, "建一个单独的 Python 环境（带着系统里的 PyTorch，不动声音训练那一套）")
    sh([sys.executable, "-m", "venv", "--system-site-packages", VENV], "建环境")
# 显卡版 PyTorch 不能被换掉：钉住
pin = os.path.join(CACHE, "pin.txt")
frz = subprocess.run([VPY, "-m", "pip", "freeze"], capture_output=True, text=True, env=ENV).stdout.splitlines()
with open(pin, "w") as fh:
    fh.write("\n".join(x for x in frz if re.match(r"^(torch|torchvision|torchaudio)==", x)) + "\n")
    # transformers 5 去掉了 HybridCache，新版 diffusers 画立绘还要用它：钉在 4.x
    fh.write("transformers>=4.49,<5\n")
ENV["PIP_CONSTRAINT"] = pin

HY = os.path.join(CACHE, "Hunyuan3D-2")
if FAKE:
    os.makedirs(os.path.join(HY, "hy3dgen", "shapegen"), exist_ok=True)
    open(os.path.join(HY, "hy3dgen", "shapegen", "__init__.py"), "a").close()
    open(os.path.join(CACHE, "deps-ok.txt"), "w").write("fake")
if not os.path.isfile(os.path.join(HY, "hy3dgen", "shapegen", "__init__.py")):
    lg.progress(0.03, "下载 Hunyuan3D-2 的代码")
    shutil.rmtree(HY, ignore_errors=True)
    err = None
    for u in ["https://github.com/Tencent-Hunyuan/Hunyuan3D-2", "https://ghfast.top/https://github.com/Tencent-Hunyuan/Hunyuan3D-2", "https://github.com/Tencent/Hunyuan3D-2"]:
        try:
            sh(["git", "clone", "--depth", "1", u, HY], "下载代码", cwd=CACHE, env=turbo_env() if u.startswith("https://github.com") else ENV)
            err = None
            break
        except Exception as e:
            err = e
            shutil.rmtree(HY, ignore_errors=True)
    if err:
        raise RuntimeError("Hunyuan3D-2 的代码下不下来：%s" % err)
mark = os.path.join(CACHE, "deps-ok.txt")
if not os.path.exists(mark):
    lg.progress(0.05, "装 Hunyuan3D-2 要的包")
    req = os.path.join(HY, "requirements.txt")
    if os.path.exists(req):
        # 不装 gradio 这些界面用的（用不上，还容易和别的包打架）；transformers / diffusers 由工坊自己装新版
        lines = [x for x in open(req, encoding="utf-8").read().splitlines() if x.strip() and not re.match(r"^\s*(gradio|fastapi|uvicorn|bpy|deepspeed|transformers|diffusers)\b", x, re.I)]
        rq = os.path.join(CACHE, "req-hy.txt")
        open(rq, "w").write("\n".join(lines) + "\n")
        sh([VPY, "-m", "pip", "install", "-r", rq, "pybind11", "ninja"], "装包")
    lg.progress(0.08, "编译上色要用的两个显卡小程序（第一次要几分钟）")
    for d in ("custom_rasterizer", "differentiable_renderer"):
        src = os.path.join(HY, "hy3dgen", "texgen", d)
        if os.path.isdir(src):
            sh([VPY, "-m", "pip", "install", "--no-build-isolation", "."], "编译 " + d, cwd=src)
    dr = os.path.join(HY, "hy3dgen", "texgen", "differentiable_renderer")
    if os.path.isdir(dr):
        sh([VPY, "setup.py", "build_ext", "--inplace"], "编译 mesh_processor", cwd=dr)
    lg.progress(0.1, "装捞捞形象工坊要的包（画立绘的 4bit 引擎等）")
    sh([VPY, "-m", "lao3d.run", "setup", "--hy", HY], "装工坊的包", cwd=AI3D)
    chk = sh([VPY, "-m", "lao3d.run", "check", "--hy", HY], "检查环境", cwd=AI3D)
    info = (chk or {}).get("info") or {}
    lg.log("环境：%s" % json.dumps({k: info.get(k) for k in ("gpu", "ram", "ok_stylize", "ok_to3d", "need")}, ensure_ascii=False))
    if not info.get("ok_to3d"):
        raise RuntimeError("做 3D 的环境还不对：%s" % "、".join(info.get("need") or []))
    open(mark, "w").write(time.strftime("%Y-%m-%d %H:%M"))

# ---------------- 2. 立绘：先抓特点，再画，再按「像不像 + 适不适合做 3D」挑，最不像的地方再改一遍 ----------------
PH = photos[:2]
Q = p.get("quality", "best")
# 2.1 看照片抓特点（发型、刘海、眼镜、脸型、眉眼……这个人才有的），写进画立绘的要求，Q版要抓住、适度夸张
feat_file = os.path.join(work, "features.txt")
feat = ""
if p.get("likeness", True):
    lg.progress(0.11, "看照片，抓这位老师一眼能认出来的特点")
    try:
        feat = (sh([VPY, "-m", "lao3d.run", "features", "--photo", ",".join(PH)], "抓特点", cwd=AI3D).get("features") or "").strip()
        if feat and len(re.findall(r"[发眼脸眉嘴镜]", feat)) < 3:   # 看图模型没正常说话（乱码、答非所问）：不往要求里加，免得带偏
            lg.log("抓出来的特点不像样，不用：%s" % feat[:120])
            feat = ""
        if feat:
            open(feat_file, "w", encoding="utf-8").write(feat)
            lg.output(feat_file)
            lg.log("这位老师的特点：%s" % feat.replace("\n", "；")[:300])
    except Exception as e:
        lg.log("特点没抓成，照常画：%s" % str(e)[-200:])
figs = []
WANT = max(N, int(p.get("cands2d", N * 2)))   # 多画一倍，挑好的
per = max(1, -(-WANT // len(PH)))   # 两张照片各画几张
for i, ph in enumerate(PH):
    od = os.path.join(work, "cands%d" % i)
    os.makedirs(od, exist_ok=True)
    base_p = 0.12 + 0.16 * i / max(1, len(PH))
    lg.progress(base_p, "画 Q版立绘：第 %d 张照片（第一次要下约 30G 的画图模型）" % (i + 1))
    other = [x for x in PH if x != ph]
    sh([VPY, "-m", "lao3d.run", "stylize", "--photo", ph, "--out", od, "--n", str(per), "--quality", Q, "--clothes", p.get("clothes", "photo")]
       + (["--features", "@" + feat_file] if feat else []) + (["--more", other[0]] if other else []),
       "画立绘", cwd=AI3D, prog=lambda x, m, b=base_p: lg.progress(b + 0.16 / max(1, len(PH)) * x, m))
    got = sorted(glob.glob(os.path.join(od, "cand_*.png")))
    figs += got[:per]
if not figs:
    raise RuntimeError("一张立绘都没画出来")


def quality_of(files):
    """适不适合做 3D（lao3d/pick.py）：{文件: (分数, 毛病)}"""
    try:
        r = sh([VPY, "-m", "lao3d.run", "pick", "--images", ",".join(files)], "挑立绘", cwd=AI3D)
        return {x["file"]: (float(x.get("score") or 0), x.get("problems") or []) for x in r.get("ranked") or []}
    except Exception as e:
        lg.log("立绘没自动查（当作都没毛病）：%s" % str(e)[-200:])
        return {f: (0.8, []) for f in files}


def like_of(files):
    """像不像（对着第一张照片看）：{文件: (0～1, 最不像的地方, 总分 0～10)}"""
    if not p.get("likeness", True):
        return {}
    try:
        r = sh([VPY, "-m", "lao3d.run", "judge", "--photo", PH[0], "--images", ",".join(files)], "评像不像", cwd=AI3D)
        return {x["file"]: (float(x.get("like") or 0), x.get("fix") or "", float(x.get("total") or 0)) for x in r.get("judged") or []}
    except Exception as e:
        lg.log("像不像没评成（只按适不适合做 3D 挑）：%s" % str(e)[-200:])
        return {}


def total(f, QS, LS):
    q, probs = QS.get(f, (0.0, ["没查"]))
    l = LS.get(f, (None, "", 0))[0]
    s = q if l is None else 0.6 * l + 0.4 * q   # 像不像为主
    return s - (0.25 if probs else 0.0)


lg.progress(0.29, "挑立绘：像不像、适不适合做 3D")
QS, LS = quality_of(figs), like_of(figs)
figs.sort(key=lambda f: -total(f, QS, LS))
for f in figs:
    l = LS.get(f)
    lg.log("立绘 %s：像 %s/10，做 3D %.2f%s" % (os.path.relpath(f, work), ("%.1f" % l[2]) if l else "?", QS.get(f, (0, []))[0],
                                        "，" + "；".join(QS[f][1]) if QS.get(f, (0, []))[1] else "") + ("；最不像的：" + l[1] if l and l[1] else ""))
figs = figs[:N]
# 2.2 最不像的地方再改一版（照片 + 立绘 → 只改不像的地方），改完再评，哪版好留哪版
if p.get("refine", True) and LS:
    lg.progress(0.31, "照着照片把不像的地方改一遍")
    try:
        r = sh([VPY, "-m", "lao3d.run", "refine", "--photo", PH[0], "--images", ",".join(figs), "--fixes", json.dumps([LS.get(f, (0, "", 0))[1] for f in figs], ensure_ascii=False),
                "--out", os.path.join(work, "refined"), "--quality", Q] + (["--features", "@" + feat_file] if feat else []),
               "改得更像", cwd=AI3D, prog=lambda x, m: lg.progress(0.31 + 0.04 * x, m))
        ref = [x for x in r.get("refined") or [] if os.path.exists(x["file"])]
        if ref:
            nf = [x["file"] for x in ref]
            QS.update(quality_of(nf))
            LS.update(like_of(nf))
            better = 0
            for x in ref:
                if x["from"] in figs and total(x["file"], QS, LS) > total(x["from"], QS, LS):
                    figs[figs.index(x["from"])] = x["file"]
                    better += 1
            lg.log("改了 %d 张，%d 张改完更像，换上了" % (len(ref), better))
            figs.sort(key=lambda f: -total(f, QS, LS))
    except Exception as e:
        lg.log("没改成，用原来的：%s" % str(e)[-300:])
for k, f in enumerate(figs):
    dst = os.path.join(work, "figure-%d.png" % (k + 1))
    shutil.copyfile(f, dst)
    lg.output(dst)
lg.log("立绘画好了：%d 张（控制中心能看）" % len(figs))

# 每张立绘画一张背面：Hunyuan3D-2mv 用正面 + 背面一起长造型
backs = {}
if p.get("views", True):
    lg.progress(0.36, "画背面（同一个公仔转过去）")
    try:
        fr = [os.path.join(work, "figure-%d.png" % (k + 1)) for k in range(len(figs))]
        r = sh([VPY, "-m", "lao3d.run", "backs", "--images", ",".join(fr), "--out", os.path.join(work, "backs"), "--quality", p.get("quality", "best")],
               "画背面", cwd=AI3D, prog=lambda x, m: lg.progress(0.36 + 0.04 * x, m))
        for x in r.get("backs") or []:
            if os.path.exists(x["back"]):
                backs[x["front"]] = x["back"]
                dst = os.path.join(work, "back-" + os.path.basename(x["front"]))
                shutil.copyfile(x["back"], dst)
                lg.output(dst)
        lg.log("背面画好了：%d 张" % len(backs))
    except Exception as e:
        lg.log("背面没画成，只用正面做 3D：%s" % str(e)[-300:])

# ---------------- 3. 3D：每张立绘做成会动的 3D 公仔 ----------------
glbs = []
for k, f in enumerate(figs):
    gd, od = os.path.join(work, "gen%d" % k), os.path.join(work, "out%d" % k)
    os.makedirs(gd, exist_ok=True)
    os.makedirs(od, exist_ok=True)
    b = 0.4 + 0.55 * k / len(figs)
    lg.progress(b, "做第 %d/%d 个 3D 公仔（第一次要下约 12G 的 3D 模型）" % (k + 1, len(figs)))
    try:
        front = os.path.join(work, "figure-%d.png" % (k + 1))
        sh([VPY, "-m", "lao3d.run", "to3d", "--image", front, "--out", os.path.join(gd, "raw.glb"), "--hy", HY, "--quality", p.get("quality", "best"),
            "--cands", str(int(p.get("cands3d", 2)))] + (["--back", backs[front]] if front in backs else []),
           "做 3D", cwd=AI3D, prog=lambda x, m, b=b: lg.progress(b + 0.45 / len(figs) * x, m))
        r = sh([VPY, "-m", "lao3d.run", "build", "--src", os.path.join(gd, "raw.glb"), "--out", od], "绑骨骼、做脸", cwd=AI3D)
        g = os.path.join(od, "avatar.glb")
        if not os.path.exists(g):
            raise RuntimeError("没出 avatar.glb")
        dst = os.path.join(work, "avatar-%d.glb" % (k + 1))
        shutil.copyfile(g, dst)
        glbs.append(dst)
        if r.get("warn"):
            lg.log("第 %d 个的提醒：%s" % (k + 1, "；".join(map(str, r["warn"]))))
    except Exception as e:
        lg.log("第 %d 个没做成：%s" % (k + 1, str(e)[-300:]))
if not glbs:
    raise RuntimeError("一个 3D 公仔都没做成（看上面的日志）")
open(os.path.join(CACHE, "ready.txt"), "w").write("ok")
# 发布要固定个数的文件：做成了几个就用几个，不够的拿做成的补上
while len(glbs) < N:
    glbs.append(glbs[len(glbs) % max(1, len(glbs))])
info = os.path.join(work, "avatar-info.json")
json.dump({"count": len(set(glbs)), "photos": len(photos), "made": time.strftime("%Y-%m-%d %H:%M"), "clothes": p.get("clothes", "photo")}, open(info, "w"), ensure_ascii=False)
res = {"info": info, "mins": round((time.time() - t0) / 60, 1)}
for k in range(N):
    res["glb%d" % (k + 1)] = glbs[k]
    res["fig%d" % (k + 1)] = os.path.join(work, "figure-%d.png" % (k + 1)) if k < len(figs) else os.path.join(work, "figure-1.png")
lg.done(**res)
