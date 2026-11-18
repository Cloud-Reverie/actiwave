#!/usr/bin/env bash
# 凌波 ActiWave 5 分钟宣传片：3840×2160 / 30fps，真实录屏与概念演示分段合成。
set -euo pipefail
cd "$(dirname "$0")"
OUT=frames-5m
mkdir -p "$OUT"

render() { # 输入 开始秒 时长 字幕PNG 输出
  local IN="$1" SS="$2" DUR="$3" OV="$4" OUTF="$5"
  if [[ -s "$OUTF" && "${FORCE:-0}" != "1" ]]; then return; fi
  ffmpeg -v error -y -ss "$SS" -i "$IN" -i "$OUT/$OV" -filter_complex "
    [0:v]scale=3840:2160:force_original_aspect_ratio=increase,
         crop=3840:2160,setsar=1,fps=30,tpad=stop_mode=clone:stop_duration=3[base];
    [base][1:v]overlay=0:0,
         fade=t=in:st=0:d=0.25,fade=t=out:st=$(echo "$DUR - 0.25" | bc):d=0.25[v]" \
    -map "[v]" -t "$DUR" -c:v libx264 -preset fast -crf 19 -pix_fmt yuv420p -an "$OUTF"
}

motion() { # 原生 4K 页面帧 输入 时长 字幕PNG 输出；缓慢推近避免静态感
  local IN="$1" DUR="$2" OV="$3" OUTF="$4"
  if [[ -s "$OUTF" && "${FORCE:-0}" != "1" ]]; then return; fi
  ffmpeg -v error -y -loop 1 -i "$IN" -i "$OUT/$OV" -filter_complex "
    [0:v]scale=3840:2160,
         zoompan=z='min(zoom+0.00006,1.035)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=$(echo "$DUR * 30" | bc):s=3840x2160:fps=30[base];
    [base][1:v]overlay=0:0,setsar=1,
         fade=t=in:st=0:d=0.35,fade=t=out:st=$(echo "$DUR - 0.35" | bc):d=0.35[v]" \
    -map "[v]" -t "$DUR" -c:v libx264 -preset fast -crf 19 -pix_fmt yuv420p -an "$OUTF"
}

still() { # 输入 时长 字幕PNG 输出；模糊背景承托非 16:9 图片
  local IN="$1" DUR="$2" OV="$3" OUTF="$4"
  if [[ -s "$OUTF" && "${FORCE:-0}" != "1" ]]; then return; fi
  ffmpeg -v error -y -loop 1 -i "$IN" -i "$OUT/$OV" -filter_complex "
    [0:v]split=2[bg][fg];
    [bg]scale=3840:2160:force_original_aspect_ratio=increase,crop=3840:2160,boxblur=36:18[back];
    [fg]scale=3000:1700:force_original_aspect_ratio=decrease[front];
    [back][front]overlay=(W-w)/2:(H-h)/2[composed];
    [composed][1:v]overlay=0:0,setsar=1,fps=30,
         fade=t=in:st=0:d=0.35,fade=t=out:st=$(echo "$DUR - 0.35" | bc):d=0.35[v]" \
    -map "[v]" -t "$DUR" -c:v libx264 -preset fast -crf 19 -pix_fmt yuv420p -an "$OUTF"
}

card() { # 4K 开尾帧 输入 时长 输出
  if [[ -s "$3" && "${FORCE:-0}" != "1" ]]; then return; fi
  ffmpeg -v error -y -loop 1 -i "$1" -filter_complex "
    [0:v]scale=3840:2160,setsar=1,fps=30,
         fade=t=in:st=0:d=0.5,fade=t=out:st=$(echo "$2 - 0.5" | bc):d=0.5[v]" \
    -map "[v]" -t "$2" -c:v libx264 -preset fast -crf 19 -pix_fmt yuv420p -an "$3"
}

