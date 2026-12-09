# Discover: books and essays
## Sub-features
Search (Open Library, Gutenberg, Wikisource), suggested readings, open a file, save an essay by link or from the list, paste text; in the apps, a YouTube link saved as its transcript (src-tauri native_youtube_player).
## How to get to it (user POV)
The Discover tab.
## Driving it with eval/drive.mjs
`nativeNetwork(ctx, hosts)` to fetch like the apps; `eval/seed.mjs` saves the 16 essays and records the result in `out/profiles/seeded.json`.
## Proof
Every built-in essay saves with its real title and author and starts with the essay's own words (no site summary, ad line or wiki header); a YouTube talk with captions saves as prose in the spoken language; a podcast link is refused with a reason; on a phone the page does not raise the keyboard.
## Gotchas
Video links work only in the apps (the web version cannot reach YouTube's player API): drive them on the Android emulator (device tools) or the desktop app. Standard Ebooks needs its download token (late 2026); paulgraham.com refuses fast automated fetches.
