// Main application controller for Look — Reality Lenses.
// Plain ES modules, zero build step, mobile-first PWA.

// Bump BUILD (and VERSION in sw.js) on every published update.
const BUILD = '2026-12-11a';

import { LENS_SETS, DEFAULT_LENS_SET_ID, isActiveLensSet, getLensSet, getLens } from './lenses.js';
import {
  settings,
  listJournal,
  saveJournalEntry,
  deleteJournalEntry,
  clearJournal,
} from './store.js';
import {
  GLANCE_MODELS,
  DIVE_MODELS,
  getApiKey,
  getGlanceModel,
  getDiveModel,
  testKey,
  streamGlance,
  streamDeepDive,
  streamDiagram,
  streamFollowUp,
  streamDemoGlance,
  streamDemoDeepDive,
  streamDemoDiagram,
  streamDemoFollowUp,
} from './ai.js';
import {
  renderRichProse,
  appendInlineMath,
  buildSafeSvg,
} from './render.js';
import {
  MAX_ZOOM,
  startCamera,
  stopCamera,
  applyZoom,
  captureVideoFrame,
  loadImageFile,
  resizeDataUrl,
  makeDemoScene,
} from './camera.js';
import {
  VOICE_MODELS,
  GEMINI_VOICES,
  isSpeechSupported,
  getVoiceModel,
  getGeminiVoice,
  getSpeechRate,
  setLiveSpeechRate,
  primeAudio,
  onSpeechChange,
  getSpeakingId,
  getSpeechState,
  speakText,
  stopSpeaking,
} from './speech.js';

// =========================================================================
// STATE
// =========================================================================
function getInitialLensSetId() {
  const saved = settings.get('lensSetId', DEFAULT_LENS_SET_ID);
  return isActiveLensSet(saved) ? saved : DEFAULT_LENS_SET_ID;
}

const state = {
  tab: 'lens',
  lensSetId: getInitialLensSetId(),
  facingMode: 'environment',
  stream: null,
  track: null,
  hwZoom: null,
  zoom: 1,
  digitalZoom: 1,
  cameraReady: false,
  mode: 'live', // 'live' | 'frozen'
  coords: null,

  // Active frozen capture
  capture: null, // { id, displayUrl, aiUrl, width, height, zoom, demo, createdAt, bySet: { [setId]: { subject, hooks, dives, elapsedMs } }, saved }
  glanceAbort: null,
  diveAbort: null,
  activeDive: null, // { lensSetId, lensKey }
};

// =========================================================================
// DOM REFS
// =========================================================================
const $ = (id) => document.getElementById(id);

const els = {
  views: {
    lens: $('view-lens'),
    journal: $('view-journal'),
    settings: $('view-settings'),
  },
  tabButtons: Array.from(document.querySelectorAll('#tabs button[data-tab]')),
  stage: $('stage'),
  video: $('camera-video'),
  frozenImg: $('frozen-img'),
  stageTap: $('stage-tap'),
  zoomBadge: $('zoom-badge'),
  fallback: $('camera-fallback'),
  fallbackMsg: $('camera-fallback-msg'),
  retryCameraBtn: $('retry-camera-btn'),
  fallbackAlbumBtn: $('fallback-album-btn'),
  fallbackDemoBtn: $('fallback-demo-btn'),
  lensSetBar: $('lens-set-bar'),
  keyBadge: $('key-badge'),
  demoChip: $('demo-chip'),
  liveHint: $('live-hint'),
  cameraDock: $('camera-dock'),
  albumBtn: $('album-btn'),
  shutterBtn: $('shutter-btn'),
  flipBtn: $('flip-btn'),
  frozenControls: $('frozen-controls'),
  resumeBtn: $('resume-btn'),
  frozenPhotoBtn: $('frozen-photo-btn'),
  photoInput: $('photo-input'),

  glancePanel: $('glance-panel'),
  glanceSetLabel: $('glance-set-label'),
  glanceTiming: $('glance-timing'),
  glanceSubject: $('glance-subject'),
  readGlanceBtn: $('read-glance-btn'),
  saveLookingBtn: $('save-looking-btn'),
  saveLookingLabel: $('save-looking-label'),
  glanceError: $('glance-error'),
  lensCards: $('lens-cards'),

  diveDialog: $('dive-dialog'),
  diveBadge: $('dive-badge'),
  diveTitle: $('dive-title'),
  diveSubject: $('dive-subject'),
  diveReadBtn: $('dive-read-btn'),
  diveSiblings: $('dive-siblings'),
  diveBody: $('dive-body'),
  diveThumb: $('dive-thumb'),
  diveHook: $('dive-hook'),
  diveContent: $('dive-content'),
  diveDiagram: $('dive-diagram'),
  diveDiagramCanvas: $('dive-diagram-canvas'),
  diveDiagramCaption: $('dive-diagram-caption'),
  diveDiagramAction: $('dive-diagram-action'),
  sketchDiagramBtn: $('sketch-diagram-btn'),
  sketchDiagramLabel: $('sketch-diagram-label'),
  diveThreads: $('dive-threads'),
  diveThreadPills: $('dive-thread-pills'),
  diveFollowups: $('dive-followups'),
  diveAskForm: $('dive-ask-form'),
  diveAskInput: $('dive-ask-input'),
  diveAskBtn: $('dive-ask-btn'),

  toast: $('toast'),
};

// =========================================================================
// UTILITIES
// =========================================================================
let toastTimer = null;
function showToast(msg, ms = 2600) {
  els.toast.textContent = msg;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, ms);
}

function getImageMaxEdge() {
  return Number(settings.get('imageEdge', 576)) || 576;
}

function renderParagraphs(container, text, streaming = false) {
  renderRichProse(container, text, streaming);
}

function refreshKeyBadge() {
  els.keyBadge.hidden = Boolean(getApiKey());
}

function maybeFetchGps() {
  if (!settings.get('useGps', true) || !navigator.geolocation) {
    state.coords = null;
    return;
  }
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      state.coords = { lat: pos.coords.latitude, lon: pos.coords.longitude };
    },
    () => {
      state.coords = null;
    },
    { enableHighAccuracy: false, maximumAge: 180000, timeout: 6000 },
  );
}

// =========================================================================
// LENS SET SWITCHER
// =========================================================================
function renderLensSetBar() {
  els.lensSetBar.replaceChildren();
  for (const set of LENS_SETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.role = 'tab';
    btn.className = 'lens-set-tab';
    btn.textContent = set.name;
    btn.setAttribute('aria-selected', String(set.id === state.lensSetId));
    btn.addEventListener('click', () => selectLensSet(set.id));
    els.lensSetBar.appendChild(btn);
  }
}

