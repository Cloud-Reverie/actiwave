#!/usr/bin/env python3
"""按字幕单源时间轴混合 90 秒完整亮点稳定版旁白。"""
import subprocess
from pathlib import Path
from timeline_90s_full import DURATION, SEGMENTS

ROOT = Path(__file__).parent
OUT = ROOT / "voice-90s-full"
command = ["ffmpeg", "-v", "error", "-y"]
filters = []
previous_end = 0.0
for index, segment in enumerate(SEGMENTS):
    path = ROOT / segment["audio"]
    start = segment["start"]
    probe = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
        check=True, capture_output=True, text=True,
    )
    duration = float(probe.stdout.strip())
    if start < previous_end:
        raise RuntimeError(f"旁白重叠: {segment['text']}")
    previous_end = start + duration
    if previous_end > DURATION:
        raise RuntimeError(f"旁白超出成片: {segment['text']}")
    command += ["-i", str(path)]
    filters.append(f"[{index}:a]adelay={round(start * 1000)}:all=1[a{index}]")

filters.append(
    "".join(f"[a{index}]" for index in range(len(SEGMENTS)))
    + f"amix=inputs={len(SEGMENTS)}:duration=longest:normalize=0,"
    + f"volume=1.4,alimiter=limit=0.95,apad=whole_dur={DURATION},"
    + "aformat=sample_rates=48000:channel_layouts=stereo[out]"
)
command += [
    "-filter_complex", ";".join(filters),
    "-map", "[out]", "-t", str(DURATION),
    "-c:a", "aac", "-b:a", "192k", str(OUT / "narration-60.m4a"),
]
subprocess.run(command, check=True)
subprocess.run(
    [
        "ffmpeg", "-v", "error", "-y",
        "-i", str(ROOT.parent / "actiwave-promo-90s-full-4k60.mp4"),
        "-i", str(OUT / "narration-60.m4a"),
        "-c", "copy", "-movflags", "+faststart", "-t", str(DURATION),
        str(ROOT.parent / "actiwave-promo-90s-full-4k60-voice.mp4"),
    ],
    check=True,
)
print(f"done: {len(SEGMENTS)} 段旁白与字幕共用时间轴")
