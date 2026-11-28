"""演说人的轻量版（比如 speaker-zhao-lite：赵老师；params.modelOf 是哪位演说人的完整版）：把这位的声音「蒸馏」成一个 CPU 就能实时念的小模型
为什么：GPT-SoVITS 念得好，但要显卡、启动要几十秒、几个 G——教务室的低配电脑上没法实时对话。
怎么做（都在租来的显卡上，一次 4～8 小时）：
  1. 教材：公开录音 AISHELL-3（Apache-2.0）的文字稿 + 录音稿 + 校园常用句，挑只有汉字的句子，拼成 12～40 字一句
  2. 念：用这位演说人已经发布的完整版（GPT-SoVITS）把几千句念出来（两个念句子的服务同时念）
  3. 筛：识别回文字，错字多的、长短不对的扔掉——小模型只学念对了的
  4. 训：icefall 的 Matcha-TTS（Apache-2.0，从头训，不用标贝那些「仅限非商业」的数据），22050Hz
  5. 导出 ONNX，配上 vocos 声码器、文字转拼音的词典和读数字日期的规则（sherpa-onnx 自带的，Apache-2.0）
  6. 在 CPU 上实测：念几句试听、算一句要多久（RTF）、识别回文字把关；过了才发布
老师端（捞小智 / 捞捞算力 / 调度中心）用 sherpa-onnx 在 CPU 上念：不用显卡、1 秒内起来、一句话零点几秒
念过的教材、训到一半的模型都留在本机缓存里：中途断了（关机、换卡）下次接着来，不从头念、不从头训
"""
# needs: gsv
import concurrent.futures
import glob
import gzip
import hashlib
import json
import os
import random
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import wave

import lg

t = lg.task()
p = t["job"]["params"]
work = lg.work_dir()
G = t.get("gsv") or {}
GD, PY = G.get("dir"), G.get("python")
if not GD or not PY:
    raise RuntimeError("没拿到 GPT-SoVITS 的位置")
FF = G.get("ffmpegCmd") or [G.get("ffmpeg") or "ffmpeg"]
files = t.get("files") or {}
t0 = time.time()
for k in ("m_gpt", "m_sovits", "m_ref"):
    if not files.get(k):
        raise RuntimeError("没拿到已经发布的完整版声音（%s 的 %s）：先训好、发布它再来" % (p.get("modelOf"), k))
# 是哪一版捞捞声音念的：换了一版就重新念（缓存按它分开放）
with open(files["m_gpt"], "rb") as fh:
    TAG = hashlib.md5(fh.read(4 << 20)).hexdigest()[:10]
CACHE = lg.cache_dir("voice-lite")
CORPUS = os.path.join(CACHE, "corpus-" + TAG)
os.makedirs(os.path.join(CORPUS, "wav"), exist_ok=True)
ENV = dict(os.environ, PYTHONIOENCODING="utf-8", PYTHONUTF8="1", CUDA_VISIBLE_DEVICES="0", _CUDA_VISIBLE_DEVICES="0", hz="25hz", is_half="True",
           PYTHONPATH=os.pathsep.join([GD, os.path.join(GD, "GPT_SoVITS")]))
_ffd = [os.path.dirname(x) for x in [G.get("ffmpeg") or ""] if x and os.path.isabs(x)]
ENV["PATH"] = os.pathsep.join(_ffd + [GD, ENV.get("PATH", "")])
PIP = ["https://pypi.tuna.tsinghua.edu.cn/simple", "https://mirrors.aliyun.com/pypi/simple", "https://pypi.org/simple"]


