#!/usr/bin/env python3
"""生成 5 分钟 4K 宣传片的 MiniMax 分段旁白与起点时间轴。"""
import json
import os
import urllib.request
from pathlib import Path

KEY = os.popen("grep -E 'MINIMAX.*KEY' /Users/softwind/Workspace-AI/actiwave/code/apps/server/.env | head -1 | cut -d= -f2- | tr -d '\"'").read().strip()
OUT = Path(__file__).parent / "voice-5m"
OUT.mkdir(exist_ok=True)

SEGMENTS = {
    "v00": ("凌波 ActiWave,互动影游全生命周期 Agent。从创意到宣发,一个人完成一部互动影游。", 1),
    "v01a": ("一句话的故事灵感,AI 帮你润色成有冲突、有悬念的完整叙事。", 11),
    "v01b": ("选定题材风格,确认作品名,剩下的交给创作 Agent。", 19),
    "v01c": ("设定集、剧情分镜、交互抉择与双结局,一次生成,结构完整。", 25),
    "v01d": ("新项目已就绪,进入你的导演画布。", 32),
    "v02a": ("角色、场景、物品,都是可管理、可复用的实体卡。", 36),
    "v02b": ("AI 定妆图组给每个角色钉上视觉锚点,后续镜头都能复用。", 44),
    "v03a": ("信任、勇气、线索,玩法变量由你定义,剧情真正响应玩家行为。", 56),
    "v03b": ("分支守卫决定:满足条件,才进入这个结局。", 64),
    "v04a": ("在剧情图里,每一个节点、连线和结局,都清晰可见。", 71),
    "v04b": ("选择项、变量效果与选后跳转自由编排,不是一篇线性剧本,而是一张可运行的叙事网络。", 80),
    "v05a": ("进入分镜,镜位、运镜、光影、对白,逐拍可调。", 91),
    "v05b": ("不满意就改提示词、换首帧、定向重生成,不必推翻整个作品。", 101),
    "v06a": ("首帧先行,再图生视频,人物与场景全程一致。", 111),
    "v06b": ("同一个角色,每一个镜头都长一个样。", 121),
    "v06c": ("这不是素材拼接,是逐拍生成的电影。", 128),
    "v07a": ("生成即可玩。视频自动连播,到抉择点,由玩家做出决定。", 136),
    "v07b": ("每个选择,都通向不同的后续与结局。", 145),
    "v08a": ("作品可以在线发布,自动生成宣发页面,观众打开浏览器就能体验。", 154),
    "v08b": ("也可以导出 Mac 独立应用,离线游玩。", 164),
    "v09": ("一次创作,还可以面向 Mac、Windows、iOS、Android 等多种平台发布,让同一部作品抵达更多设备。", 172),
    "v10": ("互动不只有选项卡。切水果这样的动作玩法,也可以成为剧情中的一环,把操作结果写回故事变量。", 189),
    "v11": ("鉴定文物,把观察、分析和判断做成互动;发现的每一条线索,都能改变后续分支。", 201),
    "v12": ("QTE 把节奏与反应引入叙事,成功或失败,都可以通向不同的剧情走向。", 213),
    "v13a": ("商业化也可以围绕算力展开:额外剧情、个性化角色与场景,都能设计成作品内的算力内购。", 226),
    "v13b": ("观众为更丰富的生成体验付费,创作者获得新的内容变现空间。", 237),
    "v14a": ("未来,还可以支持 AI 即时生态内容。", 246),
    "v14b": ("角色、场景、剧情与互动事件随玩家行为持续生成,让作品世界在发布后仍能生长。", 255),
    "v15a": ("从设定、剧情、影像到试玩、发布和宣发,一套工作流,覆盖互动影游全生命周期。", 267),
    "v15b": ("三部完整作品已经上线,真实生成,真实可玩。", 278),
    "v16": ("一个人,就是一支剧组。现在,开始创作你的第一部互动影游。", 287),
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
        data = json.loads(resp.read())
    audio_hex = data.get("data", {}).get("audio", "")
    if not audio_hex:
        raise RuntimeError(f"{name}: {str(data)[:400]}")
    target.write_bytes(bytes.fromhex(audio_hex))
    print(f"ok {name} ({data['extra_info']['audio_length']}ms) start={start}s", flush=True)

(OUT / "timeline.json").write_text(json.dumps({k: v[1] for k, v in SEGMENTS.items()}, indent=2) + "\n")
print("all done")
