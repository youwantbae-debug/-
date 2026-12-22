const test = require('node:test');
const assert = require('node:assert/strict');
const explorer = require('../genres.js');
// Isolated ranking fixtures, never loaded by the site.
for (const [label, genre] of [
  ['록', 'Indie Rock'],
  ['재즈', 'Jazz'],
  ['힙합', 'Hip-Hop/Rap'],
  ['K-Pop', 'K-Pop'],
  ['R&B 및 소울', 'R&B/Soul'],
]) {
  test(label + ' paginates locally and rejects mismatched metadata', async () => {
    const rows = Array.from({ length: 150 }, (_, i) => ({
      id: String(i),
      genre,
      artist: 'a' + i,
      album: 'b' + i,
      title: 't' + i,
      released: String(1970 + 10 * (i % 5)),
    }));
    rows.push(
      { ...rows[0], id: 'foreign', genre: 'Country' },
      { ...rows[1], id: 'duplicate' },
      { ...rows[2], id: 'absent', genre: '' },
    );
    let calls = 0;
    const search = async () => {
      calls++;
      return rows;
    };
    const seen = new Set();
    for (const count of [60, 30, 60, 0]) {
      const { ids } = await explorer.next(label, search, count === 30);
      assert.equal(ids.length, count);
      assert.equal(new Set(ids.map((id) => rows[id].artist)).size, count);
      assert.equal(new Set(ids.map((id) => rows[id].album)).size, count);
      for (const id of ids) {
        assert(!seen.has(id));
        seen.add(id);
      }
    }
    assert.equal(calls, 3);
  });
}
test('errors do not advance terms and exhaustion suspends requests', async () => {
  const terms = [];
  await assert.rejects(
    explorer.next('J-Pop', async (t) => {
      terms.push(t);
      throw Error('offline');
    }),
  );
  for (let i = 0; i < 8; i++)
    await explorer.next('J-Pop', async (t) => {
      terms.push(t);
      return [];
    });
  assert.equal(terms[0], terms[1]);
  assert.equal(terms.length, 5);
});
test('artist and album concentration', async () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({
    id: String(i),
    genre: 'Blues',
    artist: i < 10 ? 'one' : 'a' + i,
    album: i < 10 ? 'b' + i : 'shared',
    title: 't' + i,
  }));
  const { ids } = await explorer.next('블루스', async () => rows);
  assert.equal(ids.length, 15);
  assert.equal(ids.filter((id) => +id < 10).length, 5);
});
test('artist discovery deduplicates IDs and names across refreshes', async () => {
  const rows = Array.from({ length: 90 }, (_, i) => ({
    artistId: String(i + 1),
    artist: 'artist' + i,
    genre: 'g' + (i % 5),
  }));
  rows.unshift({ ...rows[1], artistId: '2' }, { ...rows[0], artistId: '9999' });
  const seen = new Set(),
    names = new Set();
  let calls = 0;
  for (let i = 0; i < 3; i++) {
    const { items } = await explorer.artists(async () => {
      calls++;
      return rows;
    });
    assert.equal(items.length, 30);
    for (const x of items) {
      assert(!seen.has(x.id) && !names.has(x.name));
      seen.add(x.id);
      names.add(x.name);
    }
  }
  assert.equal(calls, 1);
});
test('flexible artist quota, remasters and additional query', async () => {
  let calls = 0;
  const result = await explorer.next('컨트리', async () => {
    const start = calls++ * 30;
    return Array.from({ length: 30 }, (_, i) => ({
      id: String(start + i),
      artist: 'a' + (i % 20),
      title: 'song' + (start + i),
      genre: 'Country',
    })).flatMap((x) => [x, { ...x, title: x.title + ' - 2020 Remaster', id: x.id + 'r' }]);
  });
  assert.equal(calls, 2);
  assert.equal(result.ids.length, 60);
  assert(!result.ids.some((id) => id.endsWith('r')));
});
