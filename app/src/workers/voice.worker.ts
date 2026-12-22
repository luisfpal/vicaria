// The Studio voice, off the page: loading the voice and making each sentence's audio never holds up reading.
import { serve } from "./rpc";
import { setupOrt, speak, warm } from "../models/supertonic";

setupOrt();
serve({
  warm: () => warm(),
  async speak(lang: string, text: string, rate: number, voice: string) { const r = await speak(lang, text, rate, voice); return { pcm: r.pcm, sampleRate: r.sampleRate }; },
});