def sh(args, env=None, label="", cwd=None, timeout=None):
    lg.log("运行：%s" % " ".join(os.path.basename(str(a)) if i < 2 else str(a) for i, a in enumerate(args))[:240])
    pr = subprocess.Popen([str(a) for a in args], cwd=cwd or GD, env=env or ENV, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace")
    tail, last = [], 0.0
    t_ = time.time()
    for line in pr.stdout:
        line = line.rstrip()
        tail = (tail + [line])[-40:]
        if line and time.time() - last > 15:
            last = time.time()
            lg.log("%s：%s" % (label, line[-200:]))
        if timeout and time.time() - t_ > timeout:
            pr.kill()
            break
    rc = pr.wait()
    if rc != 0:
        raise RuntimeError("%s失败（退出码 %d）：\n%s" % (label, rc, "\n".join(tail[-12:])))
    return tail


def secs(f):
    try:
        with wave.open(f) as w:
            return w.getnframes() / float(w.getframerate())
    except Exception:
        return 0.0


def turbo_env():
    """AutoDL 的学术加速（连 GitHub 用）：只给 git / 下载 GitHub 的那几步用；pip 走清华源不用它（开了反而慢）"""
    env = dict(ENV)
    try:
        for ln in open("/etc/network_turbo", encoding="utf-8", errors="replace"):
            m = re.search(r"export\s+(\w+)=(\S+)", ln)
            if m and m.group(1).lower() in ("http_proxy", "https_proxy"):
                env[m.group(1)] = m.group(2).strip("\"'")
    except Exception:
        pass
    return env


def gh_urls(url):
    return ["https://ghfast.top/" + url, "https://gh-proxy.com/" + url, url]


def gh_download(url, dest, note):
    if os.path.exists(dest) and os.path.getsize(dest) > 0:
        return dest
    try:
        return lg.download(gh_urls(url), dest, note)
    except Exception:
        # 加速镜像都不通：开学术加速直连 GitHub 再试一次
        e_ = turbo_env()
        if e_.get("http_proxy") or e_.get("https_proxy"):
            subprocess.run(["curl", "-fL", "--retry", "3", "-o", dest + ".part", url], env=e_, check=True)
            os.replace(dest + ".part", dest)
            return dest
        raise


# ---------------- 0. 训练要用的 Python 包 ----------------
lg.progress(0.01, "准备训练小模型要用的 Python 包")
STUB = os.path.join(CACHE, "stubs")
os.makedirs(os.path.join(STUB, "k2"), exist_ok=True)
# icefall 的 TTS 只用 k2 把几句话的编号补齐成一样长（RaggedTensor.pad）；k2 没有合适的安装包，这里放一个替身（只实现用到的那一点）
with open(os.path.join(STUB, "k2", "__init__.py"), "w", encoding="utf-8") as fh:
    fh.write('''"""k2 的替身：icefall 的 Matcha-TTS 训练只用到 RaggedTensor（把几句话的编号补齐成一样长）"""
import torch
from . import version
with_cuda = False


class _Shape:
    def __init__(self, lens):
        self._lens = lens

    def row_splits(self, axis):
        out = [0]
        for n in self._lens:
            out.append(out[-1] + n)
        return torch.tensor(out, dtype=torch.int32)


class RaggedTensor:
    def __init__(self, data, *a, **k):
        self._rows = [list(map(int, x)) for x in data]
        self.shape = _Shape([len(x) for x in self._rows])
        self._dev = None

    def to(self, device):
        self._dev = device
        return self

    def pad(self, mode="constant", padding_value=0):
        n = max([len(x) for x in self._rows] + [1])
        t = torch.full((len(self._rows), n), padding_value, dtype=torch.int64)
        for i, r in enumerate(self._rows):
            if r:
                t[i, :len(r)] = torch.tensor(r, dtype=torch.int64)
        return t.to(self._dev) if self._dev is not None else t


class _Any:
    def __init__(self, *a, **k):
        pass


def __getattr__(name):   # 类型标注里的 k2.Fsa、k2.RaggedShape……：随便给个类，不会真的用到
    return _Any
''')
with open(os.path.join(STUB, "k2", "version.py"), "w", encoding="utf-8") as fh:
    fh.write('__version__ = "0.0-stub"\n__build_type__ = "stub"\n__git_sha1__ = ""\n__git_date__ = ""\n')
# 中文全是拼音，不用 espeak 念英文：piper_phonemize 也放替身（遇到不认识的词就跳过）
with open(os.path.join(STUB, "piper_phonemize.py"), "w", encoding="utf-8") as fh:
    fh.write("def phonemize_espeak(text, lang):\n    return []\n")

NEED = {"lhotse": "lhotse", "kaldialign": "kaldialign", "sentencepiece": "sentencepiece", "pypinyin": "pypinyin", "jieba": "jieba",
        "tacotron_cleaner": "tacotron-cleaner", "diffusers": "diffusers", "conformer": "conformer", "einops": "einops", "onnx": "onnx",
        "onnxruntime": "onnxruntime", "sherpa_onnx": "sherpa-onnx", "Cython": "Cython", "tensorboard": "tensorboard", "soundfile": "soundfile",
        "librosa": "librosa", "matplotlib": "matplotlib"}
miss_ = subprocess.run([PY, "-c", "import importlib.util,sys;print(' '.join(m for m in sys.argv[1:] if importlib.util.find_spec(m) is None))"] + list(NEED),
                       capture_output=True, text=True, env=ENV).stdout.split()
if miss_:
    # 显卡版 PyTorch 不能被 pip 顺手换掉（换成别的版本显卡就用不了）：把现在的版本钉住
    frz = subprocess.run([PY, "-m", "pip", "freeze"], capture_output=True, text=True, env=ENV).stdout.splitlines()
    pin = os.path.join(CACHE, "pin.txt")
    with open(pin, "w") as fh:
        fh.write("\n".join(x for x in frz if re.match(r"^(torch|torchvision|torchaudio|numpy)==", x)) + "\n")
    lg.log("要装：%s" % " ".join(NEED[m] for m in miss_))
    err_ = None
    for idx in PIP:
        try:
            sh([PY, "-m", "pip", "install", "-i", idx, "-c", pin] + [NEED[m] for m in miss_], label="装 Python 包", cwd=work)
            err_ = None
            break
        except RuntimeError as e:
            err_ = e
    if err_:
        raise err_

# ---------------- 1. 教材：要念的句子 ----------------
lg.progress(0.03, "准备教材（要念的句子）")
OK_CH = re.compile(r"^[一-鿿，。！？、；：]+$")


def clean_text(s):
    s = re.sub(r"\s+", "", str(s))
    s = s.replace(",", "，").replace(".", "。").replace("?", "？").replace("!", "！").replace(";", "；").replace(":", "：")
    s = s.replace("；", "，").replace("：", "，").replace("、", "，")
    return s


def aishell_lines():
    """AISHELL-3 的文字稿（只要字，不要拼音）：本机缓存里有就用，没有就从 hf-mirror 下（几 M）"""
    cands = [os.path.join(lg.cache_dir("aishell3-base"), "train", "content.txt"), os.path.join(lg.cache_dir("aishell3-laolao"), "content-all.txt"),
             os.path.join(lg.cache_dir("aishell3-laolao"), "content.txt"), os.path.join(CACHE, "aishell3-content.txt")]
    f = next((c for c in cands if os.path.exists(c) and os.path.getsize(c) > 100000), None)
    if not f:
        bases = ["https://hf-mirror.com/datasets/AISHELL/AISHELL-3/resolve/main", "https://huggingface.co/datasets/AISHELL/AISHELL-3/resolve/main"]
        f = lg.download([b + "/train/content.txt" for b in bases], cands[-1], "下载 AISHELL-3 的文字稿")
    out = []
    for ln in open(f, encoding="utf-8", errors="replace"):
        parts = ln.strip().split("\t")
        if len(parts) < 2:
            continue
        toks = parts[1].split()
        s = "".join(toks[0::2])
        if s and re.match(r"^[一-鿿]+$", s):
            out.append(s)
    return out


texts_f = os.path.join(CORPUS, "texts.json")
if os.path.exists(texts_f):
    TEXTS = json.load(open(texts_f, encoding="utf-8"))
else:
    rnd = random.Random(20261128)
    base_ = [clean_text(x) for x in (p.get("script") or []) + (p.get("extraTexts") or [])]
    # 校园、讲题常用的话（数字都写成汉字：教材里的字和念出来的音要一一对上）
    nums = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二", "二十", "三十五", "四十八", "六十", "一百", "二百七十三"]
    days = ["周一", "周二", "周三", "周四", "周五", "星期六", "星期天"]
    subj = ["高等数学", "线性代数", "大学英语", "程序设计", "数据结构", "大学物理", "思想政治", "体育", "概率论", "离散数学"]
    room = ["一号教学楼", "二号教学楼", "图书馆", "实验楼", "体育馆", "行政楼"]
    for _ in range(int(p.get("campusTexts", 600))):
        a, b, c, d = rnd.choice(nums), rnd.choice(days), rnd.choice(subj), rnd.choice(room)
        base_.append(rnd.choice([
            "%s下午第%s节是%s，在%s上课。" % (b, a, c, d), "这道题的答案是%s，我们再检查一遍。" % a, "%s的作业一共有%s道题，%s之前交。" % (c, a, b),
            "你可以去%s办这件事，记得带上学生证。" % d, "这一章一共%s个知识点，我们先讲最重要的。" % a, "这次%s考试，全班平均分是%s分。" % (c, a),
            "%s的教室换到了%s，别走错了。" % (c, d), "好的，我帮你把%s的课表整理一下。" % b, "这个问题可以分成%s步来想。" % a]))
    ai = aishell_lines()
    rnd.shuffle(ai)
    # 公开录音的句子很短：两三句拼成一句（中间用逗号，最后句号），12～40 字
    i = 0
    while i < len(ai) and len(base_) < int(p.get("maxTexts", 9000)):
        k_ = rnd.choice([1, 2, 2, 3])
        seg = ai[i:i + k_]
        i += k_
        s = "，".join(seg) + rnd.choice(["。", "。", "。", "！", "？"] if k_ > 1 else ["。"])
        if 8 <= len(s) <= 44:
            base_.append(s)
    seen, TEXTS = set(), []
    for s in base_:
        s = s.strip("，")
        if not s or not OK_CH.match(s) or s in seen or len(s) < 4:
            continue
        seen.add(s)
        TEXTS.append(s)
    json.dump(TEXTS, open(texts_f, "w", encoding="utf-8"), ensure_ascii=False)
lg.log("教材：%d 句（录音稿、校园常用句、公开录音的文字稿拼起来的；只要汉字的句子）" % len(TEXTS))

# ---------------- 2. 念：用捞捞的声音（GPT-SoVITS）把教材念出来 ----------------
WANT = float(p.get("hours", 8)) * 3600
DONE_F = os.path.join(CORPUS, "done.jsonl")
done = {}
if os.path.exists(DONE_F):
    for ln in open(DONE_F, encoding="utf-8"):
        try:
            r = json.loads(ln)
            if os.path.exists(r["file"]):
                done[r["id"]] = r
        except Exception:
            pass
have = sum(r["dur"] for r in done.values())
lg.log("以前念好的：%d 句、%.1f 小时（接着念）" % (len(done), have / 3600))

prompt = ""
try:
    prompt = open(files["m_reftext"], encoding="utf-8").read().strip()
except Exception:
    pass
vp = {}
try:
    vp = json.load(open(files["m_params"], encoding="utf-8")) if files.get("m_params") else {}
except Exception:
    pass


class Api:
    """GPT-SoVITS 的念句子服务（api_v2）"""
    def __init__(self, n):
        s = socket.socket()
        s.bind(("127.0.0.1", 0))
        self.port = s.getsockname()[1]
        s.close()
        self.logf = os.path.join(work, "api_v2-%d.log" % n)
        self.proc = subprocess.Popen([PY, "-s", "api_v2.py", "-a", "127.0.0.1", "-p", str(self.port)], cwd=GD, env=ENV, stdout=open(self.logf, "ab"), stderr=subprocess.STDOUT)
        self.base = "http://127.0.0.1:%d" % self.port
        for _ in range(600):
            try:
                urllib.request.urlopen(self.base + "/docs", timeout=2).read(10)
                break
            except Exception:
                if self.proc.poll() is not None:
                    raise RuntimeError("念句子的服务（api_v2）没起来：\n" + "\n".join(open(self.logf, encoding="utf-8", errors="replace").read().splitlines()[-8:]))
                time.sleep(0.5)
        for k, v in (("set_gpt_weights", files["m_gpt"]), ("set_sovits_weights", files["m_sovits"])):
            urllib.request.urlopen(self.base + "/%s?weights_path=%s" % (k, urllib.parse.quote(v)), timeout=300).read()

    def tts(self, text, out):
        body = {"text": text, "text_lang": "zh", "ref_audio_path": files["m_ref"], "prompt_text": prompt, "prompt_lang": "zh", "text_split_method": "cut0",
                "media_type": "wav", "speed_factor": float(vp.get("speed", 1.0)), **{k: vp[k] for k in ("temperature", "top_p", "top_k") if k in vp}}
        req = urllib.request.Request(self.base + "/tts", data=json.dumps(body).encode("utf-8"), headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=300) as r:
                b = r.read()
        except urllib.error.HTTPError as e:
            raise RuntimeError("HTTP %d：%s" % (e.code, e.read().decode("utf-8", "replace")[:300]))
        if b[:4] != b"RIFF" or len(b) < 8000:
            return None
        with open(out, "wb") as fh:
            fh.write(b)
        return out

    def close(self):
        try:
            self.proc.kill()
            self.proc.wait(timeout=30)
        except Exception:
            pass


todo = [(i, s) for i, s in enumerate(TEXTS) if "t%05d" % i not in done]
# 念多一点：识别把关时会扔掉一些
if have < WANT * float(p.get("overshoot", 1.15)) and todo:
    nw = max(1, int(p.get("synthWorkers", 2)))
    lg.progress(0.05, "起 %d 个念句子的服务（用 %s 的完整版）" % (nw, p.get("modelOf")))
    apis = [Api(n) for n in range(nw)]
    lock = threading.Lock()
    stat = {"n": 0, "bad": 0, "have": have, "t": time.time()}
    stop = threading.Event()

    def one(api, i, s):
        if stop.is_set():
            return
        raw = os.path.join(work, "raw-%05d.wav" % i)
        out = os.path.join(CORPUS, "wav", "t%05d.wav" % i)
        try:
            if not api.tts(s, raw):
                raise RuntimeError("念出来是空的")
            # 22050Hz、单声道、16 位（小模型和声码器都是 22050Hz）
            subprocess.run(FF + ["-y", "-v", "error", "-i", raw, "-ac", "1", "-ar", "22050", "-sample_fmt", "s16", out], check=True, cwd=work)
            d = secs(out)
        except Exception as e:
            with lock:
                stat["bad"] += 1
                if stat["bad"] <= 5:
                    lg.log("这一句没念成（%s）：%s" % (str(e)[:160], s))
            return
        finally:
            try:
                os.remove(raw)
            except OSError:
                pass
        with lock:
            rec = {"id": "t%05d" % i, "text": s, "file": out, "dur": round(d, 3)}
            done[rec["id"]] = rec
            with open(DONE_F, "a", encoding="utf-8") as fh:
                fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
            stat["n"] += 1
            stat["have"] += d
            if stat["have"] >= WANT * float(p.get("overshoot", 1.15)):
                stop.set()
            if stat["n"] % 50 == 0:
                sp = stat["n"] / max(1, time.time() - stat["t"])
                lg.progress(0.05 + 0.3 * min(1, stat["have"] / WANT), "用完整版念教材：%.1f / %.1f 小时（%d 句，每分钟 %.0f 句）" % (stat["have"] / 3600, WANT / 3600, len(done), sp * 60))

    try:
        q = list(todo)
        qlock = threading.Lock()

        def runner(api):
            while not stop.is_set():
                with qlock:
                    if not q:
                        return
                    i, s = q.pop(0)
                one(api, i, s)

        ths = [threading.Thread(target=runner, args=(a,), daemon=True) for a in apis]
        for th in ths:
            th.start()
        for th in ths:
            th.join()
    finally:
        for a in apis:
            a.close()
    have = sum(r["dur"] for r in done.values())
    lg.log("念好了：%d 句、%.1f 小时（没念成 %d 句）" % (len(done), have / 3600, stat["bad"]))
if have < 1800:
    raise RuntimeError("念出来的教材太少（%.1f 分钟）：小模型学不会" % (have / 60))

# ---------------- 3. 筛：识别回文字，念错的、长短不对的扔掉 ----------------
_CN_NUM = {"零": 0, "〇": 0, "一": 1, "二": 2, "两": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}
_CN_UNIT = {"十": 10, "百": 100, "千": 1000, "万": 10000}


def _cn2num(m):
    w = m.group(0)
    if len(w) == 1 and w not in _CN_UNIT:
        return w
    if not any(c in _CN_UNIT for c in w):
        return "".join(str(_CN_NUM[c]) for c in w)
    total, sec, num = 0, 0, 0
    for c in w:
        if c in _CN_NUM:
            num = _CN_NUM[c]
        elif c == "万":
            total += (sec + num) * 10000
            sec, num = 0, 0
        else:
            sec += (num or 1) * _CN_UNIT[c]
            num = 0
    return str(total + sec + num)


def _norm(s):
    s = re.sub(r"[零〇一二两三四五六七八九十百千万]+", _cn2num, str(s))
    return re.sub(r"[^一-鿿A-Za-z0-9]", "", s).lower()


def _cer(a, b):
    a, b = _norm(a), _norm(b)
    if not a:
        return 0.0
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i] + [0] * len(b)
        for j, cb in enumerate(b, 1):
            cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb))
        prev = cur
    return prev[-1] / float(len(a))


