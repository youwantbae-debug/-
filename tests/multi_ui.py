"""python tests/multi_ui.py http://localhost:8550/ /tmp/multi.wav htdemucs.onnx"""
from playwright.sync_api import sync_playwright
import sys,shutil
pw=sync_playwright().start()
b=pw.chromium.launch(executable_path=shutil.which('chromium'))
p=b.new_page(viewport={'width':1280 if sys.argv[3]=='auto' else 375,'height':812},has_touch=True)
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
p.on("console",lambda m:print(m.text[:120],flush=True))
p.select_option('#multiMode','multi')
if sys.argv[3]=='auto':p.check('#allowModel')
else:p.set_input_files('#stemFile',sys.argv[3])
c('#multiRun');c('#multiCancel')
p.wait_for_selector('#multiRun:enabled')
c('#multiRun')
p.wait_for_selector('#multiRun:enabled',timeout=240000)
print(p.inner_text('#multiStatus'),p.inner_text('#stemStatus'),errors,flush=True)
assert p.is_visible('#multiResult')
import json
data=p.evaluate("""async()=>{
const proj=multiRoom.snapshot(),f=multiRoom.file(),b=await f.arrayBuffer();
const parsed=parseMidi(b);
const groups={};
for(const id of ['mix','bass','other','vocals']){
const buf=id==='mix'?recordingRoom.decoded():stems.find(id).buffer;
const raw=await pitchEngine.infer(buf,{start:0,end:buf.duration,sensitivity:50},new AbortController().signal,()=>{});
groups[id]=refinePitch(raw,{Mode:'all',Min:80,Low:21,High:108,Denoise:true},buf.duration);
}
return {proj,groups,parsed,format:new DataView(b).getUint16(8),width:document.documentElement.scrollWidth}
}""")
json.dump(data,open('/tmp/multi-result.json','w'))
print(data['format'],data['width'],[(t['id'],len(t['raw']),len(t['edited'])) for t in data['proj']['tracks']],flush=True)
with p.expect_download() as drum:
 c('#stemRows .row:nth-child(3) button:last-child')
drum.value.save_as('/tmp/drums-test.wav')
c('#multiPlay');p.wait_for_timeout(400);c('#multiListen');c('#multiMix');c('#stopAll')
p.select_option('#multiView','drums')
p.evaluate("""()=>{const canvas=multiRoll;const g=canvas.getContext('2d');for(let y=225;y<315;y+=19)for(let x=68;x<canvas.width;x++)if(g.getImageData(x,y,1,1).data[3]){const r=canvas.getBoundingClientRect();canvas.dispatchEvent(new MouseEvent('click',{clientX:r.x+x+1,clientY:r.y+y}));return}}""")
c('#editDelete');c('#multiUndo');c('#multiRedo');c('#multiUndo')
with p.expect_download() as dl:c('#multiSave')
print('midi',dl.value.path().stat().st_size)
c('#multiUse');p.wait_for_selector('#studio')
c('a[href="#lab"]');c('#recordingTab');p.select_option('#multiTarget','1');c('#multiUse')
p.wait_for_selector('#files .loaded:nth-child(2)')
c('a[href="#rewritePanel"]');c('#rewritePlay');p.wait_for_selector('#clipLanes canvas');c('#stopAll')
c('a[href="#songPanel"]');c('#generateSong');p.wait_for_selector('#songLanes canvas',timeout=30000)
print('remix ok')
c('#toProjects');c('#projectSave');p.wait_for_selector('.projectRow')
p.reload();c('[data-view=projects]');c('.projectRow button');p.wait_for_selector('#studio')
assert p.evaluate('multiRoom.snapshot().tracks.length')==4
assert not errors,errors
print('restored')
b.close()
pw.stop()
