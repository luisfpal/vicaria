# Library
## Sub-features
Covers, progress bars, sort, search, shelves, card menu (⋯), Thoughts/Lessons/Discover pills, setup card.
## How to get to it (user POV)
The first tab.
## Driving it with eval/drive.mjs
`tour`; covers are `a.book-card`, search `getByPlaceholder(/Search/)`.
## Proof
Covers load (img complete, naturalWidth > 0); search narrows instantly; 1,000 books stay fast (bench/run.mjs).
## Gotchas
The top bar hides the word mark when tabs do not fit (tight/tighter classes).
