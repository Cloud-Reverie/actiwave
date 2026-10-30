#!/usr/bin/env python3
"""按 300 秒时间轴混合 5 分钟宣传片旁白，并无损封装到 4K 画面。"""
import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).parent
VOICE = ROOT / "voice-5m"
DURATION = 300
timeline = json.loads((VOICE / "timeline.json").read_text())
items = sorted(timeline.items(), key=lambda item: item[1])
command = ["ffmpeg", "-v", "error", "-y"]
filters = []
previous_end = 0.0

for index, (name, start) in enumerate(items):
    path = VOICE / f"{name}.mp3"
    probe = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
        check=True,
        capture_output=True,
        text=True,
    )
    duration = float(probe.stdout.strip())
    if start < previous_end:
        raise RuntimeError(f"旁白重叠: {name} @ {start}s, 前一段结束于 {previous_end:.3f}s")
    previous_end = start + duration
    if previous_end > DURATION:
        raise RuntimeError(f"旁白超出成片: {name} 结束于 {previous_end:.3f}s")
    command += ["-i", str(path)]
    filters.append(f"[{index}:a]adelay={round(start * 1000)}:all=1[a{index}]")

filters.append(
    "".join(f"[a{index}]" for index in range(len(items)))
    + f"amix=inputs={len(items)}:duration=longest:normalize=0,"
    + f"volume=1.4,alimiter=limit=0.95,apad=whole_dur={DURATION},"
    + "aformat=sample_rates=48000:channel_layouts=stereo[out]"
)
command += [
    "-filter_complex",
    ";".join(filters),
    "-map",
    "[out]",
    "-t",
    str(DURATION),
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    str(VOICE / "narration.m4a"),
]
subprocess.run(command, check=True)
subprocess.run(
    [
        "ffmpeg",
        "-v",
        "error",
        "-y",
        "-i",
        str(ROOT.parent / "actiwave-promo-5m-4k.mp4"),
        "-i",
        str(VOICE / "narration.m4a"),
        "-c",
        "copy",
        "-movflags",
        "+faststart",
        "-t",
        str(DURATION),
        str(ROOT.parent / "actiwave-promo-5m-4k-voice.mp4"),
    ],
    check=True,
)
print(f"done: {len(items)} 段旁白，{DURATION} 秒")
