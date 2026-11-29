# 捞捞 · 3D 形象工坊：像不像（Q版也要一眼认出是谁）
#   画立绘的流水线里本来就有一个能看图的模型（Qwen2.5-VL 7B，Qwen-Image-Edit 用它读图），这里拿它来：
#   1. 抓特征：画之前先看照片，把这位老师「一眼能认出来」的特点写下来（发型、刘海、眼镜、脸型、眉眼、标志性的东西……），
#      写进画立绘的要求里，并且让 Q版适度夸张这些特点（漫画家画 Q版就是这么画的：抓特征、夸张特征）
#   2. 评像不像：每张立绘和照片对着看，按几项打分，说出最不像的地方
#   3. 改得更像：最不像的地方写成修改要求，拿「照片 + 立绘」再改一遍（stylize.refine），改完再评，留最像的
#   普通的地方（大眼睛、圆脸、可爱）所有 Q版都有，不算特点；要的是「这个人才有的」
import json
import re

from .util import say, log, use_mirror, free_gpu

PIPE_REPO = "Qwen/Qwen-Image-Edit-2509"

FEATURES_Q = (
    "这是同一位老师的照片。要把她/他做成 Q版公仔，而且要让认识她/他的人一眼认出来。"
    "请只写「这个人才有的、能认出来的」外貌特点，不要写所有人都有的（比如两只眼睛、黑头发这种没区别的就不写）。按这几项各写一句，没有就写「无」：\n"
    "发型（长短、直卷、分缝、刘海的样子、扎法、发量、发色）；脸型（圆、方、长、瓜子、下巴、颧骨）；眉毛（粗细、形状、浓淡）；"
    "眼睛（大小、单双眼皮、眼角上扬还是下垂、眼距）；鼻子和嘴（大小、嘴唇厚薄、笑起来的样子）；眼镜（有没有、什么框、颜色）；"
    "标志性的东西（痣、酒窝、耳环、发卡、常戴的东西）；气质（温柔、干练、活泼、严肃）；年龄感。\n"
    "最后一行写「最突出的三个特点：……」。用简体中文，总共不超过 220 字。"
)
JUDGE_Q = (
    "图1是一位老师的真实照片，图2是照着她/他画的 Q版公仔。Q版的大头小身子、大眼睛是故意的，不扣分。"
    "只看「认识这位老师的人能不能一眼认出图2是她/他」。按下面几项打 0～10 分（10 = 完全对得上）：\n"
    "hair 发型和刘海、face 脸型、brows 眉毛、eyes 眼睛的样子、mouth 鼻子和嘴、glasses 眼镜和配饰（图1没有就看图2是不是也没有）、vibe 气质和年龄感、cute Q版可爱程度。\n"
    "然后 total 给一个总的「像不像」0～10 分，fix 用一句话写出最不像、最该改的地方（具体说改成什么样，比如「刘海改成齐刘海」「眼镜换成细金属圆框」）。\n"
    '只输出一行 JSON，比如：{"hair":7,"face":6,"brows":5,"eyes":6,"mouth":7,"glasses":10,"vibe":6,"cute":8,"total":6,"fix":"……"}'
)
KEYS = ("hair", "face", "brows", "eyes", "mouth", "glasses", "vibe", "cute")


class Eyes:
    """Qwen2.5-VL（4bit，放显卡）：看图说话"""

    def __init__(self):
        import torch
        from transformers import AutoProcessor, BitsAndBytesConfig, Qwen2_5_VLForConditionalGeneration
        use_mirror()
        say(stage="likeness", p=0.02, msg="准备看图的模型（和画立绘用的是同一个，不用另外下）")
        try:
            self.proc = AutoProcessor.from_pretrained(PIPE_REPO, subfolder="processor")
        except Exception:
            self.proc = AutoProcessor.from_pretrained("Qwen/Qwen2.5-VL-7B-Instruct")
        self.model = Qwen2_5_VLForConditionalGeneration.from_pretrained(
            PIPE_REPO, subfolder="text_encoder", torch_dtype=torch.bfloat16, device_map={"": 0},
            quantization_config=BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4", bnb_4bit_compute_dtype=torch.bfloat16))
        self.model.eval()

    def ask(self, images, text, max_new=400):
        import torch
        from PIL import Image
        ims = [(Image.open(x) if isinstance(x, str) else x).convert("RGB") for x in images]
        ims = [_small(i) for i in ims]
        msgs = [{"role": "user", "content": [{"type": "image"} for _ in ims] + [{"type": "text", "text": text}]}]
        prompt = self.proc.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True)
        inp = self.proc(text=[prompt], images=ims, return_tensors="pt").to("cuda")
        with torch.no_grad():
            out = self.model.generate(**inp, max_new_tokens=max_new, do_sample=False)
        return self.proc.batch_decode(out[:, inp["input_ids"].shape[1]:], skip_special_tokens=True)[0].strip()

    def close(self):
        del self.model
        free_gpu()


