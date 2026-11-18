#!/usr/bin/env python3
"""将既有中文旁白重排到 90 秒精华片，并无损封装到 4K 画面。"""
import subprocess
from pathlib import Path

ROOT = Path(__file__).parent
OUT = ROOT / "voice-90s"
OUT.mkdir(exist_ok=True)
DURATION = 90
SEGMENTS = [
    (ROOT / "voice" / "v0.mp3", 0.1),
    (ROOT / "voice-5m" / "v01a.mp3", 5.4),
    (ROOT / "voice-5m" / "v02a.mp3", 14.5),
    (ROOT / "voice-5m" / "v03b.mp3", 19.6),
    (ROOT / "voice-5m" / "v05a.mp3", 24.0),
    (ROOT / "voice-5m" / "v06a.mp3", 30.0),
    (ROOT / "voice-5m" / "v06b.mp3", 36.0),
    (ROOT / "voice-5m" / "v06c.mp3", 42.0),
    (ROOT / "voice-5m" / "v07a.mp3", 47.0),
    (ROOT / "voice-5m" / "v07b.mp3", 64.0),
    (ROOT / "voice-5m" / "v08a.mp3", 72.5),
    (ROOT / "voice-5m" / "v16.mp3", 82.0),
]

command = ["ffmpeg", "-v", "error", "-y"]
filters = []
previous_end = 0.0
for index, (path, start) in enumerate(SEGMENTS):
    probe = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
        check=True,
        capture_output=True,
        text=True,
    )
    duration = float(probe.stdout.strip())
    if start < previous_end:
        raise RuntimeError(f"旁白重叠: {path.name} @ {start}s")
    previous_end = start + duration
    if previous_end > DURATION:
        raise RuntimeError(f"旁白超出成片: {path.name}")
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
        "-i", str(ROOT.parent / "actiwave-promo-90s-4k.mp4"),
        "-i", str(OUT / "narration.m4a"),
        "-c", "copy", "-movflags", "+faststart", "-t", str(DURATION),
        str(ROOT.parent / "actiwave-promo-90s-4k-voice.mp4"),
    ],
    check=True,
)
print(f"done: {len(SEGMENTS)} 段旁白，{DURATION} 秒")
