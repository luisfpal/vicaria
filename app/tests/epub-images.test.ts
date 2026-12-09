import { describe, it, expect } from "vitest";
import { zipSync, strToU8, strFromU8 } from "fflate";
import { parseEpub, sha256 } from "../src/core/epub";

// Minimal valid 1x1 PNG (red pixel) and minimal valid JPEG header bytes
const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41,
  0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
  0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d,
  0xb0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
]);

const JPEG_BYTES = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
  0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
  0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
]);

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function buildTestEpub(): Uint8Array {
  const inlineDataUri = `data:image/png;base64,${toBase64(PNG_BYTES)}`;
  const files: Record<string, Uint8Array> = {
    mimetype: strToU8("application/epub+zip"),
    "META-INF/container.xml": strToU8(
      `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`
    ),
    "OEBPS/content.opf": strToU8(`<?xml version="1.0"?>
      <package xmlns="http://www.idpf.org/2007/opf" version="3.0">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:title>Image Integrity Book</dc:title>
          <dc:creator>Test Author</dc:creator>
          <dc:language>en</dc:language>
        </metadata>
        <manifest>
          <item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
          <item id="img1" href="Images/Diagram One.PNG" media-type="application/octet-stream"/>
          <item id="img2" href="Images/photo.jpg" media-type="image/jpeg"/>
          <item id="svg1" href="Images/chart.svg" media-type="image/svg+xml"/>
        </manifest>
        <spine><itemref idref="ch1"/></spine>
      </package>`),
    "OEBPS/text/ch1.xhtml": strToU8(`<?xml version="1.0" encoding="utf-8"?>
      <html xmlns="http://www.w3.org/1999/xhtml">
        <body>
          <h1>Chapter One</h1>
          <p>First image with case mismatch and space:</p>
          <img src="../images/diagram%20one.png" alt="Diagram One"/>
          <p>Second JPEG image:</p>
          <img src="../Images/photo.jpg" alt="Photo"/>
          <p>Third external SVG image:</p>
          <img src="../Images/chart.svg" alt="Chart"/>
          <p>Fourth inline data URI image:</p>
          <img src="${inlineDataUri}" alt="Inline PNG"/>
          <p>Fifth inline vector SVG:</p>
          <svg viewBox="0 0 100 50"><rect x="2" y="2" width="96" height="46" fill="none" stroke="black"/><script>alert(1)</script></svg>
        </body>
      </html>`),
    "OEBPS/Images/Diagram One.PNG": PNG_BYTES,
    "OEBPS/Images/photo.jpg": JPEG_BYTES,
    "OEBPS/Images/chart.svg": strToU8(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><circle cx="10" cy="10" r="8"/><script>bad()</script></svg>`),
  };
  return zipSync(files, { level: 0 });
}

describe("EPUB image integrity pipeline", () => {
  it("preserves exact binary SHA-256 hashes for raster images, sniffs true MIME types, and keeps inline SVGs safely", async () => {
    const epub = buildTestEpub();
    const { doc, images } = await parseEpub(epub);

    const pngHash = await sha256(PNG_BYTES);
    const jpgHash = await sha256(JPEG_BYTES);

    // 1. Case-mismatched & URL-encoded PNG resolved cleanly with sniffed MIME type and identical SHA-256
    const pngKey = "OEBPS/Images/Diagram One.PNG";
    expect(images[pngKey]).toBeDefined();
    expect(doc.images[pngKey]).toBe("image/png");
    expect(await sha256(images[pngKey])).toBe(pngHash);

    // 2. JPEG preserved byte-for-byte
    const jpgKey = "OEBPS/Images/photo.jpg";
    expect(images[jpgKey]).toBeDefined();
    expect(doc.images[jpgKey]).toBe("image/jpeg");
    expect(await sha256(images[jpgKey])).toBe(jpgHash);

    // 3. External SVG preserved and sanitized (script stripped, circle kept)
    const svgKey = "OEBPS/Images/chart.svg";
    expect(images[svgKey]).toBeDefined();
    expect(doc.images[svgKey]).toBe("image/svg+xml");
    const svgText = strFromU8(images[svgKey]);
    expect(svgText).toContain("<circle");
    expect(svgText).not.toContain("<script");

    // 4. Inline base64 data URI decoded and preserved byte-for-byte
    const inlinePngKey = Object.keys(images).find(k => k.startsWith("__inline_img_"));
    expect(inlinePngKey).toBeDefined();
    expect(doc.images[inlinePngKey!]).toBe("image/png");
    expect(await sha256(images[inlinePngKey!])).toBe(pngHash);

    // 5. Inline vector SVG preserved as sanitized SVG image resource
    const inlineSvgKey = Object.keys(images).find(k => k.startsWith("__inline_svg_"));
    expect(inlineSvgKey).toBeDefined();
    expect(doc.images[inlineSvgKey!]).toBe("image/svg+xml");
    const inlineSvgText = strFromU8(images[inlineSvgKey!]);
    expect(inlineSvgText).toContain("<rect");
    expect(inlineSvgText).toContain("xmlns=\"http://www.w3.org/2000/svg\"");
    expect(inlineSvgText).not.toContain("<script");

    // All 5 images are referenced in section HTML
    const imgCount = (doc.sections[0].html.match(/<img\b/g) || []).length;
    expect(imgCount).toBe(5);
  });
});
