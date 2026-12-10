# Ohhana brand assets: Monogram stag (final)

Every file is hand-authored as SVG; the PNGs, ICO and OG image are rendered from those SVGs. The mark and wordmark are drawn as strokes, so no font is needed. Colours: ink `#111111`, accent `#1F6FE0`, white `#FFFFFF`.

| File | Use |
|---|---|
| `logo.svg` / `logo-blue.svg` / `logo-white.svg` | Mark alone, tightly cropped (black / blue antlers / white for dark backgrounds) |
| `logo-square.svg` | Mark centred in a square (avatars, icon source) |
| `lockup-horizontal.svg` / `-blue.svg` / `-white.svg` | Mark + "ohhana" wordmark (site header) |
| `lockup-horizontal.png` / `-white.png` | 1040×232 transparent PNG, for places that can't take SVG |
| `wordmark.svg` / `wordmark-white.svg` | "ohhana" alone |
| `favicon.svg` | Hand-fitted 16 px cut (antlers + hh + nose; no ears or eyes). Switches to white in dark mode. |
| `favicon.ico` | 16 (fitted cut) + 32 + 48 (full mark), black mark on a white rounded tile so it reads on light and dark tab bars |
| `icon-16/32/48.png` | Transparent favicon PNGs |
| `icon-180/192/512.png` | White, opaque. 192/512 keep the mark inside the maskable safe zone (circle of radius 40%); 180 is for iOS |
| `apple-touch-icon.png` | 180×180, white, opaque |
| `og-image.png` | 1200×630 social card: lockup + "Muse Spaces built by the community" |

Plain copy (title / description): **Ohhana - Muse Spaces built by the community**

```html
<title>Ohhana - Muse Spaces built by the community</title>
<meta name="description" content="Ohhana - Muse Spaces built by the community">
<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
<meta property="og:title" content="Ohhana - Muse Spaces built by the community">
<meta property="og:description" content="Ohhana - Muse Spaces built by the community">
<meta property="og:url" content="https://ohhana.ai/">
<meta property="og:image" content="https://ohhana.ai/og-image.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Ohhana - Muse Spaces built by the community">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="https://ohhana.ai/og-image.png">
```

`site.webmanifest` icons: `{"src":"/icon-192.png","sizes":"192x192","type":"image/png","purpose":"any maskable"}` and the same for `icon-512.png` (`512x512`).

Notes:
- Keep `sizes="32x32"` on the ICO link, not `any` or `48x48`, so that Chrome picks `favicon.svg` over the ICO.
- Backgrounds: use the black or blue versions on light backgrounds and the `-white` versions on dark ones. The blue lockup has a black wordmark, so it is for light backgrounds only.
- `favicon.svg` turns white in dark mode. `favicon.ico` is the fallback for browsers that can't use the SVG favicon. It sits on a white tile so it reads on any tab bar (checked at 16/32/48 px on white, #f1f3f4, #35363a and #202124).
- OG URLs must be absolute; replace the domain if launch is not on ohhana.ai.
