# 捞捞 · 3D 形象工坊：命令行入口（捞捞PPT助手用整合包里的 Python 调它）
#   python -m lao3d.run check  [--hy 整合包]                         看环境：显卡、内存、装了哪些
#   python -m lao3d.run setup  [--hy 整合包]                         装缺的组件（国内自动用清华 pip 源、hf-mirror）
#   python -m lao3d.run stylize --photo 照片 [--style 参考图] --out 文件夹 [--n 3] [--quality best|fast] [--clothes guochao|photo|style]
#   python -m lao3d.run pick   --images 立绘1,立绘2,…                     立绘自己先挑一遍（太黑、头发挡下巴、被裁掉、头不够大的排后面）
#   python -m lao3d.run backs  --images 正面1,正面2 --out 文件夹           每张正面画一张背面（给 Hunyuan3D-2mv 用）
#   python -m lao3d.run to3d   --image 立绘 --out raw.glb --hy 整合包 [--back 背面] [--cands 2] [--quality best|fast] [--seed 1234]
#   python -m lao3d.run build  --src raw.glb --out 文件夹 [--smooth 1]    磨皮 + 绑骨骼 + 做脸（不用显卡）
#   python -m lao3d.run face   --out 文件夹 --hints '{"e1":[x,y],"e2":[x,y],"mouth":[x,y]}'   重新做脸
#   python -m lao3d.run talk-check / talk-setup --hy 整合包                  真人数字人（口型同步）的组件
#   python -m lao3d.run talk   --hy 整合包 --template 模板.mp4 --audio 配音.wav --out 出来.mp4 [--quality best|fast]
import argparse
import json
import os
import platform
import subprocess
import sys
import traceback

from .util import say, log, gpu_info, ram_gb, reachable, use_mirror

NUNCHAKU_VER = "1.0.1"


def _has(mod):
    try:
        __import__(mod)
        return True
    except Exception:
        return False


def check(hy):
    from .to3d import find_hy3dgen
    info = {"python": platform.python_version(), "exe": sys.executable, "platform": sys.platform, "ram": ram_gb(), "gpu": gpu_info(), "hy3dgen": find_hy3dgen(hy)}
    for m in ("numpy", "scipy", "cv2", "PIL", "torch", "diffusers", "transformers", "accelerate", "nunchaku", "bitsandbytes", "mmgp", "trimesh", "huggingface_hub"):
        info[m] = _has(m)
    try:
        import diffusers
        info["diffusers_ver"] = diffusers.__version__
        info["qwen_edit_plus"] = hasattr(diffusers, "QwenImageEditPlusPipeline")
    except Exception:
        info["qwen_edit_plus"] = False
    need = []
    if not all(info[m] for m in ("numpy", "scipy", "cv2", "PIL")):
        need.append("基础组件（numpy、scipy、opencv）")
    if not info["qwen_edit_plus"] or not info["nunchaku"]:
        need.append("画立绘的组件（diffusers 新版、nunchaku）")
    if not info["hy3dgen"]:
        need.append("Hunyuan3D-2 的代码（选对整合包文件夹）")
    if not info["mmgp"]:
        need.append("省显存组件 mmgp")
    info["texgen"] = bool(info["hy3dgen"]) and all(texgen_state(info["hy3dgen"]))
    if info["hy3dgen"] and not info["texgen"]:
        need.append("上色组件（custom_rasterizer、mesh_processor）")
    info["need"] = need
    info["ok_build"] = all(info[m] for m in ("numpy", "scipy", "cv2", "PIL"))
    info["ok_stylize"] = info["gpu"].get("cuda") and info["qwen_edit_plus"] and info["nunchaku"]
    info["ok_to3d"] = bool(info["gpu"].get("cuda") and info["hy3dgen"] and info["torch"])
    say(stage="check", p=1.0, msg="环境检查完了", done=True, info=info)
    return info


def _pip(args, index):
    cmd = [sys.executable, "-m", "pip", "install", "--disable-pip-version-check"] + (["-i", index] if index else []) + args
    log(" ".join(cmd))
    r = subprocess.run(cmd)
    if r.returncode != 0:
        raise RuntimeError("安装失败：" + " ".join(args))


