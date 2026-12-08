// OpenRouter streaming vision + deep-dive client.
// Designed for low perceived latency: Stage 1 streams line-by-line lens hooks (~1-2s first token),
// and Stage 2 streams rich essays + clickable follow-up threads on demand.

import { settings } from './store.js';
import { getLensSet, getLens } from './lenses.js';

const API = 'https://openrouter.ai/api/v1';

export const GLANCE_MODELS = [
  ['google/gemini-3.5-flash-lite', 'Gemini 3.5 Flash Lite (recommended — ~1.5s total)'],
  ['anthropic/claude-haiku-5.5', 'Claude Haiku 5.5 (~0.9s first lens, sharp detail)'],
  ['google/gemini-3.8-flash', 'Gemini 3.8 Flash (slower reasoning)'],
  ['anthropic/claude-sonnet-5.5', 'Claude Sonnet 5.5 (richest glance)'],
];

export const DIVE_MODELS = [
  ['anthropic/claude-haiku-5.5', 'Claude Haiku 5.5 (recommended — ~0.7s start)'],
  ['anthropic/claude-sonnet-5.5', 'Claude Sonnet 5.5 (richest prose — ~4s start)'],
  ['google/gemini-3.5-flash-lite', 'Gemini 3.5 Flash Lite (fastest — ~0.9s start)'],
  ['google/gemini-4-neon', 'Gemini 4 Neon (deepest synthesis)'],
];

export const DEFAULT_GLANCE_MODEL = GLANCE_MODELS[0][0];
export const DEFAULT_DIVE_MODEL = DIVE_MODELS[0][0];

export const getApiKey = () => (settings.get('apiKey', '') || '').trim();
export const getGlanceModel = () => settings.get('glanceModel', DEFAULT_GLANCE_MODEL);
export const getDiveModel = () => settings.get('diveModel', DEFAULT_DIVE_MODEL);

function describeFocus(focus) {
  if (!focus) return 'Focus on the primary subject in the center of the frame.';
  const x = Math.round(focus.x);
  const y = Math.round(focus.y);
  const horiz = x < 34 ? 'left' : x > 66 ? 'right' : 'center';
  const vert = y < 34 ? 'top' : y > 66 ? 'bottom' : 'middle';
  const region = horiz === 'center' && vert === 'middle' ? 'center' : `${vert}-${horiz}`;
  return `The viewer tapped directly at (${x}% from left, ${y}% from top — ${region} of the image). Focus specifically on what is at that tapped point.`;
}

function describeContext(coords) {
  const month = new Date().toLocaleString('en-US', { month: 'long' });
  const parts = [`Month: ${month}.`];
  if (coords && Number.isFinite(coords.lat) && Number.isFinite(coords.lon)) {
    parts.push(`Approximate GPS: ${coords.lat.toFixed(4)}, ${coords.lon.toFixed(4)} (use gently for regional/ecological/historical context when relevant, but always trust what the photo shows).`);
  }
  return parts.join(' ');
}

function friendlyError(status, body) {
  if (status === 401) return 'OpenRouter did not accept this API key. Check it in Settings.';
  if (status === 402) return 'This OpenRouter account is out of credit.';
  if (status === 429) return 'OpenRouter is rate-limiting right now. Wait a moment and try again.';
  return body?.error?.message || `OpenRouter returned an error (${status}).`;
}

// Some models default to internal reasoning tokens, which can delay or truncate
// short streaming outputs unless configured appropriately.
function buildRequestPayload({ model, messages, maxTokens }) {
  const payload = {
    model,
    max_tokens: maxTokens,
    temperature: 0.6,
    stream: true,
    messages,
  };
  if (model === 'anthropic/claude-haiku-5.5') {
    payload.reasoning = { enabled: false };
  } else if (/sonnet|gemini-3\.8|gemini-4/.test(model)) {
    payload.max_tokens = Math.max(maxTokens, 2200);
  }
  return payload;
}

