# Looking — Reality Lenses

A mobile-first web app (PWA) that turns your phone's camera into a lens on reality. Freeze and focus on anything in front of you to see crisp, streaming insights through **LAMESH** (*Language, Art, Mathematics, Engineering, Science, Humanities*)—or switch to **Naturalist** or **Atelier** lenses—then tap any card for an on-demand deep dive or listen aloud.

Built in the spirit of Preserve Walks: plain HTML, CSS, and ES modules with no build step, installable from Safari or Chrome via **Add to Home Screen**, using your own OpenRouter key stored only on your device.

## How timing stays fast

1. **Freeze & Focus**: Tap anywhere on the live camera (or the shutter button) to lock onto that exact spot, passing the tapped coordinates to the vision model.
2. **Stage 1 — Streaming Glance (~1–2s)**: Sends a compact frame (`576px` default, configurable in Settings) to a fast vision model via OpenRouter with `stream: true`, emitting the subject title and each lens hook line-by-line so cards appear as soon as each line arrives.
3. **Stage 2 — On-Demand Deep Dive**: Rich two-paragraph explorations and clickable follow-up threads only run when you tap a lens card, streaming word-by-word and caching locally on the capture.

## Local preview

```sh
python3 tools/dev_server.py --port 8124
```

Then open `http://127.0.0.1:8124/` in your browser. When running locally via `tools/dev_server.py`, it reads `OPENROUTER_API_KEY` from `~/code/.env` or `~/.env` on loopback only (the key is never written into the codebase). On phones or GitHub Pages, paste your OpenRouter key in **Settings**.

- Tap **Demo** to test the full Freeze & Focus → streaming LAMESH → Deep Dive → Read Aloud flow immediately even without an API key.
- Open **Settings** to switch Glance/Deep Dive models, frame size, or speech speed.

## Installing on iPhone / Android

Browsers require **HTTPS** for live camera access (`getUserMedia`) on phones (`localhost` is exempt for desktop testing). Publishing this folder on GitHub Pages gives HTTPS automatically; then open it in Safari (iPhone) or Chrome (Android) and choose **Add to Home Screen**.

## Adding more lens sets

Edit `js/lenses.js` and add another object to `LENS_SETS`. It automatically appears in the top lens-set switcher and works on both live and already-frozen frames.