ASR_F = os.path.join(CORPUS, "asr.json")
heard = json.load(open(ASR_F, encoding="utf-8")) if os.path.exists(ASR_F) else {}
need_asr = [r for r in done.values() if r["id"] not in heard]
if need_asr:
    lg.progress(0.36, "把念好的 %d 句识别回文字（看念对没有）" % len(need_asr))
    ad, ao = os.path.join(work, "asr_in"), os.path.join(work, "asr_out")
    for d_ in (ad, ao):
        shutil.rmtree(d_, ignore_errors=True)
        os.makedirs(d_)
    for r in need_asr:
        try:
            os.link(r["file"], os.path.join(ad, r["id"] + ".wav"))
        except OSError:
            shutil.copyfile(r["file"], os.path.join(ad, r["id"] + ".wav"))
    _cmd = [PY, "-s", os.path.join(GD, "tools", "asr", "funasr_asr.py"), "-i", ad, "-o", ao, "-s", "large", "-l", "zh"]
    try:
        sh(_cmd + ["-p", "float16"], label="识别")
    except RuntimeError:
        sh(_cmd + ["-p", "float32"], env=dict(ENV, CUDA_VISIBLE_DEVICES="", _CUDA_VISIBLE_DEVICES=""), label="识别（CPU）")
    for f in glob.glob(os.path.join(ao, "*.list")):
        for ln in open(f, encoding="utf-8"):
            a_ = ln.rstrip("\n").split("|")
            if len(a_) >= 4:
                heard[os.path.basename(a_[0]).rsplit(".", 1)[0]] = a_[3]
    json.dump(heard, open(ASR_F, "w", encoding="utf-8"), ensure_ascii=False)

