# 捞捞 · 3D 形象工坊 第 1 步：老师照片 + 参考图 → 公仔立绘（要显卡）
#   模型：阿里开源的 Qwen-Image-Edit-2509（Apache-2.0，能同时看好几张图：「图1的人，做成图2的样子」）
#   12G 显存放不下它的原版（200 亿参数），用 MIT 韩松组 nunchaku 的 4bit 版本（SVDQuant），按层放到显卡上算；
#   内存只有 16G 时，读图写字的那部分（Qwen2.5-VL 7B）也用 4bit，先算完、放掉，再画图。
#   一次出好几张（不同的随机种子），让老师挑一张最像的。
import os

from .util import say, log, use_mirror, gpu_info, ram_gb, free_gpu

PIPE_REPO = "Qwen/Qwen-Image-Edit-2509"
NUNCHAKU_REPO = "nunchaku-tech/nunchaku-qwen-image-edit-2509"
SIZE = (832, 1216)   # 竖的全身图（宽、高），约 100 万像素，16 的倍数

# Q版（老师要求的）：2～2.5 头身的大头小身子。参考图不是 Q版也按这个比例做
QBAN = ("Q版（chibi）比例：大约 2～2.5 头身，头特别大、圆圆的，约占身高的四成；身子短小、肉乎乎的，胳膊腿短短的、圆圆的，小手小脚；"
        "大眼睛、小鼻子、小嘴，脸蛋圆润，表情可爱。表面光滑干净，像软胶或哑光树脂做的手办，没有褶皱和颗粒。")
SMOOTH = "整体造型简洁圆润，大块面，衣服少褶皱，头发是成束的大块造型、表面光滑。"
# 做 3D 要的（上一版的教训：黑衣服 + 黑长发垂在胸前 → 3D 里一团黑，挡住下巴的头发长成了「胡子」）
FOR3D = ("头发要和脸、脖子分得清清楚楚：长头发拢到耳朵后面、披在背后，不要垂在胸前，不要挡住脸颊、下巴和脖子，下巴和脖子露出来；"
         "刘海不遮眼睛。脸要占头部正面的一大半，皮肤干净明亮。"
         "明亮均匀的正面柔光，几乎没有阴影，颜色清楚；不要用纯黑：黑色的衣服、头发画成深棕、深灰或藏青这类能看出明暗的深色，衣服颜色整体偏明快。")
POSE = ("全身，从头到脚都在画面里，正对镜头站直，两条胳膊自然下垂、稍微离开身体，手不碰到身体、手里不拿东西，两脚稍微分开。"
        "纯白色背景，没有底座、没有文字、没有别的东西。")
LIKE = "脸一定要像图1的老师：脸型、发型、发色、刘海、眉毛、眼睛、鼻子、嘴的样子和比例、眼镜（如果有），都照着图1，在 Q版的可爱化里保留这些特点。"
PROMPT_STYLE = (
    "图1是一位老师的照片，图2是一个3D公仔手办。把图1里的这位老师做成图2那种风格的3D Q版公仔手办："
    "和图2一样的材质和做工、一样柔和的摄影棚灯光。" + QBAN + SMOOTH + FOR3D + LIKE + "{clothes}" + POSE
)
# 没有参考图时用我们自己的风格「国潮手办」（和不用显卡的公仔风是一个样子）：大众喜欢的盲盒潮玩 + 中国风
GUO = ("国潮盲盒手办风格（像潮玩店里卖的那种中国风盲盒公仔）：哑光软胶质感，皮肤白里透粉、干净光滑；大大的深色眼睛，眼珠里两点白色高光，"
       "眉毛短短的、柔和；小鼻子，小嘴微笑，淡淡的桃色腮红；头发是光滑的一大束一大束的造型，发梢收尖。")
GUO_CLOTHES = ("衣服是新中式：立领、对襟、三对盘扣，袖口和下摆有一道金色（浅色衣服用朱红）的镶边，下摆绣一圈浅浅的祥云纹；"
               "颜色用中国传统色（黛蓝、朱红、月白、松绿、杏黄、藕荷这一类），尽量和图1里老师衣服的颜色接近；下面是同色系的阔腿裤（老师穿裙子就是马面裙）；黑色鞋面、白色厚底的布鞋。")
