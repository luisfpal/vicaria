# Highlights, notes, sticky notes, bookmarks, tags
## Sub-features
Selection toolbar (`.seltools`): colours, tag chips, Define, Translate, Ask, Note, Sticky, Bookmark, Copy, Share. Mark editor. Places lists them.
## How to get to it (user POV)
Long-press or select text in the reader.
## Driving it with eval/drive.mjs
`page.mouse.click(x, y, { clickCount: 3 })` on a `p[data-b]` selects a paragraph; then `.seltools button` by text.
## Proof
The mark persists after reload (IndexedDB ops), shows in Places, its tag shows in Ideas; Ask on a selection quotes it.
## Gotchas
The toolbar overflows on a phone; tags include Wiser domains.
