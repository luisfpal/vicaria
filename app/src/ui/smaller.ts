// A picture as large as a reader needs it: pages carry photographs and screenshots of several megabytes, and twenty of
// them in one article would fill a phone, a backup and the way to the next device. What cannot be drawn stays as it came.
const WIDE = 1600, LIGHT = 200_000;

export async function smaller(bytes: Uint8Array): Promise<Uint8Array> {
  const moves = bytes[0] === 0x47 || bytes[0] === 0x3c; // GIF, SVG
  if (bytes.length < LIGHT || moves || typeof createImageBitmap === "undefined") return bytes;
  try {
    const bmp = await createImageBitmap(new Blob([bytes as BlobPart])), k = Math.min(1, WIDE / bmp.width);
    const c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    const x = c.getContext("2d")!; x.imageSmoothingQuality = "high";
    x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); // black lines on nothing are drawn for a white page
    x.drawImage(bmp, 0, 0, c.width, c.height); bmp.close();
    const as = (type: string) => new Promise<Blob | null>(ok => c.toBlob(ok, type, 0.85));
    let out = await as("image/webp"); if (out?.type !== "image/webp") out = await as("image/jpeg"); // Safari writes no WebP
    c.width = c.height = 0;
    return out && out.size < bytes.length * 0.9 ? new Uint8Array(await out.arrayBuffer()) : bytes;
  } catch { return bytes; }
}

// for the web app, which may read a picture only where its site allows it
export async function webPicture(url: string): Promise<Uint8Array | null> {
  for (let left = 2; ; left--) {
    const r = await fetch(url, { signal: AbortSignal.timeout(15000), referrerPolicy: "no-referrer" });
    if (r.ok) return smaller(new Uint8Array(await r.arrayBuffer()));
    if (r.status !== 429 || !left) return null;
    await new Promise(ok => setTimeout(ok, 1000 * Math.min(20, Number(r.headers.get("retry-after")) || 5))); // Wikipedia gives a browser a few at a time
  }
}
