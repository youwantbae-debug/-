"""Run after multi_ui.py with the multi_fixture.py reference mix."""
import json,statistics
d=json.load(open('/tmp/multi-result.json'))
tracks={t['id']:t['edited'] for t in d['proj']['tracks']}
def metrics(label,notes,refs):
    a=list(notes)
    matched=[]
    near=octave=0
    for key,time in refs:
        candidates=[x for x in a if abs(x['start']-time)<=.05]
        near+=bool(candidates)
        right=[x for x in candidates if x['key']==key]
        if not right:
            octave+=any(abs((x['key'] or 0)-key)==12 for x in candidates)
            continue
        n=min(right,key=lambda x:abs(x['start']-time))
        a.remove(n)
        matched.append((abs(n['start']-time),abs(n['duration']-.34)))
    h=len(matched)
    print(label,len(notes),h,*[round(v,2) for v in (100*h/max(1,len(notes)),100*h/len(refs),200*h/(len(notes)+len(refs)),100*h/max(1,near))],octave,*[round(statistics.mean(x)*1000,2) for x in zip(*matched)])
truth={k:[] for k in tracks}
for i in range(12):
    t=.2+i*.5
    for name,key,offset in [('bass',36+i%4*2,0),('vocals',72+i%3*2,.12),('other',60+i%3*4,.08),('drums',[36,42,38,46][i%4],0)]:
        truth[name].append((key,t+offset))
print('label detections hits P R F1 pitch@onset octave onset_ms duration_ms')
for name,refs in truth.items():
    if name!='drums':
        metrics('A-'+name,[n for n in d['groups']['mix'] if ('bass' if n['key']<=52 else 'vocals' if n['key']>=72 else 'other')==name],refs)
        metrics('B-'+name,d['groups'][name],refs)
    metrics('C-'+name,tracks[name],refs)
for k in [36,38,42,46]:
    metrics(str(k),[n for n in tracks['drums'] if n['key']==k],[r for r in truth['drums'] if r[0]==k])
for label,items in [('A',d['groups']['mix']),('B',sum([d['groups'][x] for x in ['bass','other','vocals']],[])),('C',sum([tracks[x] for x in ['bass','other','vocals']],[]))]:
    metrics(label,items,sum([truth[x] for x in ['bass','other','vocals']],[]))
for t in d['parsed']:
    print(t['name'],len(t['notes']),t['notes'][0]['channel'])
