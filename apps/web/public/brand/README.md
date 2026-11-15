# 起浪 · ActiWave

Approved v2.6 assets, adopted 2026-11-15 (ADR-043 / ADR-044).

- `mark.svg`: native full mark; blue/cyan wave, play cutout and short lower wave.
- `brand-horizontal.svg`: outlined wordmark + full mark for light surfaces. `-dark` changes text for dark surfaces; `-ink` and `-white` are single-color variants.
- `mark-micro.svg`: simplified 16–24 px mark. Never shrink a detailed app tile to use as a tiny glyph.
- `app-icon.svg` and PNG sizes: app/apple icons; `favicon.svg`, PNG and ICO: browser tab family.
- PNG variants are approved raster exports from these sources. SVG viewBox and aspect ratios must be preserved. The horizontal lockup is 468:152; do not redraw the lettering with a font at runtime.
- `BrandLogo` selects these files. The root icon files remain compatibility aliases; Next metadata points into this directory. Update both sets when refreshing favicon assets.

No external image request, bitmap tracing, or alternate inline logo path is required. Screenshots and logo presentation boards belong in the workspace artifact directory, not in this folder.