MAXC = float(p.get("corpusMaxCer", 0.1))
good, why = [], {"错字多": 0, "长短不对": 0, "没识别出来": 0}
for r in done.values():
    h = heard.get(r["id"])
    n = len(_norm(r["text"]))
    if h is None:
        why["没识别出来"] += 1
        continue
    if not (1.0 <= r["dur"] <= 15.0) or not (2.0 <= n / max(r["dur"], 0.1) <= 8.5):
        why["长短不对"] += 1
        continue
    if _cer(r["text"], h) > MAXC:
        why["错字多"] += 1
        continue
    good.append(r)
good.sort(key=lambda r: r["id"])
ghours = sum(r["dur"] for r in good) / 3600
lg.log("把关：%d 句里留下 %d 句、%.1f 小时（扔掉：%s）" % (len(done), len(good), ghours, "、".join("%s %d" % kv for kv in why.items() if kv[1])))
if ghours < float(p.get("minHours", 2)):
    raise RuntimeError("念对了的只有 %.1f 小时，不够训练（至少 %s 小时）" % (ghours, p.get("minHours", 2)))

# ---------------- 4. icefall 的 Matcha-TTS 训练代码 + 数据 ----------------
lg.progress(0.4, "拿 icefall 的 Matcha-TTS 训练代码")
ICE = os.path.join(CACHE, "icefall")
if not os.path.exists(os.path.join(ICE, "egs", "baker_zh", "TTS", "matcha", "train.py")):
    shutil.rmtree(ICE, ignore_errors=True)
    err_ = None
    for u in ["https://github.com/k2-fsa/icefall", "https://ghfast.top/https://github.com/k2-fsa/icefall", "https://gitclone.com/github.com/k2-fsa/icefall"]:
        try:
            sh(["git", "clone", "--depth", "1", u, ICE], env=turbo_env() if u.startswith("https://github.com") else ENV, label="下载训练代码", cwd=CACHE, timeout=1200)
            err_ = None
            break
        except Exception as e:
            err_ = e
            shutil.rmtree(ICE, ignore_errors=True)
    if err_:
        raise RuntimeError("icefall 的代码下不下来：%s" % err_)
