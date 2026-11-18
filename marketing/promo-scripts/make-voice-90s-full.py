#!/usr/bin/env python3
"""生成 90 秒完整亮点版所需的五段短旁白。"""
import json
import os
import urllib.request
from pathlib import Path

KEY = os.popen("grep -E 'MINIMAX.*KEY' /Users/softwind/Workspace-AI/actiwave/code/apps/server/.env | head -1 | cut -d= -f2- | tr -d '\"'").read().strip()
OUT = Path(__file__).parent / "voice-90s-full"
OUT.mkdir(exist_ok=True)
SEGMENTS = {
    "platform": ("一次创作，多平台发布。", 61.2),
    "gameplay": ("切水果、文物鉴定、QTE，让操作直接驱动剧情。", 65.2),
    "commerce": ("算力内购，让生成内容成为作品权益。", 74.2),
    "future": ("未来，AI 即时生态内容，让作品世界持续生长。", 79.2),
    "ending": ("一个人，就是一支剧组。开始创作吧。", 85.3),
}

for name, (text, start) in SEGMENTS.items():
    target = OUT / f"{name}.mp3"
    if target.exists():
        print(f"skip {name}")
        continue
    payload = {
        "model": "speech-2.5-hd-preview",
        "text": text,
        "voice_setting": {"voice_id": "male-qn-qingse", "speed": 1.0, "vol": 1.0, "pitch": 0},
        "audio_setting": {"format": "mp3", "sample_rate": 32000},
    }
    request = urllib.request.Request(
        "https://api.minimax.chat/v1/t2a_v2",
        data=json.dumps(payload).encode(),
        headers={"Authorization": f"Bearer {KEY}", "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=60) as response:
        data = json.loads(response.read())
    audio_hex = data.get("data", {}).get("audio", "")
    if not audio_hex:
        raise RuntimeError(f"{name}: {str(data)[:400]}")
    target.write_bytes(bytes.fromhex(audio_hex))
    print(f"ok {name} ({data['extra_info']['audio_length']}ms) start={start}s", flush=True)

(OUT / "timeline.json").write_text(json.dumps({k: v[1] for k, v in SEGMENTS.items()}, indent=2) + "\n")
print("all done")