// Streams chat completion text deltas from OpenRouter via SSE.
async function streamCompletion({ model, messages, maxTokens, signal, onDelta }) {
  const key = getApiKey();
  if (!key) throw new Error('Add your OpenRouter API key in Settings first (or tap Demo to preview).');
  if (!navigator.onLine) throw new Error('You are offline. Looking needs a connection for OpenRouter.');

  const res = await fetch(`${API}/chat/completions`, {
    method: 'POST',
    signal,
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      'X-Title': 'Looking - Reality Lenses',
      'HTTP-Referer': window.location.origin || 'https://localhost',
    },
    body: JSON.stringify(buildRequestPayload({ model, messages, maxTokens })),
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => null);
    throw new Error(friendlyError(res.status, errBody));
  }

  if (!res.body) {
    const body = await res.json();
    const text = body?.choices?.[0]?.message?.content || '';
    if (text) onDelta(text);
    return text;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let nl;
    while ((nl = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line || line.startsWith(':')) continue; // OpenRouter keep-alive comments
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (payload === '[DONE]') return fullText;
      let parsed;
      try {
        parsed = JSON.parse(payload);
      } catch {
        continue;
      }
      if (parsed?.error) {
        throw new Error(parsed.error.message || 'OpenRouter stream error.');
      }
      const delta = parsed?.choices?.[0]?.delta?.content;
      if (typeof delta === 'string' && delta.length) {
        fullText += delta;
        onDelta(delta);
      }
    }
  }
  return fullText;
}

export async function testKey(key) {
  if (!navigator.onLine) throw new Error('You are offline.');
  const res = await fetch(`${API}/key`, {
    headers: { Authorization: `Bearer ${key.trim()}` },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || body?.error) throw new Error(friendlyError(res.status, body));
  return body?.data || {};
}

// =========================================================================
// STAGE 1: FAST STREAMING GLANCE
// Emits SUBJECT first, then each lens line one by one as soon as it arrives.
// =========================================================================
export async function streamGlance({
  photo,
  focus,
  lensSetId,
  coords,
  signal,
  onSubject,
  onLens,
}) {
  const set = getLensSet(lensSetId);
  const lensSpec = set.lenses
    .map((l) => `${l.key}: (${l.name}) ${l.brief}`)
    .join('\n');
  const formatExample = [
    'SUBJECT: Concise 2-5 word name of what the viewer focused on',
    ...set.lenses.map((l) => `${l.key}: One vivid, specific 9-16 word observation for ${l.name}`),
  ].join('\n');

  const prompt = [
    'You are Looking, a perceptive real-world lens guide helping a curious viewer see everyday reality more deeply.',
    describeFocus(focus),
    describeContext(coords),
    '',
    `View the scene through the "${set.name}" lens set:`,
    lensSpec,
    '',
    'Rules:',
    '- Be concrete and grounded in what is actually visible in the photo. No filler or clichés.',
    '- Keep every line punchy (9-16 words), surprising, and distinct from the other lenses.',
    '- Output ONLY these exact tagged lines in order, with no markdown, no bullets, and no extra commentary:',
    formatExample,
  ].join('\n');

  const validKeys = new Set(set.lenses.map((l) => l.key.toUpperCase()));
  let lineBuffer = '';
  let subject = '';
  const hooks = {};

  const processLine = (rawLine) => {
    const clean = rawLine.replace(/^\*+|\*+$/g, '').replace(/^[-•]\s*/, '').trim();
    if (!clean) return;
    const match = clean.match(/^([A-Za-z]+)\s*:\s*(.+)$/);
    if (!match) return;
    const tag = match[1].toUpperCase();
    const val = match[2].replace(/^["']|["']$/g, '').trim();
    if (!val) return;

    if (tag === 'SUBJECT' && !subject) {
      subject = val;
      onSubject?.(val);
      return;
    }
    // Match either single-letter key ("M") or full lens name ("MATHEMATICS")
    let key = validKeys.has(tag) ? tag : null;
    if (!key) {
      const byName = set.lenses.find((l) => l.name.toUpperCase() === tag);
      if (byName) key = byName.key;
    }
    if (key && !hooks[key]) {
      hooks[key] = val;
      onLens?.(key, val);
    }
  };

  await streamCompletion({
    model: getGlanceModel(),
    maxTokens: 420,
    signal,
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: prompt },
        { type: 'image_url', image_url: { url: photo } },
      ],
    }],
    onDelta(delta) {
      lineBuffer += delta;
      let nl;
      while ((nl = lineBuffer.indexOf('\n')) !== -1) {
        processLine(lineBuffer.slice(0, nl));
        lineBuffer = lineBuffer.slice(nl + 1);
      }
    },
  });

  if (lineBuffer.trim()) processLine(lineBuffer);
  return { subject: subject || 'Focused scene', hooks };
}

