# yt-bilingual-listen · YouTube Bilingual Subtitles & Intensive Listening for iPad Safari

> **Minimalist YouTube dual subtitles (English + Chinese), sentence looping, drag-to-select phrase lookup, and AI connected-speech coach — built specifically for iPad Safari (Userscripts / Stay) and desktop browsers (Chrome / Edge / Orion).**
>
> **专为 iPad Safari 与桌面浏览器打造的 YouTube 中英双语字幕 & 英语精听单文件插件（无侧边栏 · 透明大字幕 · 悬浮球 · 滑选短语 · 免 VPN 复习仓）。**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![GreasyFork](https://img.shields.io/badge/GreasyFork-One--Click%20Install-670000.svg)](https://greasyfork.org/zh-CN/scripts/612909-%E5%8F%A5%E8%AF%BB-cadence-youtube-%E6%9E%81%E7%AE%80%E6%82%AC%E6%B5%AE%E7%90%83%E5%8F%8C%E8%AF%AD%E5%AD%97%E5%B9%95-v3-5)
[![Platform: iPad Safari | Chrome | Edge | Orion](https://img.shields.io/badge/Platform-iPad%20Safari%20%7C%20Chrome%20%7C%20Edge%20%7C%20Orion-4b86ff)](#installation)
[![Zero Backend](https://img.shields.io/badge/Backend-Zero%20Server%20Required-38d39f)](#why-yt-bilingual-listen)

> **⚡ One-Click Install / 一键安装（GreasyFork）**：[句读 Cadence · YouTube 极简悬浮球双语字幕 v3.5](https://greasyfork.org/zh-CN/scripts/612909-%E5%8F%A5%E8%AF%BB-cadence-youtube-%E6%9E%81%E7%AE%80%E6%82%AC%E6%B5%AE%E7%90%83%E5%8F%8C%E8%AF%AD%E5%AD%97%E5%B9%95-v3-5)

---

## Preview / 实机效果图

### 1. Transparent Bauhaus Bold Dual Subtitles & Grouped Icon Dock / 透明包豪斯粗黑体双语字幕与悬浮球
![Landscape bilingual subtitles and floating orb controls](./assets/landscape-subtitles.png)

### 2. Drag-to-Select Phrase Lookup & Saving / 手指滑选短语与语境解析
![Drag across words to highlight and save phrases](./assets/drag-phrase.png)

### 3. Fullscreen Glass Study Hub (Works Without VPN) / 全屏毛玻璃句读复习仓（免 VPN 随时打开）
![VPN-free Study Hub for reviewing saved words, phrases, and sentences](./assets/study-hub.png)

---

## Why `yt-bilingual-listen`? / 为什么选择本项目？

Most YouTube dual-subtitle extensions are desktop-only and break on **iPad Safari** due to TrustedHTML CSP, YouTube `pot` token checks, portrait overlap, or iOS native fullscreen covering webpage overlays. `yt-bilingual-listen` is engineered from scratch for **iPad Safari & tablet touch ergonomics**:

| Capability | `yt-bilingual-listen` | Typical Desktop Extensions |
| :--- | :--- | :--- |
| **iPad Safari Native Support** | Yes — single `.user.js` via free **Userscripts** / **Stay**, runs 100% standalone offline from PC | Usually Chrome desktop only |
| **UI Footprint** | Zero sidebar — draggable glass orb with sentence progress ring + cinema-style transparent bold subtitles | Heavy sidebars that shrink video |
| **iPad Fullscreen Support** | Built-in **Web Fullscreen** hides YouTube recommendations & keeps dual subtitles visible | Hidden by iOS native AVPlayer |
| **5-Engine Caption Capture** | `PerformanceObserver` + `get_transcript` + Android Innertube + CC auto-trigger + debounced Live CC mirror | Often fails after SPA video switch |
| **Non-Speech Tag Cleaning** | Strips `(music)`, `[Music]`, `>>`, `(applause)`, `（音乐）`, `♪` from both English & Chinese | Leaves noisy `[Music]` tags |
| **Fast AI + Free Fallback** | Fast single-sentence first-line translation (~0.6s) + 28-sentence background prefetch; works without API key too | Slow batch waits or paid subscription |
| **3-Level Vocabulary Vault** | Tap word, **drag across words for phrases**, 1-tap sentence bookmark + **VPN-free Review Hub** | Single-word only, locked to YouTube |

---

## Core Features / 核心功能

- **Minimalist Floating Orb & Progress Ring**：平时仅在屏幕边缘停靠一颗可拖动、自动贴边的半透明玻璃圆球，外圈实时显示当前句播放进度；轻点圆球展开 4 组纯 SVG 图标控制栏，长按 0.5 秒直接呼出全屏复习仓。
- **Intensive Listening & Shadowing Controls**：上一句 / 重听本句 / 播放暂停 / 下一句、**单句无限循环**、**句尾自动暂停（跟读思考模式）**、`0.6x–1.25x` 变速（换视频自动保持）、**4 档盲听遮罩**（双语 / 遮中文 / 遮英文 / 全盲，轻点模糊处偷看）、4 档字幕字号。
- **Fast First-Sentence AI Translation + Free Mode**：支持免 Key 免费实时翻译；填入自己的 **SiliconFlow / DeepSeek / Gemini / OpenAI** 兼容 API Key 后，启用「首句单发极速直出 + 后台 28 句预翻缓冲」，零等待出地道中文，并解锁 **AI 连读/弱读/意群拆解**。
- **Tap Words · Drag Phrases · 1-Tap Sentence Bookmark**：
  - 单点单词：美音朗读 + 音标 + 当前句语境释义 + 一键存生词（字幕带琥珀色下划线）。
  - **手指滑选短语**：按住英文字幕向右滑过多个词，实时高亮连片选取并一键解析存短语（字幕带青绿细下划线）。
  - 一键收藏单句台词，支持从复习仓直接跳回视频原句时间点。
- **VPN-Free Study Hub / 免 VPN 复习仓**：收藏数据写入扩展跨站本地内存（`GM.setValue`）。平时不开 VPN 时，在 Safari 打开书签 `https://cn.bing.com/#cadence` 即可直接全屏复习所有单词、短语与台词句（支持分类、搜索、美音朗读、盲记自测与一键复制备份）。

---

## Installation / 快速安装

### Option 1: iPad Safari (Recommended — Standalone, No PC Needed After Install)
1. Install the free open-source **[Userscripts](https://apps.apple.com/app/userscripts/id1463298887)** (or **Stay**) extension from the iPad App Store.
2. Go to iPad **Settings → Safari → Extensions → Userscripts**, toggle **Allow Extension** ON, and set **All Websites** (or `youtube.com` & `cn.bing.com`) to **Allow**.
3. Install directly from **[GreasyFork (One-Click Install)](https://greasyfork.org/zh-CN/scripts/612909-%E5%8F%A5%E8%AF%BB-cadence-youtube-%E6%9E%81%E7%AE%80%E6%82%AC%E6%B5%AE%E7%90%83%E5%8F%8C%E8%AF%AD%E5%AD%97%E5%B9%95-v3-5)**, or save [`yt-bilingual-listen.user.js`](./yt-bilingual-listen.user.js) into the folder selected in the Userscripts app (make sure the filename ends with `.user.js`).
4. Open `https://www.youtube.com` in Safari, open any video, and tap the floating orb on the edge of the screen.

### Option 2: Desktop Chrome / Edge / iPad Orion Browser (Manifest V3 Extension)
1. Download or clone this repository.
2. Open `chrome://extensions/` (or Orion Extensions) and enable **Developer mode**.
3. Click **Load unpacked** and select the [`extension/`](./extension) directory.

### Optional: Configure Your Own AI API Key (Better Translation & Connected-Speech Coach)
This repository contains **no hardcoded API keys**. It works out of the box with free translation; to enable LLM translation, contextual dictionary, and liaison/weak-form breakdown:
1. Tap the floating orb → tap the **Sliders (Settings)** icon.
2. Pick a preset (`DEEPSEEK` / `GEMINI` / `OPENAI` / `SILICONFLOW`) or enter any OpenAI-compatible Base URL & Model.
3. Paste your own API Key and tap **Save** (stored locally in your browser only).

---

## FAQ / 常见问题

### Can this run inside the official YouTube iPad App?
No — iPadOS sandboxing prevents any third-party extension or userscript from injecting into the official YouTube native app. For an app-like experience, open `https://www.youtube.com` in Safari and tap **Share → Add to Home Screen**, or use an iOS Shortcut to send links from the YouTube App directly to Safari.

### How do I review my saved words and phrases without turning on a VPN?
Bookmark `https://cn.bing.com/#cadence` in Safari. Because your saved vault is synced to the userscript extension's local cross-site storage (`GM.setValue`), opening that bookmark launches the fullscreen **Study Hub** directly without needing YouTube or a VPN. Normal Bing searches (without `#cadence`) are completely untouched.

### How can AI Coding Agents use or customize this repository?
See [`SKILL.md`](./SKILL.md) for structured instructions designed for Claude Code, Antigravity, Cursor, and Codex to customize typography, colors, translation providers, or build custom variants.

---

## Repository Structure / 目录结构

```text
yt-bilingual-listen/
├── yt-bilingual-listen.user.js   # Single-file Userscript (iPad Safari / Tampermonkey / Stay)
├── extension/                    # Manifest V3 Extension (Chrome / Edge / Orion)
│   ├── manifest.json
│   ├── background.js
│   └── content.js
├── assets/                       # Preview screenshots
├── SKILL.md                      # AI Agent skill guide for customization & maintenance
├── LICENSE                       # MIT License
└── README.md
```

---

## License

[MIT](./LICENSE)