card "$OUT/opening.png" 10 "$OUT/s00.mp4"
motion concept-frames/wizard-inspiration.png 10 w1a.png "$OUT/s01a.mp4"
motion concept-frames/wizard-style.png 5 w1b.png "$OUT/s01b.mp4"
render recordings/k1e-created.webm 0 7 w1c.png "$OUT/s01c.mp4"
render recordings/k1f-canvas.webm 0 3 w1d.png "$OUT/s01d.mp4"
render recordings/k2-codex.webm 0 8 e1.png "$OUT/s02a.mp4"
still ../investor-assets/character-portrait.jpg 6 e2.png "$OUT/s02b.mp4"
still ../investor-assets/scene-establishing.jpg 6 e3.png "$OUT/s02c.mp4"
render recordings/k3-variable.webm 0 8 v1.png "$OUT/s03a.mp4"
render recordings/k4-guard.webm 0 7 v2.png "$OUT/s03b.mp4"
motion concept-frames/graph.png 20 g1.png "$OUT/s04.mp4"
motion concept-frames/beats.png 20 b1.png "$OUT/s05.mp4"
render recordings/k7-video.webm 0 10 a1.png "$OUT/s06a.mp4"
render shots/shot-01.mp4 0 5 a2.png "$OUT/s06b.mp4"
render shots/shot-03.mp4 0 5 a3.png "$OUT/s06c.mp4"
render shots/shot-08.mp4 0 5 a4.png "$OUT/s06d.mp4"
render recordings/k9-play-a.webm 4 12 p1.png "$OUT/s07a.mp4"
render recordings/k9-play-b.webm 0 6 p2.png "$OUT/s07b.mp4"
render recordings/k8-export.webm 0 8 x1.png "$OUT/s08a.mp4"
render recordings/k9-site.webm 0 9 x2.png "$OUT/s08b.mp4"
motion concept-frames/platform.png 18 c1.png "$OUT/s09.mp4"
motion concept-frames/fruit.png 12 c2.png "$OUT/s10.mp4"
motion concept-frames/relic.png 12 c3.png "$OUT/s11.mp4"
motion concept-frames/qte.png 12 c4.png "$OUT/s12.mp4"
motion concept-frames/commerce.png 20 c5.png "$OUT/s13.mp4"
motion concept-frames/future.png 22 f1.png "$OUT/s14.mp4"
render shots/shot-02.mp4 0 5 r1.png "$OUT/s15a.mp4"
render shots/shot-04.mp4 0 5 r2.png "$OUT/s15b.mp4"
render shots/shot-12.mp4 0 5 r3.png "$OUT/s15c.mp4"
render shots/shot-15.mp4 0 4 r4.png "$OUT/s15d.mp4"
card "$OUT/ending.png" 15 "$OUT/s16.mp4"

cat > "$OUT/concat.txt" <<EOF
file 's00.mp4'
file 's01a.mp4'
file 's01b.mp4'
file 's01c.mp4'
file 's01d.mp4'
file 's02a.mp4'
file 's02b.mp4'
file 's02c.mp4'
file 's03a.mp4'
file 's03b.mp4'
file 's04.mp4'
file 's05.mp4'
file 's06a.mp4'
file 's06b.mp4'
file 's06c.mp4'
file 's06d.mp4'
file 's07a.mp4'
file 's07b.mp4'
file 's08a.mp4'
file 's08b.mp4'
file 's09.mp4'
file 's10.mp4'
file 's11.mp4'
file 's12.mp4'
file 's13.mp4'
file 's14.mp4'
file 's15a.mp4'
file 's15b.mp4'
file 's15c.mp4'
file 's15d.mp4'
file 's16.mp4'
EOF
ffmpeg -v error -y -f concat -safe 0 -i "$OUT/concat.txt" -c copy ../actiwave-promo-5m-4k.mp4
echo "DONE: $(ffprobe -v error -show_entries format=duration -of csv=p=0 ../actiwave-promo-5m-4k.mp4)s"