function selectLensSet(setId) {
  if (state.lensSetId === setId) return;
  state.lensSetId = setId;
  settings.set('lensSetId', setId);
  renderLensSetBar();

  // If currently viewing a frozen capture, immediately view it through the newly chosen lens set!
  if (state.mode === 'frozen' && state.capture) {
    const cached = state.capture.bySet[setId];
    if (cached && Object.keys(cached.hooks || {}).length) {
      renderGlanceFromState();
    } else {
      runGlanceForCapture(setId);
    }
  }
}

// =========================================================================
// CAMERA LIFECYCLE & PINCH ZOOM
// =========================================================================
let zoomRaf = 0;
let pendingZoom = null;

function updateZoomBadge() {
  if (state.mode !== 'live' || !state.cameraReady || state.zoom <= 1.03) {
    els.zoomBadge.hidden = true;
    return;
  }
  els.zoomBadge.textContent = `${state.zoom.toFixed(1)}×`;
  els.zoomBadge.hidden = false;
}

function setLiveZoom(nextZoom) {
  const target = Math.max(1, Math.min(MAX_ZOOM, nextZoom));
  state.zoom = target;
  pendingZoom = target;
  updateZoomBadge();
  if (zoomRaf) return;
  zoomRaf = requestAnimationFrame(async () => {
    zoomRaf = 0;
    const z = pendingZoom;
    pendingZoom = null;
    if (z === null || !state.cameraReady) return;
    const res = await applyZoom({
      track: state.track,
      hwZoom: state.hwZoom,
      video: els.video,
      totalZoom: z,
    });
    state.zoom = res.totalZoom;
    state.digitalZoom = res.digitalZoom;
    updateZoomBadge();
  });
}

async function bootCamera() {
  if (state.tab !== 'lens' || state.mode !== 'live') return;
  stopCamera(els.video, state.stream);
  state.stream = null;
  state.track = null;
  state.hwZoom = null;
  state.zoom = 1;
  state.digitalZoom = 1;
  state.cameraReady = false;
  els.fallback.hidden = true;
  els.zoomBadge.hidden = true;
  try {
    const cam = await startCamera(els.video, state.facingMode);
    state.stream = cam.stream;
    state.track = cam.track;
    state.hwZoom = cam.hwZoom;
    state.cameraReady = true;
    els.fallback.hidden = true;
    els.liveHint.hidden = false;
    els.cameraDock.hidden = false;
    updateZoomBadge();
  } catch (err) {
    state.cameraReady = false;
    els.fallbackMsg.textContent = err?.name === 'NotAllowedError'
      ? 'Camera permission was declined. You can allow camera access in your browser, choose any photo, or try the instant demo scene.'
      : (err?.message || 'Camera is unavailable here. Choose a photo or try the instant demo scene.');
    els.fallback.hidden = false;
    els.liveHint.hidden = true;
    els.cameraDock.hidden = true;
    els.zoomBadge.hidden = true;
  }
}

function pauseCameraStream() {
  stopCamera(els.video, state.stream);
  state.stream = null;
  state.track = null;
  state.hwZoom = null;
  state.cameraReady = false;
  els.zoomBadge.hidden = true;
}

// =========================================================================
// ZOOM-TO-FRAME & FREEZE FLOW
// =========================================================================
function setSaveButtonState(saved) {
  els.saveLookingBtn.setAttribute('aria-pressed', String(Boolean(saved)));
  els.saveLookingLabel.textContent = saved ? 'Saved' : 'Save';
}

function setMode(mode) {
  state.mode = mode;
  els.stage.dataset.mode = mode;

  if (mode === 'live') {
    abortGlance();
    abortDive();
    stopSpeaking();
    state.capture = null;
    if (!isActiveLensSet(state.lensSetId)) {
      state.lensSetId = getInitialLensSetId();
      renderLensSetBar();
    }
    els.frozenImg.hidden = true;
    els.frozenImg.removeAttribute('src');
    els.video.hidden = false;
    els.frozenControls.hidden = true;
    els.glancePanel.hidden = true;
    els.liveHint.hidden = !state.cameraReady;
    els.cameraDock.hidden = !state.cameraReady;
    bootCamera();
  } else {
    pauseCameraStream();
    els.video.hidden = true;
    els.fallback.hidden = true;
    els.liveHint.hidden = true;
    els.cameraDock.hidden = true;
    els.zoomBadge.hidden = true;
    els.frozenImg.hidden = false;
    els.frozenControls.hidden = false;
    els.glancePanel.hidden = false;
  }
}

function startFrozenCapture({ displayUrl, aiUrl, width, height, zoom = 1, demo = false }) {
  if (!isActiveLensSet(state.lensSetId)) {
    state.lensSetId = getInitialLensSetId();
    renderLensSetBar();
  }
  state.capture = {
    id: (crypto.randomUUID ? crypto.randomUUID() : `look-${Date.now()}`),
    displayUrl,
    aiUrl,
    width,
    height,
    zoom,
    demo,
    createdAt: Date.now(),
    bySet: {},
    saved: false,
  };
  els.frozenImg.src = displayUrl;
  setMode('frozen');
  runGlanceForCapture(state.lensSetId);
}

function freezeCurrentView() {
  if (state.mode !== 'live') return;
  if (!state.cameraReady || !els.video.videoWidth) {
    els.photoInput.click();
    return;
  }
  if (settings.get('autoReadGlance', false)) primeAudio();
  try {
    const frame = captureVideoFrame(els.video, {
      maxEdge: getImageMaxEdge(),
      digitalZoom: state.digitalZoom,
      stageEl: els.stage,
    });
    startFrozenCapture({ ...frame, zoom: state.zoom, demo: false });
  } catch (err) {
    showToast(err.message || 'Could not capture camera frame.');
  }
}

async function handlePhotoSelected(file) {
  if (!file) return;
  try {
    const frame = await loadImageFile(file, getImageMaxEdge());
    startFrozenCapture({ ...frame, zoom: 1, demo: false });
  } catch (err) {
    showToast(err.message || 'Could not read photo.');
  }
}

function launchDemoScene() {
  if (settings.get('autoReadGlance', false)) primeAudio();
  const frame = makeDemoScene();
  startFrozenCapture({ ...frame, zoom: 1, demo: true });
}

// =========================================================================
// STAGE 1: STREAMING GLANCE RENDERING
// =========================================================================
function abortGlance() {
  if (state.glanceAbort) {
    state.glanceAbort.abort();
    state.glanceAbort = null;
  }
}

function getSetBucket(setId = state.lensSetId) {
  if (!state.capture) return null;
  if (!state.capture.bySet[setId]) {
    state.capture.bySet[setId] = {
      subject: '',
      hooks: {},
      dives: {},
      elapsedMs: null,
    };
  }
  return state.capture.bySet[setId];
}

