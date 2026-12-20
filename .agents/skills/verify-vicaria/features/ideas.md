# Ideas
## Sub-features
Tree (default): disciplines, mental models, the reader's passages from every book and article; ties from a
highlight's sheet (Ideas chip), the reader's own models ("Add ... as your own model" in the picker, branch "Your
models"), AI suggestions kept or rejected, "Where do these disagree?" under a model with passages from two or more sources; with nothing tied, the catalog of 81 models by discipline; per-model persistent multi-thread Studio drawer with rich Markdown/KaTeX, Skills lenses, Voice Picker, and Talk. List: by topic, author or title, a filter per kind (books, articles,
PDFs, videos, podcasts, posts). Graph: tags shared across what the reader read, typed links, Suggest links with AI,
full screen, drag nodes. Chat: full-canvas Library Brain conversation borrowing from every book, essay, post, highlight, mental model, accepted graph link, and saved thought, with persistent multi-thread history, branching, Saved Prompts (Skills) lenses, clickable `[Book]` citations, on-the-spot Voice Picker (OpenAI gpt-4o-mini-tts bilingual voices, offline Studio voices, neutral device voices), dictation, and hands-free Talk voice orb.
## How to get to it (user POV)
The Ideas tab; ties start from a highlight's sheet in the reader.
## Driving it with eval/drive.mjs
`every-view --phone`; `ideas-chat --phone --dark` and `ideas-chat --desktop --dark`; `e2e/tree.e2e.mjs` and `e2e/mixed.e2e.mjs` (8 items of 6 kinds, English and Spanish). The
graph is a sigma.js canvas (WebGL, swiftshader in headless runs).
## Proof
The search names what is there ("Search 29 books and 16 articles"), never "books" over articles; a passage from an
article says Article in the tree; dragging a node moves it (mouse and touch) and leaves the others; no control or
placeholder is clipped on a phone.
## Gotchas
The view is kept per tab (sessionStorage vic:ideas): a test must click the view it reads. With three or more
disciplines the tree starts folded.
