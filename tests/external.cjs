const assert = require('node:assert/strict');
require('../external-profile.js');
const { check, apple, brainz, same, bucket } = externalProfiles;
const index = require('../acoustic/index.json');
const seen = new Set();
for (const [i, chunk] of index.chunks.entries()) {
  const list = require('../acoustic/' + (i + 1) + '.json');
  assert.equal(list.length, chunk.count);
  for (const t of list) {
    check(t);
    assert(!seen.has(t.id));
    seen.add(t.id);
    const route = require('../acoustic/artist-' + bucket(t.artist) + '.json');
    assert(route.some(([a, b, n]) => a === t.artist && b === t.title && n === i + 1));
    assert(!same(t, { ...t, title: t.title + ' (Live)' }));
    assert(!same(t, { ...t, duration: null }));
    assert(!same(t, { ...t, artist: 'other' }));
    assert.equal(apple(t).bpm, null);
    assert.equal(brainz({ id: t.mbid, title: t.title, 'artist-credit': [{ name: t.artist }] }).scale, null);
    assert.throws(() => check({ ...t, bpm: '120' }));
    assert.throws(() => check({ ...t, scale: null }));
  }
}
console.log('Recordings checked', seen.size);