TTS = os.path.join(ICE, "egs", "baker_zh", "TTS")
IENV = dict(ENV, PYTHONPATH=os.pathsep.join([STUB, ICE]), PROTOCOL_BUFFERS_PYTHON_IMPLEMENTATION="python")
MA = os.path.join(ICE, "egs", "ljspeech", "TTS", "matcha", "monotonic_align")
if not glob.glob(os.path.join(MA, "core*.so")) and not glob.glob(os.path.join(MA, "core*.pyd")):
    sh([PY, "setup.py", "build_ext", "--inplace"], env=IENV, label="编译对齐模块", cwd=MA)

DATA = os.path.join(TTS, "data")
SIG = hashlib.md5(("|".join(r["id"] for r in good) + TAG).encode()).hexdigest()[:10]   # 数据变了（多念了、筛的标准变了）就重新准备
os.makedirs(os.path.join(DATA, "manifests"), exist_ok=True)
os.makedirs(os.path.join(DATA, "fbank"), exist_ok=True)
sigf = os.path.join(DATA, "sig.txt")
if not os.path.exists(sigf) or open(sigf).read().strip() != SIG:
    lg.progress(0.42, "准备训练数据：拼音、声音特征（%d 句）" % len(good))
    for f in glob.glob(os.path.join(DATA, "fbank", "*")) + glob.glob(os.path.join(DATA, "manifests", "*")):
        shutil.rmtree(f, ignore_errors=True) if os.path.isdir(f) else os.remove(f)
    if not os.path.exists(os.path.join(DATA, "tokens.txt")):
        sh([PY, "./local/generate_tokens.py", "--tokens", "data/tokens.txt"], env=IENV, label="拼音表", cwd=TTS)
    lst = os.path.join(work, "good.json")
    json.dump([{"id": r["id"], "file": r["file"], "text": r["text"]} for r in good], open(lst, "w", encoding="utf-8"), ensure_ascii=False)
    mk = os.path.join(work, "mk_manifest.py")
    with open(mk, "w", encoding="utf-8") as fh:
        fh.write(r'''# 念好的教材 → lhotse 的清单（和标贝那份一样的格式和文件名，icefall 的训练代码不用改）
import json, sys, os
sys.path.insert(0, os.path.join(os.getcwd(), "local"))
from convert_text_to_tokens import split_text
from pypinyin import Style, lazy_pinyin
from lhotse import CutSet, Recording, RecordingSet, SupervisionSegment, SupervisionSet
rows = json.load(open(sys.argv[1], encoding="utf-8"))
recs, sups = [], []
for r in rows:
    rec = Recording.from_file(r["file"], recording_id=r["id"])
    recs.append(rec)
    sups.append(SupervisionSegment(id=r["id"], recording_id=r["id"], start=0.0, duration=rec.duration, channel=0, text=r["text"], language="Chinese", speaker="laolao"))
cuts = CutSet.from_manifests(recordings=RecordingSet.from_recordings(recs), supervisions=SupervisionSet.from_segments(sups))
out = []
for c in cuts:
    c.tokens = lazy_pinyin(split_text(c.supervisions[0].text), style=Style.TONE3, tone_sandhi=True)
    out.append(c)
CutSet.from_cuts(out).to_file("data/manifests/baker_zh_cuts.jsonl.gz")
print("cuts", len(out))
''')
    sh([PY, mk, lst], env=IENV, label="清单", cwd=TTS)
    # 声音特征在 CPU 上算（几个进程一起算时，子进程里用显卡会报「CUDA 不能在 fork 出来的进程里初始化」）
    sh([PY, "./local/compute_fbank_baker_zh.py", "--num-jobs", str(int(p.get("fbankJobs", 8)))], env=dict(IENV, CUDA_VISIBLE_DEVICES=""), label="声音特征", cwd=TTS)
    sp_ = os.path.join(work, "split.py")
    with open(sp_, "w", encoding="utf-8") as fh:
        fh.write(r'''from lhotse import load_manifest, CutSet
c = load_manifest("data/fbank/baker_zh_cuts.jsonl.gz").to_eager()
cuts = list(c)
nv = min(200, max(20, len(cuts) // 30))
CutSet.from_cuts(cuts[:-nv]).to_file("data/fbank/baker_zh_cuts_train.jsonl.gz")
CutSet.from_cuts(cuts[-nv:][: nv // 2]).to_file("data/fbank/baker_zh_cuts_valid.jsonl.gz")
CutSet.from_cuts(cuts[-nv:][nv // 2:]).to_file("data/fbank/baker_zh_cuts_test.jsonl.gz")
print("train", len(cuts) - nv, "valid/test", nv)
''')
    sh([PY, sp_], env=IENV, label="分训练 / 验证", cwd=TTS)
    sh([PY, "./local/compute_fbank_statistics.py", "data/fbank/baker_zh_cuts_train.jsonl.gz", "data/fbank/cmvn.json"], env=IENV, label="特征均值方差", cwd=TTS)
    with open(sigf, "w") as fh:
        fh.write(SIG)

