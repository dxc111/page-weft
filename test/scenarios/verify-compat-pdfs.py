"""Final-PDF oracle for visual-compat.acceptance.ts (Poppler + Pillow + pdfplumber).
Run with the PAGEWEFT_COMPAT_OUTPUT directory. DOM geometry is not a paint oracle.
"""
from pathlib import Path
import json, logging, subprocess, sys
from PIL import Image
import pdfplumber
logging.getLogger('pdfminer').setLevel(logging.ERROR)
root = Path(sys.argv[1])
expected = ['composite-tall'] + [f'float-{side}-{angle}' for side in ['left', 'right'] for angle in [-15, 15, 30]]
colors = [(232, 45, 45), (0, 168, 79), (20, 106, 227), (241, 188, 19)]
results = []
for name in expected:
    file = root / f'{name}.pdf'
    with pdfplumber.open(file) as pdf:
        images = sum(len(p.images) for p in pdf.pages)
        assert images > 0, f'{name}: missing PDF image object'
        text = ''.join(p.extract_text() or '' for p in pdf.pages)
        if name == 'composite-tall':
            assert text.count('TALL') == 1 and text.count('AFTER') == 1
        else:
            for i in range(10):
                assert text.count(f'BODY_{i}') == 1, f'{name}: lost/duplicated BODY_{i}'
        pages = len(pdf.pages)
    prefix = root / name
    subprocess.run(['pdftoppm', '-r', '96', '-png', str(file), str(prefix)], check=True, capture_output=True)
    counts = [0] * 4
    bounds = [None] * 4
    for png in sorted(root.glob(f'{name}-*.png')):
        image = Image.open(png).convert('RGB')
        for y in range(image.height):
            for x in range(image.width):
                color = image.getpixel((x, y))
                for i, target in enumerate(colors):
                    if all(abs(a-b) < 12 for a, b in zip(color, target)):
                        counts[i] += 1
                        # Every colored band must stay clear of the physical page edge.
                        assert x > 5 and y > 5 and x < image.width-6 and y < image.height-6, f'{name}: clipped at page edge'
                        break
    assert min(counts) > 100, f'{name}: missing visible marker band: {counts}'
    assert max(counts) / min(counts) < 1.2, f'{name}: a marker band is cropped: {counts}'
    results.append({'pdf': file.name, 'pages': pages, 'imageObjects': images, 'markerPixels': counts, 'passed': True})
static_media = root / 'static-media.pdf'
if static_media.exists():
    with pdfplumber.open(static_media) as pdf:
        assert 'STATIC MEDIA TITLE' in ''.join(p.extract_text() or '' for p in pdf.pages)
        assert any(link.get('uri') == 'https://example.org/watch' for p in pdf.pages for link in p.hyperlinks)
        assert sum(len(p.images) for p in pdf.pages) > 0
        results.append({'pdf': static_media.name, 'pages': len(pdf.pages), 'passed': True})
(root / 'pdf-visual-check.json').write_text(json.dumps(results, indent=2))
print(json.dumps(results, indent=2))
