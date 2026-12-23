'use strict';
(() => {
  const { apple, same, norm, invalid, check } = externalProfiles,
    lib = window.moodLibrary;
  const el = (id) => $('partner' + id),
    status = el('Status'),
    cache = new Map(),
    seen = new Set();
  let base,
    file,
    pool = [],
    busy = false;
  const add = (parent, tag, label, click) => {
    const n = document.createElement(tag);
    n.textContent = label;
    if (click) n.onclick = click;
    parent.append(n);
    return n;
  };
  const pct = (x) => Math.round(x * 100);
  const desc = (t) =>
    [
      t.artist,
      t.title,
      t.bpm ? Math.round(t.bpm) + ' BPM' : '템포 미기록',
      t.key == null
        ? '조성 미확인'
        : 'C C# D Eb E F F# G Ab A Bb B'.split(' ')[t.key] + (t.mode === 'major' ? '장조' : '단조'),
    ]
      .filter(Boolean)
      .join(' · ');
  el('Purpose').innerHTML = $('matchPurpose').innerHTML;
  let failures = 0;
  async function run(fn) {
    if (busy) return;
    busy = true;
    failures = 0;
    status.textContent = '분석 중…';
    try {
      await fn();
    } catch (e) {
      console.warn('추천', e);
      status.textContent = e.message || 'API 연결 실패';
    } finally {
      if (failures) status.textContent += ' · 손상되거나 읽지 못한 데이터 ' + failures + '건 제외';
      busy = false;
    }
  }
  async function load(id) {
    if (cache.has(id)) return cache.get(id);
    const res = await fetch('./acoustic/' + id + '.json');
    if (!res.ok) throw Error(res.status === 429 ? '요청 한도 초과' : '분석 인덱스 연결 실패 · ' + res.status);
    let data = await res.json().catch(() => invalid('AcousticBrainz', 'JSON'));
    if (id === 'index') {
      if (
        data?.license !== 'CC0' ||
        data?.source !== 'AcousticBrainz' ||
        !Array.isArray(data?.chunks) ||
        !data.chunks.every((c) => Number.isFinite(c?.min) && Number.isFinite(c.max))
      )
        invalid('AcousticBrainz', 'chunks');
    } else if (id === 'search') {
      if (
        !Array.isArray(data) ||
        !data.every((x) => Array.isArray(x) && x.length === 4 && Number.isInteger(x[3]))
      )
        invalid('AcousticBrainz', 'search');
    } else if (String(id).startsWith('artist-')) {
      if (!Array.isArray(data) || !data.every((x) => Array.isArray(x) && Number.isInteger(x[2]) && x[2] > 0))
        invalid('AcousticBrainz', 'artist index');
    } else {
      if (!Array.isArray(data)) invalid('AcousticBrainz', 'tracks');
      data = data.flatMap((row) => {
        try {
          return [check(row)];
        } catch (e) {
          failures++;
          console.warn(id, row?.mbid, e.message);
          return [];
        }
      });
      if (!data.length) invalid('AcousticBrainz', 'valid rows');
    }
    if (failures) return data;
    if (cache.size >= 9) cache.delete(cache.keys().next().value);
    cache.set(id, data);
    return data;
  }
  async function identify(t) {
    const { buckets } = await load('index'),
      bucket = externalProfiles.bucket(t.artist);
    if (!Array.isArray(buckets)) invalid('AcousticBrainz', 'buckets');
    if (!buckets.includes(bucket)) return [];
    const rows = await load('artist-' + bucket);
    const ids = [
      ...new Set(
        rows.filter(([a, b]) => norm(a) === norm(t.artist) && norm(b) === norm(t.title)).map((x) => x[2]),
      ),
    ];
    if (ids.length > 6) throw Error('동일 제목 녹음이 너무 많습니다. MIDI를 선택하세요.');
    return (await Promise.all(ids.map(load))).flat().filter((x) => same(x, apple(t)));
  }
  const keyOf = (t) => t.key + (t.mode === 'minor' ? 12 : 0);
  for (const key of arrangementEngine.scales) {
    const code = key.root + (key.name.endsWith('단조') ? 12 : 0);
    for (const id of ['Scale', 'Key']) el(id).add(new Option(key.name, code));
  }
  el('Manual').onclick = () =>
    run(async () => {
      const bpm = +el('Tempo').value;
      if (bpm < 30 || bpm > 300) throw Error('30~300 BPM을 입력하세요.');
      const code = +el('Scale').value;
      reference({
        id: 'manual',
        title: '사용자 입력',
        source: 'manual',
        bpm,
        key: code % 12,
        mode: code >= 12 ? 'minor' : 'major',
        scale: arrangementEngine.scales[el('Scale').selectedIndex].scale,
      });
    });
  async function batch(ids) {
    const data = await Promise.allSettled(ids.map(load));
    const tracks = [];
    for (const item of data) {
      if (item.status === 'fulfilled') tracks.push(...item.value);
      else {
        failures++;
        console.warn('AcousticBrainz', item.reason);
      }
    }
    if (!tracks.length && data.length) throw data[0].reason;
    return tracks;
  }
  el('Find').onclick = () =>
    run(async () => {
      const term = norm(el('Local').value);
      if (!term) throw Error('곡명, 아티스트 또는 MBID를 입력하세요.');
      const hits = el('Hits');
      hits.replaceChildren();
      const entries = await load('search');
      let count = 0;
      for (const [artist, title, mbid, id] of entries) {
        if (![artist, title, mbid].some((x) => norm(x)?.includes(term))) continue;
        add(hits, 'button', artist + ' · ' + title, () =>
          run(async () => {
            const track = (await load(id)).find((t) => t.mbid === mbid);
            if (!track) invalid('AcousticBrainz', 'search.mbid');
            reference(track);
            hits.replaceChildren();
          }),
        );
        if (++count === 30) break;
      }
      status.textContent = count
        ? count + '곡 · 기준곡을 선택하세요.'
        : '분석 자료 없음 · MIDI 또는 직접 입력을 이용하세요.';
    });
  let pending = [];
  function accepts(t) {
    return (
      t.id !== base.id &&
      t.bpm >= (+el('Min').value || 30) &&
      t.bpm <= (+el('Max').value || 300) &&
      (!el('Genre').value || el('Genre').value === t.genre) &&
      (!el('Key').value || +el('Key').value === keyOf(t)) &&
      (!el('Exclude').checked || norm(base.artist) !== norm(t.artist))
    );
  }
  async function catalog(reference) {
    const { chunks } = await load('index');
    const distance = (c, f) => Math.max(0, c.min - reference.bpm * f, reference.bpm * f - c.max);
    const ids = chunks
      .map((c, i) => ({ ...c, id: i + 1 }))
      .filter(
        (c) =>
          c.min <= (+el('Max').value || 300) &&
          c.max >= (+el('Min').value || 30) &&
          (!el('Genre').value || c.genres.includes(el('Genre').value)) &&
          (!el('Key').value || c.keys.includes(+el('Key').value)),
      );
    if (reference !== base) throw Error('기준곡이 변경되었습니다.');
    pending = [];
    for (const f of [1, 0.5, 2]) {
      const x = ids.slice().sort((a, b) => distance(a, f) - distance(b, f))[0];
      if (x && !pending.includes(x.id)) pending.push(x.id);
    }
    const nearest = (c) => Math.min(distance(c, 1), distance(c, 0.5)*2, distance(c, 2)/2);
    ids.sort((a, b) => nearest(a) - nearest(b));
    pending.push(...ids.filter((x) => !pending.includes(x.id)).map((x) => x.id));
  }
  async function extend() {
    const p = el('Purpose').selectedIndex;
    for (let i = 0; i < 4 && pending.length && pool.filter((x) => !seen.has(x.t.id)).length < 60; i++) {
      const ref = base;
      const rows = await batch(pending.splice(0, 3));
      if (ref !== base) throw Error('기준곡이 변경되었습니다.');
      for (const t of rows)
        if (accepts(t) && !pool.some((x) => x.t.id === t.id)) {
          const item = rate(t, p);
          if (item.score >= 25) pool.push(item);
        }
    }
    pool.sort((a, b) => (el('Order').selectedIndex ? b.confidence - a.confidence : 0) || b.score - a.score);
  }
  async function fillGenres() {
    const { genres } = await load('index');
    const select = el('Genre');
    if (select.options.length > 1) return;
    const fragment = document.createDocumentFragment();
    for (const genre of genres || []) fragment.append(new Option(genre, genre));
    select.append(fragment);
  }
  $('partners').addEventListener('toggle', () => {
    if ($('partners').open) fillGenres().catch((e) => (status.textContent = e.message));
  });
  $('chooseRecording').onclick=()=> $('recordingTab').click();
  window.addEventListener('recordingreference',({detail})=>{
    if (!detail) {
      if (base?.source==='Audio') reference(null);
      return;
    }
    if (busy) {status.textContent='이전 요청이 끝나면 다시 선택하세요.';return;}
    reference(detail);
    el('Run').click();
  });
  function reference(t, f) {
    base = t;
    file = f;
    seen.clear();
    el('Compare').textContent = '';
    el('Exclude').disabled = !t?.artist;
    if (t && !f) el('File').value = '';
    el('Rows').replaceChildren();
    el('More').hidden = el('Fresh').hidden = true;
    el('Ref').textContent = t ? (t.source==='Audio'?'음원 직접 분석 · ':t.source==='manual'?'직접 입력 · ':'')+desc(t) : '';
    el('Run').disabled = !t;
    status.textContent = t ? '기준 음악을 선택했습니다.' : '';
  }
  async function analyze(f) {
      const t = await new Promise((resolve, reject) => {
        const w = new Worker('./compatibility-worker.js');
        w.onmessage = ({ data }) => {
          w.terminate();
          data.profile ? resolve(data.profile) : reject(Error(data.error));
        };
        w.onerror = () => {
          w.terminate();
          reject(Error('MIDI 분석 모듈 오류'));
        };
        w.postMessage({ base: f, size: 8 });
      });
      if (!t.scale || !t.bpm) throw Error('BPM 또는 조성 정보가 부족합니다. 다른 MIDI를 선택하세요.');
      return t;
  }
  $('singleFile').onchange = () => {
    $('sourceSlot').disabled = !!$('singleFile').files.length;
    clearFile.hidden = !$('sourceSlot').disabled;
  };
  $('analyzeSingle').onclick = async () => {
    const result = $('profileData'), message = $('singleStatus');
    const f = $('singleFile').files[0] || parts[$('sourceSlot').selectedIndex].original;
    result.replaceChildren();
    if (!f) return message.textContent = '스튜디오에서 MIDI를 불러오거나 파일을 직접 선택하세요.';
    $('analyzeSingle').disabled = true;
    message.textContent = 'MIDI 분석 중…';
    try {
      const t = await analyze(f);
      message.textContent = '';
      add(result,'h3',desc(t));
      add(result,'p',(t.meter || '박자 미기록')+' · '+t.instruments.length+'개 트랙');
      add(result,'button','이 곡으로 추천받기',()=>{
        const data = new DataTransfer();
        data.items.add(f);
        el('File').files = data.files;
        reference(t,f);
        $('partnerTab').click();
      }).className = 'primary';
      const info = add(result,'details','');
      add(info,'summary','트랙별 역할');
      for (const track of t.instruments)
        add(info,'p',[track.name || '트랙 '+(track.id+1),track.role || track.kind].join(' · '));
    } catch(e) { message.textContent = e.message; }
    finally { $('analyzeSingle').disabled = false; }
  };
  const clearFile = add($('singleFile').parentElement,'button','선택 해제',e=>{
    e.preventDefault();
    $('singleFile').value = '';
    clearFile.hidden = true;
    $('sourceSlot').disabled = false;
  });
  clearFile.hidden = true;
  el('Midi').onclick = () =>
    run(async () => {
      reference(null);
      const f = el('File').files[0] || parts[0].original;
      if (!f) throw Error('기준 MIDI를 선택하세요.');
      const t = await analyze(f);
      reference(t, f);
    });
  el('Search').onclick = () =>
    run(async () => {
      const term = el('Query').value.trim();
      if (!term) throw Error('검색어를 입력하세요.');
      reference(null);
      el('Hits').replaceChildren();
      const hits = await lib.find(term);
      status.textContent = hits.length ? '분석할 녹음을 선택하세요.' : '검색 결과 없음';
      for (const t of hits.filter(Boolean))
        add(el('Hits'), 'button', [t.artist, t.title, t.album].join(' · '), () =>
          run(async () => {
            reference(null);
            const matches = await identify(t);
            if (matches.length !== 1)
              throw Error(
                '로컬 MusicBrainz 녹음 ID 식별 실패 또는 분석 자료 없음 · MIDI 업로드, 직접 입력 또는 분석된 곡 찾기를 이용하세요.',
              );
            reference(matches[0]);
            el('Hits').replaceChildren();
          }),
        );
    });
  function rate(t, p) {
    const shift = base.scale.every((k) => t.scale.includes(k)) ? 0 : ((base.key - t.key + 18) % 12) - 6;
    const moved = { ...t, scale: t.scale.map((k) => (k + shift + 12) % 12) };
    const raw = compatibility.estimateExternal(base, moved, p);
    const factor = [1, 0.5, 2].sort(
      (a, b) => Math.abs(Math.log(base.bpm / (t.bpm * a))) - Math.abs(Math.log(base.bpm / (t.bpm * b))),
    )[0];
    const target = Math.round((base.bpm + t.bpm * factor) / 2);
    let score = raw.score * (1 - Math.abs(shift) * 0.018);
    const used = ['음계', '템포'];
    let coverage = raw.coverage;
    if (base.source === t.source || base.source === 'Audio') {
      for (const [key, label] of [
        ['onsetRate', '온셋 빈도'],
        ['rhythm', '댄스 리듬'],
        ['timbre', '스펙트럼 중심'],
      ]) {
        if (base.source==='Audio' && key !== 'onsetRate') continue;
        if (!base[key] || !t[key]) continue;
        const fit = Math.min(base[key], t[key]) / Math.max(base[key], t[key]);
        const weight = key === 'timbre' ? 0.05 : 0.1;
        const contrast = p === 5 && key === 'timbre';
        score = (score * coverage + weight * (contrast ? 1 - fit : fit)) / (coverage + weight);
        coverage += weight;
        used.push(base.source==='Audio'?'온셋 빈도(검출 방식 차이 있음)':label);
      }
    }
    if (base.mood?.length && t.mood?.length) {
      const overlap =
        base.mood.filter((x) => t.mood.includes(x)).length / Math.max(base.mood.length, t.mood.length);
      score = (score * coverage + 0.05 * (p === 5 ? 1 - overlap : overlap)) / (coverage + 0.05);
      coverage += 0.05;
      used.push('분위기 분류');
    }
    const confidence =
      t.confidence == null || (base.source !== 'manual' && base.confidence == null)
        ? null
        : coverage * Math.min(base.confidence ?? 1, t.confidence);
    return {
      t,
      score: pct(score * (0.5 + 0.5 * coverage)),
      confidence: confidence == null ? null : pct(confidence),
      coverage: pct(coverage),
      used,
      target,
      shift,
      factor,
      p,
    };
  }
  function upload(parent, item) {
    const label = add(parent, 'label', '사용 권한이 있는 후보 MIDI 선택 ');
    const input = add(label, 'input', '');
    input.type = 'file';
    input.accept = '.mid,.midi';
    input.onchange = () => {
      const ref = file || el('File').files[0];
      if (!ref) {
        status.textContent = '검색 기준곡의 MIDI도 위에서 선택한 뒤 후보 파일을 다시 선택하세요.';
        input.value = '';
        return;
      }
      if (!input.files.length || $('matchRun').disabled) return;
      for (const [id, f] of [
        ['referenceMidi', ref],
        ['candidateMidi', input.files[0]],
      ]) {
        const transfer = new DataTransfer();
        transfer.items.add(f);
        $(id).files = transfer.files;
      }
      $('matchPurpose').selectedIndex = item.p;
      el('Compare').textContent =
        item.t.title + ' · 외부 예상 ' + item.score + '점 · 아래 정밀 분석은 선택한 두 파일 기준입니다.';
      $('matchTab').click();
      window.dispatchEvent(
        new CustomEvent('partnerestimate', {
          detail: { files: [$('referenceMidi').files[0], $('candidateMidi').files[0]], score: item.score },
        }),
      );
      $('matchRun').click();
      el('Compare').scrollIntoView();
    };
  }
  function render(item) {
    const { t, score, confidence, coverage, used, target, shift, factor } = item;
    const box = add(el('Rows'), 'article', '');
    add(box, 'strong', desc(t) + ' · 예상 ' + score + '점');
    add(
      box,
      'p',
      '목표 ' +
        target +
        ' BPM · ' +
        (shift ? '후보 ' + shift + '반음 이조' : '공통 음계') +
        ' · ' +
        (factor === 1 ? '원속도 기준' : factor === 2 ? '더블타임 검토' : '하프타임 검토') +
        ' · 신뢰도 ' +
        (confidence == null ? '자료 부족' : confidence + '/100'),
    );
    const d = add(box, 'details', '');
    add(d, 'summary', '분석 근거 · iTunes · MIDI 궁합 확인');
    add(
      d,
      'p',
      '기준과 보정 후 템포 차이 ' +
        Math.abs(base.bpm - t.bpm * factor).toFixed(1) +
        ' BPM · ' +
        (t.genre || '장르 미기록') +
        ' · 충족률 ' +
        coverage +
        '% · ' +
        used.join(', ') +
        ' 비교 · 코드·악기 역할·구간 충돌 미평가 · 템포와 조성은 추정값입니다.',
    );
    const a = add(d, 'a', 'MusicBrainz 녹음 ↗');
    a.href = 'https://musicbrainz.org/recording/' + t.mbid;
    a.target = '_blank';
    a.rel = 'noopener';
    const row = add(d, 'div', '');
    row.className = 'row';
    const button = add(row, 'button', 'iTunes 확인 · 즐겨찾기 및 목록', () =>
      run(async () => {
        const hits = (await lib.find(t.artist + ' ' + t.title)).filter((x) => x && same(t, apple(x)));
        if (hits.length !== 1) throw Error('iTunes 상세 정보 연결 실패 · 동일 녹음 확인 불가');
        button.replaceWith(lib.render(hits[0]));
        lib.updateHearts();
        status.textContent = '곡명을 눌러 플레이리스트에 추가하세요.';
      }),
    );
    upload(row, item);
  }
  async function page(append) {
    await extend();
    const counts = new Map(),
      albums = new Map(),
      batch = [];
    for (const item of pool) {
      const t = item.t,
        k = norm(t.artist),
        album = k + '/' + norm(t.album);
      if (seen.has(t.id) || (counts.get(k) || 0) >= 3 || (t.album && (albums.get(album) || 0) >= 2)) continue;
      counts.set(k, (counts.get(k) || 0) + 1);
      albums.set(album, (albums.get(album) || 0) + 1);
      batch.push(item);
      if (batch.length === 30) break;
    }
    if (!batch.length) {
      el('More').hidden = el('Fresh').hidden = !pending.length;
      status.textContent = pending.length
        ? '현재 범위에 적합한 후보가 없습니다. 더 보기로 다음 범위를 확인하세요.'
        : '조건에 맞는 추가 분석 곡이 없습니다.';
      return;
    }
    if (base.source==='Audio') recordingRoom.remember(base,batch,append);
    if (!append) el('Rows').replaceChildren();
    for (const x of batch) {
      seen.add(x.t.id);
      render(x);
    }
    el('More').hidden = el('Fresh').hidden = !pending.length && !pool.some((x) => !seen.has(x.t.id));
    status.textContent =
      '평가 통과 ' + pool.length + '곡 · 이번 표시 ' + batch.length +
      '곡 · ' +
      (batch.length < 30 ? '분석 후보 부족 · ' : '') +
      '악기 역할은 MIDI로 확인하세요. ' +
      (base.source==='Audio'?'음원 추정치 · 정밀 비교에는 기준곡 MIDI도 필요합니다.':base.artist?'':'아티스트 미확인');
  }
  for (const name of ['Key', 'Purpose', 'Min', 'Max', 'Genre', 'Exclude', 'Order'])
    el(name).onchange = () => {
      el('Rows').replaceChildren();
      el('Fresh').hidden = el('More').hidden = true;
      status.textContent = '변경한 조건으로 다시 추천하세요.';
    };
  el('Run').onclick = () =>
    run(async () => {
      const min = +el('Min').value || 30,
        max = +el('Max').value || 300;
      if (min > max) throw Error('BPM 범위를 확인하세요.');
      pool = [];
      await catalog(base);
      seen.clear();
      el('Rows').replaceChildren();
      el('More').hidden = el('Fresh').hidden = true;
      await page(false);
    });
  el('More').onclick = () => run(() => page(true));
  el('Fresh').onclick = () => run(() => page(false));
})();