# ---------------- 5. 训：Matcha-TTS 从头训（一段一段训，每段存档；断了下次接着训）----------------
EXP = os.path.join(TTS, "matcha", "exp-laolao-" + SIG)
os.makedirs(EXP, exist_ok=True)


def last_epoch():
    ns = [int(m.group(1)) for f in os.listdir(EXP) for m in [re.match(r"epoch-(\d+)\.pt$", f)] if m]
    return max(ns) if ns else 0


EPOCHS = int(p.get("epochs", 1500))
BUDGET = float(p.get("trainHours", 6)) * 3600
CHUNK = int(p.get("chunk", 50))
tr0 = time.time()
while last_epoch() < EPOCHS and time.time() - tr0 < BUDGET:
    st = last_epoch() + 1
    to = min(EPOCHS, st + CHUNK - 1)
    lg.progress(0.45 + 0.4 * (st - 1) / EPOCHS, "训练小模型：第 %d～%d 轮（共 %d 轮，已经训了 %.1f 小时）" % (st, to, EPOCHS, (time.time() - tr0) / 3600))
    sh([PY, "./matcha/train.py", "--exp-dir", EXP, "--num-workers", str(int(p.get("numWorkers", 4))), "--world-size", "1", "--num-epochs", str(to),
        "--start-epoch", str(st), "--max-duration", str(int(p.get("maxDuration", 1000))), "--bucketing-sampler", "1", "--save-every-n", str(CHUNK),
        "--tensorboard", "false", "--use-fp16", "false"], env=IENV, label="训练小模型", cwd=TTS)
    # 只留最近两次存档（一次几百 M）
    eps = sorted(int(m.group(1)) for f in os.listdir(EXP) for m in [re.match(r"epoch-(\d+)\.pt$", f)] if m)
    for e_ in eps[:-2]:
        try:
            os.remove(os.path.join(EXP, "epoch-%d.pt" % e_))
        except OSError:
            pass
