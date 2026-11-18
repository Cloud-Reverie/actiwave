#!/usr/bin/env python3
"""制作 90 秒宣传片的 4K 封面首帧与结尾实景画面。"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).parent
DOCS = ROOT.parent
FONT_PATH = "/System/Library/Fonts/Hiragino Sans GB.ttc"
W, H = 3840, 2160
INK = (232, 236, 241, 255)
CYAN = (125, 211, 252, 255)
MUTED = (147, 164, 189, 255)
MOON = (240, 217, 140, 255)


def font(size):
    return ImageFont.truetype(FONT_PATH, size)


def scene(path, dark_side):
    source = Image.open(path).convert("RGB")
    scale = max(W / source.width, H / source.height)
    source = source.resize((round(source.width * scale), round(source.height * scale)), Image.Resampling.LANCZOS)
    left = (source.width - W) // 2
    top = (source.height - H) // 2
    image = source.crop((left, top, left + W, top + H)).convert("RGBA")
    tint = Image.new("RGBA", (W, H), (7, 13, 22, 44))
    image = Image.alpha_composite(image, tint)
    gradient = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(gradient)
    for x in range(W):
        t = x / W
        strength = (1 - t) if dark_side == "left" else t
        alpha = round(42 + 196 * strength ** 1.45)
        d.line((x, 0, x, H), fill=(4, 8, 16, alpha))
    image = Image.alpha_composite(image, gradient)
    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    if dark_side == "left":
        gd.ellipse((-460, 460, 1600, 2520), fill=(34, 211, 238, 32))
    else:
        gd.ellipse((2250, 300, 4500, 2550), fill=(167, 139, 250, 30))
    glow = glow.filter(ImageFilter.GaussianBlur(140))
    return Image.alpha_composite(image, glow)


def brand(image, x, y):
    logo = Image.open(ROOT / "logo-512.png").convert("RGBA").resize((112, 112), Image.Resampling.LANCZOS)
    image.alpha_composite(logo, (x, y))
    d = ImageDraw.Draw(image)
    d.text((x + 142, y + 18), "凌波 ActiWave", font=font(48), fill=INK)


def pill(draw, text, x, y, color=CYAN):
    face = font(34)
    width = draw.textlength(text, font=face)
    draw.rounded_rectangle((x, y, x + width + 48, y + 64), radius=32, fill=(13, 21, 35, 205), outline=(*color[:3], 115), width=2)
    draw.text((x + 24, y + 10), text, font=face, fill=color)


def wave_lines(draw, origin_x, origin_y):
    for index, color in enumerate(((34, 211, 238, 95), (125, 211, 252, 65), (167, 139, 250, 55))):
        box = (origin_x - index * 54, origin_y + index * 48, origin_x + 1050 + index * 54, origin_y + 430 + index * 48)
        draw.arc(box, start=196, end=338, fill=color, width=3)


def make_cover():
    image = scene(ROOT / "shot-01-frame.jpg", "left")
    brand(image, 220, 140)
    d = ImageDraw.Draw(image)
    pill(d, "AI 原生互动影游创作平台", 220, 500)
    d.text((220, 660), "互动影游", font=font(158), fill=INK)
    d.text((220, 875), "全生命周期 Agent", font=font(146), fill=CYAN)
    d.text((224, 1130), "从一句话，到一部可玩的作品", font=font(62), fill=INK)
    d.text((224, 1245), "真实生成 · 实景游玩 · 多结局互动", font=font(40), fill=MUTED)
    wave_lines(d, 120, 1590)
    d.text((224, 1810), "一个人，就是一支剧组", font=font(42), fill=MOON)
    image.convert("RGB").save(DOCS / "actiwave-promo-90s-cover.png")


def make_ending():
    image = scene(ROOT / "shots" / "shot-08-frame.jpg", "right")
    brand(image, 220, 140)
    d = ImageDraw.Draw(image)
    pill(d, "YOUR STORY STARTS HERE", 2100, 510, MOON)
    d.text((2094, 680), "一个人，", font=font(148), fill=INK)
    d.text((2094, 885), "就是一支剧组", font=font(142), fill=CYAN)
    d.text((2100, 1165), "现在，开始创作你的", font=font(54), fill=INK)
    d.text((2100, 1255), "第一部互动影游", font=font(54), fill=INK)
    d.text((2100, 1580), "actiwave.ai", font=font(94), fill=CYAN)
    d.text((2104, 1745), "凌波逐浪，梦起千章", font=font(38), fill=MUTED)
    wave_lines(d, 1990, 1830)
    image.convert("RGB").save(DOCS / "actiwave-promo-90s-ending.png")


make_cover()
make_ending()
print("90s cover and ending done")