function renderGlanceSkeleton(set) {
  els.glanceSetLabel.textContent = set.name + (state.capture?.demo ? ' · DEMO' : '');
  els.glanceTiming.textContent = 'Scanning…';
  els.glanceSubject.textContent = 'Looking closely…';
  els.glanceError.hidden = true;
  els.glanceError.textContent = '';
  setSaveButtonState(Boolean(state.capture?.saved));
  els.lensCards.replaceChildren();

  for (const lens of set.lenses) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'lens-card-btn';
    btn.dataset.lensKey = lens.key;
    btn.dataset.state = 'loading';
    btn.style.setProperty('--lens-color', lens.color);
    btn.disabled = true;

    const badge = document.createElement('span');
    badge.className = 'lens-badge';
    badge.setAttribute('aria-hidden', 'true');
    badge.textContent = lens.key;

    const copy = document.createElement('div');
    copy.className = 'lens-card-copy';

    const title = document.createElement('div');
    title.className = 'lens-card-title';
    title.textContent = lens.name;

    const hook = document.createElement('div');
    hook.className = 'lens-card-hook';
    const shimmer = document.createElement('span');
    shimmer.className = 'shimmer-line';
    hook.appendChild(shimmer);

    copy.append(title, hook);

    const chev = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    chev.setAttribute('viewBox', '0 0 24 24');
    chev.setAttribute('aria-hidden', 'true');
    chev.classList.add('lens-chevron');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M9 6l6 6-6 6');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '2.2');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    chev.appendChild(path);

    btn.append(badge, copy, chev);
    btn.addEventListener('click', () => openDeepDive(state.lensSetId, lens.key));
    li.appendChild(btn);
    els.lensCards.appendChild(li);
  }
}

function updateLensCard(lensKey, hookText, hasCachedDive = false) {
  const btn = els.lensCards.querySelector(`button[data-lens-key="${CSS.escape(lensKey)}"]`);
  if (!btn) return;
  btn.dataset.state = 'ready';
  btn.disabled = false;

  const titleEl = btn.querySelector('.lens-card-title');
  const existingPill = titleEl.querySelector('.lens-card-cached');
  if (hasCachedDive && !existingPill) {
    const pill = document.createElement('span');
    pill.className = 'lens-card-cached';
    pill.textContent = 'Explored';
    titleEl.appendChild(pill);
  }

  const hookEl = btn.querySelector('.lens-card-hook');
  hookEl.replaceChildren();
  appendInlineMath(hookEl, hookText);
}

function renderGlanceFromState() {
  const set = getLensSet(state.lensSetId);
  const bucket = getSetBucket(state.lensSetId);
  renderGlanceSkeleton(set);
  if (!bucket) return;

  els.glanceSubject.textContent = bucket.subject || 'Focused scene';
  els.glanceTiming.textContent = bucket.elapsedMs ? `${(bucket.elapsedMs / 1000).toFixed(1)}s` : 'Saved';
  for (const lens of set.lenses) {
    const hook = bucket.hooks[lens.key];
    if (hook) {
      updateLensCard(lens.key, hook, Boolean(bucket.dives?.[lens.key]?.prose));
    }
  }
}

async function runGlanceForCapture(setId) {
  if (!state.capture) return;
  abortGlance();
  stopSpeaking();

  const controller = new AbortController();
  state.glanceAbort = controller;
  const set = getLensSet(setId);
  const bucket = getSetBucket(setId);
  bucket.subject = '';
  bucket.hooks = {};
  bucket.dives = {};
  bucket.elapsedMs = null;

  renderGlanceSkeleton(set);

  const t0 = performance.now();
  let firstTokenShown = false;

  const markFirstToken = () => {
    if (firstTokenShown) return;
    firstTokenShown = true;
    const ms = Math.max(100, performance.now() - t0);
    els.glanceTiming.textContent = `First lens ${(ms / 1000).toFixed(1)}s`;
  };

  try {
    const useDemo = Boolean(state.capture.demo);
    const runner = useDemo ? streamDemoGlance : streamGlance;
    const result = await runner({
      photo: state.capture.aiUrl,
      zoom: state.capture.zoom,
      lensSetId: setId,
      coords: state.coords,
      signal: controller.signal,
      onSubject(subject) {
        if (controller.signal.aborted) return;
        markFirstToken();
        bucket.subject = subject;
        els.glanceSubject.textContent = subject;
      },
      onLens(key, hook) {
        if (controller.signal.aborted) return;
        markFirstToken();
        bucket.hooks[key] = hook;
        updateLensCard(key, hook, false);
      },
    });

    if (controller.signal.aborted) return;
    bucket.subject = bucket.subject || result.subject;
    els.glanceSubject.textContent = bucket.subject;
    bucket.elapsedMs = Math.round(performance.now() - t0);
    els.glanceTiming.textContent = `${(bucket.elapsedMs / 1000).toFixed(1)}s`;

    // Fill any lens card the model happened to skip so none stays stuck on shimmer.
    for (const lens of set.lenses) {
      if (!bucket.hooks[lens.key]) {
        const fallback = `Tap to explore this through the ${lens.name} lens.`;
        bucket.hooks[lens.key] = fallback;
        updateLensCard(lens.key, fallback, false);
      }
    }

    if (settings.get('autoReadGlance', false) && isSpeechSupported()) {
      readCurrentGlance();
    }
  } catch (err) {
    if (err?.name === 'AbortError') return;
    els.glanceTiming.textContent = '';
    els.glanceSubject.textContent = 'Could not read scene';
    els.glanceError.textContent = err?.message || 'OpenRouter request failed.';
    els.glanceError.hidden = false;

    // Make buttons non-loading so UI looks calm.
    for (const btn of els.lensCards.querySelectorAll('.lens-card-btn')) {
      btn.dataset.state = 'error';
      const hookEl = btn.querySelector('.lens-card-hook');
      if (hookEl) hookEl.textContent = 'Check your OpenRouter key in Settings, or tap Demo.';
    }
  } finally {
    if (state.glanceAbort === controller) state.glanceAbort = null;
  }
}

function readCurrentGlance() {
  if (!state.capture) return;
  const set = getLensSet(state.lensSetId);
  const bucket = getSetBucket(state.lensSetId);
  if (!bucket || !bucket.subject) return;
  const lines = [
    `${bucket.subject}.`,
    ...set.lenses
      .filter((l) => bucket.hooks[l.key])
      .map((l) => `${l.name}: ${bucket.hooks[l.key]}`),
  ];
  speakText('glance', lines.join(' '), { onError: (msg) => showToast(msg, 3500) });
}

// =========================================================================
// STAGE 2: DEEP DIVE MODAL (<dialog>)
// =========================================================================
function abortDive() {
  if (state.diveAbort) {
    state.diveAbort.abort();
    state.diveAbort = null;
  }
}

