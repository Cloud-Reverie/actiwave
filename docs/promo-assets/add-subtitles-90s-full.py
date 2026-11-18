#!/usr/bin/env python3
"""把同步字幕按起止时间叠加到 60fps 完整亮点版。"""
import json
import subprocess
from pathlib import Path
from timeline_90s_full import DURATION, FPS

ROOT = Path(__file__).parent
OUT = ROOT / "frames-90s-full-60"
timeline = json.loads((OUT / "subtitles.json").read_text())
command = ["ffmpeg", "-v", "error", "-y", "-i", str(OUT / "concat-video.mp4")]
for item in timeline:
    command += ["-loop", "1", "-i", str(OUT / "subtitles" / item["file"])]

filters = [f"[0:v]fps={FPS}[base]"]
previous = "base"
for item in timeline:
    target = f"caption{item['index']}"
    filters.append(
        f"[{previous}][{item['index'] + 1}:v]overlay=0:0:"
        f"enable='between(t,{item['start']:.3f},{item['end']:.3f})'[{target}]"
    )
    previous = target
filters.append(f"[{previous}]setsar=1[out]")
command += [
    "-filter_complex", ";".join(filters),
    "-map", "[out]", "-t", str(DURATION),
    "-c:v", "libx264", "-preset", "fast", "-crf", "19",
    "-pix_fmt", "yuv420p", "-an", "-movflags", "+faststart",
    str(ROOT.parent / "actiwave-promo-90s-full-4k60.mp4"),
]
subprocess.run(command, check=True)
print(f"done: {len(timeline)} 条字幕已按时间叠加")
