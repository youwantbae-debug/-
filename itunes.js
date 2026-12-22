'use strict';
// A separate provider boundary keeps catalog requests out of the MIDI engine.
const itunes = (() => {
  const pending = new Map();
  const recent = [];
  const country = 'US';

  let callbackUntil = 0,
    retryAfter = 0;
  function failure(code, message) {
    console.warn('[MIDI Room / iTunes]', code, message);
    return Object.assign(new Error(message), { code });
  }
  function reserve() {
    const now = Date.now();
    while (recent.length && recent[0] <= now - 60000) recent.shift();
    const until = Math.max(retryAfter, recent.length >= 15 ? recent[0] + 60000 : 0);
    if (until > now)
      throw failure(
        'THROTTLED',
        '요청이 많습니다. ' + Math.ceil((until - now) / 1000) + '초 후 다시 시도하세요.',
      );
    if (navigator.onLine === false) throw failure('OFFLINE', '인터넷 연결을 확인하세요.');
    recent.push(now);
  }
  function limited(retry) {
    retryAfter = Math.max(
      retryAfter,
      Date.now() + 60000,
      Number(retry) > 0 ? Date.now() + Number(retry) * 1000 : Date.parse(retry) || 0,
    );
    return failure('RATE_LIMIT', 'iTunes 요청 한도에 도달했습니다. 잠시 후 다시 시도하세요.');
  }
  const ratePattern = /too many requests|rate limit|quota exceeded|request limit/i;
  function unpack(data) {
    if (ratePattern.test(data?.errorMessage || '')) throw limited();
    if (!Array.isArray(data?.results)) throw failure('SCHEMA', 'iTunes 응답에 검색 결과 목록이 없습니다.');
    return data.results;
  }
  async function callbackRequest(url) {
    try {
      const rows = await jsonp(url);
      callbackUntil = Date.now() + 300000;
      return rows;
    } catch (error) {
      callbackUntil = 0;
      throw error;
    }
  }
  async function load(url) {
    reserve();
    if (Date.now() < callbackUntil || typeof AbortController === 'undefined') return callbackRequest(url);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    let response;
    try {
      response = await fetch(url, {
        signal: controller.signal,
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
      });
      if (response.status === 429) throw limited(response.headers.get('Retry-After'));
      if (!response.ok)
        throw failure('HTTP_' + response.status, 'iTunes 요청 실패 (HTTP ' + response.status + ').');
      const text = await response.text();
      if (ratePattern.test(text.slice(0, 250)) && !text.trimStart().startsWith('{')) throw limited();
      return unpack(JSON.parse(text));
    } catch (error) {
      if (error.code && typeof error.code === 'string') throw error;
      const timeout = controller.signal.aborted || error.name === 'AbortError';
      const parse = error.name === 'SyntaxError';
      if (!timeout && !parse && error.name !== 'TypeError') throw error;
      const cause = timeout
        ? '응답 시간 초과'
        : parse
          ? 'JSON 해석 실패'
          : response
            ? '응답 읽기 실패'
            : '연결 실패 또는 CORS 차단';
      console.warn('[MIDI Room / iTunes] fetch', cause, response?.status, error.name);
      clearTimeout(timer);
      reserve();
      try {
        return await callbackRequest(url);
      } catch (second) {
        if (second.code === 'RATE_LIMIT') throw second;
        throw failure(second.code, cause + ' · ' + second.message);
      }
    } finally {
      clearTimeout(timer);
    }
  }
  // Only the sandbox can execute the remote callback. Ignore unrelated messages.
  function jsonp(url) {
    return new Promise((resolve, reject) => {
      const frame = document.createElement('iframe');
      frame.hidden = true;
      frame.setAttribute('sandbox', 'allow-scripts');
      let ready = false,
        done = false;
      const timer = setTimeout(() => finish(ready ? 'timeout' : 'frame'), 10000);
      const errors = {
        timeout: 'JSONP 응답 시간이 초과됐습니다.',
        frame: '브라우저에서 검색 프레임을 시작하지 못했습니다.',
        script: 'iTunes 검색 스크립트를 불러오지 못했습니다. 연결 또는 콘텐츠 차단 설정을 확인하세요.',
        missing: 'iTunes 스크립트에서 JSONP 콜백이 실행되지 않았습니다.',
      };
      function finish(type, data) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        window.removeEventListener('message', message);
        frame.remove();
        if (type !== 'result') return reject(failure('JSONP_' + type.toUpperCase(), errors[type]));
        try {
          resolve(unpack(data));
        } catch (error) {
          reject(error);
        }
      }
      function message(e) {
        if (e.source !== frame.contentWindow || e.origin !== 'null' || e.data?.service !== 'itunes') return;
        const { type, data } = e.data;
        if (type === 'ready') ready = true;
        else if (['result', 'script', 'missing'].includes(type)) finish(type, data);
      }
      window.addEventListener('message', message);
      frame.srcdoc = `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><body><script>
        function send(type,data){parent.postMessage({service:'itunes',type,data},'*')}
        send('ready');
        let called=false;
        window.receiveMusic=function(data){called=true;send('result',data)};
        const script=document.createElement('script');
        script.onerror=()=>send('script');
        script.onload=()=>{if(!called)send('missing')};
        script.src=${JSON.stringify(url + '&callback=receiveMusic')};
        document.body.appendChild(script);
      </script>`;
      document.body.appendChild(frame);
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
        console.debug('[MIDI Room / iTunes]', endpoint, { received: rows.length, shown: unique.size });
        if (endpoint === 'search' && rows.length && !unique.size)
          throw failure('FILTERED', '검색 결과 중 표시 가능한 곡이 없습니다.');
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
      artistId: Number.isSafeInteger(row.artistId) && row.artistId > 0 ? String(row.artistId) : '',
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
    search(term, attribute, limit = 30) {
      return request('search', {
        media: 'music',
        entity: 'song',
        limit: limit === 200 ? 200 : 30,
        term,
        ...(attribute ? { attribute } : {}),
      });
    },
    lookup(ids) {
      return request('lookup', { id: ids.join(',') });
    },
  };
})();
