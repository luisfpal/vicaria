# Discover: books and essays
## Sub-features
Search (Standard Ebooks, Open Library, Gutenberg), suggested readings, open a file, save an essay by link or from the list, paste text.
## How to get to it (user POV)
The Discover tab.
## Driving it with eval/drive.mjs
`nativeNetwork(ctx, hosts)` to fetch like the apps; `eval/seed.mjs` saves the 16 essays and records the result in `out/profiles/seeded.json`.
## Proof
Every built-in essay saves with its real title and author and opens; a Standard Ebooks book downloads as an EPUB; covers load.
## Gotchas
Standard Ebooks needs its download token (late 2026); paulgraham.com refuses fast automated fetches.
