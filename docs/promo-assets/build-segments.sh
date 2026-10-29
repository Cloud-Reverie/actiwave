#!/usr/bin/env bash
# 凌波 ActiWave 宣传视频合成:真实素材 + 字幕包装,1080p
set -euo pipefail
cd "$(dirname "$0")"
FONT="/System/Library/Fonts/Hiragino Sans GB.ttc"
OUT=frames
mkdir -p "$OUT"

# 统一规格:1920x1080 30fps;字幕条(底部半透明)+ 主标题 + 顶部小标签
# 参数:输入 开始秒 时长 标签 主字幕 输出
render() {
  local IN="$1" SS="$2" DUR="$3" TAG="$4" TEXT="$5" OUTF="$6"
  ffmpeg -v error -y -ss "$SS" -t "$DUR" -i "$IN" -filter_complex "
    [0:v]scale=1920:1080:force_original_aspect_ratio=increase,
         crop=1920:1080,setsar=1,fps=30,
         drawbox=x=0:y=ih-170:w=iw:h=170:color=black@0.45:t=fill,
         drawtext=fontfile='$FONT':text='$TAG':fontsize=26:fontcolor=0x7dd3fc:x=60:y=44,
         drawtext=fontfile='$FONT':text='$TEXT':fontsize=44:fontcolor=white:x=(w-text_w)/2:y=h-112:shadowcolor=black@0.7:shadowx=0:shadowy=2,
         fade=t=in:st=0:d=0.4,fade=t=out:st=$(echo "$DUR - 0.4" | bc):d=0.4[v]" \
    -map "[v]" -c:v libx264 -preset medium -crf 19 -pix_fmt yuv420p -an "$OUTF"
}

# s1 · 生成质量三连(每段 6s)
render shots/shot-01.mp4 0 6 "01 · AI 生成" "一句话,生成电影级分镜" "$OUT/s1a.mp4"
render shots/shot-03.mp4 0 6 "01 · AI 生成" "角色与场景,全程一致" "$OUT/s1b.mp4"
render shots/shot-08.mp4 0 6 "01 · AI 生成" "不是素材拼接,是逐拍生成" "$OUT/s1c.mp4"

# s2 · 创作画布(取 beats 表最清晰的 12s)
render recordings/canvas2.webm 3 12 "02 · 创作端" "画布即导演台:设定集 → 分支图 → 分镜" "$OUT/s2.mp4"

# s3 · 试玩连播(选角 + 连播 24s)
render recordings/play-a.webm 4 24 "03 · 生成即可玩" "选角、连播、交互抉择——直接能玩" "$OUT/s3.mp4"

# s4 · 选择卡与结局(14s)
render recordings/play-b.webm 0 14 "03 · 生成即可玩" "每个选择,都通向不同结局" "$OUT/s4.mp4"

echo "segments done"; ls -lh "$OUT"
