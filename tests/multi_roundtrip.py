"""Read actual model output from multi_ui.py, then export and re-import at three tempos."""
import json,sys,shutil
from playwright.sync_api import sync_playwright
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=shutil.which('chromium'))
 p=b.new_page()
 p.goto(sys.argv[1],wait_until='domcontentloaded')
 data=json.load(open('/tmp/multi-result.json'))['proj']
 print(p.evaluate("""async proj=>{
 const results=[];
 for(const bpm of [60,123.45,240]){
 proj.bpm=bpm;multiRoom.restore(proj);
 const bytes=await multiRoom.file().arrayBuffer(),tracks=parseMidi(bytes);
 if(new DataView(bytes).getUint16(8)!==1)throw Error('format');
 let err=0,dur=0,tail=0;
 for(const t of proj.tracks){
 const notes=t.edited.filter(n=>n.key!==null);
 if(!notes.length)continue;
 const {name,channel}=multiCore.roles[t.id],track=tracks.find(x=>x.name===name);
 if(track.notes.length!==notes.length)throw Error(name+' count');
 tail=Math.max(tail,Math.abs(track.beatTime(track.endBeat)-proj.duration));
 for(const [i,n] of notes.entries()){
 const a=track.notes[i];
 if(a.channel!==channel||a.program!==t.program||n.key!==a.key||a.velocity!==n.velocity)throw Error(name+' note');
 err=Math.max(err,Math.abs(a.start-n.start));
 dur=Math.max(dur,Math.abs(a.duration-n.duration));
 }
 }
 if(Math.max(err,dur,tail)>.0011)throw Error('timing');
 results.push({bpm,err,dur,tail});
 }
 const t=proj.tracks.find(t=>t.id==='other');
 t.manual='Counter Melody';
 const copy=parseMidi(await multiRoom.file([t]).arrayBuffer())[0];
 const classification=arrangementEngine.classify(copy.notes,copy.name,4);
 if(!classification.manual||classification.role!==t.manual)throw Error('role');
 multiVersion.value='raw';multiVersion.onchange();
 const rawTracks=parseMidi(await multiRoom.file().arrayBuffer());
 for(const track of rawTracks){
 const t=proj.tracks.find(t=>multiCore.label(t)===track.name);
 if(track.notes.length!==t.raw.filter(n=>n.key!==null).length)throw Error('raw');
 }
 return results;
 }""",data))
 b.close()
