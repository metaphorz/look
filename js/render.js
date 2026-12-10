// Safe rich rendering for Look:
// - Inline ($...$) and display ($$...$$) LaTeX via KaTeX, with plain-text fallback.
// - Strict allowlist SVG sanitizer for fast AI-generated schematic diagrams.
// - Speech-friendly LaTeX cleaner so Read Aloud speaks math naturally.

const SVG_NS = 'http://www.w3.org/2000/svg';

const ALLOWED_SVG_TAGS = new Set([
  'svg', 'g', 'path', 'line', 'rect', 'circle', 'ellipse',
  'polygon', 'polyline', 'text', 'tspan', 'defs', 'marker',
  'lineargradient', 'radialgradient', 'stop', 'title',
]);

const ALLOWED_SVG_ATTRS = new Set([
  'viewbox', 'width', 'height', 'preserveaspectratio',
  'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry',
  'd', 'points', 'fill', 'fill-opacity', 'fill-rule',
  'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'stroke-opacity',
  'opacity', 'transform', 'font-size', 'font-family', 'font-weight', 'font-style',
  'text-anchor', 'dominant-baseline', 'dx', 'dy',
  'id', 'markerwidth', 'markerheight', 'refx', 'refy', 'orient', 'markerunits',
  'marker-end', 'marker-start', 'offset', 'stop-color', 'stop-opacity',
  'gradientunits',
]);

const CANONICAL_SVG_ATTR = {
  viewbox: 'viewBox',
  preserveaspectratio: 'preserveAspectRatio',
  markerwidth: 'markerWidth',
  markerheight: 'markerHeight',
  refx: 'refX',
  refy: 'refY',
  markerunits: 'markerUnits',
  gradientunits: 'gradientUnits',
};