function renderDiveSiblings(set, activeKey) {
  els.diveSiblings.replaceChildren();
  for (const lens of set.lenses) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sibling-pill';
    btn.style.setProperty('--lens-color', lens.color);
    if (lens.key === activeKey) btn.setAttribute('aria-current', 'true');

    const dot = document.createElement('span');
    dot.className = 'sibling-dot';
    dot.setAttribute('aria-hidden', 'true');

    btn.append(dot, document.createTextNode(`${lens.key} · ${lens.name}`));
    btn.addEventListener('click', () => {
      if (lens.key !== activeKey) openDeepDive(set.id, lens.key);
    });
    els.diveSiblings.appendChild(btn);
  }
}

function renderDiveThreads(threads) {
  els.diveThreadPills.replaceChildren();
  if (!threads?.length) {
    els.diveThreads.hidden = true;
    return;
  }
  els.diveThreads.hidden = false;
  for (const question of threads) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'thread-pill';
    btn.textContent = question;
    btn.addEventListener('click', () => runFollowUpQuestion(question));
    els.diveThreadPills.appendChild(btn);
  }
}

function renderFollowUps(followups) {
  els.diveFollowups.replaceChildren();
  for (const item of followups || []) {
    const wrap = document.createElement('article');
    wrap.className = 'followup-item';
    const q = document.createElement('div');
    q.className = 'followup-q';
    q.textContent = item.question;
    const a = document.createElement('div');
    a.className = 'followup-a';
    renderParagraphs(a, item.answer, Boolean(item.streaming));
    wrap.append(q, a);
    els.diveFollowups.appendChild(wrap);
  }
}

function renderDiveDiagram({ svg = '', caption = '', streaming = false, showButton = false }) {
  els.diveDiagramCanvas.replaceChildren();
  if (svg) {
    const cleanSvg = buildSafeSvg(svg);
    if (cleanSvg) {
      els.diveDiagramCanvas.appendChild(cleanSvg);
      els.diveDiagramCaption.textContent = caption || '';
      els.diveDiagramCaption.hidden = !caption;
      els.diveDiagram.hidden = false;
      els.diveDiagramAction.hidden = true;
      return;
    }
  }
  els.diveDiagram.hidden = true;
  if (streaming) {
    els.diveDiagramAction.hidden = false;
    els.sketchDiagramBtn.disabled = true;
    els.sketchDiagramLabel.textContent = 'Sketching diagram…';
  } else if (showButton) {
    els.diveDiagramAction.hidden = false;
    els.sketchDiagramBtn.disabled = false;
    els.sketchDiagramLabel.textContent = 'Sketch Diagram';
  } else {
    els.diveDiagramAction.hidden = true;
  }
}

function openDeepDive(setId, lensKey) {
  if (!state.capture) return;
  abortDive();
  stopSpeaking();

  const set = getLensSet(setId);
  const lens = getLens(setId, lensKey);
  const bucket = getSetBucket(setId);
  state.activeDive = { lensSetId: setId, lensKey };

  // Apply lens accent color via CSS custom property on the dialog
  els.diveDialog.style.setProperty('--lens-color', lens.color);
  els.diveBadge.textContent = lens.key;
  els.diveTitle.textContent = lens.name;
  els.diveSubject.textContent = bucket.subject || 'Focused scene';
  els.diveThumb.src = state.capture.displayUrl;
  els.diveHook.replaceChildren();
  appendInlineMath(els.diveHook, bucket.hooks[lensKey] || lens.brief);
  els.diveAskInput.value = '';
  els.diveBody.scrollTop = 0;

  renderDiveSiblings(set, lensKey);

  if (!els.diveDialog.open) {
    els.diveDialog.showModal();
  }

  const cached = bucket.dives[lensKey];
  state.streamingDiveProse = cached?.prose || '';
  if (cached?.prose) {
    renderParagraphs(els.diveContent, cached.prose, false);
    renderDiveDiagram({
      svg: cached.svg,
      caption: cached.caption,
      showButton: !cached.svg,
    });
    renderDiveThreads(cached.threads);
    renderFollowUps(cached.followups);
    return;
  }

  // Stream Stage 2 on demand!
  renderParagraphs(els.diveContent, '', true);
  renderDiveDiagram({ showButton: false });
  renderDiveThreads([]);
  renderFollowUps([]);

  const controller = new AbortController();
  state.diveAbort = controller;

  const runner = state.capture.demo ? streamDemoDeepDive : streamDeepDive;
  runner({
    photo: state.capture.aiUrl,
    zoom: state.capture.zoom,
    subject: bucket.subject || 'this scene',
    lensSetId: setId,
    lensKey,
    hook: bucket.hooks[lensKey] || '',
    coords: state.coords,
    signal: controller.signal,
    onUpdate({ prose, svg, svgStreaming, caption, threads }) {
      if (controller.signal.aborted) return;
      state.streamingDiveProse = prose || '';
      renderParagraphs(els.diveContent, prose, !svg && !svgStreaming);
      if (svg || svgStreaming) {
        renderDiveDiagram({ svg, caption, streaming: svgStreaming });
      }
      if (threads?.length) renderDiveThreads(threads);
    },
  })
    .then((final) => {
      if (controller.signal.aborted) return;
      bucket.dives[lensKey] = {
        prose: final.prose,
        svg: final.svg || '',
        caption: final.caption || '',
        threads: final.threads || [],
        followups: [],
      };
      renderParagraphs(els.diveContent, final.prose, false);
      renderDiveDiagram({
        svg: final.svg,
        caption: final.caption,
        showButton: !final.svg,
      });
      renderDiveThreads(final.threads);
      updateLensCard(lensKey, bucket.hooks[lensKey] || lens.brief, true);
      persistIfSaved();
    })
    .catch((err) => {
      if (err?.name === 'AbortError') return;
      els.diveContent.replaceChildren();
      renderDiveDiagram({ showButton: false });
      const p = document.createElement('p');
      p.className = 'inline-error';
      p.textContent = err?.message || 'Could not load deep dive.';
      els.diveContent.appendChild(p);
    })
    .finally(() => {
      if (state.diveAbort === controller) state.diveAbort = null;
    });
}

async function handleSketchDiagram() {
  if (!state.capture || !state.activeDive) return;
  const { lensSetId, lensKey } = state.activeDive;
  const bucket = getSetBucket(lensSetId);
  const dive = bucket.dives[lensKey] || { prose: bucket.hooks[lensKey] || '', threads: [], followups: [] };
  bucket.dives[lensKey] = dive;

  abortDive();
  const controller = new AbortController();
  state.diveAbort = controller;
  renderDiveDiagram({ streaming: true });

  try {
    const runner = state.capture.demo ? streamDemoDiagram : streamDiagram;
    const res = await runner({
      photo: state.capture.aiUrl,
      subject: bucket.subject || 'this scene',
      lensSetId,
      lensKey,
      prose: dive.prose,
      signal: controller.signal,
    });
    if (controller.signal.aborted) return;
    if (res?.svg && buildSafeSvg(res.svg)) {
      dive.svg = res.svg;
      dive.caption = res.caption || '';
      renderDiveDiagram({ svg: dive.svg, caption: dive.caption });
      persistIfSaved();
    } else {
      renderDiveDiagram({ showButton: true });
      showToast('Could not build a clean diagram for this view.');
    }
  } catch (err) {
    if (err?.name === 'AbortError') return;
    renderDiveDiagram({ showButton: true });
    showToast(err?.message || 'Could not sketch diagram.');
  } finally {
    if (state.diveAbort === controller) state.diveAbort = null;
  }
}

