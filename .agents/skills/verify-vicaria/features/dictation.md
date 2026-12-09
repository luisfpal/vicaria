# Dictation
## Sub-features
Microphone in Ask, saved-prompt voice box, lesson voice. Engines: system recogniser (browser), Whisper base in a worker (browser without one), native Rust Whisper (apps).
## How to get to it (user POV)
The microphone button next to the question box.
## Driving it with eval/drive.mjs
`mouth(ctx, clips, [...])` then click the microphone, wait, click again; accuracy at scale: `ears/stt_bench.mjs` and the Rust `stt::tests::eval` on FLEURS clips (`ears/data`, `ears/data_norm`).
## Proof
Word error rate per language on the 80 clips (table in .meta/AUDIT_1.5.md D3), no empty result for audible speech, the language kept.
## Gotchas
transformers.js does not detect the language: pass it. Quiet audio is dropped by fixed gates.
