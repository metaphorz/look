// Read-aloud engine for Look.
// Primary: Natural Google Gemini 3.8 TTS voices via OpenRouter (/api/v1/audio/speech),
// using the user's existing OpenRouter key with fast first-chunk playback, background
// prefetching for longer deep dives, in-memory blob caching, and iOS Safari audio unlock.
// Fallback: Browser Web Speech API (used when Device Voice is chosen, offline, no API key,
// or if OpenRouter TTS returns an error).

import { settings } from './store.js';
import { cleanMathForSpeech } from './render.js';

const TTS_ENDPOINT = 'https://openrouter.ai/api/v1/audio/speech';
const TTS_INSTRUCTIONS = 'Speak warmly, naturally, and clearly at a relaxed conversational pace, like an engaging museum guide.';

// Valid 48-byte 24kHz 16-bit mono silent WAV used to bless the shared <audio> element
// synchronously inside a user tap gesture so iOS Safari allows async audio playback.
const SILENT_WAV = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBAAAAABAAEAwF0AAIC7AAACABAAZGF0YQQAAAAAAAAA';

export const VOICE_MODELS = [
  ['google/gemini-3.8-flash-lite-tts', 'Google Gemini 3.8 Flash Lite (recommended — natural & fast)'],
  ['google/gemini-3.8-flash-tts', 'Google Gemini 3.8 Flash (most expressive)'],
  ['browser', 'Device Voice (free, offline, basic)'],
];

export const DEFAULT_VOICE_MODEL = VOICE_MODELS[0][0];

export const GEMINI_VOICES = [
  ['Aoede', 'Aoede — Breezy & natural'],
  ['Charon', 'Charon — Informative & calm'],
  ['Zephyr', 'Zephyr — Bright & warm'],
  ['Puck', 'Puck — Upbeat & lively'],
  ['Kore', 'Kore — Clear & firm'],
  ['Sulafat', 'Sulafat — Warm & reflective'],
  ['Fenrir', 'Fenrir — Rich & expressive'],
  ['Leda', 'Leda — Gentle & clear'],
  ['Orus', 'Orus — Steady & composed'],
  ['Enceladus', 'Enceladus — Breathy & mellow'],
];

export const DEFAULT_GEMINI_VOICE = GEMINI_VOICES[0][0];

const MAX_CACHE_ENTRIES = 24;
const audioCache = new Map(); // cacheKey -> objectUrl

let activeToken = 0;
let activeId = null;
let activeState = 'idle'; // 'idle' | 'loading' | 'playing'
let activeAbort = null;
let activeUtterances = [];
let pendingTimer = null;
let audioPlayer = null;
let audioUnlocked = false;
const listeners = new Set();

const hasWebSpeech = () => (
  typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined'
);

const hasHtmlAudio = () => typeof window !== 'undefined' && typeof Audio !== 'undefined';

export const isSpeechSupported = () => hasHtmlAudio() || hasWebSpeech();

export const getVoiceModel = () => {
  const saved = settings.get('voiceModel', DEFAULT_VOICE_MODEL);
  return VOICE_MODELS.some(([id]) => id === saved) ? saved : DEFAULT_VOICE_MODEL;
};

export const getGeminiVoice = () => {
  const saved = settings.get('geminiVoice', DEFAULT_GEMINI_VOICE);
  return GEMINI_VOICES.some(([id]) => id === saved) ? saved : DEFAULT_GEMINI_VOICE;
};

export const getSpeechRate = () => Number(settings.get('speechRate', 1.0)) || 1.0;

function getOpenRouterKey() {
  return (settings.get('apiKey', '') || '').trim();
}

export function onSpeechChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notify() {
  for (const fn of listeners) fn(activeId, activeState);
}

export function getSpeakingId() {
  return activeId;
}

export function getSpeechState() {
  return activeState;
}

function ensurePlaybackAudioSession() {
  try {
    if ('audioSession' in navigator) {
      navigator.audioSession.type = 'playback';
    }
  } catch {
    // Ignore on browsers without AudioSession API.
  }
}

function getAudioPlayer() {
  if (!audioPlayer && hasHtmlAudio()) {
    audioPlayer = new Audio();
    audioPlayer.playsInline = true;
    audioPlayer.preload = 'auto';
  }
  return audioPlayer;
}

