#!/usr/bin/env bash
# 凌波 ActiWave 宣传视频合成 v2:overlay 字幕 PNG + 开尾帧 + 拼接
set -euo pipefail
cd "$(dirname "$0")"
OUT=frames
mkdir -p "$OUT"

# render 输入 开始秒 时长 字幕PNG 输出 [额外视频滤镜]
render() {
  local IN="$1" SS="$2" DUR="$3" OV="$4" OUTF="$5" EXTRA="${6:-}"
  local VF="scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080"
  if [ -n "$EXTRA" ]; then VF="$EXTRA"; fi
  ffmpeg -v error -y -ss "$SS" -t "$DUR" -i "$IN" -i "$OUT/$OV" -filter_complex "
    [0:v]${VF},setsar=1,fps=30[base];
    [base][1:v]overlay=0:0,
         fade=t=in:st=0:d=0.4,fade=t=out:st=$(echo "$DUR - 0.4" | bc):d=0.4[v]" \
    -map "[v]" -c:v libx264 -preset medium -crf 19 -pix_fmt yuv420p -an "$OUTF"
}

still() { # still 图片 时长 输出
  ffmpeg -v error -y -loop 1 -t "$2" -i "$1" -filter_complex "
    [0:v]scale=1920:1080,setsar=1,fps=30,
         fade=t=in:st=0:d=0.5,fade=t=out:st=$(echo "$2 - 0.5" | bc):d=0.5[v]" \
    -map "[v]" -c:v libx264 -preset medium -crf 19 -pix_fmt yuv420p -an "$3"
}

still "$OUT/opening.png" 5 "$OUT/seg0.mp4"
render shots/shot-01.mp4 0 6 s1a.png "$OUT/seg1a.mp4"
render shots/shot-03.mp4 0 6 s1b.png "$OUT/seg1b.mp4"
render shots/shot-08.mp4 0 6 s1c.png "$OUT/seg1c.mp4"
render recordings/canvas2.webm 3 12 s2.png "$OUT/seg2.mp4" "crop=1152:648:64:0,scale=1920:1080"
render recordings/play-a.webm 4 24 s3.png "$OUT/seg3.mp4"
render recordings/play-b.webm 0 14 s4.png "$OUT/seg4.mp4"
still "$OUT/ending.png" 6 "$OUT/seg5.mp4"

cat > "$OUT/concat.txt" <<EOF
file 'seg0.mp4'
file 'seg1a.mp4'
file 'seg1b.mp4'
file 'seg1c.mp4'
file 'seg2.mp4'
file 'seg3.mp4'
file 'seg4.mp4'
file 'seg5.mp4'
EOF
ffmpeg -v error -y -f concat -safe 0 -i "$OUT/concat.txt" -c copy ../actiwave-promo.mp4
echo "DONE: $(ffprobe -v error -show_entries format=duration -of csv=p=0 ../actiwave-promo.mp4)s"
