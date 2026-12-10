// Read-aloud helper built on the browser's Web Speech API.
// Tuned for iOS Safari & Home Screen PWAs:
// - Sets navigator.audioSession.type = 'playback' so sound plays even with the Silent switch on.
// - Avoids calling speechSynthesis.cancel() right before speak() when idle (an iOS WebKit bug
//   that silently drops the new utterance).
// - Queues sentence chunks synchronously inside the user tap gesture and keeps strong references
//   so WebKit never garbage-collects an utterance mid-speech.
// - Uses system default en-US voice (explicitly assigning utter.voice can fail silently on iOS PWAs).

import { settings } from './store.js';
import { cleanMathForSpeech } from './render.js';

let activeToken = 0;
let activeId = null;
let activeUtterances = [];
let pendingTimer = null;
const listeners = new Set();

export const isSpeechSupported = () => (
  typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined'
);

export const getSpeechRate = () => Number(settings.get('speechRate', 1.0)) || 1.0;

export function onSpeechChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notify() {
  for (const fn of listeners) fn(activeId);
}

export function getSpeakingId() {
  return activeId;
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

export function stopSpeaking() {
  activeToken += 1;
  activeId = null;
  activeUtterances = [];
  if (pendingTimer) {
    clearTimeout(pendingTimer);
    pendingTimer = null;
  }
  if (isSpeechSupported()) {
    try {
      const synth = window.speechSynthesis;
      if (synth.speaking || synth.pending) synth.cancel();
    } catch {
      // Ignore browser quirks when nothing is queued.
    }
  }
  notify();
}

function splitSentences(text) {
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

export function speakText(id, text, { onError } = {}) {
  if (!isSpeechSupported()) {
    onError?.('Read aloud is not supported in this browser.');
    return false;
  }
  const chunks = splitSentences(text);
  if (!chunks.length) return false;

  // Tapping the same speaker button while active stops playback.
  if (activeId === id) {
    stopSpeaking();
    return false;
  }

  const synth = window.speechSynthesis;
  const wasBusy = Boolean(synth.speaking || synth.pending);

  // Stop any prior speech without calling cancel() if already idle (iOS Safari quirk).
  activeToken += 1;
  if (pendingTimer) {
    clearTimeout(pendingTimer);
    pendingTimer = null;
  }
  activeUtterances = [];
  if (wasBusy) {
    try { synth.cancel(); } catch { /* ignore */ }
  }

  const token = activeToken;
  activeId = id;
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
        activeUtterances = [];
        notify();
        onError?.('Could not start voice.');
      }
    }
  };

  // When already idle, queue synchronously inside the user's tap gesture (required by iOS).
  // Only defer slightly if we just had to cancel an in-flight utterance.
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
