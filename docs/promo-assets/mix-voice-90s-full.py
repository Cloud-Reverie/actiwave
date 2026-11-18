#!/usr/bin/env python3
"""混合 90 秒完整亮点版旁白并无损封装到 4K 画面。"""
import subprocess
from pathlib import Path

ROOT = Path(__file__).parent
NEW = ROOT / "voice-90s-full"
OUT = ROOT / "voice-90s-full"
DURATION = 90
SEGMENTS = [
    (ROOT / "voice-5m" / "v01a.mp3", 2.2),
    (ROOT / "voice-5m" / "v02a.mp3", 9.5),
    (ROOT / "voice-5m" / "v05a.mp3", 14.5),
    (ROOT / "voice-5m" / "v06a.mp3", 20.5),
    (ROOT / "voice-5m" / "v06c.mp3", 26.0),
    (ROOT / "voice-5m" / "v07a.mp3", 30.0),
    (ROOT / "voice-5m" / "v07b.mp3", 48.0),
    (ROOT / "voice-5m" / "v08b.mp3", 57.2),
    (NEW / "platform.mp3", 61.2),
    (NEW / "gameplay.mp3", 65.2),
    (NEW / "commerce.mp3", 74.2),
    (NEW / "future.mp3", 79.2),
    (NEW / "ending.mp3", 85.3),
]

command = ["ffmpeg", "-v", "error", "-y"]
filters = []
previous_end = 0.0
for index, (path, start) in enumerate(SEGMENTS):
    probe = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
        check=True, capture_output=True, text=True,
    )
    duration = float(probe.stdout.strip())
    if start < previous_end:
        raise RuntimeError(f"旁白重叠: {path.name} @ {start}s, 前一段结束于 {previous_end:.3f}s")
    previous_end = start + duration
    if previous_end > DURATION:
        raise RuntimeError(f"旁白超出成片: {path.name} 结束于 {previous_end:.3f}s")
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
    "-c:a", "aac", "-b:a", "192k", str(OUT / "narration.m4a"),
]
subprocess.run(command, check=True)
subprocess.run(
    [
        "ffmpeg", "-v", "error", "-y",
        "-i", str(ROOT.parent / "actiwave-promo-90s-full-4k.mp4"),
        "-i", str(OUT / "narration.m4a"),
        "-c", "copy", "-movflags", "+faststart", "-t", str(DURATION),
        str(ROOT.parent / "actiwave-promo-90s-full-4k-voice.mp4"),
    ],
    check=True,
)
print(f"done: {len(SEGMENTS)} 段旁白，{DURATION} 秒")