function applyPlaybackRate(player, rate) {
  if (!player) return;
  const clamped = Math.max(0.75, Math.min(1.5, rate));
  player.playbackRate = clamped;
  player.defaultPlaybackRate = clamped;
  if ('preservesPitch' in player) player.preservesPitch = true;
  if ('webkitPreservesPitch' in player) player.webkitPreservesPitch = true;
}

export function setLiveSpeechRate(rate) {
  if (audioPlayer && activeState === 'playing') {
    applyPlaybackRate(audioPlayer, rate);
  }
}

// Call synchronously inside a user tap handler so iOS Safari blesses the shared
// <audio> element for playback after an async OpenRouter fetch.
export function primeAudio() {
  ensurePlaybackAudioSession();
  const player = getAudioPlayer();
  if (!player || audioUnlocked) return;
  try {
    player.muted = true;
    player.src = SILENT_WAV;
    const p = player.play();
    if (p && typeof p.then === 'function') {
      p.then(() => {
        if (player.src === SILENT_WAV) {
          player.pause();
          player.currentTime = 0;
        }
        player.muted = false;
        audioUnlocked = true;
      }).catch(() => {
        player.muted = false;
      });
    } else {
      player.muted = false;
      audioUnlocked = true;
    }
  } catch {
    player.muted = false;
  }
}

function clearAudioHandlers(player) {
  if (!player) return;
  player.onended = null;
  player.onerror = null;
}

function stopAudioPlayer() {
  if (!audioPlayer) return;
  clearAudioHandlers(audioPlayer);
  try {
    audioPlayer.pause();
    audioPlayer.currentTime = 0;
  } catch {
    // Ignore when no media is loaded.
  }
}

function stopWebSpeech() {
  activeUtterances = [];
  if (pendingTimer) {
    clearTimeout(pendingTimer);
    pendingTimer = null;
  }
  if (hasWebSpeech()) {
    try {
      const synth = window.speechSynthesis;
      if (synth.speaking || synth.pending) synth.cancel();
    } catch {
      // Ignore browser quirks when nothing is queued.
    }
  }
}

export function stopSpeaking() {
  activeToken += 1;
  activeId = null;
  activeState = 'idle';
  if (activeAbort) {
    activeAbort.abort();
    activeAbort = null;
  }
  stopAudioPlayer();
  stopWebSpeech();
  notify();
}

// Split into natural sentence chunks for Web Speech API.
function splitBrowserChunks(text) {
  const clean = cleanMathForSpeech(text);
  if (!clean) return [];
  const parts = clean.split(/(?<=[.!?])\s+/);
  const chunks = [];
  let buf = '';
  for (const part of parts) {
    if ((buf + ' ' + part).trim().length > 220 && buf) {
      chunks.push(buf.trim());
      buf = part;
    } else {
      buf = buf ? `${buf} ${part}` : part;
    }
  }
  if (buf.trim()) chunks.push(buf.trim());
  return chunks;
}

// Split into latency-optimized chunks for Gemini TTS:
// - Short texts (<= 260 chars, e.g. Glance / Test Voice) stay 1 single call.
// - Longer Deep Dives keep the opening chunk ~90-220 chars (heading + first full sentence,
//   so audio starts quickly AND plays long enough for chunk 2 to finish prefetching seamlessly),
//   followed by ~420-char continuation chunks.
function splitTtsChunks(text) {
  const clean = cleanMathForSpeech(text);
  if (!clean) return [];
  if (clean.length <= 260) return [clean];

  const sentences = clean.split(/(?<=[.!?])\s+/).filter(Boolean);
  if (sentences.length <= 1) return [clean];

  const chunks = [];
  let buf = '';
  for (const s of sentences) {
    const limit = chunks.length === 0 ? 220 : 420;
    const readyToSplit = chunks.length > 0 || buf.length >= 90;
    if (buf && readyToSplit && (buf.length + 1 + s.length) > limit) {
      chunks.push(buf.trim());
      buf = s;
    } else {
      buf = buf ? `${buf} ${s}` : s;
    }
  }
  if (buf.trim()) chunks.push(buf.trim());
  return chunks;
}

function getCachedUrl(cacheKey) {
  const hit = audioCache.get(cacheKey);
  if (!hit) return null;
  // Refresh LRU order
  audioCache.delete(cacheKey);
  audioCache.set(cacheKey, hit);
  return hit;
}

