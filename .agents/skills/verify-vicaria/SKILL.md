---
name: verify-vicaria
description: Prove a Vicaria change works by using the built app the way a reader does (reader, listen, dictation, talk, ask, translate, discover, settings), with a fake microphone, a tap on what the voice says, real AI calls when needed, and evidence on disk. Use before calling any user-visible change done, when a bug is reported, and for any review of how the app feels.
---

# Verify Vicaria like a reader

A change is done when its feature's journey below runs on the built app and its evidence shows the result a reader
would notice: heard text, timings, screenshots that were looked at, word error rates. "It compiles" and "the unit
tests pass" are not evidence of anything a reader sees.

## Launch

```
cd app && VIC_BASE=/vicaria/next/ npm run build
node bench/serve.mjs dist 47812 /vicaria/next      # leave running (background); ready when the URL answers 200
node eval/seed.mjs                                 # once per build of the demo state; ~3 min with the essays
```

## Doctor (run first when anything looks off)

```
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:47812/vicaria/next/   # 200
ls app/eval/out/profiles/seeded >/dev/null && echo seeded                       # profile exists
grep -o '"version": "[^"]*"' app/package.json; ls -la app/dist/index.html         # the build you think you test
```

A server left from another session may serve an old `dist`: rebuild, restart it, then rerun.

## Drive

`node eval/drive.mjs <scenario> [--phone|--desktop] [--dark] [--profile seeded|fresh|<dir>]`, scenarios in
`app/eval/scenarios/`. Each run copies the seeded profile, so runs never disturb each other; two runs may go in
parallel. Write a new scenario for a new journey (export default + `checks`), in the shape of the existing ones.
Selectors: ARIA roles and names (`getByRole("button", { name: "Listen" })`), the classes in the feature files below.

Senses (`app/eval/lib/senses.mjs`): `mouth` (fake microphone with clips from `eval/ears/clips`), `voiceTap` (every
sentence the voice is handed), `nativeNetwork` (no CORS, as the installed apps), `localModels` (VIC_MODELS), `aiKey`
(VIC_AI_KEY_FILE; cheap model, note the spend). Audio quality and dictation accuracy: `app/eval/README.md`.

## Evidence

`app/eval/out/runs/<time>-<scenario>-<form>-<scheme>/`: numbered screenshots, scenario JSON, `log.txt`. Open every
screenshot you cite. Report numbers with their unit and the run folder. Proof standard: the real user path (taps,
microphone, network), the action and the state after it, side effects checked (stored data, cached translation),
mocks only at a real boundary (the microphone, a site's CORS). Label claims Verified (ran here), Inferred, Unknown.
What this cannot show: real phone speakers and microphones, the Android WebView, iOS Safari, battery. Say so.

## Cleanup

Runs remove their profile copy and keep the evidence. Stop the server you started (by its task, never by process
name). `eval/out/` is ignored by git; delete old runs when they are no longer cited.

## Feature map

One file per feature in `features/`: what it is, how a reader gets there, how to drive it, the end state that proves
it, gotchas. Read the file for the feature you touch; update it when the feature changes.
