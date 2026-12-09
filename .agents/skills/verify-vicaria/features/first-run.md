# First launch
## Sub-features
Empty library, daily thought card, on-device download offer, Add a book, Discover.
## How to get to it (user POV)
Install, open. Nothing else exists yet.
## Driving it with eval/drive.mjs
`node eval/drive.mjs first-run --profile fresh` (phone and desktop).
## Proof
One tap from the first screen opens a book or the file picker; the first screen is short (check: < 60 words).
## Gotchas
Nothing is imported automatically; e2e tests that assume a book must import one.
