# pixelpress
**Live: [https://benbees27.github.io/pixelpress/](https://benbees27.github.io/pixelpress/)**

Compress, resize and convert images **in your browser**, and strip the hidden GPS location and camera details phones embed in photos. Nothing is uploaded: the images never leave your device.

![pixelpress](docs/screenshot.jpg)

## Why

Most "compress image" sites upload your photos to their servers. Most people also don't know their phone photos carry the exact GPS spot where they were taken. pixelpress does both jobs locally, and tells you what it found:

> 🛡 Removed hidden GPS location (51.5073, -0.1277) and camera "iPhone 15 Pro"

## Features

- Batch: drop, choose or paste (Ctrl+V) any number of images
- Output **WebP**, **JPEG** or **PNG** with a quality slider; resize to 4K / 2560 / Full HD / 1280 / 800 px (never upscales)
- Respects EXIF orientation, so sideways phone photos come out the right way up
- Flattens transparency onto white for JPEG instead of black
- Per-image before/after size and % saved, plus totals
- **Download all as one .zip** (built in the browser, no library)
- Light and dark themes, keyboard accessible

## How it works

| Piece | What it does |
|---|---|
| `src/exif.js` | Walks the JPEG segment list to the APP1 `Exif` block, parses the TIFF structure (both byte orders), follows the GPS IFD pointer and converts degrees/minutes/seconds rationals to decimal lat/lon. Defensive by design: malformed or truncated data returns "nothing found", never throws. |
| `src/zip.js` | A ~100-line ZIP writer (store method, since images are already compressed): CRC-32 table, local headers, central directory, UTF-8 filenames. |
| `app.js` | `createImageBitmap` (orientation-aware) → `OffscreenCanvas` → `convertToBlob`. Re-encoding through canvas drops all metadata, and stale encodes are discarded when settings change mid-batch. |

## Run / deploy

It's a static site using ES modules, so it needs to be served over http(s), not opened as a file:

```
npm start      # python -m http.server 8791 → http://127.0.0.1:8791
npm test       # zip vs zlib CRC + Python's zipfile, EXIF parsing in both byte orders, helpers
```

Deploy by dropping the folder on Netlify, Cloudflare Pages or GitHub Pages. There is no build step.

## Limits

GPS detection reads JPEG EXIF (where phones store it); PNG/WebP metadata is still removed by re-encoding but isn't itemised. HEIC/AVIF input works only where the browser can decode it.
