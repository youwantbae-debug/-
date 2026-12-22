import '../mood-tags.js';
const allowed = new Set(Object.values(globalThis.moodTags).flat());
const origin = 'https://youwantbae-debug.github.io';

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
      group.set(row.id, {
        count: Number(t.count) || 0,
        tags: row.tags
          .filter((x) => typeof x?.name === 'string' && (x.count == null || Number(x.count) > 0))
          .map((x) => x.name.trim().toLowerCase()),
        title: row.title,
        artist,
        url: 'https://musicbrainz.org/recording/' + row.id,
      });
    }
  }
  return [...groups].map(([tag, rows]) => ({ tag, tracks: [...rows.values()] }));
}

async function search(tags, page, storage) {
  // The query is built exclusively from the local vocabulary.
  const params = new URLSearchParams({
    query: tags.map((t) => 'tag:"' + t + '"').join(' OR '),
    fmt: 'json',
    limit: '100',
    offset: String((page - 1) * 100),
  });
  const response = await fetch('https://musicbrainz.org/ws/2/recording/?' + params, {
    headers: { 'User-Agent': 'MIDIRoom/1.0 (' + origin + '/-/)', Accept: 'application/json' },
    redirect: 'manual',
    signal: AbortSignal.timeout(12000),
  });
  if (response.status >= 300 && response.status < 400)
    return [502, { error: 'REDIRECT', upstreamStatus: response.status }];
  if ([429, 503].includes(response.status)) {
    const retry = response.headers.get('Retry-After');
    const seconds = Number(retry) || (Date.parse(retry) - Date.now()) / 1000 || 0;
    const retryAfter = Math.max(60, Math.ceil(seconds));
    await storage.put({ next: Date.now() + retryAfter * 1000, previousStatus: response.status });
    return [429, { error: 'LIMIT', source: 'MUSICBRAINZ', upstreamStatus: response.status, retryAfter }];
  }
  if (!response.ok) return [502, { error: 'UPSTREAM', upstreamStatus: response.status }];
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
    let stage = 'LIMITER';
    try {
      if (!env.LIMITER) return reply(503, { error: 'CONFIG' });
      if (!(await env.LIMITER.limit({ key: req.headers.get('CF-Connecting-IP') || 'unknown' })).success)
        return reply(429, { error: 'LIMIT', source: 'IP_LIMIT', retryAfter: 60 });
      stage = 'FETCH';
      if (!env.MUSICBRAINZ) return reply(503, { error: 'CONFIG' });
      const stub = env.MUSICBRAINZ.get(env.MUSICBRAINZ.idFromName('recording-search'));
      const result = await stub.fetch(req);
      return reply(result.status, await result.json());
    } catch (e) {
      console.error(stage, e.name, e.message);
      return reply(502, { error: e.name === 'TimeoutError' ? 'TIMEOUT' : stage, exception: e.name });
    }
  },
};

export class MusicBrainzGate {
  constructor(state) {
    this.state = state;
    this.pending = new Map();
  }
  async fetch(req) {
    const url = new URL(req.url);
    const tags = url.searchParams.getAll('tag').sort(),
      page = url.searchParams.get('page');
    const key = JSON.stringify([tags, page]);
    if (this.pending.has(key)) {
      const [status, data] = await this.pending.get(key);
      return Response.json(data, { status });
    }
    if (this.pending.size)
      return Response.json({ error: 'LIMIT', source: 'BUSY', retryAfter: 2 }, { status: 429 });
    const task = this.run(tags, page);
    this.pending.set(key, task);
    try {
      const [status, data] = await task;
      return Response.json(data, { status });
    } finally {
      this.pending.delete(key);
    }
  }
  async run(tags, page) {
    const storage = this.state.storage;
    const remaining = ((await storage.get('next')) || 0) - Date.now();
    if (remaining > 0) {
      const previousStatus = await storage.get('previousStatus');
      return [
        429,
        {
          error: 'LIMIT',
          source: previousStatus ? 'COOLDOWN' : 'SPACING',
          previousStatus,
          retryAfter: Math.ceil(remaining / 1000),
        },
      ];
    }
    await storage.delete('previousStatus');
    await storage.put('next', Date.now() + 1100);
    try {
      return await search(tags, page, storage);
    } catch (error) {
      console.error('MusicBrainz fetch', error.name, error.message);
      return [502, { error: error.name === 'TimeoutError' ? 'TIMEOUT' : 'FETCH' }];
    }
  }
}