def _import_ok(code, cwd=None):
    """在新的 Python 里试一下能不能 import（刚 pip 装上的、编译出来的 .pyd 要新进程才认得到）"""
    try:
        r = subprocess.run([sys.executable, "-c", code], cwd=cwd, capture_output=True, text=True, timeout=180)
        if r.returncode != 0:
            tail = (r.stderr or "").strip().splitlines()
            log("试 import 没成：" + (tail[-1][:300] if tail else "（没有输出）"))
        return r.returncode == 0
    except Exception as e:
        log("试 import 没成：%s" % e)
        return False


def _dr_dir(root):
    return os.path.join(root, "hy3dgen", "texgen", "differentiable_renderer")


def texgen_state(root):
    """上色要的两个编译组件在不在：(custom_rasterizer 能 import, mesh_processor 在 differentiable_renderer 文件夹里)"""
    r = _import_ok("import torch, custom_rasterizer")
    d = _dr_dir(root)
    m = os.path.isdir(d) and any(n.startswith("mesh_processor") and n.endswith((".pyd", ".so", ".py")) for n in os.listdir(d))
    return r, m


def _texgen(hy, index):
    """装上色组件：先用捞小智下好的（LAO3D_WHEEL_DIR，GitHub Actions 编好的），再找整合包自己编过的，最后才在本机现编（要 Visual Studio + CUDA Toolkit）"""
    import glob
    import shutil
    from .to3d import find_hy3dgen
    root = find_hy3dgen(hy)
    if not root:
        return
    r, m = texgen_state(root)
    if r and m:
        return
    say(stage="setup", p=0.9, msg="安装上色组件（custom_rasterizer）")
    wd = os.environ.get("LAO3D_WHEEL_DIR") or ""
    py = "cp%d%d" % sys.version_info[:2]
    if not r:
        cands = sorted(glob.glob(os.path.join(wd, "custom_rasterizer-*%s*.whl" % py))) if wd else []
        for base in (hy, root):
            cands += sorted(glob.glob(os.path.join(base, "**", "custom_rasterizer-*%s*.whl" % py), recursive=True))[:4]
        for w in cands:
            try:
                _pip(["--no-deps", "--force-reinstall", w], None)
            except Exception as e:
                log("装 %s 没成：%s" % (w, e))
                continue
            if _import_ok("import torch, custom_rasterizer"):
                r = True
                break
        if not r and shutil.which("nvcc") and shutil.which("cl"):
            say(stage="setup", p=0.92, msg="在这台电脑上编译上色组件（要几分钟）")
            try:
                _pip(["--no-build-isolation", "--no-deps", os.path.join(root, "hy3dgen", "texgen", "custom_rasterizer")], index)
                r = _import_ok("import torch, custom_rasterizer")
            except Exception as e:
                log("编译 custom_rasterizer 没成：%s" % e)
    if not m:
        d = _dr_dir(root)
        pyds = sorted(glob.glob(os.path.join(wd, "mesh_processor*%s*" % py))) if wd else []
        for f in pyds:
            shutil.copy2(f, d)
            if _import_ok("import mesh_processor", cwd=d):
                m = True
                break
        if not m and shutil.which("cl"):
            try:
                _pip(["pybind11"], index)
                subprocess.run([sys.executable, "setup.py", "build_ext", "--inplace"], cwd=d, check=True)
                m = _import_ok("import mesh_processor", cwd=d)
            except Exception as e:
                log("编译 mesh_processor 没成：%s" % e)
    if not (r and m):
        raise RuntimeError("NO_TEXGEN：上色组件没装上（%s）。捞小智会从 GitHub 下编好的；下不来的话检查网络后再点「装 3D 引擎」"
                           % "、".join(n for n, ok in (("custom_rasterizer", r), ("mesh_processor", m)) if not ok))


def _edit_plus_ok():
    # diffusers 是懒加载：版本对不上（比如 transformers 太新 / 太旧）时这里会直接报错，当成「没装好」重装
    try:
        return _has("diffusers") and hasattr(__import__("diffusers"), "QwenImageEditPlusPipeline")
    except Exception as e:
        log("画立绘的组件不能用，重装：%s" % str(e).splitlines()[-1][:200])
        return False


