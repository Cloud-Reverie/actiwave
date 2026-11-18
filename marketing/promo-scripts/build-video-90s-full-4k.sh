#!/usr/bin/env bash
# 凌波 ActiWave 90 秒完整亮点版：真实游玩为主，特色能力快剪为辅。
set -euo pipefail
cd "$(dirname "$0")"
OUT=frames-90s-full
OV=frames-5m
mkdir -p "$OUT"

render() { # 输入 开始秒 时长 字幕PNG 输出
  local IN="$1" SS="$2" DUR="$3" OVERLAY="$4" OUTF="$5"
  local FADE_START
  FADE_START=$(printf "%.2f" "$(echo "$DUR - 0.15" | bc)")
  if [[ -s "$OUTF" && "${FORCE:-0}" != "1" ]]; then return; fi
  ffmpeg -v error -y -ss "$SS" -i "$IN" -i "$OV/$OVERLAY" -filter_complex "
    [0:v]scale=3840:2160:force_original_aspect_ratio=increase,
         crop=3840:2160,setsar=1,fps=30,tpad=stop_mode=clone:stop_duration=2[base];
    [base][1:v]overlay=0:0,
         fade=t=in:st=0:d=0.15,fade=t=out:st=$FADE_START:d=0.15[v]" \
    -map "[v]" -t "$DUR" -c:v libx264 -preset fast -crf 19 -pix_fmt yuv420p -an "$OUTF"
}

motion() { # 4K 页面帧 输入 时长 字幕PNG 输出
  local IN="$1" DUR="$2" OVERLAY="$3" OUTF="$4"
  local FADE_START
  FADE_START=$(printf "%.2f" "$(echo "$DUR - 0.15" | bc)")
  if [[ -s "$OUTF" && "${FORCE:-0}" != "1" ]]; then return; fi
  ffmpeg -v error -y -loop 1 -i "$IN" -i "$OV/$OVERLAY" -filter_complex "
    [0:v]scale=3840:2160,
         zoompan=z='min(zoom+0.00008,1.025)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=$(echo "$DUR * 30" | bc):s=3840x2160:fps=30[base];
    [base][1:v]overlay=0:0,setsar=1,
         fade=t=in:st=0:d=0.15,fade=t=out:st=$FADE_START:d=0.15[v]" \
    -map "[v]" -t "$DUR" -c:v libx264 -preset fast -crf 19 -pix_fmt yuv420p -an "$OUTF"
}

cover() {
  if [[ -s "$OUT/s00.mp4" && "${FORCE:-0}" != "1" ]]; then return; fi
  ffmpeg -v error -y -loop 1 -i ../actiwave-promo-90s-cover.png -filter_complex "
    [0:v]scale=3840:2160,setsar=1,fps=30[v]" \
    -map "[v]" -t 2 -c:v libx264 -preset fast -crf 18 -pix_fmt yuv420p -an "$OUT/s00.mp4"
}

ending() {
  if [[ -s "$OUT/s09.mp4" && "${FORCE:-0}" != "1" ]]; then return; fi
  ffmpeg -v error -y -loop 1 -i ../actiwave-promo-90s-ending.png -filter_complex "
    [0:v]scale=3840:2160,
         zoompan=z='min(zoom+0.00006,1.009)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=150:s=3840x2160:fps=30,setsar=1,
         fade=t=in:st=0:d=0.25[v]" \
    -map "[v]" -t 5 -c:v libx264 -preset fast -crf 18 -pix_fmt yuv420p -an "$OUT/s09.mp4"
}

cover
motion concept-frames/wizard-inspiration.png 2 w1a.png "$OUT/s01a.mp4"
motion concept-frames/wizard-style.png 1 w1b.png "$OUT/s01b.mp4"
render recordings/k1e-created.webm 0 2 w1c.png "$OUT/s01c.mp4"
render recordings/k2-codex.webm 0 2 e1.png "$OUT/s01d.mp4"
render recordings/k3-variable.webm 0 2 v1.png "$OUT/s01e.mp4"
motion concept-frames/graph.png 2 g1.png "$OUT/s01f.mp4"
motion concept-frames/beats.png 2 b1.png "$OUT/s01g.mp4"
render recordings/k7-video.webm 0 2 a1.png "$OUT/s01h.mp4"
render shots/shot-01.mp4 0 4 a2.png "$OUT/s02a.mp4"
render shots/shot-03.mp4 0 4 a3.png "$OUT/s02b.mp4"
render shots/shot-08.mp4 0 4 a4.png "$OUT/s02c.mp4"
render recordings/k9-play-a.webm 4 18 p1.png "$OUT/s03a.mp4"
render recordings/k9-play-b.webm 0 10 p2.png "$OUT/s03b.mp4"
render recordings/k8-export.webm 0 2 x1.png "$OUT/s04a.mp4"
render recordings/k9-site.webm 0 2 x2.png "$OUT/s04b.mp4"
motion concept-frames/platform.png 4 c1.png "$OUT/s05.mp4"
motion concept-frames/fruit.png 3 c2.png "$OUT/s06a.mp4"
motion concept-frames/relic.png 3 c3.png "$OUT/s06b.mp4"
motion concept-frames/qte.png 3 c4.png "$OUT/s06c.mp4"
motion concept-frames/commerce.png 5 c5.png "$OUT/s07.mp4"
motion concept-frames/future.png 6 f1.png "$OUT/s08.mp4"
ending

cat > "$OUT/concat.txt" <<EOF
file 's00.mp4'
file 's01a.mp4'
file 's01b.mp4'
file 's01c.mp4'
file 's01d.mp4'
file 's01e.mp4'
file 's01f.mp4'
file 's01g.mp4'
file 's01h.mp4'
file 's02a.mp4'
file 's02b.mp4'
file 's02c.mp4'
file 's03a.mp4'
file 's03b.mp4'
file 's04a.mp4'
file 's04b.mp4'
file 's05.mp4'
file 's06a.mp4'
file 's06b.mp4'
file 's06c.mp4'
file 's07.mp4'
file 's08.mp4'
file 's09.mp4'
EOF
ffmpeg -v error -y -f concat -safe 0 -i "$OUT/concat.txt" -c copy ../actiwave-promo-90s-full-4k.mp4
echo "DONE: $(ffprobe -v error -show_entries format=duration -of csv=p=0 ../actiwave-promo-90s-full-4k.mp4)s"
