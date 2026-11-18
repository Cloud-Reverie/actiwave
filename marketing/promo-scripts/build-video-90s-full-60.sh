#!/usr/bin/env bash
# 90 秒完整亮点稳定版：静态图无推近，AI 影像选择性插帧，统一 60fps。
set -euo pipefail
cd "$(dirname "$0")"
OUT=frames-90s-full-60
mkdir -p "$OUT"

render() { # 界面与录屏：保留原始动作，不做运动插帧
  local IN="$1" SS="$2" DUR="$3" OUTF="$4" FADE_START
  FADE_START=$(printf "%.2f" "$(echo "$DUR - 0.15" | bc)")
  if [[ -s "$OUTF" && "${FORCE:-0}" != "1" ]]; then return; fi
  ffmpeg -v error -y -ss "$SS" -i "$IN" -filter_complex "
    [0:v]scale=3840:2160:force_original_aspect_ratio=increase,
         crop=3840:2160,setsar=1,fps=60,tpad=stop_mode=clone:stop_duration=2,
         fade=t=in:st=0:d=0.15,fade=t=out:st=$FADE_START:d=0.15[v]" \
    -map "[v]" -t "$DUR" -c:v libx264 -preset fast -crf 19 -pix_fmt yuv420p -an "$OUTF"
}

render_clean() { # 清理早期录屏中固定位置的红色鼠标指示圈
  local IN="$1" SS="$2" DUR="$3" OUTF="$4" X="$5" Y="$6" W="$7" H="$8" FADE_START
  FADE_START=$(printf "%.2f" "$(echo "$DUR - 0.15" | bc)")
  if [[ -s "$OUTF" && "${FORCE:-0}" != "1" ]]; then return; fi
  ffmpeg -v error -y -ss "$SS" -i "$IN" -filter_complex "
    [0:v]delogo=x=$X:y=$Y:w=$W:h=$H,
         scale=3840:2160:force_original_aspect_ratio=increase,
         crop=3840:2160,setsar=1,fps=60,tpad=stop_mode=clone:stop_duration=2,
         fade=t=in:st=0:d=0.15,fade=t=out:st=$FADE_START:d=0.15[v]" \
    -map "[v]" -t "$DUR" -c:v libx264 -preset fast -crf 19 -pix_fmt yuv420p -an "$OUTF"
}

cinematic() { # AI 生成影像：在原始分辨率做运动插帧，再升至 4K60
  local IN="$1" DUR="$2" OUTF="$3" FADE_START
  FADE_START=$(printf "%.2f" "$(echo "$DUR - 0.15" | bc)")
  if [[ -s "$OUTF" && "${FORCE:-0}" != "1" ]]; then return; fi
  ffmpeg -v error -y -i "$IN" -filter_complex "
    [0:v]minterpolate=fps=60:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1,
         scale=3840:2160:force_original_aspect_ratio=increase,crop=3840:2160,setsar=1,
         tpad=stop_mode=clone:stop_duration=2,
         fade=t=in:st=0:d=0.15,fade=t=out:st=$FADE_START:d=0.15[v]" \
    -map "[v]" -t "$DUR" -c:v libx264 -preset fast -crf 19 -pix_fmt yuv420p -an "$OUTF"
}

still() { # 4K 静态页面：不做任何缩放或推近
  local IN="$1" DUR="$2" OUTF="$3" FADE_START
  FADE_START=$(printf "%.2f" "$(echo "$DUR - 0.15" | bc)")
  if [[ -s "$OUTF" && "${FORCE:-0}" != "1" ]]; then return; fi
  ffmpeg -v error -y -loop 1 -i "$IN" -filter_complex "
    [0:v]scale=3840:2160,setsar=1,fps=60,
         fade=t=in:st=0:d=0.15,fade=t=out:st=$FADE_START:d=0.15[v]" \
    -map "[v]" -t "$DUR" -c:v libx264 -preset fast -crf 19 -pix_fmt yuv420p -an "$OUTF"
}

cover() {
  if [[ -s "$OUT/s00.mp4" && "${FORCE:-0}" != "1" ]]; then return; fi
  ffmpeg -v error -y -loop 1 -i ../actiwave-promo-90s-cover.png \
    -filter_complex "[0:v]scale=3840:2160,setsar=1,fps=60[v]" \
    -map "[v]" -t 2 -c:v libx264 -preset fast -crf 18 -pix_fmt yuv420p -an "$OUT/s00.mp4"
}

ending() {
  if [[ -s "$OUT/s09.mp4" && "${FORCE:-0}" != "1" ]]; then return; fi
  ffmpeg -v error -y -loop 1 -i ../actiwave-promo-90s-ending.png -filter_complex "
    [0:v]scale=3840:2160,setsar=1,fps=60,fade=t=in:st=0:d=0.25[v]" \
    -map "[v]" -t 5 -c:v libx264 -preset fast -crf 18 -pix_fmt yuv420p -an "$OUT/s09.mp4"
}

cover
still concept-frames/wizard-inspiration.png 2 "$OUT/s01a.mp4"
still concept-frames/wizard-style.png 1 "$OUT/s01b.mp4"
render recordings/k1e-created.webm 0 2 "$OUT/s01c.mp4"
render recordings/k2-codex.webm 0 2 "$OUT/s01d.mp4"
render recordings/k3-variable.webm 0 2 "$OUT/s01e.mp4"
still concept-frames/graph.png 2 "$OUT/s01f.mp4"
still concept-frames/beats.png 2 "$OUT/s01g.mp4"
render recordings/k7-video.webm 0 2 "$OUT/s01h.mp4"
cinematic shots/shot-01.mp4 4 "$OUT/s02a.mp4"
cinematic shots/shot-03.mp4 4 "$OUT/s02b.mp4"
cinematic shots/shot-08.mp4 4 "$OUT/s02c.mp4"
render_clean recordings/k9-play-a.webm 0 4 "$OUT/s03a-intro.mp4" 2778 1430 110 110
render_clean recordings/k9-play-a.webm 22 8 "$OUT/s03a-late.mp4" 2598 1434 110 110
render recordings/k9-play-b.webm 0 6 "$OUT/s03a-before-choice.mp4"
render recordings/production-choice-click-selector.webm 0 6 "$OUT/s03choice.mp4"
render recordings/k9-play-b.webm 6 4 "$OUT/s03b.mp4"
render_clean recordings/k8-export.webm 2 2 "$OUT/s04a.mp4" 1670 614 110 110
render recordings/k9-site.webm 0 2 "$OUT/s04b.mp4"
still concept-frames/platform.png 4 "$OUT/s05.mp4"
still concept-frames/fruit.png 3 "$OUT/s06a.mp4"
still concept-frames/relic.png 3 "$OUT/s06b.mp4"
still concept-frames/qte.png 3 "$OUT/s06c.mp4"
still concept-frames/commerce.png 5 "$OUT/s07.mp4"
still concept-frames/future.png 6 "$OUT/s08.mp4"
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
file 's03a-intro.mp4'
file 's03a-late.mp4'
file 's03a-before-choice.mp4'
file 's03choice.mp4'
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
ffmpeg -v error -y -f concat -safe 0 -i "$OUT/concat.txt" -c copy "$OUT/concat-video.mp4"
python3 add-subtitles-90s-full.py
echo "DONE: $(ffprobe -v error -show_entries format=duration -of csv=p=0 ../actiwave-promo-90s-full-4k60.mp4)s"
