# Ask, chapter card, diagram, podcast
## Sub-features
Scopes (This chapter, Entire book, Chapter card, Book podcast), quick prompts, citations `[12.4]` as chips that jump to the passage, Keep the lesson, What was sent.
## How to get to it (user POV)
Ask in the reader top bar, or Ask on a selection.
## Driving it with eval/drive.mjs
`button.icon.ask`; question box `getByRole("textbox", { name: "Question" })`; send `getByRole("button", { name: "Ask", exact: true }).last()`; busy while a "Stop" button exists.
## Proof
Answer within 5 s, every citation id valid and clickable; no raw ids or prompt text shown; card under 6 s.
## Gotchas
Live calls cost money: cheap model, one at a time.
