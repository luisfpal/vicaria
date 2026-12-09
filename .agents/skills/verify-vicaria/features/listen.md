# Listen (narration)
## Sub-features
Neural voice (Supertonic natively, Piper in the browser), system voice fallback, listen bar (-10 s, play, +15 s, speed, voice), highlight follows the voice, continues across chapters.
## How to get to it (user POV)
Listen in the reader top bar; Listen under an Ask answer; lessons.
## Driving it with eval/drive.mjs
`listen-essays` (text the voice gets, furniture, cuts, punctuation). Audio: `ears/narration.py pick` + Rust `tts::tests::eval` + `narration.py judge`.
## Proof
Nothing but the text is spoken; no cut inside a sentence; silence between sentences 0.35-0.7 s, at a comma <= 0.3 s; recogniser word errors under 5%.
## Gotchas
The text path: player.ts utterances() -> speechText() -> normalizeForSpeech() -> engine (Rust normalize_text adds a final stop). Supertonic clips carry ~0.5 s of silence at each end (measured 2026-12-06).