function isSafeAttrValue(name, value) {
  const v = String(value || '').trim();
  if (!v) return false;
  if (/javascript\s*:|data\s*:|expression\s*\(/i.test(v)) return false;
  // Only allow local fragment references like url(#arrow), never remote URLs.
  if (/url\s*\(/i.test(v) && !/^url\(\s*#[A-Za-z0-9_-]+\s*\)$/i.test(v)) return false;
  if (name === 'id' && !/^[A-Za-z0-9_-]+$/.test(v)) return false;
  return true;
}

function cloneSafeSvgNode(node, doc) {
  if (node.nodeType === Node.TEXT_NODE) {
    return doc.createTextNode(node.nodeValue || '');
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return null;

  const tagLower = node.localName.toLowerCase();
  if (!ALLOWED_SVG_TAGS.has(tagLower)) return null;

  const canonicalTag = tagLower === 'lineargradient'
    ? 'linearGradient'
    : tagLower === 'radialgradient'
      ? 'radialGradient'
      : tagLower;

  const el = doc.createElementNS(SVG_NS, canonicalTag);
  for (const attr of Array.from(node.attributes)) {
    const key = attr.name.toLowerCase();
    if (!ALLOWED_SVG_ATTRS.has(key)) continue;
    if (!isSafeAttrValue(key, attr.value)) continue;
    el.setAttribute(CANONICAL_SVG_ATTR[key] || key, attr.value);
  }
  for (const child of Array.from(node.childNodes)) {
    const clean = cloneSafeSvgNode(child, doc);
    if (clean) el.appendChild(clean);
  }
  return el;
}

// Parses and sanitizes an SVG string into a safe DOM <svg> element (or null if invalid).
export function buildSafeSvg(rawSvg) {
  const str = String(rawSvg || '').trim();
  const start = str.indexOf('<svg');
  const end = str.lastIndexOf('</svg>');
  if (start < 0 || end < start) return null;
  const slice = str.slice(start, end + 6);

  let parsed;
  try {
    parsed = new DOMParser().parseFromString(slice, 'image/svg+xml');
  } catch {
    return null;
  }
  if (!parsed || parsed.querySelector('parsererror')) return null;
  const root = parsed.documentElement;
  if (!root || root.localName.toLowerCase() !== 'svg') return null;

  const clean = cloneSafeSvgNode(root, document);
  if (!clean) return null;

  if (!clean.getAttribute('viewBox')) {
    const w = parseFloat(clean.getAttribute('width')) || 320;
    const h = parseFloat(clean.getAttribute('height')) || 190;
    clean.setAttribute('viewBox', `0 0 ${w} ${h}`);
  }
  clean.removeAttribute('width');
  clean.removeAttribute('height');
  clean.setAttribute('role', 'img');
  clean.classList.add('diagram-svg');
  return clean;
}

function renderKatexFragment(expr, displayMode) {
  const wrap = document.createElement(displayMode ? 'div' : 'span');
  wrap.className = displayMode ? 'math-block' : 'math-inline';
  const trimmed = expr.trim();
  if (!trimmed) return wrap;

  if (typeof window !== 'undefined' && window.katex?.render) {
    try {
      window.katex.render(trimmed, wrap, {
        displayMode,
        throwOnError: false,
        strict: 'ignore',
        trust: false,
      });
      return wrap;
    } catch {
      // Fall back to clean monospace math below.
    }
  }
  const code = document.createElement('code');
  code.className = 'math-fallback';
  code.textContent = trimmed;
  wrap.appendChild(code);
  return wrap;
}

// Appends text with inline $...$ and \(...\) LaTeX safely into a parent element.
export function appendInlineMath(parent, text) {
  const str = String(text || '');
  // Match closed $...$ (not $$ and not currency like "$5") or \(...\)
  const re = /(\\\((.+?)\\\)|\$(?!\s)([^$\n]+?)(?<!\s)\$)/g;
  let last = 0;
  let m;
  while ((m = re.exec(str)) !== null) {
    const expr = m[2] ?? m[3];
    // Skip plain dollar prices like "$100" when followed immediately by space/word without math ops
    if (m[3] !== undefined && /^\d[\d,.]*$/.test(expr.trim())) {
      continue;
    }
    if (m.index > last) {
      parent.appendChild(document.createTextNode(str.slice(last, m.index)));
    }
    parent.appendChild(renderKatexFragment(expr, false));
    last = m.index + m[0].length;
  }
  if (last < str.length) {
    parent.appendChild(document.createTextNode(str.slice(last)));
  }
}

// Renders paragraphs + display math blocks ($$...$$ or \[...\]) safely into container.
export function renderRichProse(container, text, streaming = false) {
  container.replaceChildren();
  const raw = String(text || '').trim();
  if (!raw) {
    if (streaming) {
      const p = document.createElement('p');
      p.className = 'streaming-cursor';
      p.textContent = 'Looking deeper';
      container.appendChild(p);
    }
    return;
  }

  // Split out display math blocks $$...$$ or \[...\] while preserving surrounding prose.
  const blockRe = /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\])/g;
  const segments = [];
  let last = 0;
  let m;
  while ((m = blockRe.exec(raw)) !== null) {
    if (m.index > last) segments.push({ type: 'prose', text: raw.slice(last, m.index) });
    const inner = m[0].startsWith('$$') ? m[0].slice(2, -2) : m[0].slice(2, -2);
    segments.push({ type: 'display-math', expr: inner });
    last = m.index + m[0].length;
  }
  if (last < raw.length) {
    segments.push({ type: 'prose', text: raw.slice(last) });
  }

  let lastEl = null;
  for (const seg of segments) {
    if (seg.type === 'display-math') {
      const block = renderKatexFragment(seg.expr, true);
      container.appendChild(block);
      lastEl = block;
    } else {
      const paragraphs = seg.text
        .split(/\n{2,}/)
        .map((p) => p.trim())
        .filter(Boolean);
      for (const para of paragraphs) {
        const p = document.createElement('p');
        appendInlineMath(p, para);
        container.appendChild(p);
        lastEl = p;
      }
    }
  }

  if (streaming && lastEl && lastEl.tagName === 'P') {
    lastEl.classList.add('streaming-cursor');
  }
}

// Converts LaTeX expressions into natural spoken English for Read Aloud.
export function cleanMathForSpeech(text) {
  let s = String(text || '');
  // Expand common LaTeX constructs before stripping delimiters
  s = s.replace(/\\frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, '$1 over $2');
  s = s.replace(/\\sqrt\s*\{([^{}]+)\}/g, 'square root of $1');
  const map = [
    [/\\approx/g, ' approximately '],
    [/\\sim/g, ' about '],
    [/\\times/g, ' times '],
    [/\\cdot/g, ' times '],
    [/\\div/g, ' divided by '],
    [/\\pm/g, ' plus or minus '],
    [/\\le(?:q)?/g, ' less than or equal to '],
    [/\\ge(?:q)?/g, ' greater than or equal to '],
    [/\\neq/g, ' not equal to '],
    [/\\infty/g, ' infinity '],
    [/\\pi\b/g, ' pi '],
    [/\\phi\b|\\varphi\b/g, ' phi '],
    [/\\theta\b/g, ' theta '],
    [/\\alpha\b/g, ' alpha '],
    [/\\beta\b/g, ' beta '],
    [/\\gamma\b/g, ' gamma '],
    [/\\lambda\b/g, ' lambda '],
    [/\\Delta\b/g, ' delta '],
    [/\\sin\b/g, ' sine '],
    [/\\cos\b/g, ' cosine '],
    [/\\tan\b/g, ' tangent '],
    [/\\ln\b/g, ' natural log of '],
    [/\\log\b/g, ' log of '],
    [/\\circ/g, ' degrees'],
    [/\^2\b/g, ' squared'],
    [/\^3\b/g, ' cubed'],
    [/\^\{([^{}]+)\}/g, ' to the power of $1'],
    [/_\{([^{}]+)\}/g, ' $1'],
    [/_([A-Za-z0-9])/g, ' $1'],
  ];
  for (const [pattern, repl] of map) s = s.replace(pattern, repl);

  // Strip remaining LaTeX commands, braces, and math delimiters
  s = s.replace(/\\(?:text|mathrm|mathbf|mathit)\s*\{([^{}]+)\}/g, '$1');
  s = s.replace(/\\[A-Za-z]+/g, ' ');
  s = s.replace(/\$\$|\\\(|\\\)|\\\[|\\\]|\$/g, ' ');
  s = s.replace(/[{}]/g, '');
  return s.replace(/\s+/g, ' ').trim();
}
