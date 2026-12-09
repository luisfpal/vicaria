# Reader
## Sub-features
Paged prose with blocks `[data-b]`, top bar (Contents, Search, Bookmark, Marks, Listen, Translate, Ask, Aa), chapter nav, notes margin.
## How to get to it (user POV)
Tap a cover.
## Driving it with eval/drive.mjs
`page.goto(base + "/book/<id>")`, wait for `[data-b]`. Buttons by aria-label: "Contents", "Search in this book", "Listen", "Translate chapter", "Text settings".
## Proof
Opens at the saved place; search finds whole words; panels close cleanly; no sideways scroll on a phone.
## Gotchas
The reading place is restored: scroll to top first when a journey needs the start.