async function runFollowUpQuestion(question) {
  const cleanQ = String(question || '').trim();
  if (!cleanQ || !state.capture || !state.activeDive) return;

  abortDive();
  stopSpeaking();
  const { lensSetId, lensKey } = state.activeDive;
  const bucket = getSetBucket(lensSetId);
  const dive = bucket.dives[lensKey] || { prose: bucket.hooks[lensKey] || '', threads: [], followups: [] };
  bucket.dives[lensKey] = dive;
  if (!Array.isArray(dive.followups)) dive.followups = [];

  const item = { question: cleanQ, answer: '', streaming: true };
  dive.followups.push(item);
  renderFollowUps(dive.followups);
  els.diveBody.scrollTop = els.diveBody.scrollHeight;
  els.diveAskBtn.disabled = true;

  const controller = new AbortController();
  state.diveAbort = controller;

  try {
    const runner = state.capture.demo ? streamDemoFollowUp : streamFollowUp;
    const answer = await runner({
      photo: state.capture.aiUrl,
      subject: bucket.subject || 'this scene',
      lensSetId,
      lensKey,
      previousProse: dive.prose,
      question: cleanQ,
      signal: controller.signal,
      onUpdate(text) {
        if (controller.signal.aborted) return;
        item.answer = text;
        renderFollowUps(dive.followups);
        els.diveBody.scrollTop = els.diveBody.scrollHeight;
      },
    });
    if (controller.signal.aborted) return;
    item.answer = answer;
    item.streaming = false;
    renderFollowUps(dive.followups);
    persistIfSaved();
  } catch (err) {
    if (err?.name === 'AbortError') return;
    item.answer = err?.message || 'Could not answer that question right now.';
    item.streaming = false;
    renderFollowUps(dive.followups);
  } finally {
    els.diveAskBtn.disabled = false;
    if (state.diveAbort === controller) state.diveAbort = null;
  }
}

function readCurrentDive() {
  if (!state.capture || !state.activeDive) return;
  const { lensSetId, lensKey } = state.activeDive;
  const lens = getLens(lensSetId, lensKey);
  const bucket = getSetBucket(lensSetId);
  const dive = bucket.dives[lensKey];
  const parts = [
    `${lens.name}, ${bucket.subject || ''}.`,
    dive?.prose || state.streamingDiveProse || bucket.hooks[lensKey] || '',
  ];
  if (dive?.followups?.length) {
    const latest = dive.followups[dive.followups.length - 1];
    if (latest?.answer) parts.push(latest.answer);
  }
  speakText(`dive:${lensSetId}:${lensKey}`, parts.join(' '), { onError: (msg) => showToast(msg, 3500) });
}

// =========================================================================
// JOURNAL (IndexedDB)
// =========================================================================
async function persistIfSaved() {
  if (!state.capture?.saved) return;
  try {
    await saveJournalEntry({
      id: state.capture.id,
      displayUrl: state.capture.displayUrl,
      aiUrl: state.capture.aiUrl,
      width: state.capture.width,
      height: state.capture.height,
      zoom: state.capture.zoom || 1,
      demo: Boolean(state.capture.demo),
      createdAt: state.capture.createdAt,
      lastLensSetId: state.lensSetId,
      bySet: state.capture.bySet,
    });
  } catch {
    // Ignore quota errors on background refresh.
  }
}

async function toggleSaveCurrentLooking() {
  if (!state.capture) return;
  if (state.capture.saved) {
    await deleteJournalEntry(state.capture.id);
    state.capture.saved = false;
    setSaveButtonState(false);
    showToast('Removed from Journal');
    return;
  }
  state.capture.saved = true;
  await persistIfSaved();
  setSaveButtonState(true);
  showToast('Saved to Field Journal');
}

async function renderJournalView() {
  const view = els.views.journal;
  view.replaceChildren();

  const head = document.createElement('header');
  head.className = 'page-head';
  const h1 = document.createElement('h1');
  h1.textContent = 'Field Journal';
  const sub = document.createElement('p');
  sub.textContent = 'Saved looks and explored deep dives stay on this device for offline reading.';
  head.append(h1, sub);
  view.appendChild(head);

  let entries = [];
  try {
    entries = await listJournal();
  } catch {
    entries = [];
  }

  if (!entries.length) {
    const empty = document.createElement('div');
    empty.className = 'card empty-state';
    const p = document.createElement('p');
    p.textContent = 'No saved looks yet. Freeze any scene in Lens and tap the bookmark icon to keep it here.';
    const goBtn = document.createElement('button');
    goBtn.type = 'button';
    goBtn.className = 'btn primary';
    goBtn.textContent = 'Open Lens';
    goBtn.addEventListener('click', () => switchTab('lens'));
    empty.append(p, goBtn);
    view.appendChild(empty);
    return;
  }

  const list = document.createElement('div');
  list.className = 'journal-list';

  for (const entry of entries) {
    const setId = entry.lastLensSetId || Object.keys(entry.bySet || {})[0] || DEFAULT_LENS_SET_ID;
    const set = getLensSet(setId);
    const bucket = entry.bySet?.[setId] || {};

    const card = document.createElement('article');
    card.className = 'journal-item';

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'journal-open';
    openBtn.addEventListener('click', () => reopenJournalEntry(entry));

    const img = document.createElement('img');
    img.className = 'journal-thumb';
    img.src = entry.displayUrl;
    img.alt = bucket.subject || 'Saved look';
    img.width = 68;
    img.height = 68;
    img.loading = 'lazy';

    const meta = document.createElement('div');
    meta.className = 'journal-meta';
    const h3 = document.createElement('h3');
    h3.textContent = bucket.subject || 'Saved scene';
    const when = new Date(entry.createdAt || Date.now()).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
    const detail = document.createElement('p');
    detail.className = 'journal-sub';
    const diveCount = Object.keys(bucket.dives || {}).length;
    detail.textContent = `${set.name} · ${when}${diveCount ? ` · ${diveCount} deep dive${diveCount > 1 ? 's' : ''}` : ''}`;

    const pills = document.createElement('div');
    pills.className = 'journal-pills';
    for (const lens of set.lenses) {
      if (bucket.hooks?.[lens.key]) {
        const b = document.createElement('span');
        b.className = 'mini-badge';
        b.style.setProperty('--lens-color', lens.color);
        b.textContent = lens.key;
        pills.appendChild(b);
      }
    }

    meta.append(h3, detail, pills);
    openBtn.append(img, meta);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'icon-btn';
    delBtn.setAttribute('aria-label', `Delete ${bucket.subject || 'entry'}`);
    delBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 7h12l-1 13a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2L6 7zm3-3h6l1 2H8l1-2z"/></svg>';
    delBtn.addEventListener('click', async () => {
      await deleteJournalEntry(entry.id);
      if (state.capture?.id === entry.id) state.capture.saved = false;
      showToast('Deleted from Journal');
      renderJournalView();
    });

    card.append(openBtn, delBtn);
    list.appendChild(card);
  }

  view.appendChild(list);

  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'btn danger';
  clearBtn.textContent = 'Clear All Journal Entries';
  clearBtn.addEventListener('click', async () => {
    if (!window.confirm('Delete all saved looks from this device?')) return;
    await clearJournal();
    if (state.capture) state.capture.saved = false;
    showToast('Journal cleared');
    renderJournalView();
  });
  view.appendChild(clearBtn);
}

