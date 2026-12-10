# Look — Reality Lenses

A mobile-first web app (PWA) that turns your phone's camera into a lens on reality. Freeze and focus on anything in front of you to see crisp, streaming insights through **AS** (*Art* — visual & literary; *Science* — natural, mathematical, computing, statistics & technology) or **LAMESH** (*Language, Art, Mathematics, Engineering, Science, Humanities*)—then tap any card for an on-demand deep dive (with KaTeX math and inline SVG diagrams) or listen aloud.

Built in the spirit of Preserve Walks: plain HTML, CSS, and ES modules with no build step, installable from Safari or Chrome via **Add to Home Screen**, using your own OpenRouter key stored only on your device.

## How timing stays fast

1. **Pinch to Zoom & Freeze**: Pinch in or out on the live camera until the subject fills the view, then tap anywhere on the screen or press the round shutter button to freeze that exact zoomed crop and start the AI.
2. **Stage 1 — Streaming Glance (~1–1.6s)**: Sends the compact framed image (`576px` default, configurable in Settings) to a fast vision model via OpenRouter with `stream: true` and latency routing, emitting the subject title and each lens hook line-by-line so cards appear as soon as each line arrives.
3. **Stage 2 — On-Demand Deep Dive**: Rich two-paragraph explorations and clickable follow-up threads only run when you tap a lens card, streaming word-by-word and caching locally on the capture.

## Local preview

```sh
python3 tools/dev_server.py --port 8124
```

Then open `http://127.0.0.1:8124/` in your browser. When running locally via `tools/dev_server.py`, it reads `OPENROUTER_API_KEY` from `~/code/.env` or `~/.env` on loopback only (the key is never written into the codebase). On phones or GitHub Pages, paste your OpenRouter key in **Settings**.

- Tap **Demo** to test the full Freeze & Focus → streaming LAMESH → Deep Dive → Read Aloud flow immediately even without an API key.
- Open **Settings** to switch Glance/Deep Dive models, frame size, or speech speed.

## Installing on iPhone / Android

Open **https://metaphorz.github.io/look/** in Safari (iPhone) or Chrome (Android) and choose **Add to Home Screen** before pasting your OpenRouter key in **Settings**. (Browsers require HTTPS for live camera access on phones, which GitHub Pages provides automatically.)

## Adding more lens sets

Edit `js/lenses.js` and add another object to `LENS_SETS` (or move `Naturalist` / `Atelier` back from `ARCHIVED_LENS_SETS`). It automatically appears in the top lens-set switcher and works on both live and already-frozen frames.