EP = last_epoch()
if EP < int(p.get("minEpochs", 200)):
    raise RuntimeError("只训了 %d 轮（至少 %s 轮），这次时间不够：再点一次「现在训练一次」会从第 %d 轮接着训" % (EP, p.get("minEpochs", 200), EP + 1))
lg.log("训好了：第 %d 轮（这次训了 %.1f 小时）" % (EP, (time.time() - tr0) / 3600))

# ---------------- 6. 导出：ONNX + 声码器 + 拼音词典 + 读数字日期的规则 ----------------
lg.progress(0.86, "导出成 CPU 能跑的 ONNX")
OUT = os.path.join(work, "lite")
shutil.rmtree(OUT, ignore_errors=True)
os.makedirs(OUT)
for f in glob.glob(os.path.join(TTS, "model-steps-*.onnx")):
    os.remove(f)
sh([PY, "./matcha/export_onnx.py", "--exp-dir", EXP, "--epoch", str(EP), "--tokens", "data/tokens.txt", "--cmvn", "data/fbank/cmvn.json"], env=IENV, label="导出", cwd=TTS)
steps = int(p.get("odeSteps", 3))
src_ = os.path.join(TTS, "model-steps-%d.onnx" % steps)
if not os.path.exists(src_):
    raise RuntimeError("导出没出来 %s" % os.path.basename(src_))
fix = os.path.join(work, "fix_meta.py")
with open(fix, "w", encoding="utf-8") as fh:
    fh.write(r'''import onnx, sys
m = onnx.load(sys.argv[1])
kv = {x.key: x.value for x in m.metadata_props}
kv.update({"model_author": "laolao", "maintainer": "laolao", "dataset": "laolao-distilled", "dataset_url": "", "dataset_comment": "distilled from a laolao GPT-SoVITS voice on AISHELL-3 transcripts"})
while len(m.metadata_props):
    m.metadata_props.pop()
for k, v in kv.items():
    x = m.metadata_props.add(); x.key = k; x.value = str(v)
onnx.save(m, sys.argv[2])
print(kv)
''')
sh([PY, fix, src_, os.path.join(OUT, "model.onnx")], env=IENV, label="写模型信息", cwd=TTS)
sh([PY, "./matcha/generate_lexicon.py"], env=dict(IENV, PYTHONPATH=os.pathsep.join([STUB, ICE, os.path.join(TTS, "matcha")])), label="拼音词典", cwd=TTS)
shutil.copyfile(os.path.join(TTS, "lexicon.txt"), os.path.join(OUT, "lexicon.txt"))
shutil.copyfile(os.path.join(DATA, "tokens.txt"), os.path.join(OUT, "tokens.txt"))
ASSET = os.path.join(CACHE, "assets")
os.makedirs(ASSET, exist_ok=True)
voc = gh_download("https://github.com/k2-fsa/sherpa-onnx/releases/download/vocoder-models/vocos-22khz-univ.onnx", os.path.join(ASSET, "vocos-22khz-univ.onnx"), "下载声码器（vocos）")
shutil.copyfile(voc, os.path.join(OUT, "vocoder.onnx"))
# 读数字、日期、电话号码的规则（sherpa-onnx 的 Apache-2.0 文件）：从它的中文 Matcha 包里拿（只要这三个规则文件，不用那个模型）
if not all(os.path.exists(os.path.join(ASSET, n)) for n in ("phone.fst", "date.fst", "number.fst")):
    tb = gh_download("https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/matcha-icefall-zh-baker.tar.bz2", os.path.join(ASSET, "zh-baker.tar.bz2"), "下载读数字日期的规则")
    import tarfile
    with tarfile.open(tb, "r:bz2") as tf:
        for m in tf.getmembers():
            n = os.path.basename(m.name)
            if n in ("phone.fst", "date.fst", "number.fst") and m.isfile():
                with tf.extractfile(m) as src, open(os.path.join(ASSET, n), "wb") as dst:
                    shutil.copyfileobj(src, dst)
    os.remove(tb)
for n in ("phone", "date", "number"):
    shutil.copyfile(os.path.join(ASSET, n + ".fst"), os.path.join(OUT, n + ".fst"))

