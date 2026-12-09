# Talk (voice conversation)
## Sub-features
Orb, phases (Listening, Understanding, Thinking, Speaking), tap to interrupt, history saved to the chat.
## How to get to it (user POV)
Ask panel > Talk.
## Driving it with eval/drive.mjs
`VIC_AI_KEY_FILE=... node eval/drive.mjs talk` (clips q-en, q-en-pause, q-es, q-en-quiet).
## Proof
Each question heard whole, in its own language; first words of the reply within 2.5 s of the end of the turn; a thinking pause does not end the turn.
## Gotchas
In the browser it needs the dictation model; replies are long for speech.
