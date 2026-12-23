'use strict';
(() => {
  const endpoint = 'https://midi-room-moods.youwantbae.workers.dev/tags';
  const core = window.moodCore,
    lib = window.moodLibrary,
    tags = window.moodTags;
  const choices = new Set(),
    excluded = new Set(),
    history = [],
    sessions = new Map(),
    pending = new Set();
  let negative = [],
    activeNegative = [];
  let inferred = [],
    current = [],
    active = [],
    job = null,
    last = 0;
  const el = (type, text) => {
    const x = document.createElement(type);
    x.textContent = text;
    return x;
  };
  const button = (text, fn) => {
    const b = el('button', text);
    b.onclick = fn;
    return b;
  };
  function mode(on) {
    $('moodPanel').hidden = !on;
    $('normalBrowse').hidden = on;
    $('moodMode').setAttribute('aria-pressed', on);
    $('normalMode').setAttribute('aria-pressed', !on);
    if (!on) job?.abort();
  }
  for (const name of ['normal','genre','artist','mood']) {
    $(name+'Mode').onclick = () => {
      mode(name === 'mood');
      window.dispatchEvent(new CustomEvent('browsechange',{detail:name}));
    };
  }
  window.addEventListener('spacechange', (e) => {
    if (e.detail !== 'discover') job?.abort();
  });
  const selected = () => [...new Set([...choices, ...inferred])].filter((x) => !excluded.has(x));
  function update() {
    const groups = selected();
    for (const b of $('moodChoices').children) b.setAttribute('aria-pressed', groups.includes(b.textContent));
    $('moodInterpret').textContent =
      $('moodText').value.trim() && !inferred.length
        ? '해석할 수 있는 키워드가 없습니다. 감성을 직접 선택하세요.'
        : groups.length > 6
          ? '한 번에 6개까지 선택하세요.'
          : groups.length
            ? '선택한 조건 · ×로 제외'
            : '감성을 선택하거나 문장을 입력하세요.';
    $('moodSelection').replaceChildren(
      ...negative.map((g) =>
        button('제외 · ' + g + ' ×', () => {
          negative = negative.filter((x) => x !== g);
          update();
        }),
      ),
      ...groups.map((g) => button(g + ' · ' + tags[g].join(' / ') + ' ×', () => toggle(g))),
    );
    $('recommend').disabled = !!job || !groups.length || groups.length > 6;
  }
  function toggle(g) {
    if (selected().includes(g)) {
      choices.delete(g);
      excluded.add(g);
    } else {
      excluded.delete(g);
      choices.add(g);
    }
    update();
  }
  for (const g of Object.keys(tags).slice(0, 18)) $('moodChoices').append(button(g, () => toggle(g)));
  $('moodText').oninput = () => {
    ({ groups: inferred, excluded: negative } = core.parse($('moodText').value));
    excluded.clear();
    update();
  };
  $('resetMood').onclick = () => {
    job?.abort();
    choices.clear();
    excluded.clear();
    inferred = [];
    negative = [];
    $('moodText').value = '';
    update();
    $('moodOutput').hidden = true;
    $('moodStatus').textContent = '';
  };
  update();
  const messages = {
    LIMIT: 'MusicBrainz 요청 한도에 도달했습니다. 잠시 후 다시 시도하세요.',
    CONFIG: 'Worker 요청 제한 설정을 확인하세요.',
    FORMAT: 'MusicBrainz 응답 형식 오류',
    TIMEOUT: 'MusicBrainz 응답 시간이 초과됐습니다.',
    INPUT: '태그 요청을 확인하세요.',
  };
  const format = window.moodFormat;
  async function readJSON(response, file, source) {
    const type = response.headers.get('content-type') || '';
    if (!response.ok && source === 'FMA')
      throw format.problem(
        file,
        source,
        'HTTP ' + response.status,
        '200',
        response.status,
        response.status === 404 ? 'JSON 파일을 찾을 수 없습니다' : '데이터 연결 실패',
      );
    if (!/^application\/(?:[\w.-]+\+)?json(?:;|$)/i.test(type))
      throw format.problem(
        file,
        source,
        'Content-Type ' + type,
        'application/json',
        type,
        source === 'FMA' ? '데이터 형식 불일치' : 'Worker 응답 형식 오류',
      );
    try {
      return await response.json();
    } catch {
      throw format.problem(file, source, 'JSON', 'valid JSON', undefined, 'JSON 문법 오류');
    }
  }
  async function load(groups, turn, signal) {
    const url = new URL(endpoint);
    url.searchParams.set('page', String(1 + turn));
    // Keep exactly the same search terms across pages.
    const terms = new Set(groups.flatMap((g) => tags[g]));
    for (const term of terms) url.searchParams.append('tag', term);
    let res;
    try {
      res = await fetch(url, {
        signal,
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      });
    } catch {
      throw Error('추천 서버 연결 실패 · Worker 배포 주소와 네트워크를 확인하세요.');
    }
    const data = await readJSON(res, url.href, 'Worker');
    if (data?.upstreamStatus === 503) throw Error('MusicBrainz 일시 이용 불가(503)');
    if (!res.ok) throw Error(messages[data?.error] || 'Worker 연결 실패 · HTTP ' + res.status);
    const invalid = (field, value) =>
      format.problem(url.href, 'Worker', field, 'valid Worker response', value, 'Worker 응답 형식 오류');
    if (!Array.isArray(data?.lists)) throw invalid('lists', data?.lists);
    const lists = [];
    let warning = data.rejected > 0 ? 'MusicBrainz 곡 데이터 형식 오류 · 일부 제외' : '';
    for (const entry of data.lists) {
      const name = format.tag(entry?.tag);
      if (!terms.has(name)) {
        warning = invalid('lists[].tag', entry?.tag).message;
        continue;
      }
      try {
        const result = format.list(entry.tracks, 'MusicBrainz', url.href, name);
        lists.push(result);
        warning = result.issue || warning;
      } catch (e) {
        warning = e.message;
      }
    }
    if (!lists.length) throw invalid('lists[].tracks', data.lists);
    if (warning && !lists.some((l) => l.tracks.length)) throw Error(warning);
    return { lists, received: Number.isInteger(data.received) ? data.received : 100, warning };
  }
  function filters() {
    for (const [id, get, label] of [
      ['mGenre', (t) => t.apple?.genre, '전체 장르'],
      ['mYear', (t) => t.apple?.released?.slice(0, 3), '전체 시기'],
    ]) {
      const values = [...new Set(current.map(get).filter(Boolean))].sort(),
        field = $(id),
        old = field.value;
      field.replaceChildren(
        new Option(label, ''),
        ...values.map((v) => new Option(id === 'mYear' ? v + '0년대' : v, v)),
      );
      if (values.includes(old)) field.value = old;
    }
  }
  function visible(t) {
    const a = t.apple,
      d = a?.duration,
      l = $('mLength').value,
      v = $('mVoice').value;
    return (
      t.artist.toLowerCase().includes($('mArtist').value.trim().toLowerCase()) &&
      (!$('mGenre').value || a?.genre === $('mGenre').value) &&
      (!$('mYear').value || a?.released?.startsWith($('mYear').value)) &&
      (!l || (d && (l === 'short' ? d < 180 : l === 'medium' ? d >= 180 && d <= 300 : d > 300))) &&
      (!v || t.tags.some((x) => (v === 'vocal' ? ['vocal', 'vocals'].includes(x) : x === 'instrumental')))
    );
  }
  async function connect(t, signal) {
    const request = lib.find(t.artist + ' ' + t.title);
    // Shared iTunes requests may have other consumers. Stop waiting without cancelling them.
    const rows = await (signal
      ? Promise.race([
          request,
          new Promise((_, reject) =>
            signal.addEventListener('abort', () => reject(Error('취소')), { once: true }),
          ),
        ])
      : request);
    t.apple = core.match(t, rows);
  }
  const appleAttempts = new Map();
  let appleQueue = Promise.resolve();
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      entry.target.querySelector('button')?.click();
    }
  });
  function paint() {
    observer.disconnect();
    filters();
    const root = $('moodRows');
    root.replaceChildren();
    lib.reset();
    const rows = current.filter(visible);
    if (!rows.length) root.append(el('p', '확인된 정보 중 필터에 맞는 곡이 없습니다.'));
    for (const full of [true, false]) {
      const list = rows.filter((t) => t.full === full);
      if (!list.length) continue;
      root.append(
        el('h4', (full ? '모든 검색 조건 일치' : '일부 검색 조건 일치') + ' · ' + list.length + '곡'),
      );
      for (const t of list) {
        const row = document.createElement('article');
        if (t.apple || appleAttempts.get(t.id)) row.append(lib.render((t.apple ||= appleAttempts.get(t.id))));
        else {
          row.append(el('strong', t.title + ' · ' + t.artist));
          const b = button('iTunes에서 확인', async () => {
            if (pending.has(t.id) || appleAttempts.has(t.id)) return;
            pending.add(t.id);
            b.disabled = true;
            try {
              const request = appleQueue.then(async () => {
                if (!$('moodPanel').hidden && current.includes(t) && b.isConnected) {
                  await connect(t);
                  appleAttempts.set(t.id, t.apple || null);
                  if (appleAttempts.size > 300) appleAttempts.delete(appleAttempts.keys().next().value);
                  await new Promise((resolve) => setTimeout(resolve, 4500));
                }
              });
              appleQueue = request.catch(() => {});
              await request;
              if (t.apple) {
                paint();
                $('moodStatus').textContent =
                  current.length + '곡 · Apple 확인 ' + current.filter((x) => x.apple).length + '곡';
              } else b.textContent = '동일한 곡을 확인하지 못했습니다.';
            } catch (e) {
              b.textContent = e.message;
              b.disabled = false;
            } finally {
              pending.delete(t.id);
              b.disabled = appleAttempts.has(t.id);
            }
          });
          b.disabled = pending.has(t.id) || appleAttempts.has(t.id);
          if (appleAttempts.has(t.id)) b.textContent = '동일한 곡을 확인하지 못했습니다.';
          else observer.observe(row);
          row.append(el('p', 'Apple 곡 확인 후 즐겨찾기와 메모를 사용할 수 있어요.'), b);
        }
        const reason = el('p', t.hits.join(' · ') + ' — ');
        const fma = t.source === 'FMA';
        const link = el('a', (fma ? 'FMA #' + t.sourceId + ' · 곡 검색' : 'MusicBrainz') + ' ↗');
        reason.append('태그 ' + t.relevant.join(', ') + ' · ');
        link.href = fma
          ? 'https://freemusicarchive.org/search?quicksearch=' + encodeURIComponent(t.artist + ' ' + t.title)
          : t.url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        reason.append(link);
        row.append(reason);
        root.append(row);
      }
    }
    lib.updateHearts();
  }
  const fields = ['mArtist', 'mGenre', 'mYear', 'mLength', 'mVoice'];
  for (const id of fields) $(id).oninput = paint;
  function resetFilters() {
    for (const id of fields) $(id).value = '';
  }
  function showHistory() {
    $('mHistoryRows').replaceChildren(
      ...history.map((h) =>
        button(h.groups.join(' · ') + ' · ' + h.rows.length + '곡', () => {
          if (job) return;
          choices.clear();
          excluded.clear();
          inferred = [];
          negative = [];
          $('moodText').value = '';
          h.groups.forEach((g) => choices.add(g));
          update();
          active = h.groups;
          activeNegative = negative = h.omit;
          update();
          current = h.rows;
          resetFilters();
          $('moodOutput').hidden = false;
          $('moodHeading').textContent = active.join(' · ');
          $('moodStatus').textContent = '이전 추천 목록';
          $('moodBottom').textContent = '';
          paint();
        }),
      ),
    );
  }
  $('clearMoodHistory').onclick = () => {
    history.length = 0;
    sessions.clear();
    showHistory();
  };
  let localIndex;
  async function localLists(groups, signal, issues) {
    async function get(file) {
      let response;
      try {
        response = await fetch(file, { signal });
      } catch (e) {
        signal.throwIfAborted();
        throw format.problem(file, 'FMA', 'fetch', 'HTTP response', e, '로컬 데이터 연결 실패');
      }
      return readJSON(response, file, 'FMA');
    }
    if (!localIndex) {
      const file = './mood-data/index.json';
      const index = await get(file);
      if (index?.version !== 1 || !Array.isArray(index.tags))
        throw format.problem(file, 'FMA', 'index', 'version 1 with tags array', index);
      localIndex = new Map();
      for (const name of index.tags) {
        if (typeof name !== 'string' || !format.tag(name)) {
          issues.add(format.problem(file, 'FMA', 'tags[]', 'string', name).message);
          continue;
        }
        localIndex.set(format.tag(name), name);
      }
    }
    const requested = [...new Set(groups.flatMap((g) => core.tiers(g)).map(format.tag))].filter((t) =>
      localIndex.has(t),
    );
    const lists = await Promise.all(
      requested.map(async (tag) => {
        const file = './mood-data/' + encodeURIComponent(localIndex.get(tag)) + '.json';
        try {
          const result = format.list(await get(file), 'FMA', file, tag);
          if (result.issue) issues.add(result.issue);
          return result;
        } catch (e) {
          signal.throwIfAborted();
          issues.add(e.message);
          return null;
        }
      }),
    );
    return lists.filter(Boolean);
  }
  let retryAfter = 0;
  async function run(kind) {
    if (job || Date.now() - last < 1100) return;
    const groups = kind === 'start' ? selected() : active;
    if (!groups.length || groups.length > 6) return;
    const omit = kind === 'start' ? negative : activeNegative;
    const key = JSON.stringify([[...groups].sort(), [...omit].sort()]);
    const state = sessions.get(key) || { turn: 0, seen: new Set(), lists: null };
    const append = kind === 'append',
      status = $(append ? 'moodBottom' : 'moodStatus');
    job = new AbortController();
    const { signal } = job;
    const timer = setTimeout(() => job?.abort('timeout'), 35000);
    $('cancelMood').hidden = false;
    const controls = [
      ...document.querySelectorAll(
        '#moodChoices button,#moodSelection button,#moodText,#replaceMood,#appendMood,#clearMoodHistory',
      ),
    ];
    controls.forEach((b) => (b.disabled = true));
    update();
    status.textContent = '등록된 곡별 태그를 비교하고 있어요…';
    try {
      const previous = append ? current : [];
      for (const t of previous) state.seen.add(t.id);
      const known = lib.known();
      const past = history.flatMap((h) => h.rows);
      const issues = new Set();
      const local = await localLists(groups, signal, issues).catch((e) => {
        issues.add(e.message);
        return [];
      });
      signal.throwIfAborted();
      let lists = local.concat(state.lists || []),
        items = lists ? core.rank(lists, groups, state.seen, known, previous, past, omit) : [];
      let warning = [...issues].join(' · ');
      if (!items.length && state.turn < 10 && Date.now() >= retryAfter) {
        try {
          const batch = await load(groups, state.turn, signal);
          signal.throwIfAborted();
          lists = batch.lists;
          warning = [warning, batch.warning].filter(Boolean).join(' · ');
          state.turn = batch.received < 100 ? 10 : state.turn + 1;
          state.lists = lists;
          state.time = Date.now();
          items = core.rank(local.concat(lists), groups, state.seen, known, previous, past, omit);
        } catch (e) {
          signal.throwIfAborted();
          if (/한도|503/.test(e.message)) retryAfter = Date.now() + 60000;
          warning = [warning, e.message].filter(Boolean).join(' · ');
        }
      }
      sessions.set(key, state);
      if (sessions.size > 12) sessions.delete(sessions.keys().next().value);
      if (!items.length) {
        status.textContent =
          (warning || (Date.now() < retryAfter ? 'MusicBrainz 재시도 대기 중' : '새로운 검증 태그 곡 부족')) +
          (local.some((list) => list.tracks.length)
            ? ' · 로컬 목록에 새 곡 없음'
            : ' · 일치하는 로컬 태그 곡 없음') +
          (current.length ? ' · 기존 목록 유지' : '');
        return;
      }
      signal.throwIfAborted();
      for (const t of items) {
        state.seen.add(t.id);
        state.seen.add(core.key(t));
      }
      active = groups;
      activeNegative = omit;
      current = previous.concat(items);
      if (!append) {
        resetFilters();
        $('moodBottom').textContent = '';
      }
      history.unshift({ groups, omit, rows: current });
      history.length = Math.min(history.length, 6);
      showHistory();
      $('moodHeading').textContent = groups.join(' · ');
      $('moodOutput').hidden = false;
      $('moodStatus').textContent =
        current.length +
        '곡 · Apple 확인 ' +
        current.filter((t) => t.apple).length +
        '곡. ' +
        (items.length < 30 ? '현재 태그와 중복 조건에서 확보한 곡만 표시합니다. ' : '') +
        warning;
      if (append) status.textContent = items.length + '곡 추가 · ' + warning;
      paint();
    } catch (e) {
      status.textContent = signal.aborted
        ? signal.reason === 'timeout'
          ? '추천 요청 시간이 초과됐습니다.'
          : '추천을 취소했습니다.'
        : e.message;
    } finally {
      clearTimeout(timer);
      last = Date.now();
      job = null;
      controls.forEach((b) => (b.disabled = false));
      $('cancelMood').hidden = true;
      update();
    }
  }
  $('recommend').onclick = () => run('start');
  $('replaceMood').onclick = () => run('replace');
  $('appendMood').onclick = () => run('append');
  $('cancelMood').onclick = () => job?.abort();
})();
