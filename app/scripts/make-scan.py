# Makes tests/fixtures/old-scan.pdf, a scanned book of two pages in the two ways scanners write them: a photograph in
# JPEG 2000 (the Internet Archive) and black print in JBIG2 (copiers, libraries, journals). No page has text.
# Run: uv run --with pillow scripts/make-scan.py
import io, struct, sys
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw, ImageFont

W, H = 480, 640

def page(ground, ink, lines):
    im = Image.new("RGB", (W, H), ground); d = ImageDraw.Draw(im)
    for i, (size, s) in enumerate(lines):
        d.text((W // 2, 120 + i * 90), s, fill=ink, font=ImageFont.load_default(size), anchor="mm")
    return im

def jpx(im):
    out = io.BytesIO(); im.save(out, "JPEG2000", quality_mode="rates", quality_layers=[40]); return out.getvalue()

def jbig2(im):
    # one generic region holding the page as fax data (T.6), which the format allows and Pillow can write
    bits = ImageChops.invert(im.convert("L")).point(lambda v: 255 if v > 127 else 0).convert("1")  # 1 is black
    out = io.BytesIO(); bits.save(out, "TIFF", compression="group4", tiffinfo={278: H})
    tif = Image.open(io.BytesIO(out.getvalue())); (at,), (n,) = tif.tag_v2[273], tif.tag_v2[279]
    fax = out.getvalue()[at:at + n]
    part = lambda number, kind, data: struct.pack(">IBBBI", number, kind, 0, 1, len(data)) + data
    return part(0, 48, struct.pack(">IIIIBH", W, H, 0, 0, 0, 0)) + part(1, 38, struct.pack(">IIIIBB", W, H, 0, 0, 0, 1) + fax)

def pdf(images):
    objects, kids = [b"<< /Type /Catalog /Pages 2 0 R >>", b""], []
    def add(head, stream=None):
        objects.append(head if stream is None else head[:-2] + b" /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream"); return len(objects)
    for kind, data, space in images:
        x = add(b"<< /Type /XObject /Subtype /Image /Width %d /Height %d %s /Filter /%s >>" % (W, H, space, kind), data)
        c = add(b"<< >>", b"q %d 0 0 %d 0 0 cm /I Do Q" % (W, H))
        kids.append(add(b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 %d %d] /Resources << /XObject << /I %d 0 R >> >> /Contents %d 0 R >>" % (W, H, x, c)))
    objects[1] = b"<< /Type /Pages /Count %d /Kids [%s] >>" % (len(kids), b" ".join(b"%d 0 R" % k for k in kids))
    out, at = b"%PDF-1.5\n", []
    for i, o in enumerate(objects):
        at.append(len(out)); out += b"%d 0 obj\n" % (i + 1) + o + b"\nendobj\n"
    x = len(out)
    return out + b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1) + b"".join(b"%010d 00000 n \n" % a for a in at) + b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objects) + 1, x)

cover = page((150, 30, 30), (240, 200, 120), [(34, "AN OLD BOOK"), (20, "photographed page by page")])
text = page((255, 255, 255), (0, 0, 0), [(30, "CHAPTER ONE"), (20, "in which nothing is text"), (20, "and all of it is ink")])
Path(__file__).parent.joinpath("../tests/fixtures/old-scan.pdf").resolve().write_bytes(pdf([(b"JPXDecode", jpx(cover), b""), (b"JBIG2Decode", jbig2(text), b"/ColorSpace /DeviceGray /BitsPerComponent 1")]))
