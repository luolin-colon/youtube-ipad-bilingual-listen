// ==UserScript==
// @name         句读 Cadence · YouTube 极简悬浮球双语字幕 v3.5
// @namespace    https://cadence.listen.local/
// @version      3.5.0
// @description  纯净透明包豪斯粗黑体中英双语字幕 + 带进度环悬浮球（首句秒出中文 / 手指滑选存短语 / 单点存单词 / 一键存单句 / 全屏毛玻璃复习仓 & 免VPN复习入口）。
// @author       Cadence Studio
// @license      MIT
// @match        https://www.youtube.com/*
// @match        https://m.youtube.com/*
// @match        https://cn.bing.com/*
// @match        https://www.bing.com/*
// @grant        GM_xmlhttpRequest
// @grant        GM.xmlHttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM.getValue
// @grant        GM.setValue
// @connect      *
// @noframes
// @run-at       document-start
// ==/UserScript==

(function () {
  'use strict';

  const ROOT_ID = 'cadence-bilingual-v3-root';
  if (window.top !== window.self) return;
  if (document.getElementById(ROOT_ID)) return;

  const IS_BING_HOST = /(^|\.)bing\.com$/i.test(location.hostname);
  const isStandaloneHubUrl = () => IS_BING_HOST && /^#cadence\b/i.test(location.hash || '');

  /* =========================================================================
   * 1. Storage & Cross-Origin HTTP
   * ========================================================================= */

  const DEFAULT_CONFIG = {
    apiBase: 'https://api.siliconflow.cn/v1',
    model: 'deepseek-ai/DeepSeek-V4.1-Flash',
    apiKey: ''
  };

  const LLM_PRESETS = {
    deepseek: { apiBase: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
    gemini: { apiBase: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.5-flash' },
    openai: { apiBase: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
    siliconflow: { apiBase: 'https://api.siliconflow.cn/v1', model: 'deepseek-ai/DeepSeek-V4.1-Flash' }
  };

  function storeGet(key, fallback) {
    for (const prefix of ['cadence_v3_', 'cadence_v2_', 'cadence_ext_']) {
      try {
        const raw = localStorage.getItem(prefix + key);
        if (raw) return JSON.parse(raw);
      } catch {}
    }
    try {
      if (typeof GM_getValue === 'function') {
        const v = GM_getValue(key, null);
        if (v !== null && v !== undefined) return typeof v === 'string' ? JSON.parse(v) : v;
      }
    } catch {}
    return fallback;
  }

  /* Cross-site vault stamp: lets async sync detect that the user saved something while it was reading */
  let vaultStamp = 0;
  const VAULT_KEYS = new Set(['vocab', 'phrases', 'starred']);

  function storeSet(key, val) {
    const str = JSON.stringify(val);
    if (VAULT_KEYS.has(key)) vaultStamp++;
    try { localStorage.setItem('cadence_v3_' + key, str); } catch {}
    try { if (typeof GM_setValue === 'function') GM_setValue(key, str); } catch {}
    try {
      if (typeof GM !== 'undefined' && typeof GM.setValue === 'function') {
        GM.setValue('cadence_v3_' + key, str);
      }
    } catch {}
    try {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        chrome.storage.local.set({ ['cadence_v3_' + key]: str });
      }
    } catch {}
  }

  async function storeGetAsync(key) {
    try {
      if (typeof GM !== 'undefined' && typeof GM.getValue === 'function') {
        const v = await GM.getValue('cadence_v3_' + key, null);
        if (v !== null && v !== undefined) return typeof v === 'string' ? JSON.parse(v) : v;
      }
    } catch {}
    try {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        const obj = await new Promise((r) => chrome.storage.local.get(['cadence_v3_' + key], r));
        const raw = obj && obj['cadence_v3_' + key];
        if (raw) return typeof raw === 'string' ? JSON.parse(raw) : raw;
      }
    } catch {}
    return null;
  }



  function crossFetch(url, options = {}) {
    const method = (options.method || 'GET').toUpperCase();
    const headers = options.headers || {};
    const body = options.body;

    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
      return new Promise((resolve, reject) => {
        chrome.runtime.sendMessage({ type: 'CADENCE_FETCH', url, method, headers, body }, (resp) => {
          if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
          if (!resp || !resp.ok) return reject(new Error(resp?.error || `HTTP ${resp?.status || 0}`));
          resolve({ status: resp.status, text: resp.text });
        });
      });
    }

    const gmXhr =
      typeof GM !== 'undefined' && typeof GM.xmlHttpRequest === 'function'
        ? GM.xmlHttpRequest.bind(GM)
        : typeof GM_xmlhttpRequest === 'function'
          ? GM_xmlhttpRequest
          : null;

    if (gmXhr) {
      return new Promise((resolve, reject) => {
        let settled = false;
        const done = (ok, val) => {
          if (settled) return;
          settled = true;
          ok ? resolve(val) : reject(val);
        };
        try {
          const maybeP = gmXhr({
            method,
            url,
            headers,
            data: body,
            timeout: options.timeout || 35000,
            onload: (res) => {
              if (res.status >= 200 && res.status < 300) done(true, { status: res.status, text: res.responseText || '' });
              else done(false, new Error(`HTTP ${res.status}`));
            },
            onerror: () => done(false, new Error('网络请求失败')),
            ontimeout: () => done(false, new Error('请求超时'))
          });
          if (maybeP && typeof maybeP.then === 'function') {
            maybeP
              .then((res) => {
                if (res && typeof res.status === 'number') {
                  if (res.status >= 200 && res.status < 300) done(true, { status: res.status, text: res.responseText || '' });
                  else done(false, new Error(`HTTP ${res.status}`));
                }
              })
              .catch((e) => done(false, e));
          }
        } catch (err) {
          done(false, err);
        }
      });
    }

    return fetch(url, { method, headers, body, credentials: 'include' }).then(async (res) => {
      const text = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return { status: res.status, text };
    });
  }

  /* =========================================================================
   * 2. Video Helpers & 5-Engine Subtitle Extractor
   * ========================================================================= */

  const capturedTimedtextByVid = new Map();

  function recordPerfEntryUrl(url) {
    if (!url || !url.includes('/api/timedtext')) return;
    try {
      const u = new URL(url, location.origin);
      const vid = u.searchParams.get('v') || u.searchParams.get('docid');
      if (vid) capturedTimedtextByVid.set(vid, url);
    } catch {}
  }

  try {
    if (typeof performance.setResourceTimingBufferSize === 'function') {
      performance.setResourceTimingBufferSize(1200);
    }
    const perfObs = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) recordPerfEntryUrl(entry.name);
      if ((performance.getEntriesByType('resource') || []).length > 600) {
        try { performance.clearResourceTimings(); } catch {}
      }
    });
    perfObs.observe({ type: 'resource', buffered: true });
  } catch {}

  function getCurrentVideoId() {
    try {
      const u = new URL(location.href);
      if (u.pathname === '/watch') return u.searchParams.get('v');
      const m = u.pathname.match(/^\/(shorts|live|embed)\/([a-zA-Z0-9_-]{11})/);
      if (m) return m[2];
    } catch {}
    return null;
  }

  function getVideoElement() {
    return (
      document.querySelector('video.html5-main-video') ||
      document.querySelector('video.video-stream') ||
      document.querySelector('video')
    );
  }

  function decodeEntities(str) {
    return String(str || '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&apos;/g, "'")
      .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
      .replace(/\s+/g, ' ')
      .trim();
  }

  function parseTimedtextPayload(raw) {
    if (!raw || raw.length < 15) return [];
    const trimmed = raw.trim();
    const cues = [];

    if (trimmed.startsWith('{')) {
      try {
        const json3 = JSON.parse(trimmed);
        for (const ev of json3.events || []) {
          if (!ev.segs || typeof ev.tStartMs !== 'number') continue;
          const text = ev.segs.map((s) => s.utf8 || '').join('').replace(/\s+/g, ' ').trim();
          if (!text || /^\[.*\]$/.test(text)) continue;
          const start = Number((ev.tStartMs / 1000).toFixed(2));
          const dur = typeof ev.dDurationMs === 'number' ? ev.dDurationMs / 1000 : 2.4;
          const words = ev.segs
            .map((s) => ({
              w: (s.utf8 || '').trim(),
              t: Number(((ev.tStartMs + (s.tOffsetMs || 0)) / 1000).toFixed(2))
            }))
            .filter((x) => x.w);
          cues.push({ start, end: Number((start + dur).toFixed(2)), text, words });
        }
      } catch {}
    } else if (trimmed.startsWith('<')) {
      const regText = /<text[^>]*?start="([\d.]+)"(?:[^>]*?dur="([\d.]+)")?[^>]*>([\s\S]*?)<\/text>/g;
      let m;
      while ((m = regText.exec(trimmed)) !== null) {
        const start = parseFloat(m[1]);
        const dur = m[2] ? parseFloat(m[2]) : 2.5;
        const cleaned = decodeEntities(m[3].replace(/<[^>]+>/g, ''));
        if (!cleaned || /^\[.*\]$/.test(cleaned)) continue;
        cues.push({ start: Number(start.toFixed(2)), end: Number((start + dur).toFixed(2)), text: cleaned, words: [] });
      }
      if (!cues.length) {
        const regP = /<p[^>]*?t="([\d.]+)"(?:[^>]*?d="([\d.]+)")?[^>]*>([\s\S]*?)<\/p>/g;
        while ((m = regP.exec(trimmed)) !== null) {
          const start = parseFloat(m[1]) / 1000;
          const dur = m[2] ? parseFloat(m[2]) / 1000 : 2.5;
          const cleaned = decodeEntities(m[3].replace(/<[^>]+>/g, ''));
          if (!cleaned || /^\[.*\]$/.test(cleaned)) continue;
          cues.push({ start: Number(start.toFixed(2)), end: Number((start + dur).toFixed(2)), text: cleaned, words: [] });
        }
      }
    }

    for (let i = 0; i < cues.length - 1; i++) {
      if (cues[i].end > cues[i + 1].start) {
        cues[i].end = Number(Math.max(cues[i].start + 0.35, cues[i + 1].start - 0.04).toFixed(2));
      }
    }
    return cues;
  }

  function mergeCuesIntoSentences(cues, zhCues = []) {
    if (!cues.length) return [];
    const tokens = [];
    for (const cue of cues) {
      const words = cue.text.split(/\s+/).filter(Boolean);
      if (!words.length) continue;
      const span = Math.max(0.3, cue.end - cue.start);
      if (cue.words && cue.words.length === words.length) {
        for (let i = 0; i < words.length; i++) {
          const s = cue.words[i].t;
          const e = i < words.length - 1 ? cue.words[i + 1].t : cue.end;
          tokens.push({ word: words[i], start: s, end: Math.max(s + 0.14, e) });
        }
      } else {
        const step = span / words.length;
        words.forEach((w, idx) => {
          tokens.push({
            word: w,
            start: Number((cue.start + idx * step).toFixed(2)),
            end: Number((cue.start + (idx + 1) * step).toFixed(2))
          });
        });
      }
    }

    const sentences = [];
    let bucket = [];
    const flush = () => {
      if (!bucket.length) return;
      const start = bucket[0].start;
      const end = bucket[bucket.length - 1].end;
      const en = cleanEn(bucket.map((b) => b.word).join(' ').replace(/\s+([,.!?;:])/g, '$1'));
      bucket = [];
      if (!hasSpeech(en)) return;
      let zh = '';
      if (zhCues.length) {
        zh = zhCues
          .filter((z) => z.start >= start - 0.55 && z.start <= end + 0.25)
          .map((z) => cleanZh(z.text))
          .filter(Boolean)
          .join('，')
          .replace(/[，。]+/g, (m) => m[0]);
      }
      sentences.push({
        index: sentences.length + 1,
        start: Number(start.toFixed(2)),
        end: Number(Math.max(start + 0.7, end).toFixed(2)),
        en,
        zh,
        translatedBy: zh ? 'yt' : '',
        coach: null
      });
    };

    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      const nextTok = tokens[i + 1];
      bucket.push(tok);
      const endsTerminal = /[.!?]["')]*$/.test(tok.word) && !/^(Mr|Mrs|Ms|Dr|Prof|vs|etc)\.$/.test(tok.word);
      const endsClause = /[,;—–:]$/.test(tok.word);
      const gap = nextTok ? nextTok.start - tok.end : 99;

      if (endsTerminal && bucket.length >= 3) flush();
      else if (bucket.length >= 12 && endsClause) flush();
      else if (gap >= 1.15 && bucket.length >= 4) flush();
      else if (bucket.length >= 16) flush();
    }
    flush();
    return sentences;
  }

  function collectTranscriptSegments(obj, out = []) {
    if (!obj || typeof obj !== 'object') return out;
    if (obj.transcriptSegmentRenderer) {
      const r = obj.transcriptSegmentRenderer;
      const startMs = Number(r.startMs || 0);
      const endMs = Number(r.endMs || startMs + 2500);
      const text = (r.snippet?.runs || []).map((x) => x.text || '').join('').replace(/\s+/g, ' ').trim();
      if (text && !/^\[.*\]$/.test(text)) {
        out.push({
          start: Number((startMs / 1000).toFixed(2)),
          end: Number(Math.max(startMs / 1000 + 0.4, endMs / 1000).toFixed(2)),
          text,
          words: []
        });
      }
      return out;
    }
    if (Array.isArray(obj)) {
      for (const item of obj) collectTranscriptSegments(item, out);
    } else {
      for (const val of Object.values(obj)) collectTranscriptSegments(val, out);
    }
    return out;
  }

  function extractTranscriptConfigFromHtml(html) {
    if (!html) return null;
    const apiKeyMatch = html.match(/"INNERTUBE_API_KEY"\s*:\s*"([^"]+)"/);
    const verMatch = html.match(/"INNERTUBE_CLIENT_VERSION"\s*:\s*"([^"]+)"/);
    const paramsMatch = html.match(/"getTranscriptEndpoint"\s*:\s*\{[^}]*?"params"\s*:\s*"([^"]+)"/);
    if (!apiKeyMatch || !paramsMatch) return null;
    return {
      apiKey: apiKeyMatch[1],
      clientVersion: verMatch ? verMatch[1] : '2.20250601.00.00',
      params: paramsMatch[1]
    };
  }

  async function fetchViaGetTranscriptApi(videoId) {
    let cfg = null;
    try {
      const watchRes = await fetch(`${location.origin}/watch?v=${videoId}&hl=en`, { credentials: 'include' });
      cfg = extractTranscriptConfigFromHtml(await watchRes.text());
    } catch {}

    if (!cfg) {
      try {
        const dRes = await crossFetch(`https://www.youtube.com/watch?v=${videoId}&app=desktop&hl=en`, { method: 'GET' });
        cfg = extractTranscriptConfigFromHtml(dRes.text || '');
      } catch {}
    }
    if (!cfg) return null;

    const trRes = await fetch(`${location.origin}/youtubei/v1/get_transcript?key=${cfg.apiKey}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        context: { client: { clientName: 'WEB', clientVersion: cfg.clientVersion, hl: 'en', gl: 'US' } },
        params: cfg.params
      })
    });
    if (!trRes.ok) return null;
    const cues = collectTranscriptSegments(await trRes.json());
    return cues.length ? { cues, zhCues: [] } : null;
  }

  async function fetchViaPerformanceTimedtext(videoId) {
    const candidateUrls = [];
    const observed = capturedTimedtextByVid.get(videoId);
    if (observed) candidateUrls.push(observed);

    try {
      const entries = (performance.getEntriesByType('resource') || [])
        .map((e) => e.name)
        .filter((u) => u.includes('/api/timedtext') && (u.includes(`v=${videoId}`) || u.includes(`docid=${videoId}`)))
        .reverse();
      for (const u of entries) if (!candidateUrls.includes(u)) candidateUrls.push(u);
    } catch {}

    for (const rawUrl of candidateUrls) {
      try {
        const u = new URL(rawUrl, location.origin);
        u.searchParams.delete('tlang');
        u.searchParams.set('fmt', 'json3');
        const res = await fetch(u.toString(), { credentials: 'include' });
        const cues = parseTimedtextPayload(await res.text());
        if (cues.length) {
          let zhCues = [];
          try {
            const z = new URL(u.toString());
            z.searchParams.set('tlang', 'zh-Hans');
            const zr = await fetch(z.toString(), { credentials: 'include' });
            zhCues = parseTimedtextPayload(await zr.text());
          } catch {}
          return { cues, zhCues };
        }
      } catch {}
    }
    return null;
  }

  async function fetchViaAndroidInnertube(videoId) {
    const res = await crossFetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'com.google.android.youtube/19.29.37 (Linux; U; Android 14) gzip'
      },
      body: JSON.stringify({
        context: {
          client: { clientName: 'ANDROID', clientVersion: '19.29.37', androidSdkVersion: 34, hl: 'en', gl: 'US' }
        },
        videoId
      })
    });
    const data = JSON.parse(res.text);
    const tracks = data?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
    if (!tracks.length) return null;
    const chosen = tracks.find((t) => t.languageCode?.startsWith('en') && t.kind !== 'asr')
      || tracks.find((t) => t.languageCode?.startsWith('en'))
      || tracks[0];
    const json3Url = chosen.baseUrl.includes('fmt=')
      ? chosen.baseUrl.replace(/fmt=[^&]+/, 'fmt=json3')
      : `${chosen.baseUrl}&fmt=json3`;

    const enRes = await crossFetch(json3Url, { method: 'GET' });
    const cues = parseTimedtextPayload(enRes.text);
    if (!cues.length) return null;

    let zhCues = [];
    try {
      const zhRes = await crossFetch(`${json3Url}&tlang=zh-Hans`, { method: 'GET' });
      zhCues = parseTimedtextPayload(zhRes.text);
    } catch {}
    return { cues, zhCues };
  }

  async function extractSubtitlesAllEngines(videoId) {
    try { const p = await fetchViaPerformanceTimedtext(videoId); if (p) return p; } catch {}
    try { const t = await fetchViaGetTranscriptApi(videoId); if (t) return t; } catch {}
    try { const a = await fetchViaAndroidInnertube(videoId); if (a) return a; } catch {}

    const ccBtn =
      document.querySelector('.ytp-subtitles-button') ||
      document.querySelector('button[aria-label*="Subtitles"], button[aria-label*="Captions"], button[aria-label*="字幕"]');
    if (ccBtn) {
      if (ccBtn.getAttribute('aria-pressed') !== 'true') ccBtn.click();
      else { ccBtn.click(); await new Promise((r) => setTimeout(r, 150)); ccBtn.click(); }
      for (let i = 0; i < 10; i++) {
        await new Promise((r) => setTimeout(r, 250));
        const p2 = await fetchViaPerformanceTimedtext(videoId);
        if (p2) return p2;
      }
    }
    return null;
  }

  /* =========================================================================
   * 3. Real-Time Translation & AI Liaison Coach
   * ========================================================================= */

  async function callLlmChat(messages, temperature = 0.2) {
    const cfg = state.config;
    const base = (cfg.apiBase || DEFAULT_CONFIG.apiBase).replace(/\/+$/, '');
    const endpoint = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
    const payload = JSON.stringify({ model: cfg.model || DEFAULT_CONFIG.model, temperature, messages });
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` };
    try {
      const res = await crossFetch(endpoint, { method: 'POST', headers, body: payload });
      return JSON.parse(res.text)?.choices?.[0]?.message?.content || '';
    } catch (err) {
      // Fallback to direct CORS fetch (supported by SiliconFlow / OpenAI-compatible gateways)
      const r = await fetch(endpoint, { method: 'POST', headers, body: payload });
      if (!r.ok) throw err;
      const data = await r.json();
      return data?.choices?.[0]?.message?.content || '';
    }
  }

  /* Non-speech tags like [Music] / (music) / (applause) / ♪ should be stripped from BOTH English and Chinese lines */
  const SOUND_EN = /music|applause|laugh|cheer|inaudible|silence|noise|sigh|gasp|chuckl|snicker|clap|whistl|singing|indistinct|foreign|crowd|static|beep|groan|grunt|scream|sniff|cough|footsteps|wind|water|splash|birds?|roar|thunder|rain|engine|buzz|hum|click|tapping|panting|mumbling|dramatic|intense|upbeat|instrumental/i;
  const SOUND_ZH = /音乐|配乐|掌声|鼓掌|笑|欢呼|喝彩|听不清|沉默|静音|噪音|杂音|叹气|喘|歌声|唱歌|口哨|外语|背景|咳|尖叫|风声|水声|鸟|脚步|哔|music|applause|laugh/i;

  function cleanEn(en) {
    return String(en || '')
      .replace(/[\[【［][^\]】］]*[\]】］]/g, ' ')
      .replace(/[（(]([^）)]{1,48})[）)]/g, (m, inner) => (SOUND_EN.test(inner) || SOUND_ZH.test(inner) ? ' ' : m))
      .replace(/\s*>{2,}\s*/g, ' ')
      .replace(/[♪♫♬♩]+/g, ' ')
      .replace(/\s+([,.!?;:])/g, '$1')
      .replace(/^[\s,.;:!?-]+(?=[a-zA-Z0-9"'])/, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function cleanForTranslate(en) {
    return cleanEn(en);
  }

  function cleanZh(zh) {
    return String(zh || '')
      .replace(/[\[【［][^\]】］]*[\]】］]/g, '')
      .replace(/[（(]([^）)]{1,20})[）)]/g, (m, inner) => (SOUND_ZH.test(inner) ? '' : m))
      .replace(/[♪♫♬♩]+/g, '')
      .replace(/^[\s，。、,.!！?？;；:：]+/, '')
      .replace(/[\s，、,;；]+$/, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  const hasSpeech = (s) => /[a-zA-Z0-9]/.test(s);

  async function translateSingleFree(text) {
    try {
      const url =
        'https://api.mymemory.translated.net/get?q=' +
        encodeURIComponent(text.slice(0, 480)) +
        '&langpair=en|zh-CN';
      const res = await fetch(url);
      if (res.ok) {
        const json = await res.json();
        const zh = (json?.responseData?.translatedText || '').trim();
        if (zh && !zh.toUpperCase().includes('MYMEMORY WARNING')) return zh;
      }
    } catch {}

    try {
      const gUrl =
        'https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&q=' +
        encodeURIComponent(text.slice(0, 480));
      const gRes = await crossFetch(gUrl, { method: 'GET', timeout: 10000 });
      const arr = JSON.parse(gRes.text);
      const zh = (arr?.[0] || []).map((seg) => seg?.[0] || '').join('').trim();
      if (zh) return zh;
    } catch {}
    return '';
  }

  /**
   * Compact Chinese-only batch translation (3x faster than echoing English JSON!)
   * Output format: "0|中文译文\n1|中文译文"
   */
  async function translateAiBatch(sentencesSlice) {
    const usable = [];
    for (const s of sentencesSlice) {
      const src = cleanForTranslate(s.en);
      if (!hasSpeech(src)) {
        s.noSpeech = true;
        s.zh = '';
        s.translatedBy = 'ai';
      } else {
        usable.push({ s, src });
      }
    }
    if (!usable.length) return;
    const inputLines = usable.map((u, i) => `${i}|${u.src}`).join('\n');
    const raw = await callLlmChat([
      {
        role: 'system',
        content: '将每行英文口语翻译为自然简练的简体中文。严格按输入编号逐行输出「编号|中文译文」，不要输出英文、JSON或多余解释。'
      },
      { role: 'user', content: inputLines }
    ]);

    let matched = 0;
    for (const line of String(raw || '').split(/\r?\n/)) {
      const m = line.match(/^\s*(\d+)\s*[|｜:：]\s*(.+)$/);
      if (m) {
        const u = usable[Number(m[1])];
        if (u) {
          const zh = cleanZh(m[2]);
          if (zh) {
            u.s.zh = zh;
            u.s.translatedBy = 'ai';
            matched++;
          }
        }
      }
    }

    // Fallback if a model returned JSON anyway
    if (!matched && raw.includes('{')) {
      try {
        const m = raw.match(/\{[\s\S]*\}/);
        const obj = JSON.parse(m ? m[0] : raw);
        for (const item of obj.items || []) {
          const u = usable[Number(item.idx)];
          if (u && item.zh) {
            u.s.zh = cleanZh(item.zh);
            u.s.translatedBy = 'ai';
          }
        }
      } catch {}
    }
  }

  const inFlightIndices = new Set();

  /**
   * Fast single-sentence AI translation (~0.6s) so the very first sentence appears immediately
   * without waiting 4-5s for a 13-sentence JSON batch!
   */
  async function translateAiSingleFast(idx) {
    const s = state.sentences[idx];
    if (!s || s.noSpeech || s.translatedBy === 'ai' || inFlightIndices.has(idx)) return;
    const src = cleanForTranslate(s.en);
    if (!hasSpeech(src)) {
      s.noSpeech = true;
      s.zh = '';
      s.translatedBy = 'ai';
      if (state.activeIndex === idx) renderSubtitlesOnly();
      return;
    }
    inFlightIndices.add(idx);
    try {
      const raw = await callLlmChat([
        { role: 'system', content: '将这句英语口语直译为自然简练的简体中文，只输出中文译文一行，不要解释或引号。' },
        { role: 'user', content: src }
      ]);
      const zh = cleanZh(String(raw || '').replace(/^["'“”‘’]+|["'“”‘’]+$/g, ''));
      if (zh) {
        s.zh = zh;
        s.translatedBy = 'ai';
        if (state.activeIndex === idx) renderSubtitlesOnly();
      }
    } catch {
      inFlightIndices.delete(idx);
      await translateSentenceNow(idx);
      return;
    }
    inFlightIndices.delete(idx);
  }

  async function translateSentenceNow(idx) {
    const s = state.sentences[idx];
    if (!s || s.zh || s.noSpeech || inFlightIndices.has(idx)) return;
    const src = cleanForTranslate(s.en);
    if (!hasSpeech(src)) {
      s.noSpeech = true;
      s.zh = '';
      if (state.activeIndex === idx) renderSubtitlesOnly();
      return;
    }
    inFlightIndices.add(idx);
    try {
      const zh = cleanZh(await translateSingleFree(src));
      if (zh) {
        s.zh = zh;
        s.translatedBy = 'free';
      } else {
        s.zh = '（轻点重试翻译）';
      }
      if (state.activeIndex === idx) renderSubtitlesOnly();
    } finally {
      inFlightIndices.delete(idx);
    }
  }

  let aiBatchBusy = false;
  async function ensureNearbyTranslated(centerIdx) {
    if (!state.sentences.length) return;
    if (state.config.apiKey) {
      const cur = state.sentences[centerIdx];
      // Track 1: Fire fast single-sentence translation IMMEDIATELY if current sentence has no Chinese yet
      if (cur && !cur.zh && !cur.noSpeech) {
        translateAiSingleFast(centerIdx);
      }
      // Track 2: Proactive 2-stage lookahead buffer (keeps next 28 sentences pre-translated so upcoming lines NEVER show "…")
      if (!aiBatchBusy) {
        const lookaheadEnd = Math.min(state.sentences.length, centerIdx + 28);
        const batch = [];
        for (let i = Math.max(0, centerIdx); i < lookaheadEnd && batch.length < 15; i++) {
          const s = state.sentences[i];
          if (s && !s.noSpeech && s.translatedBy !== 'ai' && !inFlightIndices.has(i)) {
            batch.push(s);
          }
        }
        if (batch.length) {
          aiBatchBusy = true;
          const vidAtStart = state.videoId;
          translateAiBatch(batch)
            .then(() => {
              if (state.videoId !== vidAtStart) return;
              renderSubtitlesOnly();
            })
            .catch(() => {
              if (state.videoId === vidAtStart) translateSentenceNow(centerIdx);
            })
            .finally(() => {
              aiBatchBusy = false;
              // Chain one more lookahead batch silently if still fewer than 24 upcoming sentences are cached
              if (state.videoId === vidAtStart && state.enabled) {
                const stillNeed = state.sentences
                  .slice(state.activeIndex, Math.min(state.sentences.length, state.activeIndex + 24))
                  .some((s) => !s.noSpeech && s.translatedBy !== 'ai');
                if (stillNeed) {
                  setTimeout(() => ensureNearbyTranslated(state.activeIndex), 120);
                }
              }
            });
        }
      }
      return;
    }

    await translateSentenceNow(centerIdx);
    for (const pi of [centerIdx + 1, centerIdx + 2, centerIdx + 3, centerIdx + 4]) {
      if (pi < state.sentences.length && !state.sentences[pi].zh) translateSentenceNow(pi);
    }
  }

  /* =========================================================================
   * 4. State, Playback Sync, Debounced Live CC
   * ========================================================================= */

  const SPEEDS = [1.0, 0.85, 0.75, 0.6, 1.15, 1.25];
  const FONT_SCALES = [0.85, 1, 1.22, 1.46];
  const FONT_LABELS = ['小', '中', '大', '特'];
  const MASK_ORDER = ['none', 'hide-zh', 'hide-en', 'hide-all'];
  const MASK_BADGE = { none: '双', 'hide-zh': '英', 'hide-en': '中', 'hide-all': '盲' };
  const MASK_TOAST = { none: '中英双语', 'hide-zh': '遮住中文（盲听中文）', 'hide-en': '遮住英文（盲听英文）', 'hide-all': '全盲听（点字幕可偷看）' };

  const savedCfg = storeGet('config', null);
  const initialConfig = savedCfg && savedCfg.apiKey ? { ...DEFAULT_CONFIG, ...savedCfg } : { ...DEFAULT_CONFIG };

  const state = {
    enabled: false,
    controlsOpen: false,
    liveCcMode: false,
    videoId: null,
    sentences: [],
    activeIndex: 0,
    isLooping: false,
    autoPause: false,
    webFullscreen: false,
    speedIdx: 0,
    fontScaleIdx: Math.max(0, Math.min(FONT_SCALES.length - 1, Number(storeGet('fontScaleIdx', 1)) || 0)),
    maskMode: 'none',
    peekRevealed: false,
    statusText: '',
    errorText: '',
    activePopover: null,  // null | 'settings' | 'coach'
    hubOpen: false,       // Fullscreen glass Study Hub (entry A + VPN-free #cadence page)
    hubTab: 'all',        // 'all' | 'words' | 'phrases' | 'sentences'
    hubQuery: '',
    hubFlashcardMask: false,
    coachText: '',
    wordCard: null,       // { word, kind: 'word'|'phrase', ipa, meaning, sentenceEn }
    vocab: storeGet('vocab', []),
    phrases: storeGet('phrases', []),
    starred: storeGet('starred', []),
    orbAnchor: storeGet('orbAnchor', { side: 'right', bottomRatio: 0.14 }),
    config: initialConfig
  };

  async function syncCrossSiteVault() {
    const stampAtStart = vaultStamp;
    const [rVocab, rPhrases, rStarred, rCfg] = await Promise.all([
      storeGetAsync('vocab'),
      storeGetAsync('phrases'),
      storeGetAsync('starred'),
      storeGetAsync('config')
    ]);

    // Userscript memory (GM storage) is shared by youtube.com and the VPN-free bing page, so it is the source of truth.
    // Merging would resurrect items deleted on the other site; instead adopt it and back-fill it from local data once.
    if (vaultStamp === stampAtStart) {
      const cache = (key, val) => { try { localStorage.setItem('cadence_v3_' + key, JSON.stringify(val)); } catch {} };
      if (Array.isArray(rVocab)) { state.vocab = rVocab; cache('vocab', rVocab); }
      else if (state.vocab.length) storeSet('vocab', state.vocab);
      if (Array.isArray(rPhrases)) { state.phrases = rPhrases; cache('phrases', rPhrases); }
      else if (state.phrases.length) storeSet('phrases', state.phrases);
      if (Array.isArray(rStarred)) { state.starred = rStarred; cache('starred', rStarred); }
      else if (state.starred.length) storeSet('starred', state.starred);
    }
    if (rCfg && rCfg.apiKey && !state.config.apiKey) {
      state.config = { ...DEFAULT_CONFIG, ...rCfg };
      storeSet('config', state.config);
    }
    if (state.hubOpen) renderHubModalOnly();
    if (state.controlsOpen) renderControlsOnly();
    renderSubtitlesOnly();
  }

  let lastSeekTs = 0;
  let autoPausedIdx = -1;

  let lastLiveCcText = '';
  let liveCcTranslateTimer = null;
  let lastUpgradeAttemptAt = 0;
  let liveCcBusy = false;

  async function pollLiveCcFallback() {
    if (liveCcBusy) return;
    liveCcBusy = true;
    try {
      await pollLiveCcFallbackInner();
    } finally {
      liveCcBusy = false;
    }
  }

  async function pollLiveCcFallbackInner() {
    if (!state.enabled || !state.liveCcMode) return;

    const now = Date.now();
    if (now - lastUpgradeAttemptAt > 4000 && state.videoId && capturedTimedtextByVid.has(state.videoId)) {
      lastUpgradeAttemptAt = now;
      try {
        const full = await fetchViaPerformanceTimedtext(state.videoId);
        if (full && full.cues.length > 5) {
          state.liveCcMode = false;
          state.sentences = mergeCuesIntoSentences(full.cues, full.zhCues);
          const v = getVideoElement();
          state.activeIndex = v ? findSentenceIndexAtTime(v.currentTime) : 0;
          state.statusText = '';
          renderSubtitlesOnly();
          ensureNearbyTranslated(state.activeIndex);
          return;
        }
      } catch {}
    }

    const segs = document.querySelectorAll('.ytp-caption-segment');
    if (!segs.length) return;
    const rawText = Array.from(segs)
      .map((node) => (node.textContent || '').trim())
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    const text = cleanEn(rawText);
    if (!hasSpeech(text) || text === lastLiveCcText) return;
    lastLiveCcText = text;

    const v = getVideoElement();
    const cur = v ? Number(v.currentTime.toFixed(2)) : 0;
    const lastSent = state.sentences[state.sentences.length - 1];

    if (
      lastSent &&
      (text.startsWith(lastSent.en) ||
        lastSent.en.startsWith(text) ||
        (cur - lastSent.start < 2.4 && !/[.!?]$/.test(lastSent.en)))
    ) {
      lastSent.en = text;
      lastSent.end = cur + 3.5;
      lastSent.zh = '';
      lastSent.noSpeech = false;
      lastSent.translatedBy = '';
      state.activeIndex = state.sentences.length - 1;
    } else {
      if (lastSent && cur > lastSent.start + 0.3) lastSent.end = cur;
      state.sentences.push({
        index: state.sentences.length + 1,
        start: Math.max(0, cur - 0.25),
        end: cur + 4.0,
        en: text,
        zh: '',
        translatedBy: '',
        coach: null
      });
      state.activeIndex = state.sentences.length - 1;
    }

    state.statusText = '';
    renderSubtitlesOnly();

    clearTimeout(liveCcTranslateTimer);
    const targetIdx = state.activeIndex;
    liveCcTranslateTimer = setTimeout(
      () => (state.config.apiKey ? translateAiSingleFast(targetIdx) : translateSentenceNow(targetIdx)),
      380
    );
  }

  function findSentenceIndexAtTime(cur) {
    if (!state.sentences.length) return 0;
    const idx = state.sentences.findIndex((s, i) => {
      const nextS = state.sentences[i + 1]?.start ?? s.end + 1.5;
      return cur >= s.start - 0.15 && cur < nextS;
    });
    if (idx !== -1) return idx;
    let best = 0;
    for (let i = 0; i < state.sentences.length; i++) {
      if (state.sentences[i].start <= cur) best = i;
      else break;
    }
    return best;
  }

  function jumpToSentence(idx, playNow = true) {
    const v = getVideoElement();
    if (!state.sentences.length) {
      if (v) {
        const delta = idx < state.activeIndex ? -5 : idx > state.activeIndex ? 5 : -3;
        v.currentTime = Math.max(0, v.currentTime + delta);
        if (playNow) v.play().catch(() => {});
      }
      return;
    }
    const clamped = Math.max(0, Math.min(state.sentences.length - 1, idx));
    state.activeIndex = clamped;
    state.peekRevealed = false;
    state.wordCard = null;
    autoPausedIdx = -1;
    const hadCoach = state.activePopover === 'coach';
    if (hadCoach) state.activePopover = null;

    if (v) {
      lastSeekTs = performance.now();
      v.currentTime = Math.max(0, state.sentences[clamped].start);
      if (playNow) v.play().catch(() => {});
    }
    renderSubtitlesOnly();
    renderWordZoneOnly();
    if (hadCoach) renderPopoversOnly();
    renderControlsOnly();
    ensureNearbyTranslated(clamped);
  }

  function syncNativeCaptionsAndWebFullscreen() {
    let ccStyle = document.getElementById('cadence-v3-hide-cc');
    const shouldHideNative = state.enabled && (state.sentences.length > 0 || state.liveCcMode);
    if (shouldHideNative) {
      if (!ccStyle) {
        ccStyle = document.createElement('style');
        ccStyle.id = 'cadence-v3-hide-cc';
        ccStyle.textContent = '.ytp-caption-window-container { opacity: 0 !important; pointer-events: none !important; }';
        document.head.appendChild(ccStyle);
      }
    } else if (ccStyle) {
      ccStyle.remove();
    }

    let fsStyle = document.getElementById('cadence-v3-webfs');
    if (state.webFullscreen && state.enabled && getCurrentVideoId()) {
      if (!fsStyle) {
        fsStyle = document.createElement('style');
        fsStyle.id = 'cadence-v3-webfs';
        fsStyle.textContent = `
          html, body { overflow: hidden !important; background: #000 !important; }
          /* Completely hide YouTube sidebars, recommendations, title, comments & topbar in web-fullscreen */
          ytd-masthead, #masthead-container, ytm-mobile-topbar-renderer,
          #secondary, #secondary-inner, #related, #below, #comments, #chat-container,
          ytd-watch-next-secondary-results-renderer, ytd-merch-shelf-renderer,
          ytm-item-section-renderer, ytm-slim-video-metadata-section-renderer,
          ytm-single-column-watch-next-results-renderer > :not(.player-container),
          .ytp-ce-element, .ytp-endscreen-content, .ytp-pause-overlay {
            display: none !important;
            visibility: hidden !important;
          }
          /* Break any ancestor stacking context / contain rules that could trap fixed player */
          ytd-watch-flexy, #columns, #primary, #primary-inner, #player, #player-container-outer,
          #player-container-inner, #player-container, ytd-player, .player-container {
            transform: none !important;
            contain: none !important;
            z-index: auto !important;
            max-width: none !important;
            margin: 0 !important;
            padding: 0 !important;
          }
          #movie_player, .html5-video-player {
            position: fixed !important;
            inset: 0 !important;
            width: 100vw !important;
            height: 100dvh !important;
            max-width: 100vw !important;
            max-height: 100dvh !important;
            z-index: 2147483000 !important;
            background: #000 !important;
          }
          #movie_player video, .html5-video-player video {
            width: 100vw !important;
            height: 100dvh !important;
            left: 0 !important;
            top: 0 !important;
            object-fit: contain !important;
          }
        `;
        document.head.appendChild(fsStyle);
      }
    } else if (fsStyle) {
      fsStyle.remove();
    }
  }

  const RING_C = 138.23; // 2π × r(22)
  let lastRingP = -1;
  function setOrbProgress(p) {
    if (!dom.orbBar) return;
    if (p !== 0 && p !== 1 && Math.abs(p - lastRingP) < 0.012) return;
    lastRingP = p;
    dom.orbBar.style.strokeDashoffset = String((RING_C * (1 - p)).toFixed(2));
  }

  let boundVideoEl = null;
  function ensureVideoListeners(v) {
    if (!v || v === boundVideoEl) return;
    boundVideoEl = v;
    v.addEventListener('play', () => { if (state.controlsOpen) renderControlsOnly(); });
    v.addEventListener('pause', () => { if (state.controlsOpen) renderControlsOnly(); });
    // YouTube reuses the same <video> element for every video: re-apply chosen speed on each new source
    v.addEventListener('loadedmetadata', () => {
      try { v.playbackRate = SPEEDS[state.speedIdx]; } catch {}
    });
  }

  function startSyncLoop() {
    function tick() {
      const v = getVideoElement();
      if (v) ensureVideoListeners(v);

      if (state.enabled && v && state.sentences.length && !v.paused && state.videoId === getCurrentVideoId()) {
        const cur = v.currentTime;
        const active = state.sentences[state.activeIndex];
        const now = performance.now();

        if (active) {
          const span = Math.max(0.3, active.end - active.start);
          setOrbProgress(Math.max(0, Math.min(1, (cur - active.start) / span)));

          if (state.isLooping && cur >= active.end - 0.04 && now - lastSeekTs > 320) {
            lastSeekTs = now;
            v.currentTime = Math.max(0, active.start);
          } else if (
            !state.isLooping &&
            state.autoPause &&
            autoPausedIdx !== state.activeIndex &&
            cur >= active.end - 0.03 &&
            now - lastSeekTs > 450
          ) {
            lastSeekTs = now;
            autoPausedIdx = state.activeIndex; // lets the user press play to continue into the next sentence
            v.pause();
          } else if (!state.isLooping && !state.liveCcMode && now - lastSeekTs > 300) {
            if (cur < active.start - 0.1 || cur >= active.end) {
              const found = findSentenceIndexAtTime(cur);
              if (found !== state.activeIndex) {
                state.activeIndex = found;
                state.peekRevealed = false;
                state.wordCard = null;
                // Only the coach card goes stale on a new sentence; never rebuild an open settings form
                const hadCoach = state.activePopover === 'coach';
                if (hadCoach) state.activePopover = null;
                renderSubtitlesOnly();
                renderWordZoneOnly();
                if (hadCoach) renderPopoversOnly();
                if (state.controlsOpen) renderControlsOnly();
                ensureNearbyTranslated(found);
              }
            }
          }
        }
      }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  /* =========================================================================
   * 5. Safe DOM & Geometric SVG Icon Factory
   * ========================================================================= */

  const SVG_NS = 'http://www.w3.org/2000/svg';

  function svgIcon(paths, size = 20) {
    const s = document.createElementNS(SVG_NS, 'svg');
    s.setAttribute('width', String(size));
    s.setAttribute('height', String(size));
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('fill', 'none');
    s.setAttribute('stroke', 'currentColor');
    s.setAttribute('stroke-width', '2.2');
    s.setAttribute('stroke-linecap', 'round');
    s.setAttribute('stroke-linejoin', 'round');
    for (const p of paths) {
      const node = document.createElementNS(SVG_NS, p.t || 'path');
      for (const [k, v] of Object.entries(p)) if (k !== 't') node.setAttribute(k, String(v));
      s.appendChild(node);
    }
    return s;
  }

  const mk = (paths, base) => (sz) => svgIcon(paths, sz || base || 20);

  const ICONS = {
    orb: mk([
      { t: 'line', x1: 5, y1: 10, x2: 5, y2: 14 },
      { t: 'line', x1: 9.5, y1: 6, x2: 9.5, y2: 18 },
      { t: 'line', x1: 14.5, y1: 8, x2: 14.5, y2: 16 },
      { t: 'line', x1: 19, y1: 10.5, x2: 19, y2: 13.5 }
    ], 22),
    prev: mk([
      { t: 'polygon', points: '19 20 9 12 19 4 19 20', fill: 'currentColor', stroke: 'none' },
      { t: 'line', x1: 5, y1: 5, x2: 5, y2: 19 }
    ]),
    replay: mk([
      { d: 'M3 12a9 9 0 1 0 3-6.7L3 8' },
      { t: 'polyline', points: '3 3 3 8 8 8' }
    ]),
    play: mk([{ t: 'polygon', points: '7 4 20 12 7 20 7 4', fill: 'currentColor', stroke: 'none' }]),
    pause: mk([
      { t: 'rect', x: 6, y: 4, width: 4, height: 16, rx: 1, fill: 'currentColor', stroke: 'none' },
      { t: 'rect', x: 14, y: 4, width: 4, height: 16, rx: 1, fill: 'currentColor', stroke: 'none' }
    ]),
    next: mk([
      { t: 'polygon', points: '5 4 15 12 5 20 5 4', fill: 'currentColor', stroke: 'none' },
      { t: 'line', x1: 19, y1: 5, x2: 19, y2: 19 }
    ]),
    loop: mk([
      { t: 'polyline', points: '17 2 21 6 17 10' },
      { d: 'M3 11V9a4 4 0 0 1 4-4h14' },
      { t: 'polyline', points: '7 22 3 18 7 14' },
      { d: 'M21 13v2a4 4 0 0 1-4 4H3' }
    ]),
    stopEnd: mk([
      { t: 'circle', cx: 12, cy: 12, r: 9 },
      { t: 'line', x1: 10, y1: 9, x2: 10, y2: 15 },
      { t: 'line', x1: 14, y1: 9, x2: 14, y2: 15 }
    ]),
    eye: mk([
      { d: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z' },
      { t: 'circle', cx: 12, cy: 12, r: 3 }
    ]),
    eyeOff: mk([
      { d: 'M17.94 17.94A10.94 10.94 0 0 1 12 19c-6.5 0-10-7-10-7a18.45 18.45 0 0 1 5.06-5.94' },
      { d: 'M9.9 4.24A9.12 9.12 0 0 1 12 4c6.5 0 10 7 10 7a18.5 18.5 0 0 1-2.16 3.19' },
      { t: 'line', x1: 2, y1: 2, x2: 22, y2: 22 }
    ]),
    sparkle: mk([{ d: 'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z' }]),
    bookmark: (filled, sz) =>
      svgIcon([{ d: 'M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z', fill: filled ? 'currentColor' : 'none' }], sz || 20),
    book: mk([
      { d: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20' },
      { d: 'M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z' }
    ]),
    type: mk([
      { d: 'M2.5 19l5-13 5 13' },
      { t: 'line', x1: 4.4, y1: 14, x2: 10.6, y2: 14 },
      { d: 'M14.5 19l3.5-9 3.5 9' },
      { t: 'line', x1: 15.9, y1: 16, x2: 20.1, y2: 16 }
    ]),
    speaker: mk([
      { t: 'polygon', points: '4 9 8 9 13 5 13 19 8 15 4 15 4 9', fill: 'currentColor', stroke: 'none' },
      { d: 'M16.5 8.5a5 5 0 0 1 0 7' },
      { d: 'M19 6a8.5 8.5 0 0 1 0 12' }
    ]),
    expand: mk([
      { t: 'polyline', points: '15 3 21 3 21 9' },
      { t: 'polyline', points: '9 21 3 21 3 15' },
      { t: 'line', x1: 21, y1: 3, x2: 14, y2: 10 },
      { t: 'line', x1: 3, y1: 21, x2: 10, y2: 14 }
    ]),
    shrink: mk([
      { t: 'polyline', points: '4 14 10 14 10 20' },
      { t: 'polyline', points: '20 10 14 10 14 4' },
      { t: 'line', x1: 14, y1: 10, x2: 21, y2: 3 },
      { t: 'line', x1: 3, y1: 21, x2: 10, y2: 14 }
    ]),
    sliders: mk([
      { t: 'line', x1: 4, y1: 7, x2: 20, y2: 7 },
      { t: 'circle', cx: 9, cy: 7, r: 2, fill: 'currentColor' },
      { t: 'line', x1: 4, y1: 17, x2: 20, y2: 17 },
      { t: 'circle', cx: 15, cy: 17, r: 2, fill: 'currentColor' }
    ]),
    close: mk([
      { t: 'line', x1: 6, y1: 6, x2: 18, y2: 18 },
      { t: 'line', x1: 18, y1: 6, x2: 6, y2: 18 }
    ])
  };

  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'className') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
      else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
      else if (v !== null && v !== undefined) node.setAttribute(k, String(v));
    }
    for (const child of Array.isArray(children) ? children : [children]) {
      if (child === null || child === undefined) continue;
      node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    }
    return node;
  }

  function clearNode(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  /* =========================================================================
   * 6. Styles — Bauhaus bold type, glass orb with progress ring, grouped icon dock
   * ========================================================================= */

  const STYLES = `
    :host {
      all: initial;
      --blue: #4b86ff;
      --blue-soft: rgba(75, 134, 255, 0.34);
      --amber: #f6c945;
      --zh: #f6d98a;
      --glass: rgba(14, 18, 27, 0.74);
      --glass-line: rgba(255, 255, 255, 0.14);
      font-family: "Futura", "Avenir Next", "Montserrat", "PingFang SC", "Hiragino Sans GB", "Heiti SC", sans-serif;
      color: #ffffff;
    }
    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    button { cursor: pointer; font-family: inherit; touch-action: manipulation; }

    /* ---------- Floating orb with sentence progress ring ---------- */
    .orb {
      position: fixed;
      z-index: 2147483647;
      width: 52px;
      height: 52px;
      padding: 0;
      border: 0;
      border-radius: 50%;
      color: rgba(255, 255, 255, 0.94);
      display: flex;
      align-items: center;
      justify-content: center;
      background:
        radial-gradient(120% 120% at 28% 20%, rgba(255, 255, 255, 0.28) 0%, rgba(40, 50, 70, 0.72) 44%, rgba(10, 14, 22, 0.86) 100%);
      box-shadow:
        0 10px 26px rgba(0, 0, 0, 0.45),
        inset 0 1px 0 rgba(255, 255, 255, 0.34),
        inset 0 -8px 16px rgba(0, 0, 0, 0.3);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
      transition: transform 0.18s ease, opacity 0.2s ease, background 0.2s ease;
      touch-action: none;
      -webkit-touch-callout: none;
      user-select: none;
    }
    .orb.idle { opacity: 0.7; }
    .orb.active {
      opacity: 0.92;
      background:
        radial-gradient(120% 120% at 28% 20%, rgba(190, 215, 255, 0.5) 0%, rgba(52, 104, 220, 0.8) 48%, rgba(18, 40, 110, 0.92) 100%);
    }
    .orb.expanded {
      opacity: 1;
      transform: scale(1.07);
      background:
        radial-gradient(120% 120% at 28% 20%, rgba(210, 228, 255, 0.62) 0%, rgba(70, 126, 245, 0.95) 50%, rgba(24, 52, 140, 0.98) 100%);
    }
    .orb:active { transform: scale(0.93); }

    .orb-ring {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      transform: rotate(-90deg);
      pointer-events: none;
      overflow: visible;
    }
    .orb-ring circle { fill: none; stroke-width: 2.6; }
    .orb-ring .track { stroke: rgba(255, 255, 255, 0.16); }
    .orb-ring .bar {
      stroke: var(--amber);
      stroke-linecap: round;
      stroke-dasharray: 138.23;
      stroke-dashoffset: 138.23;
    }
    .orb.loading .orb-ring .track { stroke: rgba(246, 201, 69, 0.55); animation: cadPulse 1s ease-in-out infinite; }

    .orb-dot {
      position: absolute;
      top: 3px;
      right: 3px;
      width: 10px;
      height: 10px;
      border-radius: 50%;
      border: 2px solid rgba(12, 16, 24, 0.9);
      background: transparent;
      pointer-events: none;
    }
    .orb-dot.ok { background: #38d39f; }
    .orb-dot.live { background: var(--amber); }
    .orb-dot.load { background: #8fb3ff; animation: cadPulse 1s ease-in-out infinite; }

    /* ---------- Subtitles: transparent, Bauhaus bold, no dark box ---------- */
    .sub-dock {
      --fs: 1;
      position: fixed;
      left: 50%;
      bottom: max(18px, env(safe-area-inset-bottom, 18px));
      transform: translateX(-50%);
      z-index: 2147483645;
      width: min(960px, calc(100vw - 24px));
      padding: 4px 10px;
      background: transparent;
      text-align: center;
      pointer-events: none;
    }

    .en-line {
      font-family: "Futura", "Avenir Next", "Century Gothic", "Montserrat", "PingFang SC", sans-serif;
      font-weight: 700;
      font-size: calc(clamp(24px, 3.1vw, 34px) * var(--fs));
      line-height: 1.26;
      letter-spacing: 0.012em;
      color: rgba(255, 255, 255, 0.9);
      text-shadow:
        0 2px 3px rgba(0, 0, 0, 0.95),
        0 0 14px rgba(0, 0, 0, 0.78),
        0 4px 12px rgba(0, 0, 0, 0.62);
      margin-bottom: 5px;
      pointer-events: auto;
      touch-action: none;
      -webkit-touch-callout: none;
    }

    .zh-line {
      font-family: "PingFang SC", "Hiragino Sans GB", "Heiti SC", "Microsoft YaHei", sans-serif;
      font-weight: 700;
      font-size: calc(clamp(19px, 2.4vw, 26px) * var(--fs));
      line-height: 1.32;
      letter-spacing: 0.04em;
      color: rgba(246, 217, 138, 0.9);
      text-shadow:
        0 2px 3px rgba(0, 0, 0, 0.95),
        0 0 14px rgba(0, 0, 0, 0.78),
        0 4px 12px rgba(0, 0, 0, 0.62);
      pointer-events: auto;
    }

    .fresh { animation: cadIn 0.18s ease-out both; }
    @keyframes cadIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
    @keyframes cadPulse { 0%, 100% { opacity: 0.45; } 50% { opacity: 1; } }
    @keyframes cadSpin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) {
      .fresh, .orb-dot.load, .orb.loading .orb-ring .track { animation: none; }
    }

    .blur { filter: blur(10px); user-select: none; cursor: pointer; }

    .word {
      display: inline-block;
      padding: 0 4px;
      border-radius: 7px;
      cursor: pointer;
      user-select: none;
      -webkit-user-select: none;
      touch-action: none;
      transition: background 0.1s ease, color 0.1s ease;
    }
    .word:active, .word:hover { background: rgba(75, 134, 255, 0.5); color: #ffffff; }
    .word.selecting {
      background: rgba(75, 134, 255, 0.72) !important;
      color: #ffffff !important;
      box-shadow: 0 0 0 2px rgba(75, 134, 255, 0.65);
    }
    .word.saved {
      text-decoration: underline;
      text-decoration-color: var(--amber);
      text-decoration-thickness: 3px;
      text-underline-offset: 5px;
    }
    .word.in-phrase {
      text-decoration: underline;
      text-decoration-color: rgba(56, 211, 159, 0.82);
      text-decoration-thickness: 2.5px;
      text-underline-offset: 5px;
    }

    /* ---------- Toast ---------- */
    .toast {
      position: absolute;
      left: 50%;
      bottom: 100%;
      transform: translate(-50%, -8px);
      padding: 7px 16px;
      border-radius: 999px;
      background: rgba(14, 18, 27, 0.86);
      border: 1px solid var(--glass-line);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      font-size: 13.5px;
      font-weight: 700;
      letter-spacing: 0.03em;
      white-space: nowrap;
      opacity: 0;
      transition: opacity 0.18s ease;
      pointer-events: none;
    }
    .toast.show { opacity: 1; }

    /* ---------- Grouped icon dock ---------- */
    .icon-dock {
      margin: 10px auto 0;
      padding: 6px 10px;
      width: fit-content;
      max-width: 100%;
      border-radius: 22px;
      background: var(--glass);
      backdrop-filter: blur(18px) saturate(1.3);
      -webkit-backdrop-filter: blur(18px) saturate(1.3);
      border: 1px solid var(--glass-line);
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.46), inset 0 1px 0 rgba(255, 255, 255, 0.08);
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 4px 6px;
      flex-wrap: wrap;
      pointer-events: auto;
    }
    .grp { display: flex; align-items: center; gap: 4px; }
    .grp + .grp { padding-left: 8px; margin-left: 2px; border-left: 1px solid rgba(255, 255, 255, 0.13); }
    @media (max-width: 600px) {
      .grp + .grp { padding-left: 0; margin-left: 0; border-left: 0; }
    }

    .ibtn {
      position: relative;
      width: 42px;
      height: 42px;
      border-radius: 50%;
      border: 1px solid transparent;
      background: transparent;
      color: rgba(255, 255, 255, 0.9);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      transition: background 0.14s ease, transform 0.1s ease, border-color 0.14s ease, color 0.14s ease;
    }
    .ibtn:hover { background: rgba(255, 255, 255, 0.08); }
    .ibtn:active { transform: scale(0.9); }
    .ibtn.on {
      background: var(--blue-soft);
      border-color: rgba(130, 175, 255, 0.8);
      color: #ffffff;
    }
    .ibtn.amber {
      background: rgba(246, 201, 69, 0.22);
      border-color: rgba(246, 201, 69, 0.8);
      color: var(--amber);
    }
    .ibtn.primary {
      background: var(--blue);
      color: #ffffff;
      box-shadow: 0 4px 14px rgba(75, 134, 255, 0.45);
    }
    .ibtn.speed {
      width: auto;
      min-width: 44px;
      padding: 0 10px;
      border-radius: 999px;
      font-size: 13px;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
    }
    .ibtn.small { width: 30px; height: 30px; }
    .ibtn-badge {
      position: absolute;
      right: 1px;
      bottom: 1px;
      min-width: 15px;
      font-size: 10px;
      font-weight: 700;
      text-align: center;
      padding: 0 3px;
      border-radius: 6px;
      background: rgba(10, 14, 22, 0.92);
      color: var(--amber);
      line-height: 1.35;
    }

    .status-pill {
      display: inline-flex;
      align-items: center;
      gap: 9px;
      padding: 7px 16px;
      border-radius: 999px;
      background: var(--glass);
      border: 1px solid var(--glass-line);
      backdrop-filter: blur(10px);
      -webkit-backdrop-filter: blur(10px);
      font-size: 14px;
      font-weight: 700;
      letter-spacing: 0.02em;
      color: rgba(255, 255, 255, 0.92);
      pointer-events: auto;
    }
    .status-pill.loading::before {
      content: '';
      width: 13px;
      height: 13px;
      border-radius: 50%;
      border: 2px solid rgba(255, 255, 255, 0.28);
      border-top-color: var(--amber);
      animation: cadSpin 0.8s linear infinite;
    }

    /* ---------- Floating cards ---------- */
    .float-card {
      margin: 8px auto 6px;
      max-width: 540px;
      padding: 12px 14px;
      border-radius: 18px;
      background: rgba(14, 19, 30, 0.93);
      backdrop-filter: blur(18px);
      -webkit-backdrop-filter: blur(18px);
      border: 1px solid var(--glass-line);
      box-shadow: 0 14px 34px rgba(0, 0, 0, 0.5);
      text-align: left;
      font-size: 14px;
      line-height: 1.55;
      pointer-events: auto;
      max-height: 240px;
      overflow-y: auto;
    }
    .card-title {
      display: flex;
      align-items: center;
      gap: 7px;
      margin-bottom: 8px;
      font-size: 13px;
      font-weight: 700;
      letter-spacing: 0.06em;
      color: var(--amber);
    }
    .card-row { padding: 6px 0; border-bottom: 1px solid rgba(255, 255, 255, 0.08); }
    .card-row:last-child { border-bottom: 0; }
    .tag {
      display: inline-block;
      margin-right: 8px;
      padding: 0 8px;
      border-radius: 6px;
      font-size: 12px;
      font-weight: 700;
      line-height: 1.7;
      color: #0b0f18;
      background: var(--blue);
    }
    .tag.amber { background: var(--amber); }
    .tag.green { background: #38d39f; }
    .word-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
    .word-title { font-size: 20px; font-weight: 700; margin-right: 8px; letter-spacing: 0.01em; }
    .word-ipa { color: #94a3b8; margin-right: 8px; font-size: 13px; }
    .word-meaning { color: var(--zh); font-weight: 700; }

    .inp {
      width: 100%; height: 38px; padding: 0 12px; margin-top: 7px;
      border-radius: 10px; border: 1px solid #384968; background: #0b1019;
      color: #fff; font-size: 14px;
    }
    .inp:focus { outline: 2px solid var(--blue); border-color: transparent; }
    .chip-sm {
      display: inline-flex; align-items: center; gap: 5px;
      height: 30px; padding: 0 11px; border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.18); background: rgba(255, 255, 255, 0.08);
      color: #fff; font-size: 12px; font-weight: 700;
    }
    .chip-sm.solid { background: var(--blue); border-color: var(--blue); }
    .chip-sm.amber { border-color: var(--amber); color: var(--amber); background: rgba(246, 201, 69, 0.14); }
    .chip-sm.green { border-color: #38d39f; color: #38d39f; background: rgba(56, 211, 159, 0.14); }
    .hint { margin-top: 8px; font-size: 12px; color: #94a3b8; }

    /* ---------- Fullscreen Glass Study Hub (Same Bauhaus + Dark Glass Aesthetic) ---------- */
    .hub-backdrop {
      position: fixed;
      inset: 0;
      z-index: 2147483646;
      background: rgba(6, 9, 15, 0.64);
      backdrop-filter: blur(10px);
      -webkit-backdrop-filter: blur(10px);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: max(16px, env(safe-area-inset-top, 16px)) 16px max(16px, env(safe-area-inset-bottom, 16px));
    }
    .hub-backdrop.standalone {
      background: radial-gradient(circle at 20% 15%, #19253d 0%, #0b0f19 65%);
    }
    .hub-modal {
      width: min(820px, 96vw);
      height: min(84dvh, 740px);
      border-radius: 24px;
      background: rgba(14, 19, 30, 0.92);
      backdrop-filter: blur(22px) saturate(1.3);
      -webkit-backdrop-filter: blur(22px) saturate(1.3);
      border: 1px solid rgba(255, 255, 255, 0.16);
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(255, 255, 255, 0.1);
      display: flex;
      flex-direction: column;
      overflow: hidden;
      animation: cadIn 0.18s ease-out both;
    }
    .hub-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 16px 20px 12px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.1);
      flex-wrap: wrap;
    }
    .hub-brand {
      display: flex;
      align-items: center;
      gap: 10px;
      font-size: 20px;
      font-weight: 700;
      letter-spacing: 0.02em;
    }
    .hub-toolbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 12px 20px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      flex-wrap: wrap;
    }
    .hub-tabs { display: flex; gap: 6px; flex-wrap: wrap; }
    .hub-search {
      flex: 1;
      min-width: 170px;
      max-width: 260px;
      height: 34px;
      padding: 0 13px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: rgba(8, 12, 20, 0.75);
      color: #fff;
      font-size: 13px;
    }
    .hub-search:focus { outline: 2px solid var(--blue); border-color: transparent; }
    .hub-list {
      flex: 1;
      overflow-y: auto;
      padding: 14px 20px 24px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .hub-item {
      padding: 13px 16px;
      border-radius: 16px;
      background: rgba(255, 255, 255, 0.045);
      border: 1px solid rgba(255, 255, 255, 0.09);
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
    }
    .hub-item.k-word { border-left: 3px solid var(--blue); }
    .hub-item.k-phrase { border-left: 3px solid #38d39f; }
    .hub-item.k-sentence { border-left: 3px solid var(--amber); }
    .hub-toast {
      position: fixed;
      left: 50%;
      top: auto;
      bottom: 7%;
      transform: translateX(-50%);
      z-index: 2147483647;
    }
    .hub-en {
      font-family: "Futura", "Avenir Next", "Montserrat", "PingFang SC", sans-serif;
      font-size: 19px;
      font-weight: 700;
      color: #ffffff;
      line-height: 1.32;
    }
    .hub-zh {
      margin-top: 4px;
      font-size: 15px;
      font-weight: 700;
      color: var(--zh);
      line-height: 1.4;
      cursor: pointer;
    }
    .hub-zh.masked {
      filter: blur(8px);
      user-select: none;
    }
    .hub-ctx {
      margin-top: 6px;
      font-size: 12.5px;
      color: #94a3b8;
      line-height: 1.45;
    }
    .hub-empty {
      white-space: pre-line;
      margin: auto;
      text-align: center;
      color: #94a3b8;
      font-size: 14.5px;
      line-height: 1.7;
      padding: 36px 16px;
    }
  `;

  const dom = {};

  let toastTimer = null;
  function toast(msg) {
    const targets = [dom.toast];
    if (state.hubOpen && dom.hubToastEl) targets.push(dom.hubToastEl);
    for (const t of targets) {
      if (!t) continue;
      t.textContent = msg;
      t.classList.add('show');
    }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => targets.forEach((t) => t && t.classList.remove('show')), 1500);
  }

  function speakWord(word) {
    if (!('speechSynthesis' in window)) return;
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(word);
      u.lang = 'en-US';
      u.rate = 0.9;
      speechSynthesis.speak(u);
    } catch {}
  }

  function applyOrbPosition() {
    if (!dom.orb) return;
    const h = window.innerHeight || 800;
    const b = Math.max(14, Math.min(h - 66, Math.round((state.orbAnchor.bottomRatio || 0.14) * h)));
    dom.orb.style.bottom = `${b}px`;
    if (state.orbAnchor.side === 'left') {
      dom.orb.style.left = '16px';
      dom.orb.style.right = 'auto';
    } else {
      dom.orb.style.right = '16px';
      dom.orb.style.left = 'auto';
    }
  }

  function openStudyHub() {
    state.hubOpen = true;
    const v = getVideoElement();
    if (v && !v.paused) {
      try { v.pause(); } catch {}
    }
    syncCrossSiteVault();
    renderHubModalOnly();
    if (state.controlsOpen) renderControlsOnly();
  }

  function closeStudyHub() {
    if (isStandaloneHubUrl()) return; // In standalone #cadence bookmark page, hub stays fullscreen
    state.hubOpen = false;
    renderHubModalOnly();
    if (state.controlsOpen) renderControlsOnly();
  }

  function makeOrbDraggable(orbEl) {
    let dragging = false;
    let moved = false;
    let longPressTimer = null;
    let startX = 0, startY = 0;

    const clearLp = () => {
      if (longPressTimer) {
        clearTimeout(longPressTimer);
        longPressTimer = null;
      }
    };

    const onDown = (e) => {
      const pt = e.touches ? e.touches[0] : e;
      dragging = true;
      moved = false;
      startX = pt.clientX;
      startY = pt.clientY;
      clearLp();
      // Long-press orb 480ms without dragging -> instantly open Study Hub!
      longPressTimer = setTimeout(() => {
        if (dragging && !moved) {
          dragging = false;
          orbEl.__justDragged = true;
          setTimeout(() => { orbEl.__justDragged = false; }, 220);
          openStudyHub();
        }
      }, 480);
    };

    const onMove = (e) => {
      if (!dragging) return;
      const pt = e.touches ? e.touches[0] : e;
      if (Math.abs(pt.clientX - startX) > 7 || Math.abs(pt.clientY - startY) > 7) {
        moved = true;
        clearLp();
      }
      if (!moved) return;
      e.preventDefault();
      const left = Math.max(10, Math.min(window.innerWidth - 62, pt.clientX - 26));
      const bottom = Math.max(12, Math.min(window.innerHeight - 64, window.innerHeight - pt.clientY - 26));
      orbEl.style.left = `${left}px`;
      orbEl.style.right = 'auto';
      orbEl.style.bottom = `${bottom}px`;
    };

    const onUp = () => {
      clearLp();
      if (!dragging) return;
      dragging = false;
      if (moved) {
        const rect = orbEl.getBoundingClientRect();
        const centerX = rect.left + rect.width / 2;
        const bottomPx = window.innerHeight - rect.bottom;
        state.orbAnchor = {
          side: centerX < window.innerWidth / 2 ? 'left' : 'right',
          bottomRatio: Number(Math.max(0.04, Math.min(0.88, bottomPx / (window.innerHeight || 800))).toFixed(3))
        };
        storeSet('orbAnchor', state.orbAnchor);
        applyOrbPosition();
        orbEl.__justDragged = true;
        setTimeout(() => { orbEl.__justDragged = false; }, 140);
      }
    };

    orbEl.addEventListener('touchstart', onDown, { passive: true });
    window.addEventListener('touchmove', onMove, { passive: false });
    window.addEventListener('touchend', onUp);
    orbEl.addEventListener('mousedown', onDown);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  function makeOrbRing() {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'orb-ring');
    svg.setAttribute('viewBox', '0 0 52 52');
    const track = document.createElementNS(SVG_NS, 'circle');
    track.setAttribute('class', 'track');
    track.setAttribute('cx', '26');
    track.setAttribute('cy', '26');
    track.setAttribute('r', '22');
    const bar = document.createElementNS(SVG_NS, 'circle');
    bar.setAttribute('class', 'bar');
    bar.setAttribute('cx', '26');
    bar.setAttribute('cy', '26');
    bar.setAttribute('r', '22');
    svg.appendChild(track);
    svg.appendChild(bar);
    dom.orbBar = bar;
    return svg;
  }

  function applyFontScale() {
    if (dom.dock) dom.dock.style.setProperty('--fs', String(FONT_SCALES[state.fontScaleIdx] || 1));
  }

  function mountUi() {
    if (document.getElementById(ROOT_ID)) return;
    const parent = document.body || document.documentElement;
    if (!parent) return;

    const host = document.createElement('div');
    host.id = ROOT_ID;
    parent.appendChild(host);
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.appendChild(el('style', { text: STYLES }));

    dom.orbDot = el('span', { className: 'orb-dot' });
    dom.orb = el('button', {
      className: 'orb idle',
      title: '句读双语字幕（轻点展开/收起图标栏，按住可拖动）',
      onClick: () => {
        if (dom.orb.__justDragged) return;
        if (!state.enabled) {
          state.enabled = true;
          state.controlsOpen = false;
          renderFullUi();
          if (!state.sentences.length || state.videoId !== getCurrentVideoId()) loadVideoSubtitles();
        } else {
          state.controlsOpen = !state.controlsOpen;
          if (!state.controlsOpen) state.activePopover = null;
          renderOrbState();
          renderPopoversOnly();
          renderControlsOnly();
          requestAnimationFrame(positionDockBelowVideo);
        }
      }
    }, [makeOrbRing(), ICONS.orb(), dom.orbDot]);
    makeOrbDraggable(dom.orb);
    shadow.appendChild(dom.orb);
    applyOrbPosition();

    // Decoupled zones: re-rendering the subtitle never wipes an open settings input or the icon bar
    dom.toast = el('div', { className: 'toast' });
    dom.subZone = el('div');
    dom.wordZone = el('div');
    dom.popZone = el('div');
    dom.ctrlZone = el('div');

    dom.dock = el('div', { className: 'sub-dock', style: { display: 'none' } }, [
      dom.toast,
      dom.popZone,
      dom.subZone,
      dom.wordZone,
      dom.ctrlZone
    ]);
    shadow.appendChild(dom.dock);

    dom.hubZone = el('div');
    shadow.appendChild(dom.hubZone);
    applyFontScale();
  }

  /** Keep the overlay visible when the browser enters element fullscreen */
  function relocateHost() {
    const host = document.getElementById(ROOT_ID);
    if (!host) return;
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    const target = fsEl && fsEl.tagName !== 'VIDEO' ? fsEl : document.body || document.documentElement;
    if (target && host.parentElement !== target) {
      try { target.appendChild(host); } catch {}
    }
    setTimeout(() => { applyOrbPosition(); positionDockBelowVideo(); }, 160);
  }

  /**
   * Look up either a single tapped word ('word') or a drag-selected phrase ('phrase')
   */
  async function lookupSelection(text, sentenceEn, kind = 'word') {
    const cleanText = String(text || '').trim();
    if (!cleanText) return;
    state.wordCard = { word: cleanText, kind, ipa: '', meaning: kind === 'phrase' ? '短语解析中…' : '查词中…', sentenceEn };
    renderWordZoneOnly();
    speakWord(cleanText);

    try {
      if (state.config.apiKey) {
        const sysPrompt =
          kind === 'phrase'
            ? '你是英语精听短语助手。返回严格JSON：{"ipa":"","meaning":"该短语在当前句中的精准中文含义与地道用法（简明扼要，22字以内）"}'
            : '返回严格JSON：{"ipa":"/音标/","meaning":"词性+当前句中文释义"}';
        const raw = await callLlmChat([
          { role: 'system', content: sysPrompt },
          { role: 'user', content: `${kind === 'phrase' ? '短语' : '词'}：${cleanText}\n句：${sentenceEn}` }
        ]);
        const m = raw.match(/\{[\s\S]*\}/);
        const obj = JSON.parse(m ? m[0] : raw);
        state.wordCard = { word: cleanText, kind, ipa: obj.ipa || '', meaning: obj.meaning || '', sentenceEn };
      } else {
        const zh = await translateSingleFree(cleanText);
        state.wordCard = { word: cleanText, kind, ipa: '', meaning: zh || '未查到释义', sentenceEn };
      }
    } catch {
      state.wordCard = { word: cleanText, kind, ipa: '', meaning: '查询失败，请重试', sentenceEn };
    }
    renderWordZoneOnly();
  }

  /**
   * Mouse-like floating drag selection across subtitle words (works on iPad touch & desktop mouse!)
   * Tap 1 word -> lookup word; drag across 2+ words -> highlight range & lookup phrase!
   */
  let dragCleanup = null;
  let lastTouchTs = 0;
  let lastLookupTs = 0;

  function attachPhraseDragSelect(enDiv, wordNodes, sentenceEn) {
    if (!wordNodes.length) return;
    let activeDrag = false;
    let startIdx = -1;
    let endIdx = -1;
    let rects = [];

    const paintRange = (lo, hi) => {
      wordNodes.forEach((item, i) => {
        item.node.classList.toggle('selecting', i >= lo && i <= hi);
      });
    };

    const hitTestWordIdx = (x, y) => {
      let bestIdx = endIdx;
      let bestDist = Infinity;
      for (let i = 0; i < rects.length; i++) {
        const r = rects[i];
        const dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
        const dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
        const dist = dx * dx + dy * dy * 2.2;
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      }
      return bestIdx;
    };

    const beginAt = (idx) => {
      activeDrag = true;
      startIdx = idx;
      endIdx = idx;
      rects = wordNodes.map((w) => w.node.getBoundingClientRect());
      paintRange(idx, idx);
    };

    const moveAt = (x, y, ev) => {
      if (!activeDrag) return;
      const hit = hitTestWordIdx(x, y);
      if (hit !== -1 && hit !== endIdx) {
        endIdx = hit;
        paintRange(Math.min(startIdx, endIdx), Math.max(startIdx, endIdx));
      }
      if (endIdx !== startIdx && ev && ev.cancelable) ev.preventDefault();
    };

    const finishDrag = () => {
      if (!activeDrag) return;
      activeDrag = false;
      lastLookupTs = Date.now();
      const lo = Math.min(startIdx, endIdx);
      const hi = Math.max(startIdx, endIdx);
      if (lo < 0) return;

      if (lo === hi) {
        paintRange(-1, -2);
        lookupSelection(wordNodes[lo].clean, sentenceEn, 'word');
      } else {
        const rawSlice = wordNodes
          .slice(lo, hi + 1)
          .map((w) => w.raw)
          .join(' ')
          .replace(/^[^a-zA-Z0-9']+|[^a-zA-Z0-9']+$/g, '')
          .trim();
        setTimeout(() => paintRange(-1, -2), 360);
        if (rawSlice) lookupSelection(rawSlice, sentenceEn, 'phrase');
      }
    };

    wordNodes.forEach((item, idx) => {
      // Fallback for input methods that only emit `click` (Switch Control, Voice Control, keyboard activation)
      item.node.addEventListener('click', (ev) => {
        if (enDiv.classList.contains('blur')) return; // let the click bubble up to reveal the masked line
        ev.stopPropagation();
        if (Date.now() - lastLookupTs > 700) {
          lastLookupTs = Date.now();
          lookupSelection(item.clean, sentenceEn, 'word');
        }
      });
      item.node.addEventListener('touchstart', (ev) => {
        if (enDiv.classList.contains('blur')) return;
        lastTouchTs = Date.now();
        ev.stopPropagation();
        beginAt(idx);
      }, { passive: true });

      item.node.addEventListener('mousedown', (ev) => {
        if (enDiv.classList.contains('blur') || ev.button !== 0) return;
        // iOS fires synthetic mouse events after every touch: ignore them or each tap would look up twice
        if (Date.now() - lastTouchTs < 800) return;
        ev.preventDefault();
        ev.stopPropagation();
        beginAt(idx);
      });
    });

    enDiv.addEventListener('touchmove', (ev) => {
      if (!activeDrag || !ev.touches[0]) return;
      moveAt(ev.touches[0].clientX, ev.touches[0].clientY, ev);
    }, { passive: false });

    enDiv.addEventListener('touchend', () => { lastTouchTs = Date.now(); finishDrag(); });
    enDiv.addEventListener('touchcancel', () => { activeDrag = false; paintRange(-1, -2); });

    const onMouseMove = (ev) => {
      if (!activeDrag) return;
      moveAt(ev.clientX, ev.clientY, ev);
    };
    const onMouseUp = () => {
      if (activeDrag) finishDrag();
    };
    enDiv.addEventListener('mousemove', onMouseMove);
    // Only one window-level mouseup listener may exist: remove the previous sentence's one on every re-render
    if (dragCleanup) dragCleanup();
    window.addEventListener('mouseup', onMouseUp);
    dragCleanup = () => window.removeEventListener('mouseup', onMouseUp);
  }

  async function openLiaisonCoach() {
    if (state.activePopover === 'coach') {
      state.activePopover = null;
      renderPopoversOnly();
      renderControlsOnly();
      return;
    }
    state.activePopover = 'coach';
    const active = state.sentences[state.activeIndex];
    const finish = () => { renderPopoversOnly(); renderControlsOnly(); };

    if (!active) {
      state.coachText = '请先等待当前句字幕加载完成。';
      return finish();
    }
    if (active.coach) {
      state.coachText = active.coach;
      return finish();
    }
    if (!state.config.apiKey) {
      state.coachText = '提示：连读与弱读解析需要 AI 大模型。点右侧滑块图标，填入 DeepSeek / Gemini / OpenAI 的 API Key 即可使用。';
      return finish();
    }
    state.coachText = '正在拆解本句连读、弱读与句法意群…';
    finish();
    try {
      const raw = await callLlmChat([
        {
          role: 'system',
          content: '你是英语精听语音教练。用简洁三行纯文本拆解本句，严格按此格式：\n1. 连读弱读：（指出哪里连读或吞音导致难听清）\n2. 意群：（按听力呼吸切分结构）\n3. 表达：（解释1-2个地道词组）'
        },
        { role: 'user', content: active.en }
      ]);
      active.coach = raw.trim();
      state.coachText = active.coach;
    } catch (err) {
      state.coachText = `解析失败：${err.message}`;
    }
    renderPopoversOnly();
  }

  function positionDockBelowVideo() {
    if (!dom.dock || !state.enabled) return;
    const v = getVideoElement();
    if (!v) return;
    const r = v.getBoundingClientRect();
    if (!r.width || !r.height) return;

    const vw = v.videoWidth || 16;
    const vh = v.videoHeight || 9;
    const boxRatio = r.width / r.height;
    const vidRatio = vw / vh;

    let actualBottom = r.bottom;
    if (vidRatio > boxRatio + 0.02) {
      const renderedH = r.width / vidRatio;
      actualBottom = r.top + (r.height + renderedH) / 2;
    }

    // When user scrolls the video off-screen in normal page mode, hide the subtitle so it follows the video
    const videoScrolledOut = !state.webFullscreen && (actualBottom < 110 || r.top > window.innerHeight - 60);
    if (videoScrolledOut && !state.controlsOpen) {
      dom.dock.style.visibility = 'hidden';
      dom.dock.style.opacity = '0';
      return;
    }
    dom.dock.style.visibility = 'visible';
    dom.dock.style.opacity = '1';

    const dockH = dom.dock.offsetHeight || 90;
    const spaceBelow = window.innerHeight - actualBottom;

    // Only place below the video when in web-fullscreen (pure black letterbox bar below, no YouTube title to collide with!)
    if (state.webFullscreen && actualBottom > 80 && spaceBelow >= dockH + 14) {
      dom.dock.style.top = `${Math.round(actualBottom + 8)}px`;
      dom.dock.style.bottom = 'auto';
    } else if (!state.webFullscreen && actualBottom > dockH + 40 && actualBottom < window.innerHeight - 20) {
      // Normal YouTube watch page (portrait or theater): anchor cleanly at the bottom edge INSIDE the video frame
      const ctrlH = dom.ctrlZone ? dom.ctrlZone.offsetHeight : 0;
      const topPos = Math.max(60, Math.round(actualBottom - dockH + (state.controlsOpen ? ctrlH + 14 : -6)));
      dom.dock.style.top = `${topPos}px`;
      dom.dock.style.bottom = 'auto';
    } else {
      dom.dock.style.top = 'auto';
      const bottomOffset = state.controlsOpen ? 56 : 24;
      dom.dock.style.bottom = `max(${bottomOffset}px, env(safe-area-inset-bottom, ${bottomOffset}px))`;
    }
  }

  function renderOrbState() {
    if (!dom.orb || !dom.dock) return;
    const hasVid = Boolean(getCurrentVideoId());
    dom.orb.style.display = hasVid ? 'flex' : 'none';
    dom.dock.style.display = hasVid && state.enabled ? 'block' : 'none';

    const dotState = !state.enabled
      ? 'off'
      : state.statusText
        ? 'load'
        : state.liveCcMode
          ? 'live'
          : state.sentences.length
            ? 'ok'
            : 'off';

    dom.orb.className =
      (!state.enabled ? 'orb idle' : state.controlsOpen ? 'orb expanded' : 'orb active') +
      (dotState === 'load' ? ' loading' : '');
    if (dom.orbDot) dom.orbDot.className = `orb-dot ${dotState}`;
    if (!state.enabled) setOrbProgress(0);
  }

  let lastRenderedIdx = -1;

  function renderSubtitlesOnly() {
    if (!dom.subZone) return;
    syncNativeCaptionsAndWebFullscreen();
    renderOrbState();
    clearNode(dom.subZone);

    if (!state.enabled) return;

    if (state.statusText) {
      dom.subZone.appendChild(el('div', { className: 'status-pill loading', text: state.statusText }));
    } else if (state.errorText) {
      dom.subZone.appendChild(el('div', { className: 'status-pill', text: state.errorText }));
    }

    if (state.sentences.length) {
      const active = state.sentences[state.activeIndex];
      if (!active) return;
      const fresh = lastRenderedIdx !== state.activeIndex;
      lastRenderedIdx = state.activeIndex;
      const hideEn = !state.peekRevealed && (state.maskMode === 'hide-en' || state.maskMode === 'hide-all');
      const hideZh = !state.peekRevealed && (state.maskMode === 'hide-zh' || state.maskMode === 'hide-all');

      const enDiv = el('div', {
        className: `en-line${hideEn ? ' blur' : ''}${fresh ? ' fresh' : ''}`,
        onClick: () => { if (hideEn) { state.peekRevealed = true; renderSubtitlesOnly(); } }
      });

      const lowerActive = active.en.toLowerCase();
      const matchedPhrases = state.phrases
        .map((p) => (p.phrase || '').toLowerCase())
        .filter((p) => p && lowerActive.includes(p));

      const wordNodes = [];
      for (const part of active.en.split(/(\s+)/)) {
        if (!part || /^\s+$/.test(part)) enDiv.appendChild(document.createTextNode(part));
        else {
          const clean = part.replace(/^[^a-zA-Z0-9']+|[^a-zA-Z0-9']+$/g, '');
          if (!clean) enDiv.appendChild(document.createTextNode(part));
          else {
            const lowerClean = clean.toLowerCase();
            const isSaved = state.vocab.some((v) => (v.word || '').toLowerCase() === lowerClean);
            const inPhrase = !isSaved && matchedPhrases.some((ph) => ph.split(/\s+/).includes(lowerClean));
            const span = el('span', {
              className: `word${isSaved ? ' saved' : inPhrase ? ' in-phrase' : ''}`,
              text: part
            });
            wordNodes.push({ node: span, clean, raw: part });
            enDiv.appendChild(span);
          }
        }
      }
      if (!hideEn) attachPhraseDragSelect(enDiv, wordNodes, active.en);
      dom.subZone.appendChild(enDiv);

      dom.subZone.appendChild(
        el('div', {
          className: `zh-line${hideZh ? ' blur' : ''}${fresh ? ' fresh' : ''}`,
          text: active.zh || (active.noSpeech ? '' : '…'),
          onClick: () => {
            if (hideZh) {
              state.peekRevealed = true;
              renderSubtitlesOnly();
            } else if (!active.zh || active.zh.includes('重试')) {
              active.zh = '';
              translateSentenceNow(state.activeIndex);
            }
          }
        })
      );
    }

    requestAnimationFrame(positionDockBelowVideo);
  }

  function renderWordZoneOnly() {
    if (!dom.wordZone) return;
    clearNode(dom.wordZone);
    if (!state.enabled || !state.wordCard) return;

    const w = state.wordCard;
    const isPhrase = w.kind === 'phrase';
    const list = isPhrase ? state.phrases : state.vocab;
    const keyField = isPhrase ? 'phrase' : 'word';
    const savedIdx = list.findIndex((x) => (x[keyField] || '').toLowerCase() === w.word.toLowerCase());

    dom.wordZone.appendChild(
      el('div', { className: 'float-card' }, [
        el('div', { className: 'word-head' }, [
          el('div', {}, [
            isPhrase ? el('span', { className: 'tag green', text: '短语' }) : null,
            el('span', { className: 'word-title', text: w.word }),
            w.ipa ? el('span', { className: 'word-ipa', text: w.ipa }) : null,
            el('span', { className: 'word-meaning', text: w.meaning })
          ]),
          el('div', { style: { display: 'flex', gap: '6px', flexShrink: '0', alignItems: 'center' } }, [
            el('button', { className: 'ibtn small', title: '朗读发音', onClick: () => speakWord(w.word) }, [ICONS.speaker(16)]),
            el('button', {
              className: `chip-sm${savedIdx !== -1 ? (isPhrase ? ' green' : ' amber') : ''}`,
              onClick: () => {
                if (savedIdx !== -1) {
                  list.splice(savedIdx, 1);
                  toast(isPhrase ? '已移出短语本' : '已移出生词本');
                } else if (isPhrase) {
                  state.phrases.unshift({ phrase: w.word, meaning: w.meaning, sentenceEn: w.sentenceEn, videoId: state.videoId, addedAt: Date.now() });
                  toast('已加入短语收藏');
                } else {
                  state.vocab.unshift({ word: w.word, ipa: w.ipa, meaning: w.meaning, sentenceEn: w.sentenceEn, videoId: state.videoId, addedAt: Date.now() });
                  toast('已加入生词本');
                }
                storeSet(isPhrase ? 'phrases' : 'vocab', isPhrase ? state.phrases : state.vocab);
                renderWordZoneOnly();
                renderSubtitlesOnly();
                if (state.controlsOpen) renderControlsOnly();
                if (state.hubOpen) renderHubModalOnly();
              }
            }, [ICONS.bookmark(savedIdx !== -1, 14), savedIdx !== -1 ? '已存' : isPhrase ? '存短语' : '存单词']),
            el('button', { className: 'ibtn small', title: '关闭', onClick: () => { state.wordCard = null; renderWordZoneOnly(); } }, [ICONS.close(15)])
          ])
        ])
      ])
    );
    requestAnimationFrame(positionDockBelowVideo);
  }

  function coachRows(text) {
    const wrap = document.createDocumentFragment();
    const lines = String(text || '').split(/\n+/).map((s) => s.trim()).filter(Boolean);
    let parsed = 0;
    for (const line of lines) {
      const m = line.match(/^\d+[.、．)]\s*([^：:]{1,10})[：:]\s*([\s\S]*)$/);
      if (m) {
        parsed++;
        const label = m[1];
        const cls = /连读|弱读|听感/.test(label) ? '' : /意群|句法|结构/.test(label) ? ' amber' : ' green';
        wrap.appendChild(el('div', { className: 'card-row' }, [el('span', { className: `tag${cls}`, text: label }), m[2]]));
      } else {
        wrap.appendChild(el('div', { className: 'card-row', text: line }));
      }
    }
    if (!lines.length) wrap.appendChild(el('div', { text: '' }));
    return wrap;
  }

  function renderHubModalOnly() {
    if (!dom.hubZone) return;
    clearNode(dom.hubZone);
    if (!state.hubOpen) return;

    const standalone = isStandaloneHubUrl();
    const totalCount = state.vocab.length + state.phrases.length + state.starred.length;

    const listWrap = el('div', { className: 'hub-list' });

    const populateList = () => {
      clearNode(listWrap);
      const q = (state.hubQuery || '').trim().toLowerCase();
      const items = [];

      if (state.hubTab === 'all' || state.hubTab === 'words') {
        state.vocab.forEach((v, idx) => items.push({ kind: 'word', data: v, idx }));
      }
      if (state.hubTab === 'all' || state.hubTab === 'phrases') {
        state.phrases.forEach((p, idx) => items.push({ kind: 'phrase', data: p, idx }));
      }
      if (state.hubTab === 'all' || state.hubTab === 'sentences') {
        state.starred.forEach((s, idx) => items.push({ kind: 'sentence', data: s, idx }));
      }

      const filtered = q
        ? items.filter(({ data }) =>
            [data.word, data.phrase, data.en, data.zh, data.meaning, data.sentenceEn]
              .some((f) => f && String(f).toLowerCase().includes(q))
          )
        : items;

      if (!filtered.length) {
        listWrap.appendChild(
          el('div', {
            className: 'hub-empty',
            text: q
              ? '没有找到匹配的收藏内容'
              : '还没有收藏内容。\n看视频时：轻点单词存生词 · 按住字幕向右滑选存短语 · 点书签图标一键存单句台词。'
          })
        );
        return;
      }

      for (const entry of filtered) {
        const { kind, data, idx } = entry;
        const headText = kind === 'word' ? data.word : kind === 'phrase' ? data.phrase : data.en;
        const subText = kind === 'sentence' ? (data.zh || '（暂无译文）') : (data.meaning || '');
        const badgeCls = kind === 'word' ? 'tag' : kind === 'phrase' ? 'tag green' : 'tag amber';
        const badgeTxt = kind === 'word' ? '单词' : kind === 'phrase' ? '短语' : '台词';

        const zhNode = el('div', {
          className: `hub-zh${state.hubFlashcardMask ? ' masked' : ''}`,
          text: subText,
          title: state.hubFlashcardMask ? '轻点翻开查看释义' : '',
          onClick: () => {
            if (zhNode.classList.contains('masked')) zhNode.classList.remove('masked');
            else if (state.hubFlashcardMask) zhNode.classList.add('masked');
          }
        });

        const rightBtns = [
          el('button', { className: 'ibtn small', title: '美音朗读', onClick: () => speakWord(headText) }, [ICONS.speaker(16)])
        ];

        if (kind === 'sentence' && data.videoId) {
          rightBtns.push(
            el('button', {
              className: 'ibtn small',
              title: data.videoId === state.videoId ? '跳回当前视频这一句' : '打开原视频该句位置',
              onClick: () => {
                if (!standalone && data.videoId === state.videoId) {
                  const vid = getVideoElement();
                  if (vid) {
                    closeStudyHub();
                    vid.currentTime = Math.max(0, (data.start || 0) - 0.05);
                    vid.play().catch(() => {});
                    state.activeIndex = findSentenceIndexAtTime(vid.currentTime);
                    renderSubtitlesOnly();
                  }
                } else {
                  window.open(`https://www.youtube.com/watch?v=${data.videoId}&t=${Math.floor(data.start || 0)}s`, '_blank');
                }
              }
            }, [ICONS.play(14)])
          );
        }

        rightBtns.push(
          el('button', {
            className: 'ibtn small',
            title: '删除该条收藏',
            onClick: () => {
              if (kind === 'word') { state.vocab.splice(idx, 1); storeSet('vocab', state.vocab); }
              else if (kind === 'phrase') { state.phrases.splice(idx, 1); storeSet('phrases', state.phrases); }
              else { state.starred.splice(idx, 1); storeSet('starred', state.starred); }
              renderHubModalOnly();
              renderSubtitlesOnly();
              if (state.controlsOpen) renderControlsOnly();
            }
          }, [ICONS.close(14)])
        );

        listWrap.appendChild(
          el('div', { className: `hub-item k-${kind}` }, [
            el('div', { style: { flex: '1', minWidth: '0' } }, [
              el('div', { className: 'hub-en', style: { fontSize: kind === 'sentence' ? '17px' : '21px' } }, [
                el('span', { className: badgeCls, text: badgeTxt }),
                headText,
                data.ipa ? el('span', { className: 'word-ipa', style: { marginLeft: '8px', fontWeight: '400' }, text: data.ipa }) : null
              ]),
              zhNode,
              kind !== 'sentence' && data.sentenceEn
                ? el('div', { className: 'hub-ctx', text: `原句：${data.sentenceEn}` })
                : null
            ]),
            el('div', { style: { display: 'flex', gap: '4px', flexShrink: '0', alignItems: 'center' } }, rightBtns)
          ])
        );
      }
    };

    const tabDefs = [
      ['all', `全部 ${totalCount}`],
      ['words', `单词 ${state.vocab.length}`],
      ['phrases', `短语 ${state.phrases.length}`],
      ['sentences', `台词句 ${state.starred.length}`]
    ];

    const searchInput = el('input', {
      className: 'hub-search',
      placeholder: '搜索单词 / 短语 / 中文…',
      value: state.hubQuery,
      onInput: (ev) => {
        state.hubQuery = ev.target.value;
        populateList();
      }
    });

    const vpnTipChip = el('button', {
      className: 'chip-sm',
      title: '复制免 VPN 复习书签地址（平时不开 VPN 也能在 Safari 直接打开复习仓）',
      text: standalone ? '免 VPN 复习模式' : '复制免 VPN 复习网址',
      onClick: async () => {
        try {
          await navigator.clipboard.writeText('https://cn.bing.com/#cadence');
          toast('已复制 https://cn.bing.com/#cadence（存为书签即可免 VPN 打开）');
        } catch {
          toast('免 VPN 复习网址：https://cn.bing.com/#cadence');
        }
      }
    });

    const maskToggleChip = el('button', {
      className: `chip-sm${state.hubFlashcardMask ? ' amber' : ''}`,
      text: state.hubFlashcardMask ? '盲记自测：开' : '盲记自测',
      onClick: () => {
        state.hubFlashcardMask = !state.hubFlashcardMask;
        renderHubModalOnly();
      }
    });

    const exportChip = el('button', {
      className: 'chip-sm',
      text: '复制备份',
      title: '把全部收藏复制成文本，可粘贴到备忘录备份',
      onClick: async () => {
        const lines = ['# 句读复习仓备份', '', `## 单词 (${state.vocab.length})`];
        state.vocab.forEach((v) => lines.push(`- ${v.word}${v.ipa ? ' ' + v.ipa : ''} — ${v.meaning || ''}`));
        lines.push('', `## 短语 (${state.phrases.length})`);
        state.phrases.forEach((p) => lines.push(`- ${p.phrase} — ${p.meaning || ''}`));
        lines.push('', `## 台词句 (${state.starred.length})`);
        state.starred.forEach((s) => lines.push(`- ${s.en}${s.zh ? ' / ' + s.zh : ''}`));
        try {
          await navigator.clipboard.writeText(lines.join('\n'));
          toast('已复制全部收藏，可粘贴到备忘录备份');
        } catch {
          toast('复制失败，请重试');
        }
      }
    });

    const modal = el('div', { className: 'hub-modal', onClick: (ev) => ev.stopPropagation() }, [
      el('div', { className: 'hub-head' }, [
        el('div', { className: 'hub-brand' }, [ICONS.book(22), '句读复习仓']),
        el('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } }, [
          vpnTipChip,
          exportChip,
          maskToggleChip,
          standalone
            ? null
            : el('button', { className: 'ibtn small', title: '关闭复习仓', onClick: closeStudyHub }, [ICONS.close(17)])
        ])
      ]),
      el('div', { className: 'hub-toolbar' }, [
        el('div', { className: 'hub-tabs' },
          tabDefs.map(([id, label]) =>
            el('button', {
              className: `chip-sm${state.hubTab === id ? ' solid' : ''}`,
              text: label,
              onClick: () => { state.hubTab = id; renderHubModalOnly(); }
            })
          )
        ),
        searchInput
      ]),
      listWrap
    ]);

    populateList();

    // The hub has its own toast: the subtitle dock (and its toast) is hidden whenever subtitles are off or on the bing page
    dom.hubToastEl = el('div', { className: 'toast hub-toast' });

    dom.hubZone.appendChild(
      el('div', {
        className: `hub-backdrop${standalone ? ' standalone' : ''}`,
        onClick: () => { if (!standalone) closeStudyHub(); }
      }, [modal, dom.hubToastEl])
    );
  }

  function renderPopoversOnly() {
    if (!dom.popZone) return;
    clearNode(dom.popZone);
    if (!state.enabled || !state.controlsOpen || !state.activePopover) return;

    if (state.activePopover === 'coach') {
      const box = el('div', { className: 'float-card' }, [
        el('div', { className: 'card-title' }, [ICONS.sparkle(15), '连读 · 弱读 · 句法'])
      ]);
      box.appendChild(coachRows(state.coachText));
      dom.popZone.appendChild(box);
    } else if (state.activePopover === 'settings') {
      const baseIn = el('input', { className: 'inp', value: state.config.apiBase || '', placeholder: 'API Base URL' });
      const modelIn = el('input', { className: 'inp', value: state.config.model || '', placeholder: '模型名' });
      const keyIn = el('input', { className: 'inp', type: 'password', value: state.config.apiKey || '', placeholder: 'API Key（选填）' });

      dom.popZone.appendChild(
        el('div', { className: 'float-card' }, [
          el('div', { className: 'card-title' }, [ICONS.sliders(15), 'AI 精译与解析设置']),
          el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } },
            Object.entries(LLM_PRESETS).map(([k, v]) =>
              el('button', {
                className: 'chip-sm',
                text: k.toUpperCase(),
                onClick: () => { baseIn.value = v.apiBase; modelIn.value = v.model; }
              })
            )
          ),
          baseIn,
          modelIn,
          keyIn,
          el('div', { className: 'hint', text: '不填 Key 时使用免费实时翻译；填入后可用大模型精译、点词语境释义与连读解析。' }),
          el('div', { style: { display: 'flex', gap: '8px', marginTop: '10px' } }, [
            el('button', {
              className: 'chip-sm solid',
              text: '保存',
              onClick: () => {
                state.config = { apiBase: baseIn.value.trim(), model: modelIn.value.trim(), apiKey: keyIn.value.trim() };
                storeSet('config', state.config);
                state.activePopover = null;
                renderPopoversOnly();
                renderControlsOnly();
                toast('设置已保存');
                ensureNearbyTranslated(state.activeIndex);
              }
            }),
            el('button', { className: 'chip-sm', text: '取消', onClick: () => { state.activePopover = null; renderPopoversOnly(); renderControlsOnly(); } })
          ])
        ])
      );
    }

    requestAnimationFrame(positionDockBelowVideo);
  }

  function renderControlsOnly() {
    if (!dom.ctrlZone) return;
    clearNode(dom.ctrlZone);
    if (!state.enabled || !state.controlsOpen) return;

    const v = getVideoElement();
    const isPaused = v ? v.paused : true;

    const active = state.sentences[state.activeIndex];
    const starKey = active ? `${state.videoId}::${active.index}` : '';
    const isStarred = Boolean(starKey && state.starred.some((x) => x.key === starKey));

    const grp = (...btns) => el('div', { className: 'grp' }, btns);

    dom.ctrlZone.appendChild(
      el('div', { className: 'icon-dock' }, [
        // Transport
        grp(
          el('button', { className: 'ibtn', title: '上一句', onClick: () => jumpToSentence(state.activeIndex - 1, true) }, [ICONS.prev()]),
          el('button', { className: 'ibtn', title: '重听本句', onClick: () => jumpToSentence(state.activeIndex, true) }, [ICONS.replay()]),
          el('button', {
            className: 'ibtn primary',
            title: '播放 / 暂停',
            onClick: () => {
              const vid = getVideoElement();
              if (!vid) return;
              if (vid.paused) vid.play().catch(() => {});
              else vid.pause();
              setTimeout(renderControlsOnly, 60);
            }
          }, [isPaused ? ICONS.play() : ICONS.pause()]),
          el('button', { className: 'ibtn', title: '下一句', onClick: () => jumpToSentence(state.activeIndex + 1, true) }, [ICONS.next()])
        ),
        // Drill
        grp(
          el('button', {
            className: `ibtn${state.isLooping ? ' on' : ''}`,
            title: '单句无限循环',
            onClick: () => {
              state.isLooping = !state.isLooping;
              toast(state.isLooping ? '单句循环：开' : '单句循环：关');
              renderControlsOnly();
            }
          }, [ICONS.loop()]),
          el('button', {
            className: `ibtn${state.autoPause ? ' on' : ''}`,
            title: '句尾自动暂停',
            onClick: () => {
              state.autoPause = !state.autoPause;
              autoPausedIdx = -1;
              toast(state.autoPause ? '句尾自动暂停：开' : '句尾自动暂停：关');
              renderControlsOnly();
            }
          }, [ICONS.stopEnd()]),
          el('button', {
            className: 'ibtn speed',
            title: '切换语速',
            text: `${SPEEDS[state.speedIdx]}x`,
            onClick: () => {
              state.speedIdx = (state.speedIdx + 1) % SPEEDS.length;
              const vid = getVideoElement();
              if (vid) vid.playbackRate = SPEEDS[state.speedIdx];
              toast(`语速 ${SPEEDS[state.speedIdx]}x`);
              renderControlsOnly();
            }
          }),
          el('button', {
            className: `ibtn${state.maskMode !== 'none' ? ' on' : ''}`,
            title: '盲听遮罩（双语 / 遮中 / 遮英 / 全盲）',
            onClick: () => {
              state.maskMode = MASK_ORDER[(MASK_ORDER.indexOf(state.maskMode) + 1) % MASK_ORDER.length];
              state.peekRevealed = false;
              toast(MASK_TOAST[state.maskMode]);
              renderSubtitlesOnly();
              renderControlsOnly();
            }
          }, [
            state.maskMode === 'hide-all' ? ICONS.eyeOff() : ICONS.eye(),
            el('span', { className: 'ibtn-badge', text: MASK_BADGE[state.maskMode] })
          ])
        ),
        // Study tools
        grp(
          el('button', {
            className: `ibtn${state.activePopover === 'coach' ? ' on' : ''}`,
            title: 'AI 连读与语法解析',
            onClick: openLiaisonCoach
          }, [ICONS.sparkle()]),
          el('button', {
            className: `ibtn${isStarred ? ' amber' : ''}`,
            title: '一键收藏当前单句台词',
            onClick: () => {
              if (!active) return;
              const idx = state.starred.findIndex((x) => x.key === starKey);
              if (idx !== -1) {
                state.starred.splice(idx, 1);
                toast('已取消收藏本句');
              } else {
                state.starred.unshift({ key: starKey, videoId: state.videoId, start: active.start, en: active.en, zh: active.zh, addedAt: Date.now() });
                toast('已收藏本句台词');
              }
              storeSet('starred', state.starred);
              renderControlsOnly();
              if (state.hubOpen) renderHubModalOnly();
            }
          }, [ICONS.bookmark(isStarred)]),
          el('button', {
            className: `ibtn${state.hubOpen ? ' on' : ''}`,
            title: '打开句读复习仓（也可长按悬浮圆球 0.5 秒直接打开）',
            onClick: () => {
              if (state.hubOpen) closeStudyHub();
              else openStudyHub();
            }
          }, [
            ICONS.book(),
            state.vocab.length + state.phrases.length + state.starred.length > 0
              ? el('span', { className: 'ibtn-badge', text: String(state.vocab.length + state.phrases.length + state.starred.length) })
              : null
          ])
        ),
        // View & system
        grp(
          el('button', {
            className: 'ibtn',
            title: '字幕大小',
            onClick: () => {
              state.fontScaleIdx = (state.fontScaleIdx + 1) % FONT_SCALES.length;
              storeSet('fontScaleIdx', state.fontScaleIdx);
              applyFontScale();
              toast(`字幕大小：${['小', '中', '大', '特大'][state.fontScaleIdx]}`);
              renderControlsOnly();
              requestAnimationFrame(positionDockBelowVideo);
            }
          }, [ICONS.type(), el('span', { className: 'ibtn-badge', text: FONT_LABELS[state.fontScaleIdx] })]),
          el('button', {
            className: `ibtn${state.webFullscreen ? ' on' : ''}`,
            title: state.webFullscreen ? '退出网页全屏' : '网页全屏',
            onClick: () => {
              state.webFullscreen = !state.webFullscreen;
              toast(state.webFullscreen ? '网页全屏' : '已退出网页全屏');
              syncNativeCaptionsAndWebFullscreen();
              renderControlsOnly();
              requestAnimationFrame(positionDockBelowVideo);
            }
          }, [state.webFullscreen ? ICONS.shrink() : ICONS.expand()]),
          el('button', {
            className: `ibtn${state.activePopover === 'settings' ? ' on' : ''}`,
            title: 'AI 翻译设置',
            onClick: () => {
              state.activePopover = state.activePopover === 'settings' ? null : 'settings';
              renderPopoversOnly();
              renderControlsOnly();
            }
          }, [ICONS.sliders()]),
          el('button', {
            className: 'ibtn',
            title: '关闭双语字幕',
            onClick: () => {
              state.enabled = false;
              state.controlsOpen = false;
              state.activePopover = null;
              state.webFullscreen = false;
              renderFullUi();
            }
          }, [ICONS.close()])
        )
      ])
    );

    requestAnimationFrame(positionDockBelowVideo);
  }

  function renderFullUi() {
    renderOrbState();
    renderSubtitlesOnly();
    renderWordZoneOnly();
    renderPopoversOnly();
    renderControlsOnly();
    renderHubModalOnly();
  }

  /* =========================================================================
   * 7. Subtitle Loading & Route Watcher
   * ========================================================================= */

  async function loadVideoSubtitles() {
    const vid = getCurrentVideoId();
    if (!vid) return;

    state.videoId = vid;
    state.liveCcMode = false;
    lastLiveCcText = '';
    state.sentences = [];
    state.activeIndex = 0;
    state.errorText = '';
    state.statusText = '正在提取双语字幕…';
    renderSubtitlesOnly();

    try {
      const extracted = await extractSubtitlesAllEngines(vid);
      if (!extracted || !extracted.cues.length) {
        state.liveCcMode = true;
        const ccBtn = document.querySelector('.ytp-subtitles-button');
        if (ccBtn && ccBtn.getAttribute('aria-pressed') !== 'true') ccBtn.click();
        state.statusText = '';
        await pollLiveCcFallback();
        if (!state.sentences.length) state.statusText = '实时字幕同步中，播放说话即显示中英双语…';
        renderSubtitlesOnly();
        return;
      }
      state.sentences = mergeCuesIntoSentences(extracted.cues, extracted.zhCues);
      const v = getVideoElement();
      state.activeIndex = v ? findSentenceIndexAtTime(v.currentTime) : 0;
      state.statusText = '';
      renderSubtitlesOnly();
      if (state.controlsOpen) renderControlsOnly();
      ensureNearbyTranslated(state.activeIndex);
    } catch {
      state.liveCcMode = true;
      state.statusText = '';
      state.errorText = '';
      await pollLiveCcFallback();
      renderSubtitlesOnly();
    }
  }

  let lastHref = location.href;
  function checkRoute() {
    if (!document.getElementById(ROOT_ID)) {
      mountUi();
      renderFullUi();
    }
    if (location.href !== lastHref) {
      lastHref = location.href;
      const newVid = getCurrentVideoId();
      if (newVid !== state.videoId) {
        state.sentences = [];
        state.activeIndex = 0;
        state.errorText = '';
        state.statusText = '';
        state.wordCard = null;
        state.activePopover = null;
        autoPausedIdx = -1;
        lastRenderedIdx = -1;
        if (state.enabled && newVid) loadVideoSubtitles();
      }
      renderFullUi();
    } else if (dom.orb) {
      const hasVid = Boolean(getCurrentVideoId());
      dom.orb.style.display = hasVid ? 'flex' : 'none';
    }
  }

  function bootStandaloneHubIfMatched() {
    if (!isStandaloneHubUrl()) return;
    document.title = '句读复习仓 · 免 VPN 词句本';
    mountUi();
    if (dom.orb) dom.orb.style.display = 'none';
    state.hubOpen = true;
    // Wait briefly for the shared userscript memory so the page doesn't flash an empty vault first
    Promise.race([syncCrossSiteVault(), new Promise((r) => setTimeout(r, 700))]).then(() => renderHubModalOnly());
  }

  function boot() {
    if (IS_BING_HOST) {
      bootStandaloneHubIfMatched();
      window.addEventListener('hashchange', bootStandaloneHubIfMatched);
      return;
    }

    mountUi();
    syncCrossSiteVault();
    renderFullUi();
    startSyncLoop();
    window.addEventListener('yt-navigate-finish', checkRoute);
    window.addEventListener('popstate', checkRoute);
    window.addEventListener('resize', () => { applyOrbPosition(); positionDockBelowVideo(); });
    window.addEventListener('orientationchange', () => setTimeout(() => { applyOrbPosition(); positionDockBelowVideo(); }, 220));
    window.addEventListener('scroll', positionDockBelowVideo, { passive: true });
    document.addEventListener('fullscreenchange', relocateHost);
    document.addEventListener('webkitfullscreenchange', relocateHost);
    window.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && state.hubOpen) closeStudyHub();
    });
    setInterval(() => {
      checkRoute();
      pollLiveCcFallback();
      if (state.enabled) positionDockBelowVideo();
    }, 350);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
