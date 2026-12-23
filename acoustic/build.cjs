// node acoustic/build.cjs extracted-CC0-low-level-directory [output]
const fs = require('node:fs'),
  path = require('node:path');
require('../external-profile.js');
const [dir, out = __dirname] = process.argv.slice(2);
if (!dir) throw Error('Pass an extracted AcousticBrainz low-level JSON directory');
const rows = new Map();
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const existing = path.join(out, 'index.json');
if (fs.existsSync(existing)) {
  const old = read(existing);
  if (old.source !== 'AcousticBrainz' || old.license !== 'CC0') throw Error('Unexpected index');
  old.chunks.forEach((_, i) =>
    read(path.join(out, i + 1 + '.json')).forEach((x) => {
      const t = externalProfiles.check(x);
      rows.set(t.id, t);
    }),
  );
}
let rejected = 0,
  duplicates = 0;
for (const f of fs.readdirSync(dir, { recursive: true }).sort()) {
  if (!f.endsWith('.json') || f.endsWith('_highlevel.json')) continue;
  try {
    const high = path.join(dir, f.slice(0, -5) + '_highlevel.json');
    const raw = read(path.join(dir, f));
    const t = externalProfiles.acoustic(raw, fs.existsSync(high) ? read(high) : raw.highlevel ? raw : null);
    if (raw.creditSource) t.creditSource = raw.creditSource;
    externalProfiles.check(t);
    const prior = rows.get(t.id);
    if (prior) {
      duplicates++;
      if (Math.abs(prior.bpm - t.bpm) > 2 || prior.mode !== t.mode || prior.key !== t.key)
        console.warn('disagreement', t.id);
      const delta = (t.confidence ?? -1) - (prior.confidence ?? -1);
      if (delta < 0 || (delta === 0 && (prior.mood || !t.mood))) continue;
    }
    rows.set(t.id, t);
  } catch (e) {
    rejected++;
    console.warn(f, e.message);
  }
}
if (!rows.size) throw Error('No valid recordings');
fs.mkdirSync(out, { recursive: true });
const chunks = [],
  lookup = new Map(),
  genres = new Set();
const tracks = [...rows.values()].sort((a, b) => a.bpm - b.bpm || a.id.localeCompare(b.id));
const write = (id, data) => fs.writeFileSync(path.join(out, id + '.json'), JSON.stringify(data));
const search = [];
const chunkSize = 128;
for (let i = 0; i < tracks.length; i += chunkSize) {
  const batch = tracks.slice(i, i + chunkSize);
  chunks.push({
    min: batch[0].bpm,
    max: batch.at(-1).bpm,
    count: batch.length,
    keys: [...new Set(batch.map((t) => t.key + (t.mode === 'minor' ? 12 : 0)))],
    genres: [...new Set(batch.map((t) => t.genre).filter(Boolean))],
  });
  const compact = [];
  for (const t of batch) {
    search.push([t.artist, t.title, t.mbid, chunks.length]);
    const bucket = externalProfiles.bucket(t.artist);
    if (!lookup.has(bucket)) lookup.set(bucket, []);
    lookup.get(bucket).push([t.artist, t.title, chunks.length]);
    if (t.genre) genres.add(t.genre);
    const { available, missing, chords, instruments, density, meter, ...record } = t;
    compact.push(record);
  }
  write(chunks.length, compact);
}
for (const [bucket, items] of lookup) write('artist-' + bucket, items);
write('search', search);
write('index', {
  license: 'CC0',
  source: 'AcousticBrainz',
  count: rows.size,
  buckets: [...lookup.keys()].sort((a, b) => a - b),
  genres: [...genres].sort(),
  chunks,
});
console.log({
  unique: tracks.length,
  artists: lookup.size && new Set(tracks.map((t) => t.artist)).size,
  rejected,
  duplicates,
});
