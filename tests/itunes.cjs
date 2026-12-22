// Offline transport checks. Run with node --test tests/itunes.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require.resolve('../itunes.js'), 'utf8');

function provider(fetch) {
  return vm.runInNewContext(source + ';itunes', {
    fetch,
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    AbortController,
    navigator: { onLine: true },
  });
}
test('Korean and English parameters, pending request reuse, and batch lookup', async () => {
  const calls = [];
  const api = provider(async (url, options) => {
    calls.push(new URL(url));
    assert.equal(options.credentials, 'omit');
    return Response.json({ results: [] });
  });
  for (const [term, field] of [
    ['봄날', 'songTerm'],
    ['Queen', 'artistTerm'],
    ['Let It Be', 'albumTerm'],
  ]) {
    const start = calls.length;
    const pending = api.search(term, field);
    assert.equal(api.search(term, field), pending);
    assert.equal((await pending).length, 0);
    assert.equal(calls.length, start + 1);
    const url = calls.at(-1);
    assert.equal(url.origin, 'https://itunes.apple.com');
    assert.equal(url.pathname, '/search');
    assert.equal(url.searchParams.get('term'), term);
    assert.equal(url.searchParams.get('attribute'), field);
    assert.equal(url.searchParams.get('entity'), 'song');
    assert.equal(url.searchParams.get('country'), 'US');
    assert.equal(url.searchParams.get('media'), 'music');
    assert.equal(url.searchParams.get('limit'), '30');
    assert.equal(url.searchParams.get('explicit'), 'No');
  }
  await api.lookup(['1', '2']);
  assert.equal(calls.at(-1).pathname, '/lookup');
  assert.equal(calls.at(-1).searchParams.get('country'), 'US');
  assert.equal(calls.at(-1).searchParams.get('id'), '1,2');
});
test('rate limit is shared by both endpoints', async () => {
  let count = 0;
  const api = provider(async () => {
    count++;
    return Response.json({ results: [] });
  });
  for (let i = 0; i < 15; i++) await api.search(String(i));
  await assert.rejects(api.lookup(['1']), /요청이 많습니다/);
  assert.equal(count, 15);
});
test('429 responses block subsequent calls and malformed payloads are rejected', async () => {
  let calls = 0;
  const api = provider(async () => {
    calls++;
    return new Response(null, { status: 429, headers: { 'Retry-After': '120' } });
  });
  await assert.rejects(api.search('a'), /요청 한도/);
  await assert.rejects(api.search('b'), /요청이 많습니다/);
  assert.equal(calls, 1);
  await assert.rejects(provider(async () => Response.json({})).search('a'), /목록/);
});

test('HTTP errors and quota text are not retried via script', async () => {
  for (const [status, text, code] of [
    [403, '', 'HTTP_403'],
    [503, '', 'HTTP_503'],
    [200, 'Too many requests', 'RATE_LIMIT'],
  ]) {
    let count = 0;
    const api = provider(async () => {
      count++;
      return new Response(text, { status });
    });
    await assert.rejects(api.search('Queen'), { code });
    assert.equal(count, 1);
  }
});

test('failed callback does not lock subsequent searches to JSONP', async () => {
  for (const name of ['AbortError', 'SyntaxError', 'TypeError']) {
    let listener,
      calls = 0,
      removed = 0;
    const api = vm.runInNewContext(source + ';itunes', {
      URL,
      URLSearchParams,
      setTimeout,
      clearTimeout,
      AbortController,
      navigator: { onLine: true },
      fetch: async () => {
        if (++calls === 1) throw Object.assign(new Error(), { name });
        return Response.json({ results: [] });
      },
      window: { addEventListener: (_, fn) => (listener = fn), removeEventListener: () => (listener = null) },
      document: {
        createElement: () => ({
          setAttribute() {},
          contentWindow: {},
          remove() {
            removed++;
          },
        }),
        body: {
          appendChild(frame) {
            const event = { origin: 'null', data: { service: 'itunes', type: 'missing' } };
            listener({ ...event, source: {} });
            assert.ok(listener);
            listener({ ...event, source: frame.contentWindow });
          },
        },
      },
    });
    await assert.rejects(api.search('봄날'), { code: 'JSONP_MISSING' });
    assert.equal(removed, 1);
    assert.equal(listener, null);
    assert.equal((await api.search('Queen')).length, 0);
    assert.equal(calls, 2);
  }
});
