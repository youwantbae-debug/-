'use strict';
globalThis.externalProfiles = (() => {
  const text = (x) => (typeof x === 'string' && x.trim() ? x.trim() : null);
  const norm = (x) => text(x)?.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');
  const positive = (x) => (Number.isFinite(x) && x > 0 ? x : null);
  const validId = (x) => typeof x === 'string' && /^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(x);
  function invalid(source, field) {
    console.warn({ source, field });
    throw Error(source + ' 데이터 형식 오류 · ' + field);
  }
  function make(source, data) {
    const t = {
      id: null,
      source,
      mbid: null,
      title: null,
      artist: null,
      album: null,
      duration: null,
      genre: null,
      bpm: null,
      key: null,
      mode: null,
      scale: null,
      meter: null,
      chords: null,
      rhythm: null,
      onsetRate: null,
      density: null,
      instruments: null,
      timbre: null,
      mood: null,
      confidence: null,
      ...data,
    };
    if (!text(t.id) || !text(t.title)) invalid(source, 'id/title');
    if (source !== 'MIDI' && source !== 'Audio' && !text(t.artist)) invalid(source, 'artist');
    if (t.mbid && !validId(t.mbid)) invalid(source, 'mbid');
    if (t.bpm != null && (!positive(t.bpm) || t.bpm < 30 || t.bpm > 300)) invalid(source, 'bpm');
    const fields = [
      'bpm',
      'key',
      'mode',
      'meter',
      'chords',
      'rhythm',
      'onsetRate',
      'density',
      'instruments',
      'timbre',
      'mood',
    ];
    t.available = fields.filter((k) => t[k] != null);
    t.missing = fields.filter((k) => t[k] == null);
    return t;
  }
  function acoustic(d, high) {
    const tags = d?.metadata?.tags;
    const get = (k) => text(Array.isArray(tags?.[k]) ? tags[k][0] : tags?.[k]);
    const mbid = get('musicbrainz_recordingid')?.toLowerCase();
    if (!validId(mbid)) invalid('AcousticBrainz', 'musicbrainz_recordingid');
    const tonal = d.tonal;
    const key = text(tonal?.key_key)
      ?.replace('♯', '#')
      .replace('♭', 'b')
      .match(/^([a-g])([#b]?)$/i);
    const mode = norm(tonal?.key_scale);
    if (!key || !['major', 'minor'].includes(mode) || !positive(d.rhythm?.bpm))
      invalid('AcousticBrainz', 'BPM 또는 조성 누락');
    const root =
      ({ a: 9, b: 11, c: 0, d: 2, e: 4, f: 5, g: 7 }[key[1].toLowerCase()] +
        { '#': 1, b: -1, '': 0 }[key[2]] +
        12) %
      12;
    if (high && high.metadata?.tags?.musicbrainz_recordingid?.[0] !== mbid)
      invalid('AcousticBrainz', 'highlevel.mbid');
    const moods = Object.entries(high?.highlevel || {})
      .filter(([k, v]) => k.startsWith('mood_') && text(v.value))
      .map(([, v]) => v.value);
    return make('AcousticBrainz', {
      id: 'ab:' + mbid,
      mbid,
      title: get('title'),
      artist: get('artist'),
      album: get('album'),
      genre: get('genre'),
      duration: positive(d.metadata.audio_properties?.length),
      bpm: d.rhythm.bpm,
      key: root,
      mode,
      scale: (mode === 'major' ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10]).map((i) => (root + i) % 12),
      onsetRate: positive(d.rhythm.onset_rate),
      rhythm: positive(d.rhythm.danceability),
      timbre: positive(d.lowlevel?.spectral_centroid?.mean),
      mood: moods.length ? moods : null,
      confidence: Number.isFinite(tonal.key_strength) ? Math.min(1, Math.max(0, tonal.key_strength)) : null,
    });
  }
  function midi(p, name) {
    const k = p.full.key;
    return make('MIDI', {
      title: name,
      id: 'midi:' + name,
      bpm: p.bpm,
      key: k?.root ?? null,
      mode: k ? (k.name.endsWith('장조') ? 'major' : 'minor') : null,
      scale: k?.scale ?? null,
      meter: p.meter,
      chords: k ? p.full.chords : null,
      rhythm: p.full.pattern,
      density: p.full.density,
      instruments: p.full.parts,
      confidence: k?.confidence ?? null,
    });
  }
  function apple(x) {
    return make('iTunes', {
      id: x.id,
      title: x.title,
      artist: x.artist,
      duration: positive(x.duration),
      album: text(x.album),
      genre: text(x.genre),
    });
  }
  function brainz(x) {
    if (!validId(x?.id)) invalid('MusicBrainz', 'id');
    return make('MusicBrainz', {
      id: x.id,
      mbid: x.id,
      title: x.title,
      artist: x['artist-credit']
        ?.map((c) => (c.name || c.artist?.name || '') + (c.joinphrase || ''))
        .join(''),
      duration: positive(x.length) ? x.length / 1000 : null,
      album: text(x.releases?.[0]?.title),
    });
  }
  const same = (a, b) =>
    (!a.mbid || !b.mbid || a.mbid === b.mbid) &&
    (!a.album || !b.album || norm(a.album) === norm(b.album)) &&
    ['artist', 'title'].every((k) => norm(a[k]) && norm(a[k]) === norm(b[k])) &&
    positive(a.duration) &&
    positive(b.duration) &&
    Math.abs(a.duration - b.duration) < 3;
  function check(t) {
    for (const k of ['duration', 'rhythm', 'onsetRate', 'timbre', 'confidence'])
      if (t?.[k] != null && !Number.isFinite(t[k])) invalid('AcousticBrainz', k);
    if (
      t?.source !== 'AcousticBrainz' ||
      !validId(t.mbid) ||
      t.id !== 'ab:' + t.mbid ||
      !t.bpm ||
      !Number.isInteger(t.key) ||
      t.key < 0 ||
      t.key > 11 ||
      !['major', 'minor'].includes(t.mode) ||
      !Array.isArray(t.scale) ||
      t.scale.length !== 7 ||
      !t.scale.every((x) => Number.isInteger(x) && x >= 0 && x <= 11)
    )
      invalid('AcousticBrainz', 'index');
    for (const name of ['genre', 'album'])
      if (t[name] != null && !text(t[name])) invalid('AcousticBrainz', name);
    if (t.confidence != null && (t.confidence < 0 || t.confidence > 1))
      invalid('AcousticBrainz', 'confidence');
    if (t.mood != null && (!Array.isArray(t.mood) || !t.mood.every(text))) invalid('AcousticBrainz', 'mood');
    const steps = t.mode === 'major' ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10];
    if (!steps.every((step, i) => (t.key + step) % 12 === t.scale[i])) invalid('AcousticBrainz', 'scale');
    return make(t.source, t);
  }
  function bucket(artist) {
    let hash = 0;
    for (const c of norm(artist)) hash = (hash * 31 + c.codePointAt(0)) >>> 0;
    return hash % 64;
  }
  function recording(name, result) {
    const {key,mode,strength} = result.key || {};
    const scale = key == null ? null : (mode==='major'?[0,2,4,5,7,9,11]:[0,2,3,5,7,8,10]).map(x=>(x+key)%12);
    return make('Audio', {
      id:'audio:'+name,title:name,duration:result.duration,bpm:result.bpm,
      key:key??null,mode:mode??null,scale,confidence:strength??null,
      onsetRate:result.onsets.length/result.duration,timbre:result.centroid
    });
  }
  return { recording, bucket, midi, acoustic, apple, brainz, same, check, norm, invalid };
})();