// =========================================================================
// STAGE 2: ON-DEMAND STREAMING DEEP DIVE + FOLLOW-UP THREADS
// =========================================================================
function splitDiveOutput(raw) {
  const lines = raw.split('\n');
  const bodyLines = [];
  const threads = [];
  for (const line of lines) {
    const m = line.trim().match(/^NEXT\s*:\s*(.+)$/i);
    if (m) {
      const q = m[1].trim();
      if (q) threads.push(q);
    } else if (!/^NEXT\s*:?$/i.test(line.trim())) {
      bodyLines.push(line);
    }
  }
  return {
    prose: bodyLines.join('\n').trim(),
    threads: threads.slice(0, 3),
  };
}

export async function streamDeepDive({
  photo,
  focus,
  subject,
  lensSetId,
  lensKey,
  hook,
  coords,
  signal,
  onUpdate,
}) {
  const lens = getLens(lensSetId, lensKey);
  const prompt = [
    `You are Looking, deepening a viewer's understanding of "${subject}" through the ${lens.name} lens.`,
    describeFocus(focus),
    describeContext(coords),
    hook ? `Initial glance observation: "${hook}"` : '',
    '',
    lens.deepPrompt,
    '',
    'Format rules:',
    '- Write 2 short, vivid, engaging paragraphs (about 110-160 words total) suitable for reading on a phone or listening aloud.',
    '- No markdown headings, no bullet lists, no asterisks—just clean prose paragraphs separated by a blank line.',
    '- Ground your explanation directly in what is visible in the photo.',
    '- Then, after a blank line, write exactly 3 clickable curiosity questions the viewer might want to explore next, each starting with "NEXT: " (under 12 words each).',
  ].filter(Boolean).join('\n');

  let raw = '';
  await streamCompletion({
    model: getDiveModel(),
    maxTokens: 650,
    signal,
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: prompt },
        { type: 'image_url', image_url: { url: photo } },
      ],
    }],
    onDelta(delta) {
      raw += delta;
      onUpdate?.(splitDiveOutput(raw));
    },
  });

  const final = splitDiveOutput(raw);
  onUpdate?.(final);
  return final;
}

export async function streamFollowUp({
  photo,
  subject,
  lensSetId,
  lensKey,
  previousProse,
  question,
  signal,
  onUpdate,
}) {
  const lens = getLens(lensSetId, lensKey);
  const prompt = [
    `The viewer is looking at "${subject}" through the ${lens.name} lens.`,
    `Earlier note: ${previousProse}`,
    '',
    `The viewer asks: "${question}"`,
    '',
    'Answer in 1-2 crisp, illuminating paragraphs (80-130 words), plain prose with no markdown or bullet lists, tailored to what is visible and good to listen to aloud.',
  ].join('\n');

  let raw = '';
  await streamCompletion({
    model: getDiveModel(),
    maxTokens: 420,
    signal,
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: prompt },
        { type: 'image_url', image_url: { url: photo } },
      ],
    }],
    onDelta(delta) {
      raw += delta;
      onUpdate?.(raw.trim());
    },
  });
  return raw.trim();
}

