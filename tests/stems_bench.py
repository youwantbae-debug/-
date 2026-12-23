import sys,json,statistics
def metrics(label,notes,bass):
 selected=[(k,t,d) for k,t,d,v in notes if (k<=52)==bass]
 n=len(selected)
 errors=[]
 for i in range(12):
  key=36+i%4*2 if bass else 60+i%3*4
  target=.2+i*.5
  found=[x for x in selected if x[0]==key and abs(x[1]-target)<=.05]
  if found:
   match=min(found,key=lambda x:abs(x[1]-target))
   selected.remove(match)
   errors.append((abs(match[1]-target),abs(match[2]-.34)))
 h=len(errors)
 print(label,'bass' if bass else 'piano',n,h,round(100*h/max(n,1),1),round(100*h/12,1),round(200*h/(n+12),1),*[round(statistics.mean(a)*1000,1) for a in zip(*errors)])
from playwright.sync_api import sync_playwright
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path='/usr/bin/chromium')
 p=b.new_page()
 p.on("console",lambda m:print(m.text,flush=True))
 p.goto("http://localhost:8550/",wait_until="domcontentloaded")
 p.set_input_files('#recordingFile',sys.argv[2])
 p.evaluate("window.voice=recordingFile.files[0];document.body.append(Object.assign(document.createElement('input'),{type:'file',id:'dmxWeights'}))")
 p.set_input_files('#dmxWeights',sys.argv[3])
 result=p.evaluate("""async ()=>{
 const c=new OfflineAudioContext(1,44100*7,44100),v=await c.decodeAudioData(await voice.arrayBuffer());
 const bank=readSoundFont(await(await fetch('./assets/TimGM6mb.sf2')).arrayBuffer(),c);
 for(let i=0;i<12;i++)for(let [program,key,channel] of [[33,36+i%4*2,0],[0,60+i%3*4,0],[0,i%2?38:36,9]])bank.play({program,key,channel,velocity:96,duration:.34},.2+i*.5,c.destination);
 const mix=(await c.startRendering()).getChannelData(0),voc=v.getChannelData(0);
 for(let i=0;i<mix.length;i++)mix[i]+=(voc[i]||0)*.5;
 const t=performance.now(),w=new Worker('./stem-worker.js',{type:'module'});
 const tracks=await new Promise((res,rej)=>{w.onerror=e=>rej(Error(e.message));w.onmessage=({data:d})=>{if(d.error)rej(Error(d.error));else if(d.tracks)res(d.tracks);else console.log(JSON.stringify(d))};w.postMessage({file:dmxWeights.files[0],channels:[mix,mix]})});
 console.log('ms '+(performance.now()-t));
 const results={};for(let [name,x,sensitivity,min,lo,hi,Mode] of [
 ['mix',mix,50,80,21,108,'all'],['strict',mix,35,110,21,108,'all'],['bass',tracks.bass,44,95,24,52,'low'],['other',tracks.other,44,95,21,108,'all'],['vocals',tracks.vocals,46,100,40,88,'lead']]){
 let a=x===mix?mix:x.channelData[0],buf=new AudioBuffer({numberOfChannels:2,length:a.length,sampleRate:44100});buf.copyToChannel(a,0);buf.copyToChannel(x===mix?mix:x.channelData[1],1);
 const start=performance.now(),raw=await pitchEngine.infer(buf,{start:0,end:7,sensitivity},new AbortController().signal,()=>{});
 console.log(name+' '+Math.round(performance.now()-start)+' '+JSON.stringify(results[name]=refinePitch(raw,{Source:name,Low:lo,High:hi,Mode,Min:min,Denoise:true},7).map(n=>[n.key,n.start,n.duration,n.velocity])));
 }
return results}""")
 for name,notes in result.items():
  if name in ['mix','strict','bass']:metrics(name,notes,True)
  if name in ['mix','strict','other']:metrics(name,notes,False)
