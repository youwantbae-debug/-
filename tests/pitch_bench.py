"""python tests/pitch_bench.py http://localhost:8550/ — deterministic TimGM6mb fixtures."""
import shutil
import sys
import statistics
from playwright.sync_api import sync_playwright
pw=sync_playwright().start()
b=pw.chromium.launch(executable_path=shutil.which('chromium'))
p=b.new_page()
p.goto(sys.argv[1],wait_until='domcontentloaded')
for kind,bpm in [('piano',90),('guitar',120),('bass',90),('chords',100),('mix',120),('fast',180),('slow',65)]:
 notes=[]
 for i,k in enumerate([60,64,67,72,69,65,62,67,64,60,65,67]):
  for program,delta in {'piano':[(0,0)],'guitar':[(25,0)],'bass':[(33,-24)],'chords':[(0,0),(0,4),(0,7)],'mix':[(0,0),(25,7),(33,-24)]}.get(kind,[(0,0)]):
   notes.append(dict(start=.2+i*60/bpm,duration=.75*60/bpm,key=k+delta,velocity=94,program=program,channel=0))

 result=p.evaluate('''async notes=>{
 const end=notes.at(-1).start+1.2,c=new OfflineAudioContext(1,Math.ceil(44100*end),44100);
 const bank=readSoundFont(await (await fetch('./assets/TimGM6mb.sf2')).arrayBuffer(),c);
 for(const n of notes)bank.play(n,n.start,c.destination);
 const buf=await c.startRendering(),t=performance.now();
 const out=await pitchEngine.infer(buf,{start:0,end,sensitivity:50},new AbortController().signal,()=>{});
 return {out:refinePitch(out,{Grid:0,Min:80,Low:21,High:108,Denoise:true,Mode:"all"},end),ms:performance.now()-t}
}''',notes)
 out=result['out']
 n=len(out)
 err=[]
 dur=[]
 for a in notes:
  matches=[x for x in out if x['key']==a['key'] and abs(a['start']-x['start'])<=.05]
  if matches:
   x=min(matches,key=lambda x:abs(a['start']-x['start']))
   out.remove(x)
   err.append(abs(x['start']-a['start']))
   dur.append(abs(x['duration']-a['duration']))
 hits=len(err)
 assert hits>0,kind
 print(kind,len(notes),n,hits,round(result['ms']),*[round(statistics.mean(z)*1000) for z in [err,dur]],
       *[round(x*100,1) for x in (hits/n,hits/len(notes),2*hits/(n+len(notes)))])
b.close()
pw.stop()
