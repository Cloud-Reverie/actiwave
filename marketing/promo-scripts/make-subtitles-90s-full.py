#!/usr/bin/env python3
"""按旁白实际时长生成逐帧同步的 4K 字幕。"""
import json
import subprocess
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
from timeline_90s_full import DURATION, SEGMENTS

ROOT = Path(__file__).parent
OUT = ROOT / "frames-90s-full-60" / "subtitles"
OUT.mkdir(parents=True, exist_ok=True)
FONT_PATH = "/System/Library/Fonts/Hiragino Sans GB.ttc"
W, H = 3840, 2160


def duration(path):
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
        check=True, capture_output=True, text=True,
    )
    return float(result.stdout.strip())


def caption(text, target):
    image = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    band = 280
    for y in range(band):
        alpha = round(205 * (y / band) ** 1.35)
        draw.line((0, H - band + y, W, H - band + y), fill=(4, 8, 16, alpha))
    face = ImageFont.truetype(FONT_PATH, 60)
    if draw.textlength(text, font=face) > W - 320:
        raise ValueError(f"字幕超宽: {text}")
    width = draw.textlength(text, font=face)
    x = (W - width) / 2
    y = H - 126
    draw.text((x + 3, y + 3), text, font=face, fill=(0, 0, 0, 180))
    draw.text((x, y), text, font=face, fill=(232, 236, 241, 255))
    image.save(target)


timeline = []
previous_end = 0.0
for index, segment in enumerate(SEGMENTS):
    audio = ROOT / segment["audio"]
    start = segment["start"]
    end = start + duration(audio)
    if start < previous_end:
        raise RuntimeError(f"旁白重叠: {segment['text']}")
    if end > DURATION:
        raise RuntimeError(f"旁白超出成片: {segment['text']}")
    previous_end = end
    filename = f"caption-{index:02d}.png"
    caption(segment["text"], OUT / filename)
    timeline.append({"index": index, "file": filename, "start": start, "end": end, "text": segment["text"]})

(OUT.parent / "subtitles.json").write_text(json.dumps(timeline, ensure_ascii=False, indent=2) + "\n")
print(f"done: {len(timeline)} 条同步字幕")
