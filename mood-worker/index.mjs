import '../mood-tags.js';
const allowed = new Set(Object.values(globalThis.moodTags).flat());
const origin = 'https://youwantbae-debug.github.io';
const pending = new Map();
let nextRequest = 0;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function extract(recordings, tags) {
  const groups = new Map(tags.map((tag) => [tag, new Map()]));
  for (const row of recordings) {
    if (!uuid.test(row?.id) || typeof row.title !== 'string' || !row.title.trim()) continue;
    const credit = row['artist-credit'];
    if (!Array.isArray(credit) || !credit.length || credit.some((c) => !(c.name || c.artist?.name))) continue;
    const artist = credit
      .map((c) => (c.name || c.artist.name) + (c.joinphrase || ''))
      .join('')
      .trim();
    if (!artist || !Array.isArray(row.tags)) continue;
    for (const t of row.tags) {
      const group = groups.get(t.name?.trim().toLowerCase());
      if (!group || (t.count != null && !(Number(t.count) > 0))) continue;
      group.set(row.id, { title: row.title, artist, url: 'https://musicbrainz.org/recording/' + row.id });
    }
  }
  return [...groups].map(([tag, rows]) => ({ tag, tracks: [...rows.values()] }));
}

async function search(tags, page) {
  // The query is built exclusively from the local vocabulary.
  const params = new URLSearchParams({
    query: tags.map((t) => 'tag:"' + t + '"').join(' OR '),
    fmt: 'json',
    limit: '100',
    offset: String((page - 1) * 100),
  });
  const response = await fetch('https://musicbrainz.org/ws/2/recording?' + params, {
    headers: { 'User-Agent': 'MIDIRoom/1.0 (' + origin + '/-/)', Accept: 'application/json' },
    redirect: 'manual',
    signal: AbortSignal.timeout(12000),
  });
  if (response.status >= 300 && response.status < 400)
    return [502, {error:'REDIRECT', upstreamStatus:response.status}];
  if ([429, 503].includes(response.status)) {
    nextRequest = Date.now() + Math.max(60, Number(response.headers.get('Retry-After')) || 0) * 1000;
    return [429, { error: 'LIMIT', upstreamStatus:response.status }];
  }
  if (!response.ok) return [502, { error: 'UPSTREAM', upstreamStatus:response.status }];
  const data = await response.json().catch(() => null);
  if (!Array.isArray(data?.recordings)) return [502, { error: 'FORMAT' }];
  const lists = extract(data.recordings, tags);
  return [200, { lists, received: data.recordings.length }];
}
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.headers.get('Origin') !== origin) return new Response(null, { status: 403 });
    const reply = (status, data) =>
      Response.json(data, {
        status,
        headers: { 'Access-Control-Allow-Origin': origin, 'Cache-Control': 'no-store', Vary: 'Origin' },
      });
    const tags = url.searchParams.getAll('tag').sort(),
      page = url.searchParams.get('page');
    if (
      req.method !== 'GET' ||
      url.pathname !== '/tags' ||
      url.search.length > 400 ||
      [...url.searchParams.keys()].some((x) => !['page', 'tag'].includes(x)) ||
      url.searchParams.getAll('page').length !== 1 ||
      !/^([1-9]|10)$/.test(page) ||
      !tags.length ||
      tags.length > 18 ||
      tags.some((t) => !allowed.has(t)) ||
      new Set(tags).size !== tags.length
    )
      return reply(400, { error: 'INPUT' });
    let stage='LIMITER';
    try {
      if (!env.LIMITER) return reply(503, { error: 'CONFIG' });
      if (!(await env.LIMITER.limit({ key: req.headers.get('CF-Connecting-IP') || 'unknown' })).success)
        return reply(429, { error: 'LIMIT' });
      stage='FETCH';
      const key = JSON.stringify([tags, page]);
      if (!pending.has(key)) {
        if (Date.now() < nextRequest) return reply(429, { error: 'LIMIT' });
        nextRequest = Date.now() + 1100;
        pending.set(
          key,
          search(tags, page).finally(() => pending.delete(key)),
        );
      }
      return reply(...(await pending.get(key)));
    } catch (e) {
      console.error(stage,e.name,e.message);
      return reply(502, { error: e.name === 'TimeoutError' ? 'TIMEOUT' : stage, exception:e.name });
    }
  },
};