async function reopenJournalEntry(entry) {
  const setId = entry.lastLensSetId || Object.keys(entry.bySet || {})[0] || DEFAULT_LENS_SET_ID;
  state.lensSetId = setId;
  if (isActiveLensSet(setId)) {
    settings.set('lensSetId', setId);
  }
  renderLensSetBar();

  const aiUrl = entry.aiUrl || await resizeDataUrl(entry.displayUrl, getImageMaxEdge());
  state.capture = {
    ...entry,
    aiUrl,
    saved: true,
    bySet: structuredClone(entry.bySet || {}),
  };
  els.frozenImg.src = state.capture.displayUrl;
  switchTab('lens');
  setMode('frozen');
  renderGlanceFromState();
}

// =========================================================================
// SETTINGS VIEW
// =========================================================================
function renderSettingsView() {
  const view = els.views.settings;
  view.replaceChildren();

  const head = document.createElement('header');
  head.className = 'page-head';
  const h1 = document.createElement('h1');
  h1.textContent = 'Settings';
  const sub = document.createElement('p');
  sub.textContent = 'Your OpenRouter key stays only on this device and is sent directly to OpenRouter.';
  head.append(h1, sub);
  view.appendChild(head);

  // 1. OpenRouter API Key Card
  const keyCard = document.createElement('section');
  keyCard.className = 'card';
  const keyH2 = document.createElement('h2');
  keyH2.textContent = 'OpenRouter API';

  const keyLabel = document.createElement('label');
  keyLabel.className = 'field';
  keyLabel.textContent = 'OpenRouter API Key';
  const keyInput = document.createElement('input');
  keyInput.type = 'password';
  keyInput.placeholder = 'sk-or-v1-…';
  keyInput.value = getApiKey();
  keyInput.autocomplete = 'off';
  const keyHint = document.createElement('span');
  keyHint.className = 'field-hint';
  keyHint.textContent = 'Used for both fast Glance vision streaming and on-demand Deep Dives.';
  keyLabel.append(keyInput, keyHint);

  const keyRow = document.createElement('div');
  keyRow.className = 'btn-row';
  const saveKeyBtn = document.createElement('button');
  saveKeyBtn.type = 'button';
  saveKeyBtn.className = 'btn primary';
  saveKeyBtn.textContent = 'Save Key';
  const testKeyBtn = document.createElement('button');
  testKeyBtn.type = 'button';
  testKeyBtn.className = 'btn';
  testKeyBtn.textContent = 'Test Key';

  const keyStatus = document.createElement('p');
  keyStatus.className = 'field-hint';
  keyStatus.setAttribute('role', 'status');

  saveKeyBtn.addEventListener('click', () => {
    settings.set('apiKey', keyInput.value.trim());
    refreshKeyBadge();
    keyStatus.textContent = keyInput.value.trim() ? 'Key saved on this device.' : 'Key cleared.';
    showToast(keyInput.value.trim() ? 'OpenRouter key saved' : 'Key cleared');
  });

  testKeyBtn.addEventListener('click', async () => {
    const val = keyInput.value.trim();
    if (!val) {
      keyStatus.textContent = 'Paste a key first.';
      return;
    }
    testKeyBtn.disabled = true;
    keyStatus.textContent = 'Checking key with OpenRouter…';
    try {
      const info = await testKey(val);
      settings.set('apiKey', val);
      refreshKeyBadge();
      keyStatus.textContent = info?.label
        ? `Connected (${info.label}). Key saved.`
        : 'Key accepted by OpenRouter and saved.';
      showToast('OpenRouter key works!');
    } catch (err) {
      keyStatus.textContent = err?.message || 'Key check failed.';
    } finally {
      testKeyBtn.disabled = false;
    }
  });

  keyRow.append(saveKeyBtn, testKeyBtn);
  keyCard.append(keyH2, keyLabel, keyRow, keyStatus);
  view.appendChild(keyCard);

  // 2. Speed & Models Card
  const modelCard = document.createElement('section');
  modelCard.className = 'card';
  const modelH2 = document.createElement('h2');
  modelH2.textContent = 'Speed & Models';

  const makeSelect = (labelText, hintText, options, current, onChange) => {
    const label = document.createElement('label');
    label.className = 'field';
    label.textContent = labelText;
    const sel = document.createElement('select');
    for (const [val, text] of options) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = text;
      if (String(val) === String(current)) opt.selected = true;
      sel.appendChild(opt);
    }
    sel.addEventListener('change', () => onChange(sel.value));
    const hint = document.createElement('span');
    hint.className = 'field-hint';
    hint.textContent = hintText;
    label.append(sel, hint);
    return label;
  };

  modelCard.append(
    modelH2,
    makeSelect(
      'Glance model (Stage 1 — speed first)',
      'Runs immediately on freeze-and-focus to stream one-line lens hooks.',
      GLANCE_MODELS,
      getGlanceModel(),
      (val) => {
        settings.set('glanceModel', val);
        showToast('Glance model updated');
      },
    ),
    makeSelect(
      'Deep Dive model (Stage 2 — richness)',
      'Runs only when you tap a lens card or ask a follow-up question.',
      DIVE_MODELS,
      getDiveModel(),
      (val) => {
        settings.set('diveModel', val);
        showToast('Deep Dive model updated');
      },
    ),
    makeSelect(
      'Frame size sent to AI',
      'Smaller frames upload faster on cellular and reduce vision-token latency.',
      [
        ['576', 'Fast — 576px (recommended for live feeling)'],
        ['768', 'Balanced — 768px (fine text & small details)'],
        ['1024', 'Detailed — 1024px (slower on weak signal)'],
      ],
      String(getImageMaxEdge()),
      (val) => {
        settings.set('imageEdge', Number(val));
        showToast(`Frame size set to ${val}px`);
      },
    ),
  );
  view.appendChild(modelCard);

  // 3. Read Aloud & Context Card
  const audioCard = document.createElement('section');
  audioCard.className = 'card';
  const audioH2 = document.createElement('h2');
  audioH2.textContent = 'Read Aloud & Context';

  const geminiVoiceField = makeSelect(
    'Google Gemini voice',
    'Natural Gemini Live voices served through your OpenRouter key.',
    GEMINI_VOICES,
    getGeminiVoice(),
    (val) => {
      stopSpeaking();
      settings.set('geminiVoice', val);
      showToast(`Voice set to ${val}`);
    },
  );
  geminiVoiceField.hidden = getVoiceModel() === 'browser';

  const voiceModelField = makeSelect(
    'Voice engine',
    'Uses your OpenRouter key for natural Gemini speech; falls back to device voice offline or without a key.',
    VOICE_MODELS,
    getVoiceModel(),
    (val) => {
      stopSpeaking();
      settings.set('voiceModel', val);
      geminiVoiceField.hidden = val === 'browser';
      showToast(val === 'browser' ? 'Switched to device voice' : 'Gemini voice enabled');
    },
  );

  const rateLabel = document.createElement('label');
  rateLabel.className = 'field';
  const rateVal = getSpeechRate();
  const rateCaption = document.createElement('span');
  rateCaption.textContent = `Speech speed: ${rateVal.toFixed(2)}×`;
  const rateInput = document.createElement('input');
  rateInput.type = 'range';
  rateInput.min = '0.8';
  rateInput.max = '1.3';
  rateInput.step = '0.05';
  rateInput.value = String(rateVal);
  rateInput.addEventListener('input', () => {
    const v = Number(rateInput.value);
    rateCaption.textContent = `Speech speed: ${v.toFixed(2)}×`;
    settings.set('speechRate', v);
    setLiveSpeechRate(v);
  });
  rateLabel.append(rateCaption, rateInput);

  const autoRow = document.createElement('label');
  autoRow.className = 'toggle-row';
  const autoText = document.createElement('span');
  autoText.textContent = 'Auto-read glance summary after scanning';
  const autoCheck = document.createElement('input');
  autoCheck.type = 'checkbox';
  autoCheck.checked = Boolean(settings.get('autoReadGlance', false));
  autoCheck.addEventListener('change', () => {
    settings.set('autoReadGlance', autoCheck.checked);
  });
  autoRow.append(autoText, autoCheck);

  const gpsRow = document.createElement('label');
  gpsRow.className = 'toggle-row';
  const gpsText = document.createElement('span');
  gpsText.textContent = 'Share approximate GPS as a regional hint (Science & Humanities)';
  const gpsCheck = document.createElement('input');
  gpsCheck.type = 'checkbox';
  gpsCheck.checked = Boolean(settings.get('useGps', true));
  gpsCheck.addEventListener('change', () => {
    settings.set('useGps', gpsCheck.checked);
    maybeFetchGps();
  });
  gpsRow.append(gpsText, gpsCheck);

  const testVoiceBtn = document.createElement('button');
  testVoiceBtn.id = 'test-voice-btn';
  testVoiceBtn.type = 'button';
  testVoiceBtn.className = 'btn';
  const updateTestBtnLabel = (speakingId, speechState) => {
    if (speakingId === 'test-voice') {
      testVoiceBtn.textContent = speechState === 'loading' ? 'Loading voice…' : 'Stop Voice';
    } else {
      testVoiceBtn.textContent = 'Test Voice';
    }
  };
  updateTestBtnLabel(getSpeakingId(), getSpeechState());
  testVoiceBtn.addEventListener('click', () => {
    speakText('test-voice', 'Look is ready. Tap any lens card to explore what is right in front of you.', {
      onError: (msg) => showToast(msg, 3500),
    });
  });

  audioCard.append(audioH2, voiceModelField, geminiVoiceField, rateLabel, testVoiceBtn, autoRow, gpsRow);
  view.appendChild(audioCard);

  // 4. About Lenses Card (AS & LAMESH)
  const aboutCard = document.createElement('section');
  aboutCard.className = 'card';
  const aboutH2 = document.createElement('h2');
  aboutH2.textContent = 'About AS & LAMESH';

  const asSet = getLensSet('as');
  const asLegend = document.createElement('ul');
  asLegend.className = 'lens-legend';
  for (const lens of asSet.lenses) {
    const li = document.createElement('li');
    const b = document.createElement('span');
    b.className = 'mini-badge';
    b.style.setProperty('--lens-color', lens.color);
    b.textContent = lens.key;
    const text = document.createElement('div');
    const strong = document.createElement('strong');
    strong.textContent = `AS · ${lens.name}`;
    const desc = document.createElement('span');
    desc.textContent = lens.brief;
    text.append(strong, desc);
    li.append(b, text);
    asLegend.appendChild(li);
  }

  const lamesh = getLensSet('lamesh');
  const legend = document.createElement('ul');
  legend.className = 'lens-legend';
  for (const lens of lamesh.lenses) {
    const li = document.createElement('li');
    const b = document.createElement('span');
    b.className = 'mini-badge';
    b.style.setProperty('--lens-color', lens.color);
    b.textContent = lens.key;
    const text = document.createElement('div');
    const strong = document.createElement('strong');
    strong.textContent = `LAMESH · ${lens.name}`;
    const desc = document.createElement('span');
    desc.textContent = lens.brief;
    text.append(strong, desc);
    li.append(b, text);
    legend.appendChild(li);
  }
  aboutCard.append(aboutH2, asLegend, legend);
  view.appendChild(aboutCard);

  const versionNote = document.createElement('p');
  versionNote.className = 'app-version';
  versionNote.textContent = `App version ${BUILD}`;
  view.appendChild(versionNote);
}