def _small(im, side=768):
    from PIL import Image
    w, h = im.size
    k = min(1.0, side / max(w, h))
    return im.resize((max(28, int(w * k)), max(28, int(h * k))), Image.LANCZOS) if k < 1 else im


def parse_judge(text):
    """模型回的一行 JSON（可能带着 ```、多说了几句）→ {各项分, total, fix}；读不出来就是 None"""
    m = re.search(r"\{[\s\S]*\}", text or "")
    if not m:
        return None
    s = m.group(0)
    try:
        j = json.loads(s)
    except Exception:
        try:
            j = json.loads(re.sub(r",\s*}", "}", s.replace("'", '"')))
        except Exception:
            return None
    out = {}
    for k in KEYS + ("total",):
        try:
            out[k] = max(0.0, min(10.0, float(j.get(k))))
        except Exception:
            pass
    if "total" not in out:
        vals = [out[k] for k in KEYS if k in out and k != "cute"]
        if not vals:
            return None
        out["total"] = sum(vals) / len(vals)
    out["fix"] = str(j.get("fix") or "")[:120]
    return out


def likeness(j):
    """几项分 → 0～1 的「像不像」：总分为主，发型、脸型、眼镜这些一眼认人的权重大一些"""
    if not j:
        return 0.0
    w = {"hair": 3, "face": 2, "glasses": 2, "brows": 1, "eyes": 1.5, "mouth": 1, "vibe": 1}
    part = sum(j.get(k, j["total"]) * v for k, v in w.items()) / sum(w.values())
    return round((0.6 * j["total"] + 0.4 * part) / 10.0, 4)


def features(photos):
    """照片 → 这位老师的特点（一段话）"""
    e = Eyes()
    try:
        say(stage="likeness", p=0.3, msg="看照片，抓这位老师一眼能认出来的特点")
        t = e.ask(photos[:3], FEATURES_Q, max_new=380)
    finally:
        e.close()
    t = re.sub(r"\s+\n", "\n", t).strip()[:400]
    log("特点：", t)
    return t


def judge(photo, cands):
    """照片 + 几张立绘 → [{file, total, …, fix, like}]（同一个模型连着看，看完放掉）"""
    e = Eyes()
    out = []
    try:
        for i, f in enumerate(cands):
            say(stage="likeness", p=round(0.1 + 0.85 * i / max(1, len(cands)), 3), msg=f"对着照片看第 {i + 1}/{len(cands)} 张像不像")
            j = None
            for _ in range(2):   # 偶尔不按格式回：再问一次
                j = parse_judge(e.ask([photo, f], JUDGE_Q, max_new=220))
                if j:
                    break
            r = dict(j or {"total": 0.0, "fix": "（没评出来）"})
            r["file"] = f
            r["like"] = likeness(j)
            out.append(r)
            log("像不像", f, r.get("total"), r.get("fix"))
    finally:
        e.close()
    return out


def feature_prompt(text):
    """特点 → 写进画立绘要求的那一段"""
    t = (text or "").strip()
    if not t:
        return ""
    return ("\n这位老师一眼能认出来的特点（照片里看出来的，一定要画出来；Q版要抓住这些特点并适度夸张，"
            "比如有特色的发型、刘海、眼镜、眉形、脸型画得更明显一点，让人一看就知道是她/他，而不是一个普通的可爱公仔）：" + t + "\n")
