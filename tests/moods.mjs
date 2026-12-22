import test from 'node:test';
import assert from 'node:assert/strict';
import '../mood-tags.js';
import '../mood-core.js';
import worker from '../mood-worker/index.mjs';
const { interpret, rank, match } = globalThis.moodCore;
const cases = [
  ['낭만적인', ['낭만적인']],
  ['몽환적인', ['몽환적인']],
  ['웅장한', ['웅장한']],
  ['낭만적이고 쓸쓸한', ['낭만적인', '쓸쓸한']],
  ['몽환적이고 신비로운', ['몽환적인', '신비로운']],
  ['비 오는 밤에 듣기 좋은 음악', ['비 오는 날', '밤']],
  ['우주를 여행하는 느낌의 음악', ['몽환적인', '신비로운', '우주']],
];
const fixture = (i) => ({
  artist: 'a' + i,
  title: 't' + i,
  url: 'https://musicbrainz.org/recording/12345678-1234-1234-1234-123456789abc',
});
for (const [text, groups] of cases)
  test(text, () => {
    assert.deepEqual(interpret(text), groups);
    const lists = groups.map((g) => ({
      tag: moodTags[g][0],
      tracks: Array.from({ length: 100 }, (_, i) => fixture(i)),
    }));
    const seen = new Set();
    for (let i = 0; i < 3; i++) {
      const result = rank(lists, groups, seen);
      assert.equal(result.length, 30);
      assert.equal(new Set(result.map((t) => t.artist)).size, 30);
      for (const t of result) {
        assert(t.full);
        assert(!seen.has(t.id));
        seen.add(t.id);
      }
    }
  });
test('unknown, English, intersections and strict matching', () => {
  assert.deepEqual(interpret('xyz'), []);
  assert.deepEqual(interpret('romantic piano jazz'), ['낭만적인', '피아노', '재즈']);
  const t = fixture(0);
  const rows = rank(
    [
      { tag: 'dreamy', tracks: [fixture(1), t] },
      { tag: 'romantic', tracks: [t] },
    ],
    ['몽환적인', '낭만적인'],
  );
  assert.deepEqual(
    rows.map((r) => r.full),
    [true, false],
  );
  assert.equal(
    match(t, [
      { ...t, artist: 'Cover', link: 'x' },
      { ...t, title: 't0 (Live)', link: 'x' },
    ]),
    undefined,
  );
});
test('worker origin, tag, credit and rate checks', async () => {
  const call = (q, origin = 'https://youwantbae-debug.github.io', env = {}) =>
    worker.fetch(new Request('https://example.com/tags?' + q, { headers: { Origin: origin } }), env);
  const q = 'tag=calm&page=1';
  assert.equal((await call(q, 'https://wrong.example')).status, 403);
  assert.equal((await call(q + '&url=x')).status, 400);
  assert.equal((await call(q + '&tag=bad')).status, 400);
  assert.equal((await call(q)).status, 503);
  const env = { LIMITER: { limit: async () => ({ success: false }) } };
  assert.equal((await call(q, undefined, env)).status, 429);
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (url, init) => {
      assert.equal(init.redirect, 'manual');
      const u = new URL(url);
      assert.equal(u.origin + u.pathname, 'https://musicbrainz.org/ws/2/recording');
      assert.equal(u.searchParams.get('query'), 'tag:"calm"');
      assert.equal(u.searchParams.get('offset'), '0');
      const row = {
        id: '12345678-1234-1234-1234-123456789abc',
        title: 't',
        'artist-credit': [{ name: 'a', joinphrase: ' & ' }, { artist: { name: 'b' } }],
      };
      return Response.json({
        recordings: [
          row,
          { ...row, tags: [{ name: 'rock' }] },
          { ...row, tags: [{ name: 'calm', count: 0 }] },
          { ...row, tags: [{ name: 'Calm', count: 2 }] },
        ],
      });
    };
    env.LIMITER.limit = async () => ({ success: true });
    const res = await call(q, undefined, env);
    assert.equal(res.status, 200);
    const rows = (await res.json()).lists[0].tracks;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].artist, 'a & b');
  } finally {
    globalThis.fetch = original;
  }
});
test('iTunes fallback only displays verified metadata matches, without inventing tags', () => {
  const rows = ['Dreamy', 'Dreamy', 'Unrelated', 'Dreamyland', 'Romantic'].map((title, i) => ({
    title,
    artist: 'a',
    link: 'x',
    album: i === 0 ? 'Romantic' : '',
  }));
  const found = moodCore.metadata(rows, ['몽환적인', '낭만적인'], new Set(), [], []);
  assert.equal(found.length, 2);
  assert.equal(found[0].full, true);
  assert.equal(found[1].full, false);
  assert.deepEqual(found[0].tags, []);
  assert.equal(moodCore.metadata(rows, ['몽환적인'], new Set([found[0].id]), [], []).length, 0);
});