// =========================================================================
// NAVIGATION & EVENTS
// =========================================================================
function switchTab(tab) {
  state.tab = tab;
  stopSpeaking();

  for (const [name, section] of Object.entries(els.views)) {
    section.hidden = name !== tab;
  }
  for (const btn of els.tabButtons) {
    if (btn.dataset.tab === tab) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  }

  if (tab === 'lens') {
    if (state.mode === 'live') bootCamera();
  } else {
    pauseCameraStream();
    if (tab === 'journal') renderJournalView();
    if (tab === 'settings') renderSettingsView();
  }
}

function wireDialogFallbacks() {
  // Mandatory light-dismiss fallback for browsers without native `closedby` (e.g. Safari)
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const dialog = els.diveDialog;
    const isOutside = (e) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = isOutside(e);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && isOutside(e)) dialog.close();
    });
  }

  els.diveDialog.addEventListener('close', () => {
    els.diveDialog.returnValue = '';
    abortDive();
    stopSpeaking();
    state.activeDive = null;
  });
}

function wirePinchAndTap() {
  const el = els.stageTap;
  let pinching = false;
  let pinchStartDist = 0;
  let pinchStartZoom = 1;
  let lastPinchEndAt = 0;
  let touchStartPt = null;
  let touchMoved = false;

  const distBetween = (t1, t2) => Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

  el.addEventListener('touchstart', (e) => {
    if (state.mode !== 'live' || !state.cameraReady) return;
    if (e.touches.length === 2) {
      e.preventDefault();
      pinching = true;
      touchStartPt = null;
      pinchStartDist = Math.max(10, distBetween(e.touches[0], e.touches[1]));
      pinchStartZoom = state.zoom;
    } else if (e.touches.length === 1 && !pinching) {
      touchStartPt = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      touchMoved = false;
    }
  }, { passive: false });

  el.addEventListener('touchmove', (e) => {
    if (state.mode !== 'live' || !state.cameraReady) return;
    if (e.touches.length === 2) {
      e.preventDefault();
      if (!pinching) {
        pinching = true;
        pinchStartDist = Math.max(10, distBetween(e.touches[0], e.touches[1]));
        pinchStartZoom = state.zoom;
      }
      const d = distBetween(e.touches[0], e.touches[1]);
      setLiveZoom(pinchStartZoom * (d / pinchStartDist));
    } else if (e.touches.length === 1 && touchStartPt) {
      const dx = e.touches[0].clientX - touchStartPt.x;
      const dy = e.touches[0].clientY - touchStartPt.y;
      if (Math.hypot(dx, dy) > 14) touchMoved = true;
    }
  }, { passive: false });

  el.addEventListener('touchend', (e) => {
    if (pinching) {
      lastPinchEndAt = Date.now();
      if (e.touches.length === 0) pinching = false;
      touchStartPt = null;
      return;
    }
    if (e.touches.length === 0 && touchStartPt && !touchMoved && Date.now() - lastPinchEndAt > 320) {
      // Prevent synthetic click from firing a second time after touch tap.
      e.preventDefault();
      touchStartPt = null;
      freezeCurrentView();
    }
  }, { passive: false });

  el.addEventListener('touchcancel', () => {
    pinching = false;
    touchStartPt = null;
    lastPinchEndAt = Date.now();
  });

  // Prevent iOS Safari native page pinch-zoom while pinching on the camera surface.
  el.addEventListener('gesturestart', (e) => e.preventDefault());
  el.addEventListener('gesturechange', (e) => e.preventDefault());

  // Desktop click & trackpad/wheel zoom support.
  el.addEventListener('click', () => {
    if (Date.now() - lastPinchEndAt < 350) return;
    freezeCurrentView();
  });

  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      freezeCurrentView();
    }
  });

  el.addEventListener('wheel', (e) => {
    if (state.mode !== 'live' || !state.cameraReady) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    setLiveZoom(state.zoom * factor);
  }, { passive: false });
}

