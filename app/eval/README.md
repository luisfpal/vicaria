# eval: using the app the way a reader does, with evidence

Unit tests prove functions; `e2e/` proves flows do not break. `eval/` answers a different question: **is the app
good to use?** It drives the built app with a realistic library and gives the agent senses a screenshot lacks:

| sense | what it does | where |
|---|---|---|
| eyes | screenshots per step at phone and desktop size, light and dark; words on screen; sideways overflow | `drive.mjs`, `scenarios/tour.mjs` |
| mouth | a fake microphone: recorded speech is played into `getUserMedia`, one clip per recording the app starts | `lib/senses.mjs` `mouth` |
| ears, text | every sentence the voice is handed, in order, at full speed (no audio needed) | `lib/senses.mjs` `voiceTap` |
| ears, audio | the shipped voice engine renders text to WAV; silence, pitch at cuts, and a strong recogniser's word errors | `src-tauri` `tts::tests::eval`, `ears/narration.py` |
| dictation | real human recordings (FLEURS) through the shipped engines and candidates, word error rate per language | `ears/`, `src-tauri` `stt::tests::eval` |
| network | the installed apps fetch pages with no CORS limit; the runs do the same for chosen hosts | `lib/senses.mjs` `nativeNetwork` |

Every run leaves its evidence in `eval/out/runs/<time>-<scenario>-<form>-<scheme>/`: screenshots, the scenario's
JSON, `log.txt` (console errors, page errors, failed requests). A scenario's `checks` print PASS or FAIL and set the
exit code, so a check written against a bug fails until the bug is fixed.

## Setup (once)

```
cd app && npm ci && npx playwright install chromium
VIC_BASE=/vicaria/next/ npm run build
node bench/serve.mjs dist 47812 /vicaria/next &        # the built app at http://127.0.0.1:47812/vicaria/next
node eval/seed.mjs                                     # eval/out/profiles/seeded: 29 books, a reader's weeks, 16 essays
cd eval/ears && uv sync && uv run python fetch_fleurs.py 40 && uv run python make_clips.py
```

Optional environment: `VIC_MODELS` (a folder with `supertonic3/` and `whisper/` model files, served instead of
downloading), `VIC_AI_KEY_FILE` (a file holding an AI key, for scenarios that ask for real; the key goes only into
the run's own profile copy), `VIC_TTS_MODEL` (the Supertonic folder) for the narration audio.

## Run

```
node eval/drive.mjs tour --phone            # every screen; then look at each screenshot
node eval/drive.mjs tour --desktop --dark
node eval/drive.mjs first-run --profile fresh
node eval/drive.mjs listen-essays --desktop # what the voice says for each saved essay
VIC_AI_KEY_FILE=... node eval/drive.mjs talk          # spoken questions, live answers, timeline
VIC_AI_KEY_FILE=... node eval/drive.mjs translate     # live chapter translation, timings
```

Dictation (from `app/`):

```
node eval/ears/stt_bench.mjs base-q8-auto > eval/out/stt/base-q8-auto.json      # the browser path as shipped
DATA=data_norm node eval/ears/stt_bench.mjs small-q8-lang > eval/out/stt/small.json
(cd src-tauri && VIC_WHISPER=<whisper-base folder> VIC_STT_EVAL=$PWD/../eval/ears/data/es_419 \
  cargo test --release --lib stt::tests::eval -- --nocapture | grep STT_EVAL > ../eval/out/stt/native-es.txt)
cd eval/ears && uv run python stt_score.py ../out/stt/*.json && uv run python stt_score.py --native es_419:../out/stt/native-es.txt
```

Narration audio:

```
cd eval/ears && uv run python narration.py pick ../out/runs/<listen-essays run>/said.json ../out/tts/list.tsv
(cd ../../src-tauri && VIC_TTS_MODEL=<supertonic folder> VIC_TTS_EVAL=$PWD/../eval/out/tts/list.tsv VIC_TTS_OUT=$PWD/../eval/out/tts \
  cargo test --release --lib tts::tests::eval -- --nocapture)
uv run python narration.py judge ../out/tts ../out/tts/list.tsv
```

## Rules

- Exercise the real user path (buttons, the microphone, the network), never internal setters.
- Capture the action and the state after it; a screenshot is evidence only when it was looked at.
- Live AI runs cost money: one scenario at a time, DeepSeek's cheap model, spend noted in the run.
- A finding becomes a check in a scenario (or a unit test) before the fix, so the fix is proven, not claimed.
- Never weaken a check to pass. Targets come from people (audiobook pauses, conversation latency), not from
  what the app does today.
