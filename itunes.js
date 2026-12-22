'use strict';
// A separate provider boundary keeps catalog requests out of the MIDI engine.
const itunes = (() => {
  const pending = new Map();
  const recent = [];
  const country = 'KR';

  let useCallback = false,
    retryAfter = 0;
  const unavailable = 'iTunes에 연결할 수 없습니다. 네트워크나 요청 제한을 확인하고 잠시 후 다시 시도하세요.';
  function reserve() {
    const now = Date.now();
    while (recent.length && recent[0] <= now - 60000) recent.shift();
    const until = Math.max(retryAfter, recent.length >= 15 ? recent[0] + 60000 : 0);
    if (until > now)
      throw new Error('요청이 많습니다. ' + Math.ceil((until - now) / 1000) + '초 후 다시 시도하세요.');
    if (!navigator.onLine) throw new Error('인터넷 연결을 확인하세요.');
    recent.push(now);
  }
  async function load(url) {
    reserve();
    if (useCallback) return jsonp(url);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
      });
      if (response.status === 429) {
        const retry = response.headers.get('Retry-After');
        retryAfter = Math.max(
          Date.now() + 60000,
          Number(retry) > 0 ? Date.now() + Number(retry) * 1000 : Date.parse(retry) || 0,
        );
        throw new Error('iTunes 요청 한도에 도달했습니다. 잠시 후 다시 시도하세요.');
      }
      if (!response.ok) throw new Error(unavailable);
      const data = await response.json();
      if (!Array.isArray(data?.results)) throw new Error(unavailable);
      return data.results;
    } catch (error) {
      if (error instanceof TypeError) {
        // Remember the CORS fallback so later requests need only one call.
        useCallback = true;
        reserve();
        return jsonp(url);
      }
      if (error.name === 'AbortError') throw new Error('검색 시간이 초과됐습니다. 다시 시도하세요.');
      if (error instanceof SyntaxError) throw new Error(unavailable);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  // Isolate the JSONP script from studio globals and browser storage.
  function jsonp(url) {
    const key = url + '&callback=receiveMusic';
    return new Promise((resolve, reject) => {
      const frame = document.createElement('iframe');
      frame.hidden = true;
      frame.setAttribute('sandbox', 'allow-scripts');
      const timeout = setTimeout(() => finish(null), 12000);
      function finish(data) {
        clearTimeout(timeout);
        window.removeEventListener('message', message);
        frame.remove();
        if (!Array.isArray(data?.results)) reject(new Error(unavailable));
        else resolve(data.results);
      }
      function message(e) {
        if (e.source === frame.contentWindow && e.origin === 'null') finish(e.data);
      }
      window.addEventListener('message', message);
      frame.srcdoc = `<meta name="referrer" content="no-referrer"><script>
        function receiveMusic(data){parent.postMessage(data,'*')}
        const script=document.createElement('script');
        script.onerror=()=>receiveMusic(null);
        script.src=${JSON.stringify(key)};
        document.head.append(script);
      </script>`;
      document.body.append(frame);
    });
  }
  function request(endpoint, params) {
    const url = new URL(endpoint, 'https://itunes.apple.com/');
    url.search = new URLSearchParams({ country, explicit: 'No', ...params });
    const key = url.href;
    if (pending.has(key)) return pending.get(key);
    const job = load(key)
      .then((rows) => {
        const unique = new Map();
        for (const row of rows) {
          const track = normalize(row);
          if (track) unique.set(track.id, track);
        }
        return [...unique.values()];
      })
      .finally(() => pending.delete(key));
    pending.set(key, job);
    return job;
  }
  function https(value, domains) {
    try {
      const u = new URL(value);
      if (
        u.protocol === 'https:' &&
        !u.username &&
        !u.password &&
        domains.some((d) => u.hostname === d || u.hostname.endsWith('.' + d))
      )
        return u.href;
    } catch {}
    return '';
  }
  const string = (value) => (typeof value === 'string' ? value.trim() : '');
  function normalize(row) {
    if (
      row?.kind !== 'song' ||
      row.trackExplicitness === 'explicit' ||
      !Number.isSafeInteger(row.trackId) ||
      row.trackId <= 0
    )
      return null;
    const link = https(row.trackViewUrl, ['itunes.apple.com', 'music.apple.com']);
    const date = string(row.releaseDate);
    return {
      id: String(row.trackId),
      title: string(row.trackName),
      artist: string(row.artistName),
      album: string(row.collectionName),
      genre: string(row.primaryGenreName),
      duration:
        Number.isFinite(row.trackTimeMillis) && row.trackTimeMillis > 0 ? row.trackTimeMillis / 1000 : null,
      released: /^\d{4}-\d\d-\d\d/.test(date) ? date.slice(0, 10) : '',
      link,
      art: link ? https(row.artworkUrl100 || row.artworkUrl60, ['mzstatic.com']) : '',
      hasPreview: Boolean(https(row.previewUrl, ['itunes.apple.com', 'mzstatic.com', 'apple.com'])),
    };
  }
  return {
    search(term, attribute) {
      return request('search', {
        media: 'music',
        entity: 'song',
        limit: 30,
        term,
        ...(attribute ? { attribute } : {}),
      });
    },
    lookup(ids) {
      return request('lookup', { id: ids.join(',') });
    },
  };
})();
