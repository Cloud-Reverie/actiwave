#!/usr/bin/env bash
# 凌波 ActiWave 宣传长片 4K 版:录屏原生 4K + 生成段 upscale + 4K 字幕
set -euo pipefail
cd "$(dirname "$0")"
OUT=frames
mkdir -p "$OUT"

render() { # 输入 开始秒 时长 字幕PNG 输出
  local IN="$1" SS="$2" DUR="$3" OV="$4" OUTF="$5"
  ffmpeg -v error -y -ss "$SS" -t "$DUR" -i "$IN" -i "$OUT/$OV" -filter_complex "
    [0:v]scale=3840:2160:force_original_aspect_ratio=increase,
         crop=3840:2160,setsar=1,fps=30[base];
    [base][1:v]overlay=0:0,
         fade=t=in:st=0:d=0.35,fade=t=out:st=$(echo "$DUR - 0.35" | bc):d=0.35[v]" \
    -map "[v]" -c:v libx264 -preset fast -crf 19 -pix_fmt yuv420p -an "$OUTF"
}
still() {
  ffmpeg -v error -y -loop 1 -t "$2" -i "$1" -filter_complex "
    [0:v]scale=3840:2160,setsar=1,fps=30,
         fade=t=in:st=0:d=0.5,fade=t=out:st=$(echo "$2 - 0.5" | bc):d=0.5[v]" \
    -map "[v]" -c:v libx264 -preset fast -crf 19 -pix_fmt yuv420p -an "$3"
}

still "$OUT/opening.png" 5 "$OUT/k0.mp4"
render recordings/k1a-wizard.webm 2 10 L1a.png "$OUT/k1a.mp4"
render recordings/k1b-style.webm 0 5 L1b.png "$OUT/k1b.mp4"
render recordings/k1e-created.webm 0 9 L1c.png "$OUT/k1c.mp4"
render recordings/k1f-canvas.webm 0 6 L1d.png "$OUT/k1d.mp4"
render recordings/k2-codex.webm 0 5 L2a.png "$OUT/k2a.mp4"
render recordings/k2-codex.webm 5 8 L2b.png "$OUT/k2b.mp4"
render recordings/k3-variable.webm 0 8 L3.png "$OUT/k3.mp4"
render recordings/k4-guard.webm 0 5 L4.png "$OUT/k4.mp4"
render recordings/k5-beats.webm 0 5 L5.png "$OUT/k5.mp4"
render recordings/k6-choice.webm 0 6 L6.png "$OUT/k6.mp4"
render recordings/k7-video.webm 0 8 L7.png "$OUT/k7.mp4"
render shots/shot-01.mp4 0 6 s1a.png "$OUT/k8a.mp4"
render shots/shot-03.mp4 0 6 s1b.png "$OUT/k8b.mp4"
render shots/shot-08.mp4 0 6 s1c.png "$OUT/k8c.mp4"
render recordings/k9-play-a.webm 4 22 s3.png "$OUT/k9a.mp4"
render recordings/k9-play-b.webm 0 12 s4.png "$OUT/k9b.mp4"
render recordings/k8-export.webm 0 8 L8.png "$OUT/k10.mp4"
render recordings/k9-site.webm 0 10 L9.png "$OUT/k11.mp4"
still "$OUT/ending.png" 6 "$OUT/k12.mp4"

cat > "$OUT/concat-4k.txt" <<EOF
file 'k0.mp4'
file 'k1a.mp4'
file 'k1b.mp4'
file 'k1c.mp4'
file 'k1d.mp4'
file 'k2a.mp4'
file 'k2b.mp4'
file 'k3.mp4'
file 'k4.mp4'
file 'k5.mp4'
file 'k6.mp4'
file 'k7.mp4'
file 'k8a.mp4'
file 'k8b.mp4'
file 'k8c.mp4'
file 'k9a.mp4'
file 'k9b.mp4'
file 'k10.mp4'
file 'k11.mp4'
file 'k12.mp4'
EOF
ffmpeg -v error -y -f concat -safe 0 -i "$OUT/concat-4k.txt" -c copy ../actiwave-promo-4k.mp4
echo "DONE: $(ffprobe -v error -show_entries format=duration -of csv=p=0 ../actiwave-promo-4k.mp4)s"
