"""Build local tag shards from the MIDI Room FMA extractor's JSON lines."""
import ast
import json
import sys
from collections import defaultdict
from pathlib import Path

root = Path(__file__).resolve().parent
shards = defaultdict(dict)
with open(sys.argv[1], encoding='utf-8-sig') as source:
    for line in source:
        fid, title, artist, raw, genre, album, duration, recorded = json.loads(line)
        terms = sorted({x.strip().lower() for x in ast.literal_eval(raw)})
        if not (fid.isdecimal() and title.strip() and artist.strip()):
            continue
        for tag in terms:
            if tag in sys.argv[2:]:
                shards[tag][fid] = dict(source='FMA', fmaId=fid, title=title, artist=artist,
                    album=album, genre=genre, duration=int(duration or 0), recorded=recorded[:10],
                    tags=[x for x in terms if x in sys.argv[2:]],
                    license='https://creativecommons.org/licenses/by/4.0/')
for tag, entries in shards.items():
    if not tag.replace(' ', '').replace('-', '').isalpha():
        raise ValueError(tag)
    (root / (tag+'.json')).write_text(json.dumps(list(entries.values()),ensure_ascii=False), encoding='utf8')
(root/'index.json').write_text(json.dumps(dict(version=1,tags=sorted(shards))), encoding='utf8')
print(len(set().union(*shards.values())), len(shards))