def setup(hy):
    index = None if reachable("https://pypi.org/simple/") else "https://pypi.tuna.tsinghua.edu.cn/simple"
    use_mirror()
    steps = [("基础组件", ["numpy", "scipy", "opencv-python", "pillow"], lambda: all(_has(m) for m in ("numpy", "scipy", "cv2", "PIL"))),
             ("diffusers 新版（画立绘用）", ["diffusers==0.36.0", "accelerate>=1.0", "huggingface_hub>=0.34,<1.0", "transformers>=4.57,<5"], _edit_plus_ok),
             ("4bit 读图（内存小时用）", ["bitsandbytes"], lambda: _has("bitsandbytes")),
             ("省显存组件 mmgp", ["mmgp==3.2.7"], lambda: _has("mmgp"))]
    for i, (name, pkgs, ok) in enumerate(steps):
        say(stage="setup", p=round(i / (len(steps) + 1), 2), msg="检查" + name)
        if not ok():
            say(stage="setup", p=round(i / (len(steps) + 1), 2), msg="安装" + name)
            _pip(pkgs, index)
    if not _has("nunchaku"):
        say(stage="setup", p=0.85, msg="安装 nunchaku（4bit 画图引擎）")
        import torch
        tv = ".".join(torch.__version__.split("+")[0].split(".")[:2])
        py = f"cp{sys.version_info.major}{sys.version_info.minor}"
        plat = "win_amd64" if sys.platform == "win32" else "linux_x86_64"
        whl = f"nunchaku-{NUNCHAKU_VER}+torch{tv}-{py}-{py}-{plat}.whl"
        from huggingface_hub import hf_hub_download
        try:
            f = hf_hub_download("nunchaku-tech/nunchaku", whl)
        except Exception as e:
            raise RuntimeError(f"没下到 {whl}（你的 PyTorch {tv}、Python {py} 可能还没有对应的版本）：{e}")
        _pip([f], index)
    _texgen(hy, index)
    say(stage="setup", p=1.0, msg="组件都装好了", done=True)
    return check(hy)


def _feat(v):
    if v and v.startswith("@") and os.path.exists(v[1:]):
        return open(v[1:], encoding="utf-8").read()
    return v or ""


