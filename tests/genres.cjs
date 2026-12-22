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
    const rows = Array.from({ length: 24 }, (_, i) => ({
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
    for (const count of [10, 10, 4, 0]) {
      const { ids } = await explorer.next(label, search);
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
  assert.equal(ids.length, 2);
});
