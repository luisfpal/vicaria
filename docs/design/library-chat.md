# Asking the whole library

The library holds books, articles, PDFs, posts, videos and podcasts. One chat answers from all of them, and any two can
be compared. This note says how it finds its evidence, and why.

## The rule

An answer rests on passages the reader saved, and each claim points at the passage it came from. When nothing saved
covers the question, the answer says so first. What the model knows from elsewhere is labelled as beyond the library.

## How a question is answered

1. **Plan** (`src/ai/library-ask.ts`). A short call to the reader's AI turns the question into search words, in the
   languages the library holds, and says which kind of question it is: find something, compare sources, or look over
   everything. If that call fails, the question's own words are used. Spoken conversations skip it to answer sooner.
2. **Search** (`src/ai/library-search.ts`, in a worker). Every passage of every item is scored by its words (BM25), with
   the title, author, tags and chapter as a smaller vote. Two more lists join it by reciprocal rank: closeness of
   meaning, for items that have on-device vectors, and the reader's own highlights. A cap per item keeps one long book
   from crowding out the rest; it is tighter for questions that compare.
3. **Answer** (`src/ai/ties.ts`). The model gets numbered passages and must quote them exactly. A comparison sorts each
   point into a real contradiction, different cases, or a different emphasis, because two sources that talk about
   different things are not disagreeing.
4. **Citations.** A number opens the paragraph it quotes. When an answer is copied or saved, numbers become titles.

## What leaves the device

The search runs on the device. The provider the reader chose gets the question, the last messages of that chat, the list
of titles, authors and tags, and the passages, notes and saved thoughts that fit. The privacy page says the same.

## How it is measured

`eval/library-ask.mjs` asks questions with known sources of a dumped library and counts how often they are found.
`tests/library-search.test.ts` holds the ranking rules; `e2e/library-chat.e2e.mjs` asks, reads and opens a citation.

## Known limits

- Search by meaning covers only the items that already have vectors, which today are the ones that have been opened.
- Models are weak at spotting contradictions, so the passages are always one tap away for the reader to judge.