function setCachedUrl(cacheKey, url) {
  if (audioCache.has(cacheKey)) {
    audioCache.delete(cacheKey);
  }
  audioCache.set(cacheKey, url);
  while (audioCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = audioCache.keys().next().value;
    const oldestUrl = audioCache.get(oldestKey);
    audioCache.delete(oldestKey);
    if (oldestUrl && oldestUrl !== audioPlayer?.src) {
      try { URL.revokeObjectURL(oldestUrl); } catch { /* ignore */ }
    }
  }
}

async function fetchGeminiChunkUrl({ model, voice, text, key, signal }) {
  const cacheKey = `${model}|${voice}|${text}`;
  const cached = getCachedUrl(cacheKey);
  if (cached) return cached;

  const res = await fetch(TTS_ENDPOINT, {
    method: 'POST',
    signal,
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      'X-Title': 'Look - Reality Lenses',
      'HTTP-Referer': window.location.origin || 'https://localhost',
    },
    body: JSON.stringify({
      model,
      input: text,
      voice,
      response_format: 'wav',
      instructions: TTS_INSTRUCTIONS,
    }),
  });

  if (!res.ok) {
    let message = `Voice service error (${res.status})`;
    try {
      const body = await res.json();
      if (res.status === 401) message = 'OpenRouter key rejected for voice.';
      else if (res.status === 402) message = 'OpenRouter account out of credit for voice.';
      else if (res.status === 429) message = 'OpenRouter voice rate-limited right now.';
      else if (body?.error?.message) message = body.error.message;
    } catch {
      // Non-JSON error body
    }
    throw new Error(message);
  }

  const blob = await res.blob();
  if (!blob.size) throw new Error('Received empty audio response.');
  const url = URL.createObjectURL(blob);
  setCachedUrl(cacheKey, url);
  return url;
}

function playUrlOnPlayer(url, token) {
  return new Promise((resolve, reject) => {
    if (token !== activeToken) {
      resolve(false);
      return;
    }
    const player = getAudioPlayer();
    if (!player) {
      reject(new Error('Audio playback is not available in this browser.'));
      return;
    }

    ensurePlaybackAudioSession();
    clearAudioHandlers(player);
    player.muted = false;
    player.volume = 1.0;
    player.src = url;
    applyPlaybackRate(player, getSpeechRate());

    player.onended = () => {
      clearAudioHandlers(player);
      resolve(true);
    };
    player.onerror = () => {
      clearAudioHandlers(player);
      reject(new Error('Could not decode or play audio.'));
    };

    const p = player.play();
    if (p && typeof p.then === 'function') {
      p.then(() => {
        audioUnlocked = true;
      }).catch((err) => {
        clearAudioHandlers(player);
        reject(err);
      });
    }
  });
}

function speakWithBrowser({ id, text, token, onError }) {
  if (!hasWebSpeech()) {
    if (token === activeToken) {
      activeId = null;
      activeState = 'idle';
      notify();
    }
    onError?.('Read aloud is not supported in this browser.');
    return false;
  }

  const chunks = splitBrowserChunks(text);
  if (!chunks.length) {
    if (token === activeToken) {
      activeId = null;
      activeState = 'idle';
      notify();
    }
    return false;
  }

  const synth = window.speechSynthesis;
  const wasBusy = Boolean(synth.speaking || synth.pending);
  if (wasBusy) {
    try { synth.cancel(); } catch { /* ignore */ }
  }

  activeId = id;
  activeState = 'playing';
  notify();

  ensurePlaybackAudioSession();
  const rate = Math.max(0.75, Math.min(1.5, getSpeechRate()));

  const enqueueAll = () => {
    if (token !== activeToken) return;
    try {
      if (synth.paused) synth.resume();
    } catch { /* ignore */ }

    const utterances = chunks.map((chunk, idx) => {
      const utter = new SpeechSynthesisUtterance(chunk);
      utter.lang = 'en-US';
      utter.rate = rate;
      utter.volume = 1.0;

      if (idx === chunks.length - 1) {
        utter.onend = () => {
          if (token === activeToken) {
            activeId = null;
            activeState = 'idle';
            activeUtterances = [];
            notify();
          }
        };
      }
      utter.onerror = (ev) => {
        if (token !== activeToken) return;
        const code = ev?.error || '';
        if (code === 'canceled' || code === 'interrupted') return;
        activeId = null;
        activeState = 'idle';
        activeUtterances = [];
        notify();
        onError?.(code ? `Voice error (${code}). Check volume or try again.` : 'Could not start voice.');
      };
      return utter;
    });

    activeUtterances = utterances;
    try {
      for (const u of utterances) synth.speak(u);
    } catch {
      if (token === activeToken) {
        activeId = null;
        activeState = 'idle';
        activeUtterances = [];
        notify();
        onError?.('Could not start voice.');
      }
    }
  };

  if (wasBusy) {
    pendingTimer = setTimeout(() => {
      pendingTimer = null;
      enqueueAll();
    }, 60);
  } else {
    enqueueAll();
  }
  return true;
}

