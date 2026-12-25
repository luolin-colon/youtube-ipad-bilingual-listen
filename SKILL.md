---
name: yt-bilingual-listen
description: Install, customize, maintain, and extend yt-bilingual-listen — a standalone YouTube bilingual subtitle (English + Chinese), sentence looping, drag-to-select phrase lookup, and intensive listening userscript & Manifest V3 extension for iPad Safari, Chrome, Edge, and Orion.
keywords:
  - youtube bilingual subtitles
  - youtube dual subtitles ipad safari
  - youtube shadowing loop userscript
  - english intensive listening
  - drag to select phrase translation
  - connected speech liaison coach
---

# yt-bilingual-listen Agent Skill

Use this skill when a user asks for a **YouTube bilingual subtitle plugin**, **iPad Safari YouTube English listening/shadowing userscript**, or wants to customize/extend `yt-bilingual-listen`.

## Core Capabilities
- **Single-file Userscript** (`yt-bilingual-listen.user.js`) + **Manifest V3 Extension** (`extension/`), zero build step, zero backend server required.
- **iPad Safari First**: Uses Shadow DOM (`cadence-bilingual-v3-root`) and pure DOM creation (`el()`, zero `innerHTML`) to comply with YouTube TrustedHTML CSP.
- **5-Engine Subtitle Capture**: `PerformanceObserver` signed `/api/timedtext` capture -> YouTube `get_transcript` API -> Android Innertube player API -> CC button trigger -> debounced Live CC DOM mirror with automatic full-track upgrade.
- **Bilingual Sound-Tag Cleaner**: Strips `[Music]`, `(music)`, `(applause)`, `>>`, `（音乐）`, and `♪` from both English and Chinese tracks.
- **Fast First-Sentence Translation**: Fires an immediate single-sentence AI request for the current line while prefetching the next 28 sentences in compact `index|translation` batches; falls back to free CORS translation when no API key is configured.
- **3-Level Vocabulary & VPN-Free Study Hub**: Tap words, drag across words to select phrases, 1-tap sentence bookmarking, synced across sites via `GM.setValue` / `GM.getValue` and accessible without VPN at `https://cn.bing.com/#cadence`.

## Critical Maintenance Rules
1. Keep `@run-at document-start` — iPad Safari Userscripts frequently skips `document-idle`.
2. Never use `innerHTML` (blocked by YouTube TrustedHTML CSP); use `el()` and `svgIcon()`.
3. Never commit real API keys, personal emails, or LAN IPs. Keep `DEFAULT_CONFIG.apiKey` empty (`''`).
4. Always mirror edits from `yt-bilingual-listen.user.js` into `extension/content.js`.