def main(argv=None):
    ap = argparse.ArgumentParser(prog="lao3d")
    ap.add_argument("cmd", choices=["check", "setup", "stylize", "backs", "pick", "features", "judge", "refine", "to3d", "build", "face", "talk-check", "talk-setup", "talk"])
    ap.add_argument("--hy")
    ap.add_argument("--photo")
    ap.add_argument("--extra", help="老师的侧面 / 背面（视频里挑出来的），逗号隔开，画立绘时一起参考发型")
    ap.add_argument("--template")
    ap.add_argument("--audio")
    ap.add_argument("--style")
    ap.add_argument("--image")
    ap.add_argument("--src")
    ap.add_argument("--back", help="to3d：同一个公仔的背面立绘（有就用 Hunyuan3D-2mv，正面 + 背面一起长造型）")
    ap.add_argument("--images", help="backs / pick / judge / refine：几张立绘，逗号隔开")
    ap.add_argument("--features", help="stylize / refine：这位老师的特点（一段话；@文件 = 从文件读）")
    ap.add_argument("--more", help="stylize：同一位老师的另一张照片（一起看长相）")
    ap.add_argument("--fixes", help="refine：每张立绘最不像的地方（JSON 数组，和 --images 一一对应）")
    ap.add_argument("--out")
    ap.add_argument("--n", type=int, default=3)
    ap.add_argument("--quality", default="best", choices=["best", "fast"])
    ap.add_argument("--cands", type=int, default=1, help="to3d：用不同的随机种子做几个，自己查硬伤、留最好的（1～4）")
    ap.add_argument("--clothes", default="guochao", choices=["guochao", "photo", "style"])
    ap.add_argument("--seed", type=int)
    ap.add_argument("--hints")
    ap.add_argument("--smooth", type=float, default=1.0, help="磨皮力度：1 = 默认，2 = 磨得更狠，0 = 不磨")
    ap.add_argument("--keep-face", action="store_true", help="脸的贴图一点不改（只记下眼睛、嘴的位置，眨眼、说话那一下才画）")
    ap.add_argument("--tag", help="模型从哪儿来（写进 lao.src，比如 cloud）")
    a = ap.parse_args(argv)
    try:
        if a.cmd == "check":
            check(a.hy)
        elif a.cmd == "setup":
            setup(a.hy)
        elif a.cmd == "stylize" and os.environ.get("LAO3D_TEST_CANDS"):   # 测试用：没有显卡时拿现成的图当画好的
            import glob
            import shutil
            os.makedirs(a.out, exist_ok=True)
            outs = []
            for i, f in enumerate(sorted(glob.glob(os.path.join(os.environ["LAO3D_TEST_CANDS"], "*.png")))[: a.n]):
                g = os.path.join(a.out, f"cand_{i + 1}.png")
                shutil.copy(f, g)
                outs.append({"file": g, "seed": i})
                say(stage="stylize", p=round((i + 1) / a.n, 2), msg=f"第 {i + 1} 张画好了（测试）", cand=g)
            say(stage="stylize", p=1.0, msg="立绘画好了，挑一张", done=True, cands=outs)
        elif a.cmd == "to3d" and os.environ.get("LAO3D_TEST_RAW"):   # 测试用：拿现成的模型当生成的（逗号隔开几个 = 几个候选，照样查硬伤、留最好的）
            import shutil
            raws = os.environ["LAO3D_TEST_RAW"].split(",")
            if len(raws) == 1:
                shutil.copy(raws[0], a.out)
                say(stage="to3d", p=1.0, msg="3D 模型做好了（测试）", done=True, file=a.out)
            else:
                from .qc import rank
                ranked = rank(raws)
                shutil.copy(ranked[0][0], a.out)
                say(stage="to3d", p=1.0, msg="做了 %d 个，留了最好的那个（测试）" % len(raws), done=True, file=a.out, qc=[{"file": os.path.basename(f), **r} for f, r in ranked])
        elif a.cmd in ("features", "judge", "refine") and os.environ.get("LAO3D_TEST_CANDS"):   # 测试用：不用显卡
            import hashlib
            import shutil
            ims = [x for x in (a.images or "").split(",") if x]
            if a.cmd == "features":
                say(stage="likeness", p=1.0, msg="特点抓好了（测试）", done=True, features="发型：齐肩直发、空气刘海；眼镜：细黑框圆眼镜。最突出的三个特点：圆眼镜、空气刘海、笑起来眯眼")
            elif a.cmd == "judge":
                rs = []
                for f in ims:
                    h = int(hashlib.md5(open(f, "rb").read()).hexdigest()[:4], 16) % 7
                    tot = 3.0 + h + (1.5 if os.path.basename(f).startswith("fix_") else 0)
                    rs.append({"file": f, "total": min(10.0, tot), "hair": tot, "fix": "刘海改成空气刘海", "like": round(min(10.0, tot) / 10, 4)})
                say(stage="likeness", p=1.0, msg="评好了（测试）", done=True, judged=rs)
            else:
                os.makedirs(a.out, exist_ok=True)
                fx = json.loads(a.fixes or "[]")
                outs = []
                for i, f in enumerate(ims):
                    o = os.path.join(a.out, "fix_" + os.path.basename(f))
                    shutil.copy(f, o)
                    outs.append({"from": f, "file": o, "fix": fx[i] if i < len(fx) else ""})
                say(stage="refine", p=1.0, msg="改好了（测试）", done=True, refined=outs)
        elif a.cmd == "features":
            from .likeness import features
            say(stage="likeness", p=1.0, msg="特点抓好了", done=True, features=features([x for x in (a.photo or "").split(",") if x]))
        elif a.cmd == "judge":
            from .likeness import judge
            say(stage="likeness", p=1.0, msg="评好了", done=True, judged=judge(a.photo, [x for x in (a.images or "").split(",") if x]))
        elif a.cmd == "refine":
            from .stylize import refine
            ims = [x for x in (a.images or "").split(",") if x]
            fx = json.loads(a.fixes or "[]")
            outs = refine(a.photo, [(f, fx[i] if i < len(fx) else "") for i, f in enumerate(ims)], a.out, quality=a.quality, features=_feat(a.features))
            say(stage="refine", p=1.0, msg="改好了", done=True, refined=outs)
        elif a.cmd == "pick":
            from .pick import rank
            ranked = rank([f for f in (a.images or "").split(",") if f])
            say(stage="pick", p=1.0, msg="立绘挑好了", done=True, ranked=[{"file": f, **r} for f, r in ranked])
        elif a.cmd == "backs" and os.environ.get("LAO3D_TEST_CANDS"):   # 测试用：正面直接复制一份当背面
            import shutil
            os.makedirs(a.out, exist_ok=True)
            outs = []
            for f in [x for x in (a.images or "").split(",") if x]:
                o = os.path.join(a.out, "back_" + os.path.basename(f))
                shutil.copy(f, o)
                outs.append({"front": f, "back": o})
            say(stage="views", p=1.0, msg="背面画好了（测试）", done=True, backs=outs)
        elif a.cmd == "backs":
            from .stylize import backs
            outs = backs([f for f in (a.images or "").split(",") if f], a.out, quality=a.quality, seed=1234 if a.seed is None else a.seed)
            say(stage="views", p=1.0, msg="背面画好了", done=True, backs=outs)
        elif a.cmd == "stylize":
            from .stylize import run
            extra = [f for f in (a.extra or "").split(",") if f and os.path.exists(f)]
            outs = run(a.photo, a.style, a.out, n=a.n, quality=a.quality, clothes=a.clothes, seed=a.seed, extra=extra, features=_feat(a.features), more=a.more)
            say(stage="stylize", p=1.0, msg="立绘画好了，挑一张", done=True, cands=outs)
        elif a.cmd == "to3d":
            from .to3d import run
            f = run(a.image, a.out, a.hy, quality=a.quality, seed=1234 if a.seed is None else a.seed, cands=a.cands, back=a.back)
            say(stage="to3d", p=1.0, msg="3D 模型做好了", done=True, file=f)
        elif a.cmd == "build":
            from .build import build
            build(a.src, a.out, json.loads(a.hints) if a.hints else None, smooth=a.smooth, keep_face=a.keep_face, tag=a.tag)
        elif a.cmd == "face":
            from .build import face
            face(a.out, json.loads(a.hints) if a.hints else None)
        elif a.cmd == "talk-check":
            from .talk import check as tcheck
            say(stage="talk-check", p=1.0, msg="检查完了", done=True, info=tcheck(a.hy))
        elif a.cmd == "talk-setup":
            from .talk import setup as tsetup
            tsetup(a.hy)
        elif a.cmd == "talk" and os.environ.get("LAO3D_TEST_TALK"):   # 测试用：没有显卡时把模板接到配音那么长当做好的
            from .talk import read_frames, read_wav, write_frames, pingpong, SR, FPS
            tf = read_frames(a.template)
            n = int(len(read_wav(a.audio)) / SR * FPS) + 1
            write_frames(a.out, [tf[k] for k in pingpong(len(tf), 0, n)])
            say(stage="talk", p=1.0, msg="真人讲解视频做好了（测试）", done=True, file=a.out)
        elif a.cmd == "talk":
            from .talk import run as trun
            trun(a.hy, a.template, a.audio, a.out, quality=a.quality)
        return 0
    except Exception as e:
        traceback.print_exc()
        msg = str(e) or e.__class__.__name__
        if "out of memory" in msg.lower():
            msg = "显存不够了（关掉别的占显卡的程序再试；或者选「快」）：" + msg
        elif any(w in msg for w in ("local_files_only", "from the Hub", "fetch metadata", "Couldn't connect", "couldn't connect", "Connection", "SSLError", "Max retries")):
            msg = ("下载模型时连不上模型网站（Hugging Face 和国内镜像 hf-mirror.com 都没连上，本机也还没下好）："
                   "检查网络，关掉代理 / VPN 再试，或者换个网络；画 Q版立绘可以先装好「AI 引擎」（任务向导第 4 步，模型从国内存储下）就不走这条路了。原始错误：" + msg[:300])
        say(stage=a.cmd, error=msg)
        return 1


if __name__ == "__main__":
    sys.exit(main())
