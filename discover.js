'use strict';
(() => {
  const provider = itunes;
  const storageKey = 'midi-room:itunes:1';
  const catalog = new Map();
  const saved = new Map();
  const notice = (message) => {
    $('catalogNotice').hidden = !message;
    $('catalogNotice').textContent = message;
  };
  try {
    for (const [id, memo] of JSON.parse(localStorage.getItem(storageKey) || '[]')) {
      if (/^\d+$/.test(id) && typeof memo === 'string') saved.set(String(id), memo);
    }
  } catch {
    notice('브라우저 저장소를 열지 못했습니다. 즐겨찾기가 유지되지 않을 수 있습니다.');
  }
  function persist() {
    try {
      localStorage.setItem(storageKey, JSON.stringify([...saved]));
      notice('');
    } catch {
      notice('저장 공간을 확인하세요. 변경 사항은 현재 화면에서만 유지됩니다.');
    }
  }
  function node(tag, cls, text) {
    const el = document.createElement(tag);
    el.className = cls;
    if (text) el.textContent = text;
    return el;
  }
  function button(label, symbol) {
    const el = node('button', 'catalogButton');
    el.type = 'button';
    el.setAttribute('aria-label', label);
    el.title = label;
    icon(el, symbol);
    return el;
  }
  // Streams only on an explicit click. No media is handed to Web Audio, stored,
  // queued for the next song or sent into the composition pipeline.
  let current;
  function stopPreview() {
    if (!current) return;
    const { audio, control, status, title } = current;
    current = null;
    audio.onended =
      audio.onerror =
      audio.ontimeupdate =
      audio.onloadedmetadata =
      audio.onplaying =
      audio.onpause =
        null;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    status.hidden = true;
    icon(control, 'play');
    control.setAttribute('aria-label', (control.title = title + ' 미리 듣기'));
  }
  window.addEventListener('midistart', stopPreview);
  window.addEventListener('pagehide', stopPreview);
  let volume = 0.65;
  function player(row, track, control) {
    const status = node('div', 'previewLine');
    const timeline = node('progress', 'previewProgress');
    timeline.setAttribute('aria-label', '미리 듣기 진행률');
    const clock = node('span', '', '연결 중…');
    const level = node('input', 'previewLevel');
    Object.assign(level, { type: 'range', min: 0, max: 1, step: 0.01, value: volume });
    level.setAttribute('aria-label', '미리 듣기 음량');
    status.append(node('span', 'previewLabel', '미리 듣기'), timeline, clock, level);
    status.hidden = true;
    row.append(status);
    control.onclick = async () => {
      if (current?.control !== control) {
        stopPreview();
        stopAll();
        const audio = new Audio();
        audio.preload = 'none';
        audio.controls = false;
        audio.disableRemotePlayback = true;
        audio.src = track.preview;
        current = { audio, control, status, title: track.title };
        status.hidden = false;
        clock.textContent = '연결 중…';
        timeline.removeAttribute('value');
        audio.volume = level.value = volume;
        level.oninput = () => (audio.volume = volume = +level.value);
        audio.ontimeupdate = audio.onloadedmetadata = () => {
          if (audio !== current?.audio || !Number.isFinite(audio.duration)) return;
          timeline.max = audio.duration;
          timeline.value = audio.currentTime;
          clock.textContent = formatTime(audio.currentTime) + ' / ' + formatTime(audio.duration);
        };
        audio.onended = () => {
          if (current?.audio === audio) stopPreview();
        };
        audio.onerror = () => {
          if (current?.audio === audio) failed();
        };
        audio.onpause = audio.onplaying = () => {
          if (current?.audio !== audio) return;
          icon(control, audio.paused ? 'play' : 'pause');
          control.setAttribute(
            'aria-label',
            (control.title = track.title + (audio.paused ? ' 미리 듣기' : ' 일시정지')),
          );
        };
      }
      const { audio } = current;
      if (!audio.paused) {
        audio.pause();
        return;
      }
      try {
        await audio.play();
      } catch {
        if (current?.audio === audio && audio.paused) failed();
      }
    };
    function failed() {
      stopPreview();
      notice('미리 듣기를 재생할 수 없습니다. 공식 링크에서 확인하세요.');
    }
  }

  function updateHearts() {
    for (const heart of document.querySelectorAll('[data-favorite]')) {
      const active = saved.has(heart.dataset.favorite);
      heart.setAttribute('aria-pressed', String(active));
      heart.setAttribute(
        'aria-label',
        (heart.title = heart.dataset.title + (active ? ' 즐겨찾기 삭제' : ' 즐겨찾기 추가')),
      );
    }
    $('savedCount').textContent = saved.size;
  }
  function render(id, inLibrary) {
    const track = catalog.get(id);
    const title = track?.title || 'iTunes #' + id;
    const row = node('div', 'trackLine');
    const cover = node('div', 'cover');
    icon(cover, 'song');
    const description = node('div', 'catalogInfo');
    description.append(
      node('strong', '', title),
      node(
        'span',
        '',
        track ? [track.artist, track.album].filter(Boolean).join(' · ') : '곡 정보를 불러오지 못했습니다.',
      ),
    );
    const details = node(
      'small',
      '',
      [track?.genre, track?.duration ? formatTime(track.duration) : '', track?.released]
        .filter(Boolean)
        .join('  ·  '),
    );
    description.append(details);
    const heart = button(title, 'heart');
    heart.dataset.favorite = id;
    heart.dataset.title = title;
    heart.onclick = () => {
      if (saved.has(id)) {
        if (saved.get(id) && !confirm('이 곡과 작성한 제작 메모를 즐겨찾기에서 삭제할까요?')) return;
        saved.delete(id);
      } else saved.set(id, '');
      persist();
      updateHearts();
      if (inLibrary) showLibrary();
    };
    const promo = node('div', 'promo');
    const control = button(title + ' 미리 듣기', 'play');
    row.append(cover, description, control, heart, promo);
    control.disabled = true;
    const availability = node('small', '', '미리 듣기 없음');
    promo.append(availability);
    if (track?.link) {
      const link = node('a', 'storeLink');
      Object.assign(link, { href: track.link, target: '_blank', rel: 'noopener noreferrer' });
      const badge = node('img', 'badge');
      badge.alt = 'iTunes에서 보기';
      const badges = [
        'https://tools.applemediaservices.com/api/badges/get-it-on-itunes/badge/en-us?size=250x83',
        'https://toolbox.marketingtools.apple.com/api/v2/badges/get-it-on-itunes/badge/en-us?size=250x83',
        'https://linkmaker.itunes.apple.com/assets/shared/badges/en-us/itunes-lrg.svg',
      ];
      badge.onerror = () => {
        if (badges.length) badge.src = badges.shift();
        else {
          link.textContent = '공식 스토어 ↗';
          availability.textContent = '배지 연결 실패';
        }
      };
      badge.onload = () => {
        if (track.art) {
          const art = node('img', '');
          art.alt = '';
          art.loading = 'lazy';
          art.onload = () => cover.querySelector('svg')?.remove();
          art.src = track.art;
          cover.append(art);
          art.onerror = () => art.remove();
        }
        if (track.preview) {
          control.disabled = false;
          availability.textContent = 'Provided courtesy of iTunes';
        }
      };
      if (track.preview) {
        availability.textContent = '배지 확인 중…';
        player(row, track, control);
      }
      badge.src = badges.shift();
      link.append(badge);
      promo.prepend(link);
    }
    if (inLibrary) {
      const memo = node('textarea', 'memo');
      memo.setAttribute('aria-label', title + ' 제작 메모');
      memo.placeholder = '제작 아이디어를 적어 보세요';
      memo.value = saved.get(id);
      memo.maxLength = 1500;
      memo.rows = 1;
      memo.oninput = () => {
        saved.set(id, memo.value);
        persist();
      };
      row.append(memo);
    }
    return row;
  }

  let lastSearch = '',
    searching = false;
  $('searchForm').onsubmit = async (e) => {
    e.preventDefault();
    const term = $('term').value.trim();
    const attribute = $('searchField').value;
    const key = JSON.stringify([term, attribute]);
    if (!term) {
      $('term').focus();
      return;
    }
    if (searching || lastSearch === key) return;
    stopPreview();
    searching = true;
    $('searchForm').querySelector('button').disabled = true;
    $('term').readOnly = true;
    $('searchField').disabled = true;
    $('welcome').hidden = true;
    $('matches').replaceChildren();
    $('searchStatus').textContent = 'iTunes에서 검색 중…';
    lastSearch = '';
    try {
      const tracks = await provider.search(term, attribute);
      for (const [id] of catalog) if (!saved.has(id)) catalog.delete(id);
      for (const track of tracks) catalog.set(track.id, track);
      $('matches').replaceChildren(...tracks.map((t) => render(t.id, false)));
      $('searchStatus').textContent = tracks.length
        ? 'iTunes · ' + tracks.length + '곡'
        : '검색 결과가 없습니다. 다른 검색어를 입력해 보세요.';
      lastSearch = key;
      updateHearts();
    } catch (error) {
      $('searchStatus').textContent = error.message;
    } finally {
      searching = false;
      $('searchForm').querySelector('button').disabled = false;
      $('term').readOnly = false;
      $('searchField').disabled = false;
    }
  };
  function showLibrary() {
    if (current && $('savedRows').contains(current.control)) stopPreview();
    const query = $('filterSaved').value.trim().toLowerCase();
    const ids = [...saved.keys()].reverse().filter((id) => {
      const t = catalog.get(id);
      return !query || [t?.title, t?.artist].some((v) => v?.toLowerCase().includes(query));
    });
    const editing = document.activeElement.closest('#savedRows .memo');
    const editingId = editing?.parentElement.querySelector('[data-favorite]').dataset.favorite;
    const selection = editing && [editing.selectionStart, editing.selectionEnd];
    $('savedRows').replaceChildren(...ids.map((id) => render(id, true)));
    if (editingId && ids.includes(editingId)) {
      const memo = $('savedRows').children[ids.indexOf(editingId)].querySelector('.memo');
      memo.focus({ preventScroll: true });
      memo.setSelectionRange(...selection);
    }
    $('savedEmpty').hidden = saved.size > 0;
    $('savedStatus').textContent = !ids.length && saved.size ? '일치하는 곡이 없습니다.' : '';
    updateHearts();
  }
  let loading = false;
  async function restore() {
    showLibrary();
    const ids = [...saved.keys()].filter((id) => !catalog.has(id));
    if (!ids.length || loading) return;
    loading = true;
    $('savedStatus').textContent = 'iTunes에서 곡 정보 확인 중…';
    try {
      while (ids.length) {
        for (const track of await provider.lookup(ids.splice(0, 40)))
          if (saved.has(track.id)) catalog.set(track.id, track);
      }
      showLibrary();
    } catch (error) {
      showLibrary();
      $('savedStatus').textContent = error.message;
    } finally {
      loading = false;
    }
  }
  $('filterSaved').oninput = showLibrary;
  window.addEventListener('spacechange', ({ detail }) => {
    stopPreview();
    if (detail === 'favorites') restore();
  });
  if (document.body.dataset.space === 'favorites') restore();
})();
