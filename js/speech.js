// Read-aloud helper built on the browser's Web Speech API.
// Splits longer explanations into sentence chunks so iOS Safari and desktop Chrome
// never silently stall mid-paragraph.

import { settings } from './store.js';

let activeToken = 0;
let activeId = null;
let listeners = new Set();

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

export function stopSpeaking() {
  activeToken += 1;
  activeId = null;
  if (isSpeechSupported()) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore browser quirks when nothing is queued.
    }
  }
  notify();
}

function pickVoice() {
  if (!isSpeechSupported()) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  const english = voices.filter((v) => /^en\b/i.test(v.lang));
  return (
    english.find((v) => /Samantha|Alex|Daniel|Karen|Serena|Natural|Enhanced|Google US English/i.test(v.name)) ||
    english.find((v) => v.localService) ||
    english[0] ||
    null
  );
}

function splitSentences(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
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

export function speakText(id, text) {
  if (!isSpeechSupported()) return false;
  const chunks = splitSentences(text);
  if (!chunks.length) return false;

  // Tapping the same speaker button while active stops playback.
  if (activeId === id) {
    stopSpeaking();
    return false;
  }

  stopSpeaking();
  const token = activeToken;
  activeId = id;
  notify();

  const voice = pickVoice();
  const rate = Math.max(0.75, Math.min(1.5, getSpeechRate()));

  const speakNext = (index) => {
    if (token !== activeToken) return;
    if (index >= chunks.length) {
      activeId = null;
      notify();
      return;
    }
    const utter = new SpeechSynthesisUtterance(chunks[index]);
    utter.rate = rate;
    utter.lang = 'en-US';
    if (voice) utter.voice = voice;
    utter.onend = () => speakNext(index + 1);
    utter.onerror = () => {
      if (token === activeToken) {
        activeId = null;
        notify();
      }
    };
    try {
      window.speechSynthesis.speak(utter);
    } catch {
      if (token === activeToken) {
        activeId = null;
        notify();
      }
    }
  };

  speakNext(0);
  return true;
}
