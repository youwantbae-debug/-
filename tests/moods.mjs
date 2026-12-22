import test from 'node:test';
import assert from 'node:assert/strict';
import '../mood-tags.js';
import '../mood-core.js';
import worker, { MusicBrainzGate } from '../mood-worker/index.mjs';
const { interpret, rank, match } = globalThis.moodCore;
const cases = [
  ['낭만적인', ['낭만적인']],
  ['몽환적인', ['몽환적인']],
  ['웅장한', ['웅장한']],
  ['쓸쓸한', ['쓸쓸한']],
  ['잔잔한', ['잔잔한']],
  ['신비로운', ['신비로운']],
  ['낭만적이고 몽환적인', ['낭만적인', '몽환적인']],
  ['낭만적이고 쓸쓸한', ['낭만적인', '쓸쓸한']],
  ['몽환적이고 신비로운', ['몽환적인', '신비로운']],
  ['비 오는 밤에 듣기 좋은 음악', ['비 오는 날', '밤']],
  ['우주를 여행하는 느낌의 음악', ['몽환적인', '신비로운', '우주']],
];
const fixture = (i) => ({
  artist: 'a' + i,
  title: 't' + i,
  url: 'https://musicbrainz.org/recording/12345678-1234-1234-1234-' + String(i).padStart(12, '0'),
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
      assert.equal(u.origin + u.pathname, 'https://musicbrainz.org/ws/2/recording/');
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
    const storage = new Map();
    const gate = new MusicBrainzGate({
      storage: {
        get: (k) => storage.get(k),
        delete: (k) => storage.delete(k),
        put: (k, v) =>
          typeof k === 'object'
            ? Object.entries(k).forEach(([name, value]) => storage.set(name, value))
            : storage.set(k, v),
      },
    });
    env.MUSICBRAINZ = { idFromName: () => 1, get: () => gate };
    const res = await call(q, undefined, env);
    assert.equal(res.status, 200);
    const rows = (await res.json()).lists[0].tracks;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].artist, 'a & b');
    assert.equal((await (await call(q, undefined, env)).json()).source, 'SPACING');
    storage.clear();
    globalThis.fetch = async () => new Response(null, { status: 503 });
    assert.equal((await (await call(q, undefined, env)).json()).source, 'MUSICBRAINZ');
    const blocked = await (await call(q, undefined, env)).json();
    assert.equal(blocked.source, 'COOLDOWN');
    assert.equal(blocked.previousStatus, 503);
    assert.equal((await call(q, undefined, env)).status, 429);
  } finally {
    globalThis.fetch = original;
  }
});
test('negative intent and tagged recordings only', () => {
  assert.deepEqual(moodCore.parse('잔잔하지만 너무 슬프지 않은 음악'), {
    groups: ['잔잔한'],
    excluded: ['쓸쓸한'],
  });
  const rows = rank(
    [{ tag: 'calm', tracks: [fixture(1), { ...fixture(2), tags: ['sad'] }] }],
    ['잔잔한'],
    new Set(),
    [],
    [],
    [],
    ['쓸쓸한'],
  );
  assert.equal(rows.length, 1);
  assert.equal(rank([{ tag: 'dream pop', tracks: [fixture(1)] }], ['몽환적인']).length, 0);
});
test('recording and FMA schemas retain units, IDs and tag evidence', () => {
  const row = {
    id: '12345678-1234-1234-1234-123456789abc',
    title: 'Example',
    'artist-credit': [{ artist: { name: 'A' }, joinphrase: ' & ' }, { name: 'B' }],
    length: 242000,
    tags: [{ name: ' Ｄｒｅａｍｙ ', count: 3 }, 'dreamy', { name: 'sad', count: 0 }],
  };
  const track = moodFormat.normalize(row, 'MusicBrainz', 'test');
  assert.equal(track.duration, 242);
  assert.equal(track.artist, 'A & B');
  assert.deepEqual(track.tags, ['dreamy']);
  assert.equal(track.tagCounts.dreamy, 3);
  const fma = moodFormat.normalize(
    { fmaId: 12, title: 'Example', artist: 'A', duration: 242, tags: [' Dream  Pop ', 'DREAM POP'] },
    'FMA',
    'test',
  );
  assert.deepEqual(fma.tags, ['dream pop']);
  assert.equal(fma.sourceId, '12');
  assert.equal(fma.duration, 242);
});
