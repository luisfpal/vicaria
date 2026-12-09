# Settings: AI provider and model
## Sub-features
Provider select, key field (provider guessed from the key), Check the key, model, local tools.
## How to get to it (user POV)
Settings > Ask about your books.
## Driving it with eval/drive.mjs
`aiKey(ctx)` for a real key; mock `/models` with `ctx.route` for providers you have no key for.
## Proof
With a key, the models the key can use are listed by name without typing; picking one is used by the next question.
## Gotchas
DeepSeek /models returns names, context and input modalities.
