"""Usage: python tests/recording.py http://localhost:8550/ pulse.wav [pulse.mp3 ...]
Supply local mono or stereo recordings with a clear triad and pulse, 3-300 seconds.
"""
import json
import shutil
import sys
import time
from playwright.sync_api import sync_playwright

url, *files = sys.argv[1:]
assert files
with sync_playwright() as api:
    browser = api.chromium.launch(executable_path=shutil.which('chromium'))
    page = browser.new_page(viewport={'width': 375, 'height': 812}, has_touch=True)
    page.set_default_timeout(30000)
    errors, uploads = [], []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('request', lambda req: uploads.append(req.url) if req.method != 'GET' else None)
    page.goto(url)
    page.click('a[href="#lab"]')
    page.click('#recordingTab')
    page.set_input_files('#recordingFile', {'name':'bad.wav','mimeType':'audio/wav','buffer':b'bad'})
    page.click('#recordingRun')
    page.wait_for_selector('#recordingRun:enabled')
    assert page.is_hidden('#recordingResult')
    for path in files:
        page.set_input_files('#recordingFile', path)
        start = time.monotonic()
        page.click('#recordingRun')
        page.wait_for_selector('#recordingRun:enabled')
        assert page.inner_text('#recordingStatus') == '분석 완료', page.inner_text('#recordingStatus')
        print(path, round(time.monotonic()-start,2),page.inner_text('#recordingInfo'),page.inner_text('#recordingSummary'))
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
    page.click('#recordingPlay')
    page.wait_for_function("transport?.player.position > .1")
    page.click('#toggle')
    page.evaluate("transport.seek(1)")
    assert page.evaluate("!transport.player.playing && transport.player.position === 1")
    page.click('#stopAll')
    assert page.evaluate("!transport")
    page.click('#recordingRecommend')
    page.wait_for_selector('#partnerRows article')
    page.click('#recordingTab')
    with page.expect_download() as download:
        page.click('#recordingSave')
    path = download.value.path()
    data = json.loads(path.read_text())
    assert data['profile']['source'] == 'Audio' and len(data['picks']) > 0
    page.set_input_files('#recordingImport',path)
    page.wait_for_function("document.querySelector('#recordingPlay').disabled")
    page.click('#recordingProjects')
    page.click('#projectSave')
    page.wait_for_selector('.projectRow')
    page.reload()
    page.click('[data-view=projects]')
    page.click('.projectRow button')
    page.wait_for_selector('#recordingSummary')
    assert page.evaluate('recordingRoom.snapshot().picks.length') == len(data['picks'])
    assert not errors and not uploads, (errors,uploads)
    browser.close()