// =========================================================================
// BUILT-IN DEMO STREAM (works offline / without an API key for instant UX testing)
// =========================================================================
const DEMO_DATA = {
  lamesh: {
    subject: 'Coastal Live Oak & Spanish Moss',
    hooks: {
      L: '"Live" means evergreen—from Old English lifian, holding leaves all winter.',
      A: 'Gnarled boughs frame sunlit negative-space arches draped in silver-gray veils.',
      M: 'Limbs bifurcate in self-similar angles with a branching fractal dimension near 2.4.',
      E: 'Heavy horizontal limbs act as living cantilevers braced by dense tension wood.',
      S: 'Spanish moss is a rootless bromeliad absorbing rain and minerals through fuzzy scales.',
      H: 'Curved live oak knees framed the hulls of early warships like USS Constitution.',
    },
    dives: {
      L: {
        prose: 'We call this a "live" oak not because other oaks are dead, but because its leaves stay green through winter when northern oaks stand bare—preserving an older English sense of "live" meaning active or enduring. Its Latin name, Quercus virginiana, pairs the ancient Indo-European root for oak with Virginia, where European botanists first cataloged specimens from the coastal South.\n\nEven "Spanish moss" is a double misnomer: it is neither Spanish nor a true moss. French settlers joked that it resembled Spanish conquistadors’ beards, while Spanish settlers returned the favor by calling it "French wig."',
        threads: [
          'What is Spanish moss’s scientific name and its meaning?',
          'Why do so many coastal trees carry maritime metaphors?',
          'How did Indigenous languages name this oak?',
        ],
      },
      A: {
        prose: 'A mature live oak is a masterclass in chiaroscuro and negative space. Rather than reaching straight up like a pine, its limbs sweep outward in low calligraphic arcs, creating dark silhouettes that slice bright coastal light into layered chambers.\n\nHanging Tillandsia softens those bold contours with cool silver-green drapery, introducing vertical rhythm against the horizontal pull of the branches—a contrast painters of the American South returned to for over two centuries.',
        threads: [
          'Which painters famously studied Southern live oaks?',
          'How does morning vs. golden-hour light change this canopy?',
          'How could I sketch these branching arcs in 2 minutes?',
        ],
      },
      M: {
        prose: 'Look closely at how each limb divides into smaller limbs and twigs: the tree repeats a similar branching rule across scales, producing a natural fractal whose canopy fills space with an effective dimension around 2.4. That geometry balances maximum sunlight capture against wind drag.\n\nNotice also Leonardo da Vinci’s rule of trees: at most forks, the cross-sectional area of the parent branch roughly equals the sum of the cross-sectional areas of the daughter branches—an efficient vascular conservation law.',
        threads: [
          'Does Leonardo’s area rule hold on storm-twisted oaks?',
          'How is fractal dimension measured from a tree silhouette?',
          'What Fibonacci patterns appear in oak leaf arrangements?',
        ],
      },
      E: {
        prose: 'Extending a multi-ton wooden arm forty feet sideways without snapping is a serious structural feat. Live oaks accomplish it with interlocking grain and reaction wood: the upper side of a horizontal limb grows dense tension wood that pulls like a suspension cable, while the lower side resists compression.\n\nWhen hurricane winds strike, the low, wide profile drops the tree’s center of gravity and sheds gust loads by flexing rather than acting like a rigid mast—allowing these trees to stand for centuries on barrier islands.',
        threads: [
          'Why is live oak wood so unusually heavy and interlocking?',
          'How do its roots anchor against hurricane uplift?',
          'How have architects borrowed cantilevered tree geometry?',
        ],
      },
      S: {
        prose: 'Those silver festoons are Tillandsia usneoides—an epiphyte in the pineapple family, not a parasite. It takes no sap from the oak; instead, microscopic overlapping scales called trichomes drink rainwater, fog, and wind-blown dust right out of the air.\n\nMeanwhile, the furrowed oak bark creates a miniature hanging wetland where resurrection fern dries to a crisp brown in drought and unfurls bright green within hours of rain.',
        threads: [
          'How do trichome scales absorb water without roots?',
          'Does heavy Spanish moss ever harm the host tree?',
          'What wildlife nests inside Spanish moss curtains?',
        ],
      },
      H: {
        prose: 'For centuries, the natural curves of live oak branches were strategic timber. Shipbuilders prized the "knees"—the L-shaped junctions where trunk met bough—because their continuous grain made joints far stronger than straight lumber bolted together. Timber cut from Georgia and Florida barrier islands framed the hull of USS Constitution, helping earn the nickname "Old Ironsides."\n\nLong before shipyards, Timucua and other coastal communities gathered the sweet acorns and shaded villages beneath these same enduring groves.',
        threads: [
          'How did live oak timber help earn the name Old Ironsides?',
          'Why were Florida’s live oak preserves among early US federal reserves?',
          'How were live oak acorns prepared as food?',
        ],
      },
    },
  },
  naturalist: {
    subject: 'Coastal Live Oak & Spanish Moss',
    hooks: {
      I: 'Southern live oak (Quercus virginiana) draped with epiphytic Spanish moss.',
      E: 'A single canopy hosts lichens, resurrection fern, spiders, warblers, and bats.',
      A: 'Waxy rolled leaf margins conserve water against salt spray and summer glare.',
      T: 'Broad low limbs signal decades of wind-sculpted growth; old leaves drop in spring.',
    },
    dives: {},
  },
  atelier: {
    subject: 'Coastal Live Oak & Spanish Moss',
    hooks: {
      L: 'Dappled golden light filters through layered foliage onto cool shadowed bark.',
      F: 'Sweeping horizontal boughs anchor the frame while vertical moss softens the edges.',
      T: 'Deeply furrowed dark bark contrasts sharply with feathery silver-gray tendrils.',
      C: 'Try a 60-second gesture sketch drawing only the dark Y-shaped negative spaces.',
    },
    dives: {},
  },
};

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => {
    clearTimeout(t);
    reject(new DOMException('Aborted', 'AbortError'));
  }, { once: true });
});

