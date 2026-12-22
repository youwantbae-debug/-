// Node 22+ · public MusicBrainz endpoint, no API key.
const origin = 'https://youwantbae-debug.github.io';
const url = new URL(process.argv[2] || 'https://midi-room-moods.youwantbae.workers.dev');
if (url.protocol !== 'https:' || !url.hostname.endsWith('.workers.dev'))
  throw Error('Worker HTTPS 주소를 확인하세요.');
const response = await fetch(new URL('/tags?tag=ambient&page=1', url), {
  headers: { Origin: origin },
  redirect: 'error',
  signal: AbortSignal.timeout(15000),
});
const data = await response.json().catch(() => ({}));
const tracks = data.lists?.[0]?.tracks;
const cors = response.headers.get('access-control-allow-origin');
console.log({
  status: response.status,
  source: data.source,
  retryAfter: data.retryAfter,
  previousStatus: data.previousStatus,
  error: data.error,
  upstreamStatus: data.upstreamStatus,
  exception: data.exception,
  received: data.received,
  cors,
  tag: data.lists?.[0]?.tag,
  count: tracks?.length,
});
if (!response.ok || cors !== origin || data.lists?.[0]?.tag !== 'ambient' || !tracks?.length) {
  console.error('검사 실패 · 위 상태 정보와 함께 확인해 주세요.');
  process.exitCode = 1;
} else console.table(tracks.slice(0, 3).map(({ artist, title }) => ({ artist, title })));