function wireEvents() {
  els.tabButtons.forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  wirePinchAndTap();
  els.shutterBtn.addEventListener('click', freezeCurrentView);
  els.zoomBadge.addEventListener('click', () => setLiveZoom(1));
  els.albumBtn.addEventListener('click', () => els.photoInput.click());
  els.frozenPhotoBtn.addEventListener('click', () => els.photoInput.click());
  els.fallbackAlbumBtn.addEventListener('click', () => els.photoInput.click());
  els.retryCameraBtn.addEventListener('click', () => bootCamera());
  els.fallbackDemoBtn.addEventListener('click', launchDemoScene);
  els.demoChip.addEventListener('click', launchDemoScene);
  els.keyBadge.addEventListener('click', () => switchTab('settings'));

  els.flipBtn.addEventListener('click', () => {
    state.facingMode = state.facingMode === 'environment' ? 'user' : 'environment';
    bootCamera();
  });

  els.resumeBtn.addEventListener('click', () => setMode('live'));

  els.photoInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) handlePhotoSelected(file);
  });

  els.readGlanceBtn.addEventListener('click', readCurrentGlance);
  els.saveLookingBtn.addEventListener('click', toggleSaveCurrentLooking);
  els.diveReadBtn.addEventListener('click', readCurrentDive);
  els.sketchDiagramBtn.addEventListener('click', handleSketchDiagram);

  els.diveAskForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = els.diveAskInput.value.trim();
    if (!q) return;
    els.diveAskInput.value = '';
    runFollowUpQuestion(q);
  });

  // Sync speaker buttons across the app whenever speech loads, starts, or ends
  onSpeechChange((speakingId, speechState) => {
    const glanceActive = speakingId === 'glance';
    els.readGlanceBtn.setAttribute('aria-pressed', String(glanceActive));
    els.readGlanceBtn.dataset.speechState = glanceActive ? speechState : 'idle';

    const diveId = state.activeDive
      ? `dive:${state.activeDive.lensSetId}:${state.activeDive.lensKey}`
      : null;
    const diveActive = Boolean(diveId && speakingId === diveId);
    els.diveReadBtn.setAttribute('aria-pressed', String(diveActive));
    els.diveReadBtn.dataset.speechState = diveActive ? speechState : 'idle';

    const testBtn = $('test-voice-btn');
    if (testBtn) {
      if (speakingId === 'test-voice') {
        testBtn.textContent = speechState === 'loading' ? 'Loading voice…' : 'Stop Voice';
      } else {
        testBtn.textContent = 'Test Voice';
      }
    }
  });

  // Pause camera cleanly when switching away from the app on mobile
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      pauseCameraStream();
      stopSpeaking();
    } else if (state.tab === 'lens' && state.mode === 'live') {
      bootCamera();
    }
  });

  wireDialogFallbacks();
}

async function tryLoadLocalDevKey() {
  if (getApiKey()) return;
  const host = window.location.hostname;
  if (host !== '127.0.0.1' && host !== 'localhost') return;
  try {
    const res = await fetch('/__local_env_key', { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    if (data?.key && typeof data.key === 'string') {
      settings.set('apiKey', data.key.trim());
      refreshKeyBadge();
      if (state.tab === 'settings') renderSettingsView();
    }
  } catch {
    // Static servers without the local dev helper simply ignore this.
  }
}

// =========================================================================
// BOOT
// =========================================================================
function init() {
  renderLensSetBar();
  refreshKeyBadge();
  maybeFetchGps();
  wireEvents();
  tryLoadLocalDevKey();

  if (!isSpeechSupported()) {
    els.readGlanceBtn.hidden = true;
    els.diveReadBtn.hidden = true;
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
  }

  bootCamera();
}

init();
