// Fast 16-bit PCM mono WAV encoder so synthesized neural speech plays through an HTML <audio> element.
// Unlike AudioContext.createBufferSource(), an active <audio> element registers with iOS/iPadOS/Android
// MediaSession and keeps reading aloud when the screen locks.

export function encodeWavBytes(pcm: Float32Array, sampleRate: number): Uint8Array {
  const n = pcm.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  v.setUint32(4, 36 + n * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  v.setUint32(16, 16, true); // PCM chunk size
  v.setUint16(20, 1, true); // PCM format
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true); // byte rate
  v.setUint16(32, 2, true); // block align
  v.setUint16(34, 16, true); // bits per sample
  writeStr(36, "data");
  v.setUint32(40, n * 2, true);
  const out = new Int16Array(buf, 44, n);
  for (let i = 0; i < n; i++) {
    const s = pcm[i];
    out[i] = s <= -1 ? -32768 : s >= 1 ? 32767 : Math.round(s * 32767);
  }
  return new Uint8Array(buf);
}

export function encodeWav(pcm: Float32Array, sampleRate: number): Blob {
  return new Blob([encodeWavBytes(pcm, sampleRate) as BlobPart], { type: "audio/wav" });
}
