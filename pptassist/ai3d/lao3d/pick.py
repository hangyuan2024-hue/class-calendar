# 捞捞 · 3D 形象工坊：Q版立绘自己先挑一遍（不用显卡，只用 numpy + PIL）
#   画立绘每次画好几张，有的明显不适合做 3D：被裁掉、一大坨黑、头发盖住下巴、头不够大……
#   这些在 3D 里只会更糟（黑衣服 + 黑长发做出来就是一团黑，挡住下巴的头发会长成「胡子」），所以先打分，留好的去做 3D
#   · 完整：人物没碰到画面边缘（没被裁掉）、大小合适
#   · 不要太黑：人物身上很暗的像素不超过三成（太黑的贴图在 3D 里看不出形状）
#   · 脸露出来：头那一块里皮肤色要够多（头发没把脸盖住），下巴附近不能被深色挡住
#   · Q版：头比身子宽或者差不多（2～2.5 头身）
import numpy as np


def _load(src):
    from PIL import Image
    im = Image.open(src)
    if im.mode == "RGBA":
        bg = Image.new("RGB", im.size, "white")
        bg.paste(im, mask=im.split()[3])
        im = bg
    return np.asarray(im.convert("RGB")).astype(np.float32) / 255.0


def _skin(rgb):
    """皮肤色（宽松的 YCbCr 范围，白里透粉到小麦色都算）"""
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    y = 0.299 * r + 0.587 * g + 0.114 * b
    cb = 0.5 - 0.168736 * r - 0.331264 * g + 0.5 * b
    cr = 0.5 + 0.5 * r - 0.418688 * g - 0.081312 * b
    return (y > 0.35) & (cb > 77 / 255) & (cb < 127 / 255) & (cr > 133 / 255) & (cr < 175 / 255)


def score(src):
    """一张立绘 → {ok, score 0~1, problems [...], 各项数}"""
    a = _load(src)
    h, w = a.shape[:2]
    luma = 0.299 * a[..., 0] + 0.587 * a[..., 1] + 0.114 * a[..., 2]
    sat = a.max(-1) - a.min(-1)
    fig = ~((luma > 0.93) & (sat < 0.06))   # 不是白底的就是人物
    ys, xs = np.nonzero(fig)
    problems = []
    if len(ys) < 0.02 * h * w:
        return {"ok": False, "score": 0.0, "problems": ["几乎是空白的"]}
    y0, y1, x0, x1 = ys.min(), ys.max(), xs.min(), xs.max()
    m = 3
    cut = y0 <= m or y1 >= h - 1 - m or x0 <= m or x1 >= w - 1 - m
    if cut:
        problems.append("人物碰到画面边缘（可能被裁掉了）")
    fh = (y1 - y0 + 1) / h
    if fh < 0.55:
        problems.append("人物太小（只占画面高度的 %d%%）" % round(fh * 100))
    dark = float((luma[fig] < 0.2).mean())
    if dark > 0.35:
        problems.append("太黑了（人物身上 %d%% 是很暗的颜色，做成 3D 看不出形状）" % round(dark * 100))
    # 头：人物最上面 40% 的那一段；身子：下面 45%
    H = y1 - y0 + 1
    head = fig[y0:y0 + int(H * 0.4)]
    body = fig[y0 + int(H * 0.55):y1 + 1]
    head_w = float(head.sum(1).max()) if head.size else 0.0
    body_w = float(np.percentile(body.sum(1), 90)) if body.size else 1.0
    big = head_w / max(1.0, body_w)
    if big < 0.85:
        problems.append("头不够大（不够 Q版）")
    skin = _skin(a) & fig
    face_skin = float(skin[y0:y0 + int(H * 0.4)].sum()) / max(1.0, float(head.sum()))
    if face_skin < 0.12:
        problems.append("脸露得太少（头发或者阴影把脸盖住了）")
    # 下巴：脸上皮肤最靠下的那几行，往下一小段里中间那一条不能是一大块深色（长发垂在胸前、下巴下面一团黑 → 3D 里像胡子）
    rows = np.nonzero(skin[y0:y0 + int(H * 0.45)].sum(1) > 3)[0]
    chin_dark = 0.0
    if len(rows):
        cy = y0 + int(rows.max())
        cols = np.nonzero(skin[cy - 2:cy + 1].any(0))[0]
        if len(cols):
            cx0, cx1 = int(cols.min()), int(cols.max()) + 1
            band = slice(cy + 1, min(h, cy + 1 + max(6, int(H * 0.08))))
            mid = slice(cx0 + (cx1 - cx0) // 4, cx1 - (cx1 - cx0) // 4)
            zone = luma[band, mid]
            chin_dark = float((zone < 0.18).mean()) if zone.size else 0.0
            if chin_dark > 0.6:
                problems.append("下巴下面一大块深色（头发垂在前面 / 黑衣领，做成 3D 会像胡子）")
    s = (0.25 * (0.0 if cut else 1.0) + 0.2 * min(1.0, max(0.0, 1.5 - dark * 3)) + 0.2 * min(1.0, big / 1.1)
         + 0.2 * min(1.0, face_skin / 0.3) + 0.15 * (1.0 - min(1.0, chin_dark)))
    return {"ok": not problems, "score": round(s, 4), "problems": problems, "dark": round(dark, 3), "head": round(big, 3), "face": round(face_skin, 3), "chin_dark": round(chin_dark, 3), "fill": round(float(fh), 3)}


def rank(paths):
    """几张立绘 → 没毛病的在前、分数高的在前：[(路径, 结果), ...]"""
    out = []
    for p in paths:
        try:
            out.append((p, score(p)))
        except Exception as e:
            out.append((p, {"ok": False, "score": 0.0, "problems": ["读不了：%s" % e]}))
    return sorted(out, key=lambda x: (not x[1]["ok"], -x[1]["score"]))
