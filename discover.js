'use strict';
(() => {
  const provider = itunes;
  const storageKey = 'midi-room:itunes:1';
  const catalog = new Map();
  const saved = new Set(),
    notes = new Map(),
    lists = new Map();
  let searches = [],
    views = [],
    safe = true;
  const keyV2 = 'midi-room:itunes:2';
  const notice = (message) => {
    $('catalogNotice').hidden = !message;
    $('catalogNotice').textContent = message;
  };
  try {
    const data = JSON.parse(localStorage.getItem(keyV2) || 'null');
    if (data) {
      data.favorites.forEach((id) => saved.add(id));
      data.notes.forEach(([id, text]) => notes.set(id, text));
      data.lists.forEach(([name, ids]) => lists.set(name, new Set(ids)));
      searches = data.searches;
      views = data.views;
    } else {
      for (const [id, text] of JSON.parse(localStorage.getItem(storageKey) || '[]')) {
        if (!/^\d+$/.test(id) || typeof text !== 'string') continue;
        saved.add(String(id));
        if (text) notes.set(String(id), text);
      }
      if (saved.size) persist();
    }
  } catch {
    safe = false;
    notice('브라우저 저장소를 열지 못했습니다. 즐겨찾기가 유지되지 않을 수 있습니다.');
  }
  function persist() {
    try {
      if (!safe) throw Error();
      localStorage.setItem(
        keyV2,
        JSON.stringify({
          favorites: [...saved],
          notes: [...notes],
          lists: [...lists].map(([name, ids]) => [name, [...ids]]),
          searches,
          views,
        }),
      );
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
  function updateHearts() {
    for (const heart of document.querySelectorAll('[data-favorite]')) {
      const active = saved.has(heart.dataset.favorite);
      heart.setAttribute('aria-pressed', String(active));
      heart.setAttribute(
        'aria-label',
        (heart.title = heart.dataset.title + (active ? ' 즐겨찾기 삭제' : ' 즐겨찾기 추가')),
      );
    }
  }
  function render(id, inLibrary = false, detail = false) {
    const track = catalog.get(id);
    const title = track?.title || 'iTunes #' + id;
    const row = node('div', 'trackLine');
    const cover = node('div', 'cover');
    icon(cover, 'song');
    const description = node(detail ? 'div' : 'button', 'catalogInfo');
    if (!detail) {
      description.onclick = () => showDetail(id);
      cover.onclick = description.onclick;
    }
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
        saved.delete(id);
      } else saved.add(id);
      persist();
      updateHearts();
      if (inLibrary || detail) showLibrary();
    };
    const promo = node('div', 'promo');
    row.append(cover, description, heart, promo);
    const availability = node('small', '', track?.hasPreview ? '스토어에서 확인' : '미리 듣기 미지원');
    promo.append(availability);
    if (track?.link) {
      const link = node('a', 'storeLink');
      Object.assign(link, { href: track.link, target: '_blank', rel: 'noopener noreferrer' });
      const badge = node('img', 'badge');
      badge.loading = 'lazy';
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
          if (track.hasPreview) availability.textContent = 'iTunes';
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
        if (track.hasPreview) availability.textContent = 'Provided courtesy of iTunes';
      };
      badge.src = badges.shift();
      link.append(badge);
      promo.prepend(link);
    }
    if (inLibrary && chosen()) {
      const remove = action('목록에서 제거', () => {
        chosen().delete(id);
        persist();
        showLibrary();
      });
      remove.className = 'removeTrack';
      row.append(remove);
    }
    if (detail || (inLibrary && selection.value === 'notes')) {
      const memo = node('textarea', 'memo');
      memo.rows = detail ? 3 : 1;
      memo.maxLength = 1500;
      memo.placeholder = '제작 아이디어를 적어 보세요';
      memo.setAttribute('aria-label', title + ' 제작 메모');
      memo.value = notes.get(id) || '';
      memo.oninput = () => {
        if (memo.value) notes.set(id, memo.value);
        else notes.delete(id);
        persist();
      };
      row.append(memo);
    }
    return row;
  }
  function action(text, fn) {
    const el = node('button', '', text);
    el.type = 'button';
    el.onclick = fn;
    return el;
  }
  const dialog = $('trackDetail'),
    selection = $('collection');
  const chosen = () => (selection.value.startsWith('list:') ? lists.get(selection.value.slice(5)) : null);
  function menus(value = selection.value) {
    selection.replaceChildren(
      new Option('즐겨찾기', 'hearts'),
      new Option('제작 메모', 'notes'),
      ...Array.from(lists.keys(), (name) => new Option(name, 'list:' + name)),
    );
    selection.value = value || 'hearts';
    if (selection.selectedIndex < 0) selection.value = 'hearts';
    $('renameList').hidden = $('deleteList').hidden = !chosen();
  }
  function listName(old = '') {
    const name = prompt('플레이리스트 이름', old)?.trim().slice(0, 60);
    if (!name || name === old) return;
    if (lists.has(name)) {
      alert('이미 사용 중인 이름입니다.');
      return;
    }
    return name;
  }
  function makeList(id) {
    const name = listName();
    if (!name) return;
    lists.set(name, new Set(id ? [id] : []));
    persist();
    menus(id ? selection.value : 'list:' + name);
    if (!id) openList();
    else showDetail(id);
  }
  $('addList').onclick = () => makeList();
  $('renameList').onclick = () => {
    const old = selection.value.slice(5),
      name = listName(old);
    if (!name) return;
    lists.set(name, chosen());
    lists.delete(old);
    persist();
    menus('list:' + name);
    showLibrary();
  };
  $('deleteList').onclick = () => {
    if (!confirm('플레이리스트를 삭제할까요? 즐겨찾기와 메모는 유지됩니다.')) return;
    lists.delete(selection.value.slice(5));
    persist();
    menus('hearts');
    openList();
  };
  menus();
  function showDetail(id) {
    const t = catalog.get(id),
      body = $('detailBody');
    views = [id, ...views.filter((x) => x !== id)].slice(0, 6);
    persist();
    body.replaceChildren(render(id, false, true));
    if (t?.artist)
      body.append(
        action(t.artist + '의 다른 곡 보기', () => {
          dialog.close();
          if (document.body.dataset.space !== 'discover')
            document.querySelector('#spaces a[href="#discover"]').click();
          $('normalMode').click();
          query(t.artist, 'artistTerm');
        }),
      );
    const tools = node('div', 'pageTop');
    tools.append(
      node('h3', '', '플레이리스트'),
      action('＋ 새 목록', () => makeList(id)),
    );
    body.append(tools);
    for (const [name, ids] of lists) {
      const label = node('label', 'listCheck'),
        box = node('input', '');
      box.type = 'checkbox';
      box.checked = ids.has(id);
      box.onchange = () => {
        if (box.checked) ids.add(id);
        else ids.delete(id);
        persist();
      };
      label.append(box, name);
      body.append(label);
    }
    updateHearts();
    if (!dialog.open) dialog.showModal();
  }
  $('closeDetail').onclick = () => dialog.close();
  dialog.onclose = () => {
    showLibrary();
    home();
  };
  // Reuse a small set of in-memory search pages. Only IDs, queries and user text persist.
  const historyPages = [],
    cache = new Map(),
    attempted = new Map();
  let page = null,
    searching = false;
  function options(el, items, label, value = el.value) {
    el.replaceChildren(
      new Option(label, ''),
      ...[...new Set(items.filter(Boolean))]
        .sort((a, b) => a.localeCompare(b, 'ko'))
        .map((t) => new Option(t, t)),
    );
    if (items.includes(value)) el.value = value;
  }
  function paint() {
    const items = page.ids.map((id) => catalog.get(id)).filter(Boolean);
    const tracks = items.filter(
      (t) => (!page.genre || page.genre === t.genre) && (!page.artist || page.artist === t.artist),
    );
    if (page.sort === 'title') tracks.sort((a, b) => a.title.localeCompare(b.title, 'ko'));
    if (['old', 'new'].includes(page.sort))
      tracks.sort((a, b) =>
        !a.released || !b.released
          ? Number(!a.released) - Number(!b.released)
          : (page.sort === 'new' ? -1 : 1) * a.released.localeCompare(b.released),
      );
    $('matches').replaceChildren(...tracks.map((t) => render(t.id)));
    $('searchStatus').textContent = tracks.length
      ? page.term + ' · ' + tracks.length + '곡'
      : items.length
        ? '필터와 일치하는 곡이 없습니다.'
        : '검색 결과가 없습니다. 검색어나 범위를 바꿔 보세요.';
    updateHearts();
  }
  function display(next) {
    page = next;
    $('genreFooter').hidden = !page?.category;
    $('appendStatus').textContent = '';
    $('genreBar').hidden = !page?.category;
    $('genreTitle').textContent = page?.category || '';
    $('searchHome').hidden = !page;
    $('previousSearch').hidden = !historyPages.length;
    if (page && $('moodPanel').hidden) markBrowse(page.category ? 'genre' : page.field === 'artistTerm' ? 'artist' : 'normal');
    $('welcome').hidden = !!page;
    $('resultsTools').hidden = !page;
    $('term').value = page?.term || '';
    $('searchField').value = page?.field || '';
    if (!page) {
      $('matches').replaceChildren();
      $('searchStatus').textContent = '';
      home();
      return;
    }
    const tracks = page.ids.map((id) => catalog.get(id));
    options(
      $('byGenre'),
      tracks.map((t) => t.genre),
      '전체 장르',
      page.genre,
    );
    options(
      $('byArtist'),
      tracks.map((t) => t.artist),
      '전체 아티스트',
      page.artist,
    );
    $('sortTracks').value = page.sort;
    paint();
  }
  $('searchHome').onclick = () => {
    if (!searching) {
      historyPages.length = 0;
      display(null);
      markBrowse('normal');
    }
  };
  $('previousSearch').onclick = () => {
    if (!searching) display(historyPages.pop() || null);
  };
  for (const [id, key] of [
    ['byGenre', 'genre'],
    ['byArtist', 'artist'],
    ['sortTracks', 'sort'],
  ]) {
    $(id).onchange = () => {
      page[key] = $(id).value;
      paint();
    };
  }
  async function fetchRows(term, field = '', limit = 30) {
    const key = JSON.stringify([term, field, limit]);
    let entry = cache.get(key);
    if (!entry || Date.now() - entry.time > 60000) {
      const rows = await provider.search(term, field, limit);
      for (const t of rows) catalog.set(t.id, t);
      entry = { ids: rows.map((t) => t.id), time: Date.now() };
      cache.set(key, entry);
      if (cache.size > 8) cache.delete(cache.keys().next().value);
    }
    return entry.ids.map((id) => catalog.get(id));
  }
  const exploreRows = (term) => fetchRows(term, '', 200);
  const moodIds = new Set();
  window.moodLibrary = {
    known: () => [...catalog.values()],
    render: (t) => {
      catalog.set(t.id, t);
      moodIds.add(t.id);
      return render(t.id);
    },
    updateHearts,
    reset: () => moodIds.clear(),
    find: (term) => fetchRows(term, '', 30),
  };
  function pruneCatalog() {
    const keep = new Set([
      ...moodIds,
      ...genreExplorer.retained(),
      ...views,
      ...saved,
      ...notes.keys(),
      ...Array.from(lists.values()).flatMap((s) => [...s]),
      ...[page, ...historyPages, ...cache.values()].flatMap((p) => p?.ids || []),
    ]);
    for (const id of catalog.keys()) if (!keep.has(id)) catalog.delete(id);
  }
  let nextClick = 0;
  async function query(term, field = '', category = '', refresh = false, append = false) {
    if (searching || !term.trim()) return;
    term = term.trim();
    const key = category ? 'genre:' + category : JSON.stringify([term, field]);
    if (refresh && Date.now() < nextClick) {
      $(append ? 'appendStatus' : 'searchStatus').textContent = '잠시 후 다시 눌러 주세요.';
      return;
    }
    searching = true;
    const controls = [
      ...document.querySelectorAll(
        '#appendGenre,#moreGenre,#searchForm button,#searchForm select,#resultsTools button,#resultsTools select,#welcome button',
      ),
    ];
    controls.forEach((el) => (el.disabled = true));
    $('term').readOnly = true;
    $('term').value = term;
    $('searchField').value = field;
    const status = $(append ? 'appendStatus' : 'searchStatus');
    status.textContent = 'iTunes에서 검색 중…';
    try {
      let ids,
        hint = '';
      if (category) {
        const last = genreExplorer.last(category);
        if (last && !refresh) ids = last;
        else {
          const result = await genreExplorer.next(category, exploreRows, append);
          console.debug('[MIDI Room / 장르]', category, result.stats);
          ids = result.ids;
          if (!ids.length) {
            hint = result.exhausted
              ? '현재 검색 범위에서 새 곡을 모두 확인했습니다. 잠시 후 다시 시도하세요.'
              : '장르가 일치하는 새 곡이 없습니다.';
            if (refresh) {
              status.textContent = hint + (page.ids.length ? ' 기존 목록을 유지합니다.' : '');
              return;
            }
          } else if (ids.length < (append ? 30 : 60)) hint = '장르와 중복 조건에 맞는 곡만 표시합니다.';
          if (result.warning) hint += ' ' + result.warning;
          if (append) {
            const previous = page.ids.length;
            const all = page.ids.concat(ids);
            if (!page.genre && !page.artist && !page.sort) {
              page.ids = all;
              $('matches').append(...ids.map((id) => render(id)));
              const tracks = all.map((id) => catalog.get(id));
              options(
                $('byGenre'),
                tracks.map((t) => t.genre),
                '전체 장르',
              );
              options(
                $('byArtist'),
                tracks.map((t) => t.artist),
                '전체 아티스트',
              );
              $('searchStatus').textContent = category + ' · ' + all.length + '곡';
              updateHearts();
            } else display({ ...page, ids: all });
            status.textContent = all.length - previous + '곡 추가 · 전체 ' + all.length + '곡 ' + hint;
            return;
          }
        }
      } else {
        ids = (await fetchRows(term, field)).map((t) => t.id);
        searches = [[term, field], ...searches.filter(([t, f]) => term !== t || field !== f)].slice(0, 8);
        persist();
      }
      if (page && page.key !== key) historyPages.push(page);
      if (historyPages.length > 6) historyPages.shift();
      display({ ids, key, term, field, category, genre: '', artist: '', sort: '' });
      if (hint) $('searchStatus').textContent = (ids.length ? ids.length + '곡 · ' : '') + hint;
    } catch (error) {
      status.textContent =
        (error.code ? error.message : '검색 결과를 표시하지 못했습니다.') +
        (page ? ' 아래는 이전 결과입니다.' : '');
    } finally {
      controls.forEach((el) => (el.disabled = false));
      $('term').readOnly = false;
      searching = false;
      if (!artistLoading) pruneCatalog();
      if (category) nextClick = Date.now() + 750;
    }
  }
  $('searchForm').onsubmit = (e) => {
    e.preventDefault();
    query($('term').value, $('searchField').value);
  };
  function historyChips() {
    $('historyBox').hidden = !searches.length;
    $('historyItems').replaceChildren(
      ...searches.map(([t, f], i) => {
        const chip = node('span', 'chip'),
          del = action('×', () => {
            searches.splice(i, 1);
            persist();
            historyChips();
          });
        del.setAttribute('aria-label', t + ' 검색 기록 삭제');
        chip.append(
          action(t, () => query(t, f)),
          del,
        );
        return chip;
      }),
    );
  }
  $('clearHistory').onclick = () => {
    searches = [];
    cache.clear();
    historyPages.length = 0;
    persist();
    historyChips();
  };
  $('clearViews').onclick = () => {
    views = [];
    persist();
    home();
  };

  for (const label of genreExplorer.labels) $('genres').append(action(label, () => query(label, '', label)));
  $('moreGenre').onclick = () => {
    if (page?.category) query(page.category, '', page.category, true);
  };
  $('appendGenre').onclick = () => {
    if (page?.category) query(page.category, '', page.category, true, true);
  };
  let artistLoading = false,
    artistStarted = false,
    artistNext = 0;
  async function refreshArtists() {
    if (artistLoading || Date.now() < artistNext) return;
    artistStarted = artistLoading = true;
    const button = $('refreshArtists'),
      status = $('artistStatus');
    button.disabled = true;
    status.textContent = '아티스트를 찾는 중…';
    try {
      const { items, warning } = await genreExplorer.artists(exploreRows);
      if (items.length)
        $('artists').replaceChildren(
          ...items.map((x) => {
            const el = action(x.artist, () => query(x.artist, 'artistTerm'));
            el.dataset.artistId = x.id;
            return el;
          }),
        );
      status.textContent =
        (items.length === 30
          ? '30명'
          : items.length
            ? items.length + '명 · 중복을 제외한 새 아티스트입니다.'
            : '추가로 확인된 아티스트가 없습니다.') +
        ' ' +
        warning;
    } catch (e) {
      status.textContent = e.message;
    } finally {
      artistLoading = false;
      if (!searching) pruneCatalog();
      artistNext = Date.now() + 750;
      button.disabled = false;
    }
  }
  $('refreshArtists').onclick = refreshArtists;
  function markBrowse(mode) {
    for (const name of ['normal','genre','artist','mood'])
      $(name+'Mode').setAttribute('aria-pressed',name === mode);
    $('normalBrowse').dataset.mode = mode;
    $('genreView').hidden = mode !== 'genre';
    $('artistView').hidden = mode !== 'artist';
  }
  function browse(mode) {
    if (mode !== 'mood') {
      if (page && !searching) display(null);
      if (mode === 'artist' && !artistStarted) refreshArtists();
    }
    markBrowse(mode);
  }
  window.addEventListener('browsechange',e=>browse(e.detail));
  $('surprise').onclick = () => $('artistMode').click();
  $('browseGenres').onclick = () => $('genreMode').click();
  markBrowse('normal');
  function home() {
    if (page) return;
    historyChips();
    $('recentBox').hidden = !views.length;
    $('recentRows').replaceChildren(...views.map((id) => render(id)));

    updateHearts();
  }
  function libraryIds() {
    return [...(chosen() || (selection.value === 'notes' ? notes.keys() : saved))].reverse();
  }
  let visible = 40;
  function showLibrary() {
    const ids = libraryIds(),
      q = $('filterSaved').value.trim().toLowerCase();
    $('listName').textContent = selection.selectedOptions[0].textContent;
    $('savedCount').textContent = ids.length;
    options(
      $('libraryGenre'),
      ids.map((id) => catalog.get(id)?.genre),
      '전체 장르',
    );
    const matches = ids.filter((id) => {
      const t = catalog.get(id);
      return (
        (!$('libraryGenre').value || t?.genre === $('libraryGenre').value) &&
        (!q || [t?.title, t?.artist].some((x) => x?.toLowerCase().includes(q)))
      );
    });
    $('savedRows').replaceChildren(...matches.slice(0, visible).map((id) => render(id, true)));
    if (matches.length > visible)
      $('savedRows').append(
        action('더 보기', () => {
          visible += 40;
          showLibrary();
        }),
      );
    $('savedEmpty').hidden = !!ids.length;
    $('savedEmpty').querySelector('h3').textContent = chosen()
      ? '곡 상세에서 이 목록에 추가하세요'
      : selection.value === 'notes'
        ? '아직 메모가 없어요'
        : '아직 담은 곡이 없어요';
    $('savedStatus').textContent =
      ids.length && !matches.length ? '일치하는 곡이 없습니다.' : ids.length ? '최근 추가순' : '';
    updateHearts();
  }
  // Serialize lookups, including fast tab changes. Avoid repeatedly fetching unavailable IDs.
  let queue = Promise.resolve();
  function hydrate(ids, status) {
    queue = queue
      .then(async () => {
        const missing = ids.filter((id) => !catalog.has(id) && Date.now() - (attempted.get(id) || 0) > 60000);
        if (!missing.length) return;
        status.textContent = 'iTunes에서 곡 정보를 확인하는 중…';
        while (missing.length) {
          const batch = missing.splice(0, 40);
          const rows = await provider.lookup(batch);
          batch.forEach((id) => attempted.set(id, Date.now()));
          for (const t of rows) catalog.set(t.id, t);
        }
        if (status !== $('searchStatus') || (!page && !searching)) status.textContent = '';
        home();
        showLibrary();
      })
      .catch((e) => {
        home();
        showLibrary();
        if (status !== $('searchStatus') || (!page && !searching)) status.textContent = e.message;
      });
  }
  function openList() {
    menus();
    showShelf(chosen() ? 'lists' : selection.value);
    visible = 40;
    $('filterSaved').value = '';
    $('libraryGenre').value = '';
    showLibrary();
    hydrate(libraryIds(), $('savedStatus'));
  }
  function showShelf(view) {
    const projects = view === 'projects', playlist = view === 'lists';
    for (const button of $('shelf').children)
      button.setAttribute('aria-pressed',button.dataset.view === view);
    $('projects').hidden = !projects;
    $('projects').open = projects;
    $('savedMusic').hidden = projects || (playlist && !lists.size);
    $('noList').hidden = !playlist || !!lists.size;
    $('addList').hidden = !playlist;
    selection.hidden = !playlist;
    for (const option of selection.options) option.hidden = !option.value.startsWith('list:');
  }
  for (const button of $('shelf').children) button.onclick = () => {
    const view = button.dataset.view;
    if (view === 'projects' || (view === 'lists' && !lists.size)) return showShelf(view);
    selection.value = view === 'lists' ? 'list:'+lists.keys().next().value : view;
    openList();
  };
  $('toProjects').onclick = () => {
    document.querySelector('#spaces a[href="#favorites"]').click();
    showShelf('projects');
  };
  showShelf('hearts');
  selection.onchange = openList;
  $('filterSaved').oninput = $('libraryGenre').onchange = () => {
    visible = 40;
    showLibrary();
  };
  $('jumpSaved').addEventListener('click', () => {
    selection.value = 'hearts';
    openList();
  });
  window.addEventListener('spacechange', ({ detail }) => {
    if (detail === 'favorites') {
      showLibrary();
      hydrate(libraryIds(), $('savedStatus'));
    }
    if (detail === 'discover' && !page) {
      home();
      hydrate(views, $('searchStatus'));
    }
  });
  home();
  if (document.body.dataset.space === 'favorites') openList();
  else if (document.body.dataset.space === 'discover') hydrate(views, $('searchStatus'));
})();
