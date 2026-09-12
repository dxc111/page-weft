from pathlib import Path
import json, logging, sys
import pdfplumber
logging.getLogger('pdfminer').setLevel(logging.ERROR)
root = Path(sys.argv[1])
results = []
expected_names = {f'{name}-{mode}' for name in ['invoice', 'research-report', 'expense-dashboard'] for mode in ['node', 'snapshot']}
expected_names |= {'invoice-cli', 'dashboard-inert-node', 'dashboard-inert-snapshot', 'invoice-fallback-node'}
assert {p.stem for p in root.glob('*.pdf')} == expected_names
for file in sorted(root.glob('*.pdf')):
    with pdfplumber.open(file) as pdf:
        pages = [page.extract_text() or '' for page in pdf.pages]
        text = '\n'.join(pages)
        image_count = sum(len(page.images) for page in pdf.pages)
        if file.stem.startswith('dashboard-inert'):
            markers = ['DASHBOARD-PENDING', 'Awaiting data']
            assert 'DASHBOARD-READY' not in text
        elif file.stem.startswith('invoice-fallback'):
            markers = ['INVOICE-BODY', 'LOGO-UNAVAILABLE']
        else:
            name = next(name for name in ['invoice','research-report','expense-dashboard'] if file.stem.startswith(name))
            markers = json.loads((root / f'{name}-request.json').read_text())['markers']
            if name == 'expense-dashboard':
                markers += ['Expense dashboard run 1','Reviewed by Alex','Design 120','Research 240','Support 360']
                assert image_count == 1, 'Canvas must survive in the PDF as an image'
                assert 'run 2' not in text and 'DASHBOARD-PENDING' not in text
            if name == 'invoice':
                assert 'INVOICE-TOTAL' in pages[-1]
                assert text.count('25.00') == 64 and text.count('1600.00') == 1
                for page in pages:
                    if 'SKU-' in page: assert 'Item Description Qty Amount' in page
            if name == 'research-report':
                assert len(pages) == 4
                assert 'METHOD-NOTE' in pages[2] and 'METHOD-NOTE' not in pages[3]
                assert sum('Dest' in annotation['data'] for annotation in pdf.pages[1].annots) == 3
        for marker in markers:
            assert text.count(marker) == 1, f'{file.name}: {marker}: count={text.count(marker)}'
        (root / f'{file.stem}-text.txt').write_text(text)
        results.append({'pdf':file.name, 'pages':len(pages), 'uniqueMarkers':len(markers), 'images':image_count, 'passed':True})
(root / 'pdf-content-check.json').write_text(json.dumps(results,indent=2))
print(json.dumps(results,indent=2))
