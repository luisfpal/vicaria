---
name: empirical-ui-testing
description: Mandatory empirical UI exploration, regression testing, scalability testing, and visual quality review for Vicaria changes before any commit or release.
---

# Empirical UI Testing for Vicaria

Never declare a UI, reader, navigation, graph, or data-rendering change complete based on compilation or unit tests alone. Every user-visible change must be exercised empirically against the built application in Playwright across desktop and mobile viewports, with screenshots visually inspected.

## 1. Build and Serve the Real App

Always test the production build (`app/dist`), not a mocked DOM:

```bash
cd app
npm run build
npx vite preview --port 4173 --strictPort
```

Check bundle budgets immediately after build (`initial_js_kb_gzip <= 40 KB`).

## 2. Four Mandatory Verification Modes

### A. UI Exploration
- Navigate across primary screens (`Library`, `Reader`, `Ideas`, `Places`, `Discover`, `Settings`, `Wiser`).
- Test both light and dark themes.
- Exercise interactive controls: chapter jumps, TOC drawer, Ask panel, Graph full-screen toggle, node selection, Settings sub-views, and Back button (`page.goBack()`).
- Assert zero uncaught `pageerror` or console errors.

### B. Regression Testing
- Every user-reported bug becomes a permanent test in `app/tests/` (unit) and/or `app/e2e/` (end-to-end).
- Specifically verify:
  - **Image integrity**: imported EPUB images render with `img.complete && img.naturalWidth > 0` and match original SHA-256 bytes.
  - **TOC and header sync**: when multiple subchapters share one spine section, scrolling or jumping to each subchapter updates both the reader header subtitle and the TOC `.on` highlight to the exact same title.
  - **Back button**: switching top-level tabs (`Ideas -> Discover -> Back`) returns to Library; leaving a Settings sub-view returns to Settings overview; Back closes open overlays (reader drawer, full-screen graph) before navigating away.
  - **Mobile chapter navigation**: on `390x844`, `.chapnav` buttons are at least `44px` tall, arrows (`←`, `→`) are never clipped, and `document.documentElement.scrollWidth <= window.innerWidth`.

### C. Scalability Testing
- Never test only with 1 to 3 items. Seed realistic long-term volumes:
  - Wiser: 300+ saved thoughts and 50+ lessons. Verify initial render stays fast, pagination/windowing caps initial DOM nodes, search filters instantaneously, and Today vs. Daily Review never duplicate the same card.
  - Library / Graph: 50+ to 1,000 books (`app/e2e/ideas.e2e.mjs` and `app/bench/budgets.json`). Verify layout budgets and label readability without overlap.

### D. Visual Quality Review
- Capture screenshots at both desktop (`1280x800`) and phone (`390x844`) viewports in dark and light mode.
- Open every screenshot with `read_file` and inspect for:
  - Overlapping or clipped labels (especially in Graph, `.chapnav`, and reader headers).
  - Ambiguous active/inactive button states (inactive buttons must never look selected).
  - Overflowing cards, misaligned icons, or broken safe-area spacing.

## 3. Honest Reporting Rule

Always distinguish clearly between:
- **Verified empirically in automated Chromium/WebKit Playwright** (with viewports and checks run), and
- **Requires real-device verification** (such as physical Android WebView microphone capture, native OS share sheets, or hardware Back gesture).
