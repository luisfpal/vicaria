# Library-Wide Persistent AI Chat Architecture

This document outlines the architecture for a persistent AI chat over a reader's entire Vicaria library (100 to 1,000+ books and articles).

## Core Principle

Library chat gathers a small, traceable set of local passages and sends only those passages and the thread context to the reader's chosen LLM provider. Books and threads stay on-device. Library evidence is the default and primary authority; external web research is an explicit, opt-in action displayed under a separate heading.

## Two-Stage Retrieval Architecture

1. **Coarse library router (worker-managed):** A compact lexical index covering normalized title, author, chapter headings, tags, reading state, and short summaries. Boosts exact title, author, tag, and chapter matches without loading full book passages into UI memory.
2. **Passage retrieval (authority layer):** Runs BM25/MiniSearch over passages from the top candidate books and sections, with a full lexical fallback when routing returns too few strong matches. When optional on-device embeddings are installed, fuses lexical and vector rankings via reciprocal-rank fusion (degrading gracefully to lexical search on constrained Android devices).
3. **Bounded metadata boosts:** Highlights, notes, and recently read books receive modest boosts that cannot override strong textual relevance on their own.

## Citations and Grounding

- Visible citation format: `[Book Title · Chapter]` (or `[Book Title]` when no chapter title exists), mapped internally to passage IDs so tapping any citation opens the exact passage.
- Every citation is validated against the passages actually sent to the model; ungrounded citations are dropped or flagged.
- Optional web research requires an explicit toggle and renders under a separate heading with web links, never mixed into the library evidence list.

## Persistent Threads and Refinement

- Threads are stored in IndexedDB with ID, title, timestamps, messages, citations, and retrieval settings (never API keys), included in backup/restore.
- Regenerating an answer creates a new version linked to the same prompt rather than overwriting history.
- Any cross-book synthesis can be saved as a Lesson or Mental Model link with durable passage references that remain valid even if the chat thread is later deleted.

## Phased Delivery

- **Phase 1 (zero new dependencies):** Reuse existing lexical search, passage IDs, worker boundary, and Lesson storage. Benchmark retrieval latency on the 1,000-book corpus on Android (target: under 100 ms local retrieval).
- **Phase 2 (optional semantic fusion):** Fuse on-device quantized embeddings when installed and add user-invoked cross-book mental model extraction with review before saving.
