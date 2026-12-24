# ملحقات ملف التثبيت: الأيقونة، صورة صفحة الختام، وقائمة أحجام ملفات البرنامج (يقرأها launcher.js قبل تبديل النسخة)
# الاستعمال: python3 make_assets.py <مجلد LavaPOS-<الإصدار>> <مجلد الناتج>
import io, json, pathlib, struct, sys
from PIL import Image, ImageDraw

SRC, OUT = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
OUT.mkdir(parents=True, exist_ok=True)
app = SRC / 'app'

# نفس صيغة stagePackage في app/server/routes/system.js
sizes = {p.relative_to(app).as_posix(): p.stat().st_size for p in sorted(app.rglob('*')) if p.is_file() and p.name != '.complete.json'}
assert 'server/main.js' in sizes and 'version.json' in sizes
ver = json.loads((app / 'version.json').read_text())['version']
(OUT / 'complete.json').write_text(json.dumps({'version': ver, 'sizes': sizes}, ensure_ascii=False))


# الأيقونة: الأحجام الصغيرة BMP (كل نوافذ ويندوز تقبلها) و256 بصيغة PNG
def dib(im):
    w, h = im.size
    px = im.convert('RGBA').transpose(Image.FLIP_TOP_BOTTOM).tobytes('raw', 'BGRA')
    row = ((w + 31) // 32) * 4
    return struct.pack('<IiiHHIIiiII', 40, w, h * 2, 1, 32, 0, len(px) + row * h, 0, 0, 0, 0) + px + b'\0' * (row * h)


ico = Image.open(app / 'public/img/icon.ico')
big = ico.ico.getimage(max(ico.ico.sizes())).convert('RGBA')
have = {s[0]: ico.ico.getimage(s).convert('RGBA') for s in ico.ico.sizes()}
items = []
for s in (16, 20, 24, 32, 40, 48, 64, 256):
    im = have.get(s) or big.resize((s, s), Image.LANCZOS)
    if s == 256:
        b = io.BytesIO(); im.save(b, 'PNG'); items.append((s, b.getvalue()))
    else:
        items.append((s, dib(im)))
off = 6 + 16 * len(items)
head = struct.pack('<HHH', 0, 1, len(items)); body = b''
for s, data in items:
    head += struct.pack('<BBBBHHII', s % 256, s % 256, 0, 0, 1, 32, len(data), off + len(body)); body += data
(OUT / 'setup.ico').write_bytes(head + body)

# صورة صفحة الختام (164×314 بضعف الدقة): لون البرنامج وفوقه شعاره
W, H, K = 328, 628, 2
side = Image.new('RGB', (W, H))
d = ImageDraw.Draw(side)
a, z = (5, 150, 105), (4, 92, 68)
for y in range(H):
    t = y / (H - 1)
    d.line([(0, y), (W, y)], fill=tuple(round(a[i] + (z[i] - a[i]) * t) for i in range(3)))
logo = big.resize((176, 176), Image.LANCZOS)
card = Image.new('RGBA', (W * K, W * K), (0, 0, 0, 0))
m = 56 * K
ImageDraw.Draw(card).rounded_rectangle((m, m, W * K - m, W * K - m), radius=52 * K, fill=(255, 255, 255, 38))
side.paste(card.resize((W, W), Image.LANCZOS), (0, 60), card.resize((W, W), Image.LANCZOS))
side.paste(logo, ((W - 176) // 2, 60 + (W - 176) // 2), logo)
side.save(OUT / 'side.bmp')
print(json.dumps({'version': ver, 'files': len(sizes), 'icon': len(items)}))
