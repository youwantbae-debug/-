"""Join AcousticBrainz selected features and high-level metadata by recording ID.
Write intermediate low-level records outside the repository. No TSV annotations used.
"""
import argparse
import csv
import json
import math
import re
from collections import Counter
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument('features', type=Path)
parser.add_argument('high', type=Path)
parser.add_argument('out', type=Path)
parser.add_argument('--limit', type=int, default=10000)
args = parser.parse_args()
if args.limit < 1 or args.out.exists():
    parser.error('Use a positive limit and a new output directory')
if Path(__file__).resolve().parents[1] in args.out.resolve().parents:
    parser.error('Keep source data outside the repository')
counts = Counter()
features = {}
with args.features.open(encoding='utf-8-sig', newline='') as f:
    for row in csv.DictReader(f):
        mbid = row['mbid']
        if mbid in features:
            features[mbid] = None
            counts['ambiguous'] += 1
            continue
        try:
            bpm, length, dance, onset = (float(row[k]) for k in (
                'rhythm.bpm', 'metadata.audio_properties.length', 'rhythm.danceability', 'rhythm.onset_rate'))
            key, mode = row['tonal.key_key'], row['tonal.key_scale']
            if not (30 <= bpm <= 300 and 0 < length < 86400 and re.fullmatch('[A-G][#b]?', key)
                    and mode in ('major','minor')):
                raise ValueError()
            features[mbid] = bpm, length, dance, onset, key, mode
        except (ValueError, TypeError):
            counts['bad_features'] += 1

def tag(tags, field):
    value = tags.get(field)
    if isinstance(value,list) and value and isinstance(value[0],str):
        return ' '.join(value[0].split()) or None

def read(path):
    raw = json.loads(path.read_bytes())
    metadata = raw['metadata']
    tags = metadata['tags']
    uid = tag(tags, 'musicbrainz_recordingid')
    if uid != path.stem or not features.get(uid):
        counts['no_match'] += 1
        return
    bpm, length, dance, onset, key, mode = features[uid]
    if abs(float(metadata['audio_properties']['length'])-length)>2:
        counts['length_conflict'] += 1
        return
    artist, title = tag(tags, 'artist'), tag(tags, 'title')
    if not artist or not title:
        counts['no_credit'] += 1
        return
    album, genre = tag(tags,'album'),tag(tags,'genre')
    info = {k:[v] for k,v in dict(artist=artist,title=title,album=album,genre=genre,
                                  musicbrainz_recordingid=uid).items() if v}
    high = {k:dict(value=v['value']) for k,v in raw.get('highlevel',{}).items()
            if k.startswith('mood_') and isinstance(v,dict) and v.get('value') == k[5:]}
    return dict(highlevel=high,metadata=dict(tags=info,audio_properties=dict(length=length)),
                rhythm=dict(bpm=bpm,danceability=dance if math.isfinite(dance) else None,
                            onset_rate=onset if math.isfinite(onset) else None),
                tonal=dict(key_key=key,key_scale=mode),creditSource='MediaEval')

artists, albums, genres = Counter(), Counter(), Counter()
args.out.mkdir(parents=True)
for path in sorted(args.high.rglob('*.json')):
    counts['inspected'] += 1
    try:
        item = read(path)
        if not item:
            continue
        tags = item['metadata']['tags']
        artist = tag(tags,'artist').casefold()
        album = (artist,tag(tags,'album'))
        genre = tag(tags,'genre')
        if artists[artist]>=12 or albums[album]>=4 or (genre and genres[genre]>=args.limit*.15):
            counts['diversity_cap'] += 1
            continue
        out = args.out/path.name
        if out.exists():
            continue
        out.write_text(json.dumps(item,ensure_ascii=False,allow_nan=False),encoding='utf8')
        artists[artist]+=1
        albums[album]+=1
        genres[genre]+=1
        counts['saved']+=1
        if counts['saved']>=args.limit:
            break
    except (ValueError, KeyError, TypeError, AttributeError):
        counts['invalid']+=1
print('feature IDs',len(features),'artists',len(artists),counts,genres.most_common(12))