PROMPT_PHOTO_ONLY = (
    "把图1里的这位老师做成一个3D Q版公仔手办：精致的手办做工，柔和的摄影棚灯光。" + GUO + QBAN + SMOOTH + FOR3D + LIKE +
    "{clothes}" + POSE
)
CLOTHES = {"photo": "衣服的款式照着图1里老师穿的（颜色太深的换成同色系明快一些的颜色）。", "style": "衣服、鞋子、配饰照着图2的公仔。", "guochao": GUO_CLOTHES}
NEGATIVE = ("写实比例，大长腿，八头身，小头，瘦长身材，衣服褶皱多，表面粗糙，颗粒感，多个人，文字，水印，底座，侧身，背影，手放在胸前，手拿东西，手贴着身体，画面被裁切，只有半身，模糊，变形，多余的手指，"
            "头发挡住脸，头发垂在胸前，头发挡住下巴，胡子，全身黑色，纯黑衣服，大面积阴影，暗光，逆光")
# 背面：同一个公仔转过去（Hunyuan3D-2mv 用正面 + 背面一起长造型，头发多厚、后脑勺什么样就有数了，不会瞎猜）
BACK = ("图1是一个3D Q版公仔手办的正面。画出同一个公仔的正背面：公仔原地转身 180 度，背对镜头站直，看到的是后脑勺和后背。"
        "造型、比例、大小、头身比、发型（后面的样子要和正面对得上）、衣服的颜色和款式都和图1完全一样，只是转到背面；"
        "两条胳膊自然下垂、稍微离开身体，两脚稍微分开。和图1一样明亮均匀的柔光、纯白色背景，全身都在画面里，大小和位置和图1一样。")
# 改得更像：照片 + 画好的立绘 → 只改不像的地方，Q版的样子不动
REFINE = ("图1是一位老师的真实照片，图2是照着她/他画的3D Q版公仔手办。在图2的基础上修改：Q版的比例（大头小身子）、姿势、衣服、颜色、材质、灯光、白色背景、大小和位置都保持和图2一样，"
          "只把不像图1的地方改得更像图1，让认识这位老师的人一眼认出来。这次重点改：{fix}。{feat}"
          "脸要像图1：脸型、发型、刘海、眉毛、眼睛、嘴、眼镜都对照图1，在 Q版的可爱化里保留并适度夸张这些特点。" + "{for3d}")
MORE = "最后一张图也是这位老师（另一张照片），两张照片一起看，把这个人的长相特点抓准。"
BACK_NEG = "正面，看得到脸，侧身，换了衣服，换了发型，换了颜色，多个人，文字，底座，画面被裁切，阴影，暗光"


# 视频里挑出来的侧面 / 背面拼成一张，放在最后一张图：发型后面的样子（马尾、发髻、多长）照着它
EXTRA = "图{k}是同一位老师的侧面和背面（从视频里截的），发型的长短、扎法（马尾、丸子头、披着）、后脑勺的样子都照着图{k}。"


def prompt_for(has_style, clothes="guochao", extra=False):
    c = CLOTHES.get(clothes, GUO_CLOTHES)
    if not has_style and clothes == "style":   # 没有参考图却选了「照着参考图」：用国潮
        c = GUO_CLOTHES
    p = PROMPT_STYLE.format(clothes=c) if has_style else PROMPT_PHOTO_ONLY.format(clothes=c)
    return p + (EXTRA.format(k=3 if has_style else 2) if extra else "")


def panel(files, h=640):
    """几张侧面 / 背面拼成一张横的图（一样高）"""
    from PIL import Image
    ims = []
    for f in files:
        im = Image.open(f).convert("RGB")
        ims.append(im.resize((max(1, round(im.width * h / im.height)), h), Image.LANCZOS))
    out = Image.new("RGB", (sum(i.width for i in ims) + 16 * (len(ims) - 1), h), "white")
    x = 0
    for i in ims:
        out.paste(i, (x, 0))
        x += i.width + 16
    return out