async function speakWithGemini({ id, text, model, voice, key, token, controller, onError }) {
  const chunks = splitTtsChunks(text);
  if (!chunks.length) {
    if (token === activeToken) {
      activeId = null;
      activeState = 'idle';
      notify();
    }
    return;
  }

  const pendingPromises = new Map();
  const getChunkPromise = (idx) => {
    if (!pendingPromises.has(idx)) {
      pendingPromises.set(
        idx,
        fetchGeminiChunkUrl({ model, voice, text: chunks[idx], key, signal: controller.signal }),
      );
    }
    return pendingPromises.get(idx);
  };

  try {
    for (let i = 0; i < chunks.length; i += 1) {
      if (token !== activeToken) return;

      const cacheKey = `${model}|${voice}|${chunks[i]}`;
      if (!audioCache.has(cacheKey) && activeState !== 'loading') {
        activeState = 'loading';
        notify();
      }

      const url = await getChunkPromise(i);
      if (token !== activeToken) return;

      // Prefetch the next chunk in parallel while this chunk plays.
      if (i + 1 < chunks.length) {
        getChunkPromise(i + 1).catch(() => {});
      }

      activeState = 'playing';
      notify();

      await playUrlOnPlayer(url, token);
    }

    if (token === activeToken) {
      activeId = null;
      activeState = 'idle';
      activeAbort = null;
      notify();
    }
  } catch (err) {
    if (token !== activeToken || err?.name === 'AbortError') return;

    // Fall back cleanly to device voice if Gemini TTS fails or iOS blocks autoplay.
    if (hasWebSpeech()) {
      const msg = err?.name === 'NotAllowedError'
        ? 'Tap speaker once more to enable Gemini voice; using device voice for now.'
        : `${err?.message || 'Gemini voice unavailable.'} Using device voice.`;
      onError?.(msg);
      speakWithBrowser({ id, text, token, onError: () => {} });
    } else {
      activeId = null;
      activeState = 'idle';
      activeAbort = null;
      notify();
      onError?.(err?.message || 'Could not play voice.');
    }
  }
}

export function speakText(id, text, { onError } = {}) {
  if (!isSpeechSupported()) {
    onError?.('Read aloud is not supported in this browser.');
    return false;
  }
  const clean = cleanMathForSpeech(text);
  if (!clean) return false;

  // Tapping the same speaker button while loading or playing stops playback.
  if (activeId === id) {
    stopSpeaking();
    return false;
  }

  // Interrupt any previous speech cleanly.
  activeToken += 1;
  if (activeAbort) {
    activeAbort.abort();
    activeAbort = null;
  }
  stopAudioPlayer();
  stopWebSpeech();

  const token = activeToken;
  const model = getVoiceModel();
  const key = getOpenRouterKey();
  const useGemini = model !== 'browser' && hasHtmlAudio() && Boolean(key) && navigator.onLine;

  if (!useGemini) {
    return speakWithBrowser({ id, text, token, onError });
  }

  const voice = getGeminiVoice();
  const chunks = splitTtsChunks(text);
  const firstCached = chunks.length > 0 && audioCache.has(`${model}|${voice}|${chunks[0]}`);

  // Unlock the shared <audio> element synchronously inside the tap gesture when not cached yet.
  if (!firstCached) {
    primeAudio();
  } else {
    ensurePlaybackAudioSession();
  }

  const controller = new AbortController();
  activeAbort = controller;
  activeId = id;
  activeState = firstCached ? 'playing' : 'loading';
  notify();

  speakWithGemini({ id, text, model, voice, key, token, controller, onError });
  return true;
}
