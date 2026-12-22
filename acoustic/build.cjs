// node acoustic/build.cjs extracted-CC0-low-level-directory [output]
const fs = require('node:fs'),
  path = require('node:path');
require('../external-profile.js');
const [dir, out = __dirname] = process.argv.slice(2);
if (!dir) throw Error('Pass an extracted AcousticBrainz low-level JSON directory');
const rows = new Map();
let rejected = 0,
  duplicates = 0;
for (const f of fs.readdirSync(dir, { recursive: true }).sort()) {
  if (!f.endsWith('.json') || f.endsWith('_highlevel.json')) continue;
  try {
    const high = path.join(dir, f.slice(0, -5) + '_highlevel.json');
    const t = externalProfiles.acoustic(
      JSON.parse(fs.readFileSync(path.join(dir, f))),
      fs.existsSync(high) ? JSON.parse(fs.readFileSync(high)) : null,
    );
    const prior = rows.get(t.id);
    if (prior) {
      duplicates++;
      if (Math.abs(prior.bpm - t.bpm) > 2 || prior.mode !== t.mode || prior.key !== t.key)
        console.warn('disagreement', t.id);
      if (prior.confidence >= t.confidence) continue;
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
  lookup = new Map();
const tracks = [...rows.values()].sort((a, b) => a.bpm - b.bpm);
for (let i = 0; i < tracks.length; i += 200) {
  const batch = tracks.slice(i, i + 200);
  chunks.push({ min: batch[0].bpm, max: batch.at(-1).bpm, count: batch.length });
  for (const t of batch) {
    const bucket = externalProfiles.bucket(t.artist);
    if (!lookup.has(bucket)) lookup.set(bucket, []);
    lookup.get(bucket).push([t.artist, t.title, chunks.length]);
  }
  fs.writeFileSync(path.join(out, chunks.length + '.json'), JSON.stringify(batch));
}
for (const [bucket, items] of lookup)
  fs.writeFileSync(path.join(out, 'artist-' + bucket + '.json'), JSON.stringify(items));
fs.writeFileSync(
  path.join(out, 'index.json'),
  JSON.stringify({ license: 'CC0', source: 'AcousticBrainz', buckets: [...lookup.keys()], chunks }),
);
console.log({ unique: tracks.length, rejected, duplicates });