def _fit(img, max_side=1280):
    from PIL import Image
    img = img.convert("RGB")
    w, h = img.size
    k = min(1.0, max_side / max(w, h))
    if k < 1:
        img = img.resize((int(w * k), int(h * k)), Image.LANCZOS)
    return img


def _open(ram, use_text_4bit=True):
    """画立绘的流水线（先不带画图的那部分）；内存小时读图写字的 Qwen2.5-VL 用 4bit"""
    import torch
    from diffusers import QwenImageEditPlusPipeline
    te = None
    if ram < 32 and use_text_4bit:
        try:
            from transformers import BitsAndBytesConfig, Qwen2_5_VLForConditionalGeneration
            te = Qwen2_5_VLForConditionalGeneration.from_pretrained(
                PIPE_REPO, subfolder="text_encoder", torch_dtype=torch.bfloat16, device_map={"": 0},
                quantization_config=BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4", bnb_4bit_compute_dtype=torch.bfloat16))
        except Exception as e:
            log("4bit 读图模型没装上，用原版（内存不够时会用虚拟内存，很慢）：", e)
            te = None
    kw = {"transformer": None, "torch_dtype": torch.bfloat16}
    if te is not None:
        kw["text_encoder"] = te
    pipe = QwenImageEditPlusPipeline.from_pretrained(PIPE_REPO, **kw)
    if te is None:
        pipe.enable_model_cpu_offload()
    return pipe


def _encode(pipe, jobs):
    """jobs：[(几张图, 要求, 不要的)] → 每一项的文字向量（放在内存里）"""
    import torch
    try:
        from diffusers.pipelines.qwenimage.pipeline_qwenimage_edit_plus import calculate_dimensions, CONDITION_IMAGE_SIZE
    except Exception:
        import math
        CONDITION_IMAGE_SIZE = 384 * 384

        def calculate_dimensions(area, ratio):
            w = math.sqrt(area * ratio)
            return round(w / 32) * 32, round(w / ratio / 32) * 32
    out = []
    for imgs, prompt, neg in jobs:
        cond = []
        for im in imgs:
            w, h = calculate_dimensions(CONDITION_IMAGE_SIZE, im.size[0] / im.size[1])
            cond.append(pipe.image_processor.resize(im, h, w))
        with torch.no_grad():
            pe, pm = pipe.encode_prompt(image=cond, prompt=prompt, device="cuda")
            ne, nm = pipe.encode_prompt(image=cond, prompt=neg, device="cuda")
        cpu = lambda x: x.to("cpu") if x is not None else None
        out.append((cpu(pe), cpu(pm), cpu(ne), cpu(nm)))
    return out


def _painter(pipe, g, fast, rank):
    """放掉读图模型，装上 4bit 的画图模型（按层放显卡）"""
    pipe.text_encoder = None
    import gc
    gc.collect()
    free_gpu()
    from nunchaku.utils import get_precision
    from nunchaku import NunchakuQwenImageTransformer2DModel
    prec = get_precision()   # 30 系显卡是 int4
    tname = (f"lightning-251115/svdq-{prec}_r{rank}-qwen-image-edit-2509-lightning-8steps-251115.safetensors" if fast
             else f"svdq-{prec}_r{rank}-qwen-image-edit-2509.safetensors")
    tr = NunchakuQwenImageTransformer2DModel.from_pretrained(f"{NUNCHAKU_REPO}/{tname}")
    pipe.register_modules(transformer=tr)
    vram = g.get("vram", 8)
    blocks = 30 if vram >= 11 else (12 if vram >= 8 else 1)
    tr.set_offload(True, use_pin_memory=False, num_blocks_on_gpu=blocks)
    pipe._exclude_from_cpu_offload.append("transformer")
    if hasattr(pipe, "remove_all_hooks"):   # 读图时可能挂过整块搬的钩子，先摘掉
        pipe.remove_all_hooks()
    pipe.enable_sequential_cpu_offload()
    if fast:
        try:   # lightning 版要配它自己的调度器设置
            from diffusers import FlowMatchEulerDiscreteScheduler
            import math
            pipe.scheduler = FlowMatchEulerDiscreteScheduler.from_config({
                "base_image_seq_len": 256, "base_shift": math.log(3), "invert_sigmas": False, "max_image_seq_len": 8192, "max_shift": math.log(3),
                "num_train_timesteps": 1000, "shift": 1.0, "shift_terminal": None, "stochastic_sampling": False, "time_shift_type": "exponential",
                "use_beta_sigmas": False, "use_dynamic_shifting": True, "use_exponential_sigmas": False, "use_karras_sigmas": False})
        except Exception as e:
            log("lightning 调度器没设上：", e)


def _paint(pipe, imgs, emb, steps, fast, sd, cb):
    import torch
    pe, pm, ne, nm = emb
    dev = "cuda"
    return pipe(image=imgs, prompt_embeds=pe.to(dev), prompt_embeds_mask=None if pm is None else pm.to(dev),
                negative_prompt_embeds=ne.to(dev), negative_prompt_embeds_mask=None if nm is None else nm.to(dev),
                true_cfg_scale=1.0 if fast else 4.0, num_inference_steps=steps, width=SIZE[0], height=SIZE[1],
                generator=torch.Generator("cpu").manual_seed(sd), callback_on_step_end=cb).images[0]


def run(photo, style, out_dir, n=3, quality="best", clothes="guochao", seed=None, rank=None, extra=None, features="", more=None):
    import random
    from PIL import Image
    use_mirror()
    os.makedirs(out_dir, exist_ok=True)
    g, ram = gpu_info(), ram_gb()
    if not g.get("cuda"):
        raise RuntimeError("没找到 NVIDIA 显卡（或者装的 PyTorch 不带 CUDA），这一步要显卡")
    log("显卡", g, "内存", ram, "G")
    imgs = [_fit(Image.open(photo))] + ([_fit(Image.open(style))] if style else []) + ([_fit(panel(extra))] if extra else [])
    prompt = prompt_for(bool(style), clothes, bool(extra))
    if more and os.path.exists(more):   # 同一位老师的另一张照片：放最后，一起看长相
        imgs.append(_fit(Image.open(more)))
        prompt += MORE
    if features:   # 先看照片抓出来的特点（lao3d/likeness.py）：写进要求，Q版要抓住、适度夸张
        from .likeness import feature_prompt
        prompt += feature_prompt(features)
    fast = quality == "fast"
    steps = 8 if fast else 40
    rank = rank or (128 if ram >= 24 else 32)
    say(stage="stylize", p=0.02, msg="读照片和要求（第一次要下载约 17G 模型，比较慢）")
    pipe = _open(ram)
    emb = _encode(pipe, [(imgs, prompt, NEGATIVE)])[0]
    say(stage="stylize", p=0.1, msg="准备画图的模型（第一次要下载约 12G）")
    _painter(pipe, g, fast, rank)
    seeds = [seed + i for i in range(n)] if seed is not None else [random.randint(0, 2 ** 31 - 1) for _ in range(n)]
    outs = []
    for i, sd in enumerate(seeds):
        base = 0.12 + 0.86 * i / n

        def cb(p_, step, t, kw_, base=base, i=i):
            say(stage="stylize", p=round(base + 0.86 / n * (step + 1) / steps, 3), msg=f"画第 {i + 1}/{n} 张：{step + 1}/{steps} 步")
            return kw_
        img = _paint(pipe, imgs, emb, steps, fast, sd, cb)
        f = os.path.join(out_dir, f"cand_{i + 1}.png")
        img.save(f)
        outs.append({"file": f, "seed": sd})
        say(stage="stylize", p=round(base + 0.86 / n, 3), msg=f"第 {i + 1} 张画好了", cand=f)
    # 自己先挑一遍：太黑、头发挡住下巴、被裁掉、头不够大的排到后面（lao3d/pick.py）
    try:
        from .pick import rank as pick_rank
        ranked = pick_rank([o["file"] for o in outs])
        order = {f: k for k, (f, _) in enumerate(ranked)}
        for o in outs:
            o["qc"] = dict(ranked[order[o["file"]]][1])
        outs.sort(key=lambda o: order[o["file"]])
        for o in outs:
            log("立绘", os.path.basename(o["file"]), "分数", o["qc"]["score"], "；".join(o["qc"]["problems"]) or "没毛病")
    except Exception as e:
        log("立绘没自动挑：", e)
    return outs


def backs(fronts, out_dir, quality="best", seed=1234, rank=None):
    """几张正面立绘 → 各画一张背面（同一个公仔转过去）：back_<正面的名字>.png"""
    from PIL import Image
    use_mirror()
    os.makedirs(out_dir, exist_ok=True)
    g, ram = gpu_info(), ram_gb()
    if not g.get("cuda"):
        raise RuntimeError("没找到 NVIDIA 显卡（或者装的 PyTorch 不带 CUDA），这一步要显卡")
    fast = quality == "fast"
    steps = 8 if fast else 40
    rank = rank or (128 if ram >= 24 else 32)
    ims = [[_fit(Image.open(f))] for f in fronts]
    say(stage="views", p=0.02, msg="读正面立绘")
    pipe = _open(ram)
    embs = _encode(pipe, [(im, BACK, BACK_NEG) for im in ims])
    say(stage="views", p=0.1, msg="准备画图的模型")
    _painter(pipe, g, fast, rank)
    outs = []
    for i, (f, im, emb) in enumerate(zip(fronts, ims, embs)):
        base = 0.12 + 0.86 * i / len(fronts)

        def cb(p_, step, t, kw_, base=base, i=i):
            say(stage="views", p=round(base + 0.86 / len(fronts) * (step + 1) / steps, 3), msg=f"画第 {i + 1}/{len(fronts)} 张背面：{step + 1}/{steps} 步")
            return kw_
        img = _paint(pipe, im, emb, steps, fast, int(seed) + i, cb)
        o = os.path.join(out_dir, "back_" + os.path.basename(f))
        img.save(o)
        outs.append({"front": f, "back": o})
    return outs


def refine(photo, items, out_dir, quality="best", seed=777, rank=None, features=""):
    """改得更像：items = [(立绘, 最不像的地方)] → 每张改一版：fix_<立绘的名字>.png"""
    from PIL import Image
    use_mirror()
    os.makedirs(out_dir, exist_ok=True)
    g, ram = gpu_info(), ram_gb()
    if not g.get("cuda"):
        raise RuntimeError("没找到 NVIDIA 显卡（或者装的 PyTorch 不带 CUDA），这一步要显卡")
    fast = quality == "fast"
    steps = 8 if fast else 40
    rank = rank or (128 if ram >= 24 else 32)
    ph = _fit(Image.open(photo))
    feat = ("这位老师的特点：" + features.strip()[:300] + "。") if features else ""
    jobs = [([ph, _fit(Image.open(f))], REFINE.format(fix=fix or "整体更像图1", feat=feat, for3d=FOR3D), NEGATIVE) for f, fix in items]
    say(stage="refine", p=0.02, msg="读照片和要改的地方")
    pipe = _open(ram)
    embs = _encode(pipe, [(j[0], j[1], j[2]) for j in jobs])
    say(stage="refine", p=0.1, msg="准备画图的模型")
    _painter(pipe, g, fast, rank)
    outs = []
    for i, ((f, fix), job, emb) in enumerate(zip(items, jobs, embs)):
        base = 0.12 + 0.86 * i / len(items)

        def cb(p_, step, t, kw_, base=base, i=i):
            say(stage="refine", p=round(base + 0.86 / len(items) * (step + 1) / steps, 3), msg=f"改第 {i + 1}/{len(items)} 张，让它更像：{step + 1}/{steps} 步")
            return kw_
        img = _paint(pipe, job[0], emb, steps, fast, int(seed) + i, cb)
        o = os.path.join(out_dir, "fix_" + os.path.basename(f))
        img.save(o)
        outs.append({"from": f, "file": o, "fix": fix})
    return outs
