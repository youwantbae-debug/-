"""python tests/pitch_ui.py http://localhost:8550/ polyphonic.mp3 8"""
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
assert not req
c('#pitchRun');c('#pitchCancel')
assert '취소' in p.inner_text('#pitchStatus')
print('cancel',p.inner_text('#pitchStatus'))
if len(sys.argv)>3:p.fill('#pitchEnd',sys.argv[3])
c('#pitchRun')
p.wait_for_selector('#pitchRun:enabled',timeout=180000)
print(p.inner_text('#pitchStatus'),p.inner_text('#pitchCount'),len(req),p.evaluate('document.documentElement.scrollWidth'))
c('#pitchPlay');p.wait_for_timeout(700);print('playing',p.inner_text('#now'))
c('#toggle');c('#toggle');c('#pitchListen');p.wait_for_timeout(300);print('original',p.inner_text('#now'));c('#stopAll')
p.select_option('#pitchMode','lead');p.select_option('#pitchProgram','24')
p.locator('#pitchAdvanced').evaluate('d=>d.open=true')
p.check('#pitchWheel')
p.fill('#pitchBpm','96');p.press('#pitchBpm','Tab')
with p.expect_download() as dl:c('#pitchSave')
path=dl.value.path()
print('saved',path.stat().st_size)
p.set_input_files('#singleFile',path)
stats=p.evaluate('''async()=>{
 const a=parseMidi(await $('singleFile').files[0].arrayBuffer())[0];
 const t=transcription.snapshot();
 const expected=refinePitch(t.raw,t.opt,t.end-t.start, recordingRoom.snapshot().profile.scale);
 return {count:a.notes.length, bends:a.notes.filter(n=>n.bends).length,
 match:a.notes.length===expected.length && a.notes.every((n,i)=>{
 const e=expected[i];
 return n.program===24 && e.key===n.key && n.velocity===e.velocity &&
 Math.abs(n.start-e.start)<.001 && Math.abs(n.duration-e.duration)<.001;
 })}
}''')
print(stats)
assert stats['match']
assert p.evaluate('document.documentElement.scrollWidth <= innerWidth')
p.set_input_files('#singleFile',[])
for target, result in [('profile','#profileData button'),('recommend','#partnerRef'),('ref','#referenceMidi'),('candidate','#candidateMidi')]:
 p.select_option('#pitchTarget',target)
 c('#pitchUse')
 p.wait_for_selector(result)
 if target=='recommend': p.wait_for_function("document.querySelector('#partnerRef').textContent.length>0")
 if target=='candidate':
  c('#matchRun');p.wait_for_selector('#matchResults article')
 c('#recordingTab')
p.select_option('#pitchTarget','0')
c('#pitchUse');p.wait_for_selector('#studio')
c('a[href="#lab"]')
p.select_option('#pitchTarget','1');c('#pitchUse')
p.wait_for_selector('#files .loaded:nth-child(2)')
c('a[href="#rewritePanel"]');c('#rewritePlay');p.wait_for_selector('#clipLanes canvas');c('#stopAll')
print('remix ok')
c('a[href="#songPanel"]')
c('#generateSong')
p.wait_for_selector('#songLanes canvas',timeout=30000)
print('song ok')
c('#toProjects');c('#projectSave');p.wait_for_selector('.projectRow')
p.reload();c('[data-view=projects]');c('.projectRow button');p.wait_for_selector('#studio')
c('a[href="#lab"]');c('#recordingTab')
print('restore',p.inner_text('#pitchCount'),p.is_disabled('#pitchListen'))

assert p.is_disabled('#pitchListen') and p.is_enabled('#pitchSave')
assert not errors,errors
b.close()
pw.stop()
