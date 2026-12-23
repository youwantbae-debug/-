"""Generate a 7s local reference mix and evaluate stem SI-SDR. Pass URL and local model."""
from playwright.sync_api import sync_playwright
import sys,shutil
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=shutil.which('chromium'))
 p=b.new_page()
 p.goto(sys.argv[1],wait_until="domcontentloaded")
 p.set_input_files('#stemFile',sys.argv[2])
 p.on('console',lambda m:print(m.text[:160],flush=True))
 with p.expect_download(timeout=180000) as dl:
  print(p.evaluate("""async()=>{
 const refs={},mix=new Float32Array(44100*7);
 for(const [id,program] of Object.entries({bass:33,other:0,vocals:53,drums:0})){
 const c=new OfflineAudioContext(1,mix.length,44100),bank=readSoundFont(await(await fetch('./assets/TimGM6mb.sf2')).arrayBuffer(),c);
 for(let i=0;i<12;i++){
 const key={bass:36+i%4*2,other:60+i%3*4,vocals:72+i%3*2,drums:[36,42,38,46][i%4]}[id];
 bank.play({program,key,channel:id==='drums'?9:0,velocity:96,duration:.34},.2+i*.5+{bass:0,other:.08,vocals:.12,drums:0}[id],c.destination);
 }
 refs[id]=(await c.startRendering()).getChannelData(0);
 for(let j=0;j<mix.length;j++)mix[j]+=refs[id][j]*.6;
 }
 const {samplesToWav}=await import('./assets/stems/wav-utils.js');
 downloadMidi([samplesToWav([mix],44100,true)],'fixture.wav','audio/wav');
 const t=performance.now(),w=new Worker('./stem-worker.js',{type:'module'});
 const tracks=await new Promise((res,rej)=>{w.onerror=e=>rej(Error(e.message));w.onmessage=({data:d})=>{if(d.error)rej(Error(d.error));else if(d.tracks)res(d.tracks);else console.log(JSON.stringify(d))};w.postMessage({file:stemFile.files[0],channels:[mix,mix]})});
 const scores={ms:performance.now()-t};
 for(const [id,r] of Object.entries(refs)){
 const [l,h]=tracks[id].channelData;
 let xy=0,xx=0,yy=0;
 for(let j=0;j<r.length;j++){const y=(l[j]+h[j])/2;xy+=r[j]*y;xx+=r[j]**2;yy+=y*y}
 const proj=xy*xy/xx;scores[id]=10*Math.log10(proj/(yy-proj));
 }
 return scores
}"""))
 dl.value.save_as('/tmp/multi.wav')
 b.close()
