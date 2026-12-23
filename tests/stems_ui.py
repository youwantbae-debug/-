"""python tests/stems_ui.py http://localhost:8550/ polyphonic.mp3 htdemucs.onnx"""
from playwright.sync_api import sync_playwright
import sys,shutil
pw=sync_playwright().start()
b=pw.chromium.launch(executable_path=shutil.which('chromium'))
p=b.new_page(viewport={'width':375,'height':812},has_touch=True)
p.set_default_timeout(15000)
errors=[]
p.on('pageerror',lambda e:errors.append(str(e)))
req=[]
p.on('request',lambda r:req.append(r.url) if 'assets/pitch/' in r.url else None)
p.goto(sys.argv[1]+'#lab')
c=p.click
c('#recordingTab')
p.set_input_files('#recordingFile',sys.argv[2])
c('#recordingRun')
p.wait_for_selector('#recordingResult')
c('#pitchPanel summary')
p.locator('#pitchPanel,#stemPanel').evaluate_all('els=>els.forEach(e=>e.open=true)')
p.fill('#pitchStart','1')
p.fill('#pitchEnd','6')
p.set_input_files('#stemFile',sys.argv[3])
c('#stemRun');c('#stemStop')
assert '취소' in p.inner_text('#stemStatus')
c('#stemRun')
p.wait_for_selector('#stemRun:enabled',timeout=180000)
print(p.inner_text('#stemStatus'),errors,flush=True)
assert p.locator('#stemRows .row').count()==4
assert p.evaluate("['vocals','bass','other','drums'].every(id=>stems.find(id).buffer.length===220500)")
c('#stemMix');p.wait_for_timeout(300)
print(p.inner_text('#now'))
c('#stemRows button');c('#toggle');c('#toggle');c('#stemOriginal');c('#stopAll')
with p.expect_download() as dl:c('#stemRows .row:first-child button:last-child')
assert dl.value.path().stat().st_size==44+220500*8
for k in ['original','bass','other','vocals']:
 p.select_option('#stemTarget',k);c('#pitchRun');p.wait_for_selector('#pitchRun:enabled',timeout=90000)
 print(k,p.inner_text('#pitchCount'))
 assert p.evaluate('transcription.snapshot().source')==k
p.select_option('#stemHistory','1')
assert p.evaluate('transcription.snapshot().source')=='other'
print('width',p.evaluate('document.documentElement.scrollWidth'))
assert not errors,errors
b.close()
pw.stop()
