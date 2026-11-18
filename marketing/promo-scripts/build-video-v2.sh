#!/usr/bin/env bash
# 凌波 ActiWave 宣传长片 v2:创作端全生命周期 + 生成质量 + 试玩 + 导出 + 愿景
set -euo pipefail
cd "$(dirname "$0")"
OUT=frames
mkdir -p "$OUT"

render() { # 输入 开始秒 时长 字幕PNG 输出
  local IN="$1" SS="$2" DUR="$3" OV="$4" OUTF="$5"
  ffmpeg -v error -y -ss "$SS" -t "$DUR" -i "$IN" -i "$OUT/$OV" -filter_complex "
    [0:v]scale=1920:1080:force_original_aspect_ratio=increase,
         crop=1920:1080,setsar=1,fps=30[base];
    [base][1:v]overlay=0:0,
         fade=t=in:st=0:d=0.35,fade=t=out:st=$(echo "$DUR - 0.35" | bc):d=0.35[v]" \
    -map "[v]" -c:v libx264 -preset medium -crf 19 -pix_fmt yuv420p -an "$OUTF"
}
still() {
  ffmpeg -v error -y -loop 1 -t "$2" -i "$1" -filter_complex "
    [0:v]scale=1920:1080,setsar=1,fps=30,
         fade=t=in:st=0:d=0.5,fade=t=out:st=$(echo "$2 - 0.5" | bc):d=0.5[v]" \
    -map "[v]" -c:v libx264 -preset medium -crf 19 -pix_fmt yuv420p -an "$3"
}

still "$OUT/opening.png" 5 "$OUT/v0.mp4"
# 01 从 0 到 1
render recordings/r1a-wizard.webm 2 10 L1a.png "$OUT/v1a.mp4"
render recordings/r1b-style.webm 0 5 L1b.png "$OUT/v1b.mp4"
render recordings/r1e-created.webm 0 9 L1c.png "$OUT/v1c.mp4"
render recordings/r1f-canvas.webm 0 6 L1d.png "$OUT/v1d.mp4"
# 02 设定集
render recordings/r2a-codex.webm 0 5 L2a.png "$OUT/v2a.mp4"
render recordings/r2b-genset.webm 2 8 L2b.png "$OUT/v2b.mp4"
# 03 变量
render recordings/r3-v2.webm 0 8 L3.png "$OUT/v3.mp4"
# 04 分支守卫
render recordings/r4-fix.webm 0 5 L4.png "$OUT/v4.mp4"
# 05 分镜编辑
render recordings/r5-v2.webm 0 5 L5.png "$OUT/v5.mp4"
# 06 选择项
render recordings/r6-v2.webm 0 6 L6.png "$OUT/v6.mp4"
# 07 影像生成
render recordings/r7-v2.webm 0 8 L7.png "$OUT/v7.mp4"
# 生成质量三连(沿用 v1 字幕)
render shots/shot-01.mp4 0 6 s1a.png "$OUT/v8a.mp4"
render shots/shot-03.mp4 0 6 s1b.png "$OUT/v8b.mp4"
render shots/shot-08.mp4 0 6 s1c.png "$OUT/v8c.mp4"
# 试玩
render recordings/play-a.webm 4 22 s3.png "$OUT/v9a.mp4"
render recordings/play-b.webm 0 12 s4.png "$OUT/v9b.mp4"
# 08 发布导出
render recordings/r8-v2.webm 0 8 L8.png "$OUT/v10.mp4"
# 愿景(宣传网站)
render recordings/r9-site.webm 0 10 L9.png "$OUT/v11.mp4"
still "$OUT/ending.png" 6 "$OUT/v12.mp4"

cat > "$OUT/concat-v2.txt" <<EOF
file 'v0.mp4'
file 'v1a.mp4'
file 'v1b.mp4'
file 'v1c.mp4'
file 'v1d.mp4'
file 'v2a.mp4'
file 'v2b.mp4'
file 'v3.mp4'
file 'v4.mp4'
file 'v5.mp4'
file 'v6.mp4'
file 'v7.mp4'
file 'v8a.mp4'
file 'v8b.mp4'
file 'v8c.mp4'
file 'v9a.mp4'
file 'v9b.mp4'
file 'v10.mp4'
file 'v11.mp4'
file 'v12.mp4'
EOF
ffmpeg -v error -y -f concat -safe 0 -i "$OUT/concat-v2.txt" -c copy ../actiwave-promo-full.mp4
echo "DONE: $(ffprobe -v error -show_entries format=duration -of csv=p=0 ../actiwave-promo-full.mp4)s"
