#!/usr/bin/env python3
"""MiniMax TTS 生成宣传长片分段旁白。"""
import json
import os
import urllib.request
from pathlib import Path

KEY = os.popen("grep -E 'MINIMAX.*KEY' /Users/softwind/Workspace-AI/actiwave/code/apps/server/.env | head -1 | cut -d= -f2- | tr -d '\"'").read().strip()
OUT = Path(__file__).parent / "voice"
OUT.mkdir(exist_ok=True)

# 段名 → (解说词, 段起始秒)
SEGMENTS = {
    "v0": ("凌波 ActiWave,互动影游全生命周期 Agent。", 0),
    "v1a": ("一句话的故事灵感,AI 帮你润色成有冲突、有悬念的完整叙事。", 5),
    "v1b": ("选定题材风格,AI 建议作品名。", 15),
    "v1c": ("设定集、五个分镜、交互抉择与双结局,一次生成,结构完整。", 20),
    "v1d": ("新项目已就绪,进入你的导演画布。", 29),
    "v2a": ("角色、场景、物品,都是一等实体卡。", 35),
    "v2b": ("AI 定妆图组:头像特写加全身四朝向,给每个角色钉上视觉锚点。", 40),
    "v3": ("玩法变量驱动剧情:信任、勇气、线索,都由你定义。", 48),
    "v4": ("分支守卫决定:满足条件,才进入这个结局。", 56),
    "v5": ("镜位、运镜、光影,逐拍可调。", 61),
    "v6": ("选择卡:选项、变量效果、选后跳转,交互自由编排。", 66),
    "v7": ("首帧先行,再图生视频,人物与场景全程一致。", 72),
    "v8a": ("看看生成出来的画面。", 80),
    "v8b": ("同一个角色,每一个镜头都长一个样。", 86),
    "v8c": ("这不是素材拼接,是逐拍生成的电影。", 92),
    "v9a": ("生成即可玩。选择你的主角,剧情自动连播;到抉择点,你来做决定。", 98),
    "v9b": ("每个选择,都通向不同结局。", 120),
    "v10": ("一键发布,导出 Mac 独立应用,作品随时离线游玩。", 132),
    "v11": ("从创意到宣发,一个人,就是一支剧组。", 140),
    "v12": ("三部作品已上线。现在,来写出你的第一部。", 150),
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
    req = urllib.request.Request(
        "https://api.minimax.chat/v1/t2a_v2",
        data=json.dumps(payload).encode(),
        headers={"Authorization": f"Bearer {KEY}", "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        d = json.loads(resp.read())
    audio_hex = d.get("data", {}).get("audio", "")
    if not audio_hex:
        print(f"FAIL {name}: {str(d)[:200]}")
        continue
    target.write_bytes(bytes.fromhex(audio_hex))
    print(f"ok {name} ({d['extra_info']['audio_length']}ms) start={start}s")

(OUT / "timeline.json").write_text(json.dumps({k: v[1] for k, v in SEGMENTS.items()}, indent=1))
print("all done")
