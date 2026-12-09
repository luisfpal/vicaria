# Translate chapter, word lookup
## Sub-features
Translate menu (`.trmenu`), cached per book, chapter and language; Define / Translate popover for a selection.
## How to get to it (user POV)
The translate icon in the reader top bar; select a word.
## Driving it with eval/drive.mjs
`VIC_AI_KEY_FILE=... node eval/drive.mjs translate`.
## Proof
Progress visible within 0.5 s, first paragraph within 5 s, whole essay within 15 s, language kept on reopen.
## Gotchas
Measured 2026-12-06: 32 s for 19,464 characters, nothing shown meanwhile.