# ---------------- 7. 在 CPU 上实测：念几句、算速度、识别回文字把关 ----------------
lg.progress(0.9, "在 CPU 上试念、量速度")
samples = p.get("samples") or ["你好，我是捞捞。这个问题可以从三个方面来理解。", "这道题我们一步一步来，先看已知条件。", "周四下午第三节是高等数学，在二号教学楼上课。"]
probe = os.path.join(work, "probe.py")
with open(probe, "w", encoding="utf-8") as fh:
    fh.write(r'''# 只用 CPU（和老师端一样）：1 个线程、2 个线程各念一遍，算 RTF（念一秒话要算几秒，越小越快）
import json, sys, time, os, wave
import numpy as np, sherpa_onnx
d, outd, texts = sys.argv[1], sys.argv[2], json.load(open(sys.argv[3], encoding="utf-8"))
res = {}
for th in (1, 2):
    cfg = sherpa_onnx.OfflineTtsConfig(
        model=sherpa_onnx.OfflineTtsModelConfig(matcha=sherpa_onnx.OfflineTtsMatchaModelConfig(acoustic_model=os.path.join(d, "model.onnx"), vocoder=os.path.join(d, "vocoder.onnx"),
              lexicon=os.path.join(d, "lexicon.txt"), tokens=os.path.join(d, "tokens.txt")), num_threads=th, provider="cpu"),
        rule_fsts=",".join(os.path.join(d, n + ".fst") for n in ("phone", "date", "number")), max_num_sentences=1)
    t0 = time.time(); tts = sherpa_onnx.OfflineTts(cfg); load = time.time() - t0
    tot_a, tot_t = 0.0, 0.0
    for i, s in enumerate(texts):
        t1 = time.time()
        try:
            a = tts.generate(s, sid=0, speed=1.0)
        except TypeError:
            a = tts.generate(s, generation_config=sherpa_onnx.GenerationConfig(sid=0, speed=1.0))
        dt = time.time() - t1
        x = np.asarray(a.samples, dtype=np.float32)
        tot_a += len(x) / a.sample_rate; tot_t += dt
        if th == 2:
            with wave.open(os.path.join(outd, "lite-sample-%d.wav" % (i + 1)), "wb") as w:
                w.setnchannels(1); w.setsampwidth(2); w.setframerate(a.sample_rate)
                w.writeframes((np.clip(x, -1, 1) * 32767).astype("<i2").tobytes())
    res["rtf%d" % th] = round(tot_t / max(tot_a, 1e-3), 3); res["load%d" % th] = round(load, 2)
print("RESULT " + json.dumps(res))
''')
sj = os.path.join(work, "samples.json")
json.dump(samples, open(sj, "w", encoding="utf-8"), ensure_ascii=False)
sd = os.path.join(work, "lite_samples")
os.makedirs(sd, exist_ok=True)
tail = sh([PY, probe, OUT, sd, sj], env=dict(IENV, CUDA_VISIBLE_DEVICES=""), label="CPU 试念", cwd=work)
perf = {}
for ln in tail:
    if ln.startswith("RESULT "):
        perf = json.loads(ln[7:])
lg.log("CPU 速度：1 个线程 RTF %s、2 个线程 RTF %s（念 1 秒话要算几秒；小于 1 就能边念边出）；加载 %s 秒" % (perf.get("rtf1"), perf.get("rtf2"), perf.get("load2")))
so = os.path.join(work, "lite_asr")
os.makedirs(so, exist_ok=True)
_cmd = [PY, "-s", os.path.join(GD, "tools", "asr", "funasr_asr.py"), "-i", sd, "-o", so, "-s", "large", "-l", "zh"]
try:
    sh(_cmd + ["-p", "float16"], label="识别试听句")
except RuntimeError:
    sh(_cmd + ["-p", "float32"], env=dict(ENV, CUDA_VISIBLE_DEVICES="", _CUDA_VISIBLE_DEVICES=""), label="识别试听句（CPU）")
h2 = {}
for f in glob.glob(os.path.join(so, "*.list")):
    for ln in open(f, encoding="utf-8"):
        a_ = ln.rstrip("\n").split("|")
        if len(a_) >= 4:
            h2[os.path.basename(a_[0])] = a_[3]
errs = []
for k, s in enumerate(samples):
    hh = h2.get("lite-sample-%d.wav" % (k + 1), "")
    c_ = _cer(s, hh)
    errs.append(c_)
    lg.log("试听 %d：错字率 %.0f%%｜要念：%s｜听成：%s" % (k + 1, c_ * 100, s, hh or "（什么都没听出来）"))
    if os.path.exists(os.path.join(sd, "lite-sample-%d.wav" % (k + 1))):
        lg.output(os.path.join(sd, "lite-sample-%d.wav" % (k + 1)))
cer = sum(errs) / max(len(errs), 1)
if cer > float(p.get("maxCer", 0.15)):
    raise RuntimeError("小模型念的试听句平均错字率 %.0f%%（要 %.0f%% 以下）：不发布。控制中心「试听」里能听到念成什么样；可以加 epochs 再训（会接着训）" % (cer * 100, float(p.get("maxCer", 0.15)) * 100))
if perf.get("rtf2") and perf["rtf2"] > float(p.get("maxRtf", 1.0)):
    raise RuntimeError("小模型在 CPU 上太慢（2 个线程 RTF %s）：不发布" % perf["rtf2"])
info = os.path.join(OUT, "info.json")
json.dump({"sampleRate": 22050, "epoch": EP, "hours": round(ghours, 2), "sentences": len(good), "rtf1": perf.get("rtf1"), "rtf2": perf.get("rtf2"), "cer": round(cer, 4),
           "noiseScale": float(p.get("noiseScale", 0.667)), "lengthScale": float(p.get("lengthScale", 1.0)), "from": "%s/%s" % (p.get("modelOf"), TAG)}, open(info, "w"), ensure_ascii=False)
lg.metric(EP, cer=cer, rtf=perf.get("rtf2") or 0)
lg.done(model=os.path.join(OUT, "model.onnx"), vocoder=os.path.join(OUT, "vocoder.onnx"), tokens=os.path.join(OUT, "tokens.txt"), lexicon=os.path.join(OUT, "lexicon.txt"),
        phonefst=os.path.join(OUT, "phone.fst"), datefst=os.path.join(OUT, "date.fst"), numberfst=os.path.join(OUT, "number.fst"), info=info,
        cer=round(cer, 4), rtf1=perf.get("rtf1"), rtf2=perf.get("rtf2"), epoch=EP, hours=round(ghours, 2), mins=round((time.time() - t0) / 60, 1))
