from pathlib import Path
import hashlib, html, json, logging, re, sys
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
manifest_file = root / 'lifecycle' / 'manifest.json'
if manifest_file.exists():
    manifest = json.loads(manifest_file.read_text())
    assert len(manifest['cases']) == 9 and all(case['status'] == 'passed' for case in manifest['cases']), 'Lifecycle scenarios must all pass'
    directory = manifest_file.parent
    assert {file.name for file in directory.glob('*.pdf')} == {pdf['file'] for pdf in manifest['pdfs']}
    assert len(manifest['pdfs']) == 8
    for expected in manifest['pdfs']:
        file = directory / expected['file']
        assert hashlib.sha256(file.read_bytes()).hexdigest() == expected['sha256']
        with pdfplumber.open(file) as pdf:
            text = '\n'.join(page.extract_text() or '' for page in pdf.pages)
            normalized = re.sub(r'\s+', '', text)
            assert len(pdf.pages) == expected['pageCount']
            for marker in expected['markers']:
                actual = normalized.count(re.sub(r'\s+', '', marker['text']))
                assert actual == marker['count'], f'{file.name}: {marker["text"]}: count={actual}'
            images = sum(len(page.images) for page in pdf.pages)
            assert images >= expected['minImages']
            if file.stem == 'electricity-node':
                # The original report still includes landscape pages; the observation appendix is portrait.
                assert any(page.width > page.height for page in pdf.pages)
                assert any(page.width < page.height for page in pdf.pages)
            (directory / f'{file.stem}-text.txt').write_text(text)
            results.append({'pdf':str(file.relative_to(root)), 'pages':len(pdf.pages),
                'uniqueMarkers':len(expected['markers']), 'images':images, 'passed':True})
(root / 'pdf-content-check.json').write_text(json.dumps(results,indent=2))
print(json.dumps(results,indent=2))
pdf_rows = ''.join(f'<tr><td><a href="{html.escape(result["pdf"])}">{html.escape(result["pdf"])}</a></td>'
    f'<td>{result["pages"]}</td><td>{result["uniqueMarkers"]}</td><td>{result["images"]}</td><td>通过</td></tr>' for result in results)
case_rows = '<tr><td>未运行生命周期场景</td><td>—</td></tr>'
lifecycle_links = ''
if manifest_file.exists():
    case_rows = ''.join(f'<tr><td>{html.escape(case["id"])}</td><td>通过</td></tr>' for case in manifest['cases'])
    lifecycle_links = '''<p><a href="lifecycle/manifest.json">场景与产物清单</a> · <a href="lifecycle/network.json">HTTP 请求记录</a> ·
<a href="lifecycle/environment.json">环境与版本</a> · <a href="lifecycle/cli-pdf-failure.json">PDF 保存失败</a> ·
<a href="lifecycle/cli-report-failure.json">报告保存失败</a> · <a href="lifecycle/cli-retry.json">CLI 重试</a></p>'''
(root / 'report.html').write_text(f'''<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<title>Pageweft 真实使用场景验收</title><style>
body{{font:15px/1.6 system-ui,sans-serif;color:#243746;max-width:1200px;margin:40px auto;padding:0 24px}}
h1,h2{{line-height:1.3}}table{{border-collapse:collapse;width:100%;margin:20px 0 36px}}
td,th{{text-align:left;border-bottom:1px solid #d9e1e5;padding:10px}}th{{background:#eef3f5}}a{{color:#126458}}
</style><h1>Pageweft 真实使用场景验收</h1>
<p>{len(results)} 份 PDF 通过文本、记录数量与图片检查。新生命周期产物同时通过文件哈希和页数检查。</p>
<p>实际 Chromium 排版、HTTP 404/503、异步数据加载和文件系统错误。电力数据来自仓库中的 OWID 快照；发票及费用数据为合成业务样本，不含客户数据。</p>
<h2>生命周期场景</h2><table><tr><th>场景</th><th>结果</th></tr>{case_rows}</table>
{lifecycle_links}
<h2>PDF 内容检查</h2><table><tr><th>PDF</th><th>页数</th><th>记录标识</th><th>图片</th><th>结果</th></tr>{pdf_rows}</table>
<p>每个生命周期调用的输入与事件时间线保存在 lifecycle/*-request.json 和 *-events.json。
SDK completed 表示预览或 PDF bytes 已就绪；宿主与 CLI 的保存结果另行核验。</p>
<p>本报告不替代 PDF 像素目检，也不代表 Electron 原生打印、Windows、真实客户文档或长期性能验收。</p></html>''')
