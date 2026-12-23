const assert = require('node:assert/strict');
const fs = require('node:fs'),
  path = require('node:path');
require('../external-profile.js');
const { check, apple, brainz, same, bucket, norm } = externalProfiles;
const root = path.resolve(process.argv[2] || path.join(__dirname, '../acoustic'));
const files = new Set(fs.readdirSync(root).filter((f) => f.endsWith('.json')));
let bytes = 0,
  identified = 0;
function read(id) {
  const f = id + '.json';
  assert(files.delete(f), f);
  const buf = fs.readFileSync(path.join(root, f));
  bytes += buf.length;
  return JSON.parse(buf);
}
const index = read('index'),
  search = read('search');
assert.equal(index.source, 'AcousticBrainz');
assert.equal(index.license, 'CC0');
const artists = new Map(index.buckets.map((b) => [b, read('artist-' + b)]));
const seen = new Set(),
  rows = [];
const expected = new Map(index.buckets.map((b) => [b, []]));
for (const [i, chunk] of index.chunks.entries()) {
  const list = read(i + 1);
  assert.equal(list.length, chunk.count);
  assert.equal(chunk.min, Math.min(...list.map((t) => t.bpm)));
  assert.equal(chunk.max, Math.max(...list.map((t) => t.bpm)));
  assert.deepEqual(chunk.keys, [...new Set(list.map((t) => t.key + (t.mode === 'minor' ? 12 : 0)))]);
  assert.deepEqual(chunk.genres, [...new Set(list.map((t) => t.genre).filter(Boolean))]);
  for (const t of list) {
    check(t);
    assert(!seen.has(t.mbid));
    seen.add(t.mbid);
    assert.deepEqual(search[rows.length], [t.artist, t.title, t.mbid, i + 1]);
    expected.get(bucket(t.artist)).push([t.artist, t.title, i + 1]);
    rows.push(t);
    assert(!same(t, { ...t, title: t.title + ' (Live)' }));
    assert(!same(t, { ...t, duration: null }));
    assert(!same(t, { ...t, artist: 'other' }));
    assert.equal(apple(t).bpm, null);
    assert.equal(brainz({ id: t.mbid, title: t.title, 'artist-credit': [{ name: t.artist }] }).scale, null);
  }
}
assert.deepEqual(artists, expected);
assert.equal(seen.size, index.count);
assert.equal(search.length, index.count);
assert.equal(files.size, 0);
assert.deepEqual([...new Set(rows.map((t) => t.genre).filter(Boolean))].sort(), index.genres);
for (const t of rows) {
  const ids = new Set(
    artists
      .get(bucket(t.artist))
      .filter(([a, b]) => norm(a) === norm(t.artist) && norm(b) === norm(t.title))
      .map((x) => x[2]),
  );
  if (
    ids.size <= 6 &&
    [...ids].flatMap((i) => rows.slice((i - 1) * 128, i * 128)).filter((x) => same(x, apple(t))).length === 1
  )
    identified++;
}
for (const bad of [{ bpm: '120' }, { scale: null }, { title: '' }, { mbid: 'invalid' }, { mode: 'unknown' }])
  assert.throws(() => check({ ...rows[0], ...bad }));
const distribution = (fn) =>
  Object.entries(Object.groupBy(rows, fn))
    .map(([k, v]) => [k, v.length])
    .sort((a, b) => b[1] - a[1]);
console.log({
  unique: rows.length,
  identified,
  bytes,
  artists: distribution((t) => t.artist).length,
  maxArtist: distribution((t) => t.artist)[0],
  bpm: distribution((t) => Math.floor(t.bpm / 30) * 30),
  keys: distribution((t) => t.key + ' ' + t.mode),
  genres: distribution((t) => t.genre).slice(0, 15),
  confidence: rows.filter((x) => x.confidence != null).length,
});