export async function streamDemoGlance({ lensSetId, signal, onSubject, onLens }) {
  const pack = DEMO_DATA[lensSetId] || DEMO_DATA.lamesh;
  const set = getLensSet(lensSetId);
  await sleep(320, signal);
  onSubject?.(pack.subject);
  const hooks = {};
  for (const lens of set.lenses) {
    await sleep(170, signal);
    const val = pack.hooks[lens.key] || `Perceptive ${lens.name.toLowerCase()} note about this live oak canopy.`;
    hooks[lens.key] = val;
    onLens?.(lens.key, val);
  }
  return { subject: pack.subject, hooks };
}

export async function streamDemoDeepDive({ lensSetId, lensKey, signal, onUpdate }) {
  const pack = DEMO_DATA[lensSetId] || DEMO_DATA.lamesh;
  const lens = getLens(lensSetId, lensKey);
  const sample = pack.dives?.[lensKey] || {
    prose: `Through the ${lens.name} lens, this coastal live oak canopy reveals layers of hidden structure and story. ${pack.hooks[lensKey] || ''}\n\nConnect your OpenRouter API key in Settings to aim your real camera at anything around you—from a coffee cup or brick arch to a shell or oak leaf—and stream live insights in seconds.`,
    threads: [
      'How does this change in different weather or light?',
      'What subtle detail here do most people overlook?',
      'How does this connect to another lens?',
    ],
  };

  const words = sample.prose.split(' ');
  let built = '';
  for (let i = 0; i < words.length; i += 4) {
    await sleep(38, signal);
    built += (built ? ' ' : '') + words.slice(i, i + 4).join(' ');
    onUpdate?.({ prose: built, threads: [] });
  }
  await sleep(80, signal);
  onUpdate?.(sample);
  return sample;
}

export async function streamDemoFollowUp({ question, signal, onUpdate }) {
  const reply = `In live mode with your OpenRouter key, Looking sends "${question}" along with your frozen frame and lens context directly to your chosen deep-dive model and streams the answer right here—ready to read or listen to aloud.`;
  const words = reply.split(' ');
  let built = '';
  for (let i = 0; i < words.length; i += 4) {
    await sleep(35, signal);
    built += (built ? ' ' : '') + words.slice(i, i + 4).join(' ');
    onUpdate?.(built);
  }
  return reply;
}
