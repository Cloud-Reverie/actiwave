#!/usr/bin/env python3
"""生成 5 分钟 4K 宣传片的字幕、开场与结尾画面。"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).parent
FRAMES = ROOT / "frames-5m"
FRAMES.mkdir(exist_ok=True)
FONT_PATH = "/System/Library/Fonts/Hiragino Sans GB.ttc"
W, H = 3840, 2160
CYAN = (125, 211, 252, 255)
INK = (232, 236, 241, 255)
MUTED = (147, 164, 189, 255)


def font(size):
    return ImageFont.truetype(FONT_PATH, size)


def centered_text(draw, text, y, face, fill):
    width = draw.textlength(text, font=face)
    draw.text(((W - width) / 2, y), text, font=face, fill=fill)


def subtitle(name, tag, text, top=False, accent=CYAN):
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    band_h = 360
    base = 0 if top else H - band_h
    for i in range(band_h):
        t = i / band_h
        alpha = int(210 * (t if not top else 1 - t) ** 1.5)
        d.line((0, base + i, W, base + i), fill=(4, 8, 16, alpha))
    tag_face = font(42)
    tag_w = d.textlength(tag, font=tag_face)
    tag_y = 72
    d.rounded_rectangle(
        (144, tag_y, 144 + tag_w + 56, tag_y + 72),
        radius=36,
        fill=(13, 21, 35, 225),
        outline=(34, 211, 238, 120),
        width=2,
    )
    d.text((172, tag_y + 10), tag, font=tag_face, fill=accent)
    main_face = font(76)
    main_w = d.textlength(text, font=main_face)
    if main_w > W - 320:
        raise ValueError(f"subtitle too wide: {name}")
    text_y = 136 if top else H - 152
    centered_text(d, text, text_y + 4, main_face, (0, 0, 0, 180))
    centered_text(d, text, text_y, main_face, INK)
    im.save(FRAMES / f"{name}.png")


def vertical_gradient(top, bottom):
    im = Image.new("RGB", (W, H))
    d = ImageDraw.Draw(im)
    for y in range(H):
        t = y / H
        color = tuple(int(top[k] + (bottom[k] - top[k]) * t) for k in range(3))
        d.line((0, y, W, y), fill=color)
    return im.convert("RGBA")


def opening():
    im = vertical_gradient((7, 13, 22), (13, 21, 35))
    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse((W / 2 - 720, 40, W / 2 + 720, 1480), fill=(34, 211, 238, 30))
    im = Image.alpha_composite(im, glow)
    d = ImageDraw.Draw(im)
    logo = Image.open(ROOT / "logo-512.png").convert("RGBA")
    pixels = logo.load()
    for yy in range(logo.height):
        for xx in range(logo.width):
            r, g, b, a = pixels[xx, yy]
            if r > 235 and g > 235 and b > 235:
                pixels[xx, yy] = (r, g, b, 0)
    logo = logo.resize((240, 240))
    im.alpha_composite(logo, (W // 2 - 120, 230))
    d = ImageDraw.Draw(im)
    centered_text(d, "互动影游 · 全生命周期 Agent", 650, font(164), INK)
    centered_text(d, "从创意到宣发，一个人做出商业级互动影游", 940, font(76), CYAN)
    centered_text(d, "凌波 ActiWave · actiwave.ai", 1710, font(54), MUTED)
    im.convert("RGB").save(FRAMES / "opening.png")


def ending():
    im = vertical_gradient((7, 13, 22), (13, 21, 35))
    d = ImageDraw.Draw(im)
    centered_text(d, "一个人，就是一支剧组", 120, font(116), INK)
    covers = ["shot-01-frame.jpg", "cover-changye.jpg", "cover-wudu.jpg"]
    cw, ch, gap = 1120, 700, 80
    x0 = (W - (cw * 3 + gap * 2)) / 2
    for i, name in enumerate(covers):
        cover = Image.open(ROOT / name).convert("RGBA")
        cover = cover.resize((cw, int(cover.height * cw / cover.width)))
        cover = cover.crop((0, (cover.height - ch) // 2, cw, (cover.height - ch) // 2 + ch))
        x = int(x0 + i * (cw + gap))
        mask = Image.new("L", (cw, ch), 0)
        ImageDraw.Draw(mask).rounded_rectangle((0, 0, cw, ch), radius=36, fill=255)
        im.paste(cover, (x, 420), mask)
        d.rounded_rectangle((x, 420, x + cw, 420 + ch), radius=36, outline=(49, 67, 95, 255), width=4)
    centered_text(d, "《雨停之前》《长夜烬明》《雾都疑云》 · 三部完整作品已上线", 1250, font(56), MUTED)
    centered_text(d, "现在，开始创作你的第一部互动影游", 1430, font(72), INK)
    centered_text(d, "actiwave.ai", 1610, font(128), CYAN)
    im.convert("RGB").save(FRAMES / "ending.png")


subtitle("w1a", "01 · 从 0 到 1", "一句话，开启互动影游创作")
subtitle("w1b", "01 · 从 0 到 1", "题材、风格、作品名，一步步确认")
subtitle("w1c", "01 · 从 0 到 1", "设定集、分镜、抉择与结局，一次生成")
subtitle("w1d", "01 · 从 0 到 1", "新项目就绪，进入导演画布")
subtitle("e1", "02 · 设定集", "角色、场景、物品，都是可复用资产")
subtitle("e2", "02 · 视觉锚点", "人物定妆图组，锁定角色一致性")
subtitle("e3", "02 · 视觉锚点", "场景定场图，统一世界质感")
subtitle("v1", "03 · 玩法变量", "变量，让剧情响应玩家行为")
subtitle("v2", "03 · 分支守卫", "条件满足，才进入对应结局")
subtitle("g1", "04 · 剧情图", "节点、连线、选择项与结局，自由编排")
subtitle("b1", "05 · 分镜导演台", "镜位、运镜、光影与对白，逐拍可调")
subtitle("a1", "06 · 影像生成", "首帧先行，再图生视频")
subtitle("a2", "真实生成影像", "同一个角色，每个镜头都长一个样")
subtitle("a3", "真实生成影像", "人物、场景与画风保持一致")
subtitle("a4", "真实生成影像", "不是素材拼接，是逐拍生成")
subtitle("p1", "07 · 生成即可玩", "选角、连播、交互抉择——直接能玩", top=True)
subtitle("p2", "07 · 生成即可玩", "每个选择，都通向不同结局", top=True)
subtitle("x1", "08 · 发布与导出", "在线发布，或导出 Mac 独立应用")
subtitle("x2", "08 · 智能宣发", "作品上线，宣发页面同步就绪")
subtitle("c1", "能力版图 · 概念演示", "一次创作，面向多种平台发布", accent=(240, 217, 140, 255))
subtitle("c2", "互动玩法 · 概念演示", "切水果：动作结果也能驱动剧情", accent=(240, 217, 140, 255))
subtitle("c3", "互动玩法 · 概念演示", "鉴定文物：观察与判断成为线索", accent=(240, 217, 140, 255))
subtitle("c4", "互动玩法 · 概念演示", "QTE：节奏与反应改变剧情走向", accent=(240, 217, 140, 255))
subtitle("c5", "算力内购 · 概念演示", "基于算力的作品内购与内容变现", accent=(240, 217, 140, 255))
subtitle("f1", "未来能力展望", "AI 即时生态内容，让作品世界持续生长", accent=(167, 139, 250, 255))
subtitle("r1", "全生命周期 Agent", "设定、剧情、影像、交互，一体完成")
subtitle("r2", "全生命周期 Agent", "生成即可玩，发布即可分享")
subtitle("r3", "真实作品", "三部完整作品已经上线")
subtitle("r4", "真实作品", "真实生成，真实可玩")
opening()
ending()
print("5m overlays done")
