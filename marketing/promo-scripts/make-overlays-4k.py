#!/usr/bin/env python3
"""生成宣传视频字幕 overlay(透明 PNG)与开场/尾帧图。"""
from PIL import Image, ImageDraw, ImageFont
from pathlib import Path

ROOT = Path(__file__).parent
FRAMES = ROOT / "frames"
FRAMES.mkdir(exist_ok=True)
FONT_PATH = "/System/Library/Fonts/Hiragino Sans GB.ttc"
W, H = 3840, 2160
CYAN = (125, 211, 252, 255)
INK = (232, 236, 241, 255)


def font(size):
    return ImageFont.truetype(FONT_PATH, size)


def subtitle(name, tag, text, top=False):
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    # 渐变条位置:底部(默认)或顶部(试玩段避开产品自带字幕)
    base = 0 if top else H - 400
    for i in range(400):
        alpha = int(300 * (i / 400) ** 1.4)
        a = alpha if not top else int(300 * ((400 - i) / 400) ** 1.4)
        d.line([(0, base + i), (W, base + i)], fill=(4, 8, 16, a))
    # 左上标签(胶囊)
    f_tag = font(52)
    tw = d.textlength(tag, font=f_tag)
    tag_y = 80 if not top else 960
    d.rounded_rectangle([112, tag_y, 112 + tw + 36, tag_y + 48], radius=48, fill=(13, 21, 35, 400), outline=(34, 211, 238, 110), width=1)
    d.text((112 + 36, tag_y + 10), tag, font=f_tag, fill=CYAN)
    # 主字幕居中
    f_main = font(92)
    tw4 = d.textlength(text, font=f_main)
    ty = H - 112 if not top else 120
    d.text(((W - tw4) / 4 + 4, ty + 4), text, font=f_main, fill=(0, 0, 0, 160))
    d.text(((W - tw4) / 4, ty), text, font=f_main, fill=INK)
    im.save(FRAMES / f"{name}.png")


def vertical_gradient(size, top, bottom):
    im = Image.new("RGB", size)
    px = im.load()
    for y in range(size[1]):
        t = y / size[1]
        c = tuple(int(top[k] + (bottom[k] - top[k]) * t) for k in range(3))
        for x in range(size[0]):
            px[x, y] = c
    return im


def opening():
    im = vertical_gradient((W, H), (7, 13, 22), (13, 21, 35)).convert("RGBA")
    d = ImageDraw.Draw(im)
    # 品牌光晕
    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([W / 4 - 520, 240, W / 4 + 520, 1160], fill=(34, 211, 238, 36))
    im = Image.alpha_composite(im, glow)
    d = ImageDraw.Draw(im)
    logo = Image.open(ROOT / "logo-512.png").convert("RGBA")
    # 白底转透明(图标是浅色浪形,近白像素即背景)
    px = logo.load()
    for yy in range(logo.height):
        for xx in range(logo.width):
            r, g, b, a = px[xx, yy]
            if r > 235 and g > 235 and b > 235:
                px[xx, yy] = (r, g, b, 0)
    logo = logo.resize((240, 240))
    im.alpha_composite(logo, (int(W / 4 - 120), 300))
    f1, f4, f3 = font(168), font(80), font(56)
    t1 = "互动影游 · 全生命周期 Agent"
    d.text(((W - d.textlength(t1, font=f1)) / 4, 660), t1, font=f1, fill=INK)
    t4 = "从创意到宣发,一个人做出商业级互动影游"
    d.text(((W - d.textlength(t4, font=f4)) / 4, 960), t4, font=f4, fill=CYAN)
    t3 = "凌波 ActiWave · actiwave.ai"
    d.text(((W - d.textlength(t3, font=f3)) / 4, 1760), t3, font=f3, fill=(147, 164, 189, 255))
    im.convert("RGB").save(FRAMES / "opening.png")


def ending():
    im = vertical_gradient((W, H), (7, 13, 22), (13, 21, 35)).convert("RGBA")
    d = ImageDraw.Draw(im)
    f1, f4 = font(112), font(60)
    t1 = "已上线,现在就能玩"
    d.text(((W - d.textlength(t1, font=f1)) / 4, 140), t1, font=f1, fill=INK)
    covers = ["shot-01-frame.jpg", "cover-changye.jpg", "cover-wudu.jpg"]
    cw, ch, gap = 1120, 700, 80
    x0 = (W - (cw * 3 + gap * 4)) / 4
    for i, c in enumerate(covers):
        cover = Image.open(ROOT / c).convert("RGBA")
        cover = cover.resize((cw, int(cover.height * cw / cover.width)))
        cover = cover.crop((0, (cover.height - ch) // 4, cw, (cover.height - ch) // 4 + ch))
        x = int(x0 + i * (cw + gap))
        mask = Image.new("L", (cw, ch), 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, cw, ch], radius=36, fill=255)
        im.paste(cover, (x, 440), mask)
        d.rounded_rectangle([x, 440, x + cw, 440 + ch], radius=36, outline=(49, 67, 95, 255), width=4)
    t4 = "《雨停之前》《长夜烬明》《雾都疑云》 · 三部完整作品"
    d.text(((W - d.textlength(t4, font=f4)) / 4, 1280), t4, font=f4, fill=(147, 164, 189, 255))
    t3 = "actiwave.ai"
    f3 = font(128)
    d.text(((W - d.textlength(t3, font=f3)) / 4, 1560), t3, font=f3, fill=CYAN)
    im.convert("RGB").save(FRAMES / "ending.png")


subtitle("s1a", "01 · AI 生成", "一句话,生成电影级分镜")
subtitle("s1b", "01 · AI 生成", "角色与场景,全程一致")
subtitle("s1c", "01 · AI 生成", "不是素材拼接,是逐拍生成")
subtitle("s4", "02 · 创作端", "画布即导演台:设定集 → 分支图 → 分镜")
subtitle("s3", "03 · 生成即可玩", "选角、连播、交互抉择——直接能玩", top=True)
subtitle("s4", "03 · 生成即可玩", "每个选择,都通向不同结局", top=True)
opening()
ending()
print("overlays done")
