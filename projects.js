'use strict';
(() => {
  const title = $('projectTitle'),
    memo = $('projectMemo'),
    list = $('projectList');
  let current = null,
    db,
    locked = false;
  const say = (text) => ($('projectStatus').textContent = text);
  const uid = () => crypto.getRandomValues(new Uint32Array(4)).join('-');
  function open() {
    if (!db)
      db = new Promise((resolve, reject) => {
        const req = indexedDB.open('midi-room-projects', 1);
        req.onupgradeneeded = () => {
          req.result.createObjectStore('projects', { keyPath: 'id' });
          req.result.createObjectStore('headers', { keyPath: 'id' });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    return db;
  }
  async function store(mode, value) {
    const database = await open();
    return new Promise((resolve, reject) => {
      const tx = database.transaction(
        ['projects', 'headers'],
        ['read', 'list'].includes(mode) ? 'readonly' : 'readwrite',
      );
      const records = tx.objectStore('projects'),
        headers = tx.objectStore('headers');
      let req;
      tx.oncomplete = () => resolve(req?.result);
      tx.onabort = () => reject(tx.error || Error('저장을 완료하지 못했습니다.'));
      if (mode === 'list') req = headers.getAll();
      if (mode === 'read') req = records.get(value);
      if (mode === 'delete') {
        records.delete(value);
        headers.delete(value);
      }
      if (mode === 'write') {
        const { id, name, created, modified } = value;
        records.put(value);
        headers.put({ id, name, created, modified, titles: [...value.files.filter(Boolean).map(f => f.name), ...(value.recording ? [value.recording.name] : [])] });
      }
    });
  }
  async function run(task) {
    if (locked) return;
    locked = true;
    try {
      await task();
    } catch (e) {
      say(
        e.name === 'QuotaExceededError'
          ? '저장 공간이 부족합니다. 파일로 내보내세요.'
          : e.message || '프로젝트 처리 실패',
      );
    } finally {
      locked = false;
    }
  }
  const controls = () =>
    [...document.querySelectorAll('#studio input[id],#studio select[id],#mixVolume')].filter(
      (n) => !n.closest('#compat,#partners,#optimizer') && !['projectTitle', 'songSeek', 'clipSeek'].includes(n.id),
    );
  const values = (items) => Array.from(items, (n) => (n.type === 'checkbox' ? n.checked : n.value));
  const assign = (items, data) =>
    Array.from(items).forEach((n, i) => {
      if (data?.[i] === undefined) return;
      if (n.type === 'checkbox') n.checked = data[i] === true;
      else n.value = data[i];
    });
  const grouped = () =>
    document.querySelectorAll(
      '#songRoles input,#bassCandidates0 select,#bassCandidates1 select,#files .volume,#files .from,#files .to,#files .loop',
    );
  function capture(copy = false) {
    if (!$('cancelSong').hidden) throw Error('생성 또는 저장이 끝난 뒤 다시 시도하세요.');
    const now = Date.now();
    return structuredClone({
      format: 'midi-room-1',
      recording: recordingRoom.snapshot(),
      transcription: transcription.snapshot(),
      multi: multiRoom.snapshot(),
      id: !copy && current ? current.id : uid(),
      created: !copy && current ? current.created : now,
      modified: now,
      name: title.value.trim() || '새 프로젝트',
      memo: memo.value,
      files: parts.map((p) => p.original || null),
      settings: Object.fromEntries(controls().map((n) => [n.id, values([n])[0]])),
      grouped: values(grouped()),
      choices: [...modes.mix, ...modes.rewrite].map((c) => c.snapshot()),
      policies: [...sectionPolicies],
      panel: document.body.dataset.panel,
      clip: {
        versions,
        seed: clipSeed,
        active: versions.indexOf(rewriteResult),
        analysis: $('analysis').textContent,
        mixer: partMixerState.snapshot(),
      },
      song: songProject.snapshot(),
    });
  }
  function validate(p) {
    const bad = () => {
      throw Error('지원하지 않거나 손상된 프로젝트입니다.');
    };
    if (
      p?.format !== 'midi-room-1' ||
      typeof p.name !== 'string' ||
      typeof p.memo !== 'string' ||
      p.files?.length !== 2 ||
      !p.settings ||
      !Array.isArray(p.grouped) ||
      !Array.isArray(p.policies) ||
      p.choices?.length !== 5 ||
      !p.choices.every(Array.isArray) ||
      !Array.isArray(p.clip?.versions) ||
      p.clip.versions.length > 3 ||
      !p.song
    )
      bad();
    for (const state of [p.clip, p.song])
      if (
        !state.mixer?.levels ||
        !Array.isArray(state.mixer.muted) ||
        Object.values(state.mixer.levels).some((x) => !Number.isFinite(x) || x < 0 || x > 100)
      )
        bad();
    for (const r of [...p.clip.versions, p.song.result].filter(Boolean)) {
      if (
        !Array.isArray(r.notes) ||
        !Array.isArray(r.symbols) ||
        !(r.bpm > 0 && r.bpm <= 300 && r.length > 0 && r.length <= 10000)
      )
        bad();
      for (const n of r.notes)
        if (
          !Number.isFinite(n.beat + n.beats + n.key + n.velocity + n.program) ||
          n.beat < 0 ||
          n.beats <= 0 ||
          n.key < 0 ||
          n.key > 127 ||
          !Object.hasOwn(partNames, n.role)
        )
          bad();
    }
    if (
      p.song.result &&
      (!p.song.result.sections?.[p.song.selected] || !Array.isArray(p.song.result.files) || !p.song.options)
    )
      bad();
    if (p.recording != null) p.recording = recordingRoom.validate(p.recording);
    if (p.multi != null) multiCore.validate(p.multi, p.recording);
    if (p.transcription != null) p.transcription=transcription.validate(p.transcription,p.recording);
    if (p.clip.versions.some((r) => typeof r.summary !== 'string')) bad();
  }
  async function prepare(p) {
    validate(p);
    return Promise.all(p.files.map(async (f) => (f ? parseMidi(await f.arrayBuffer()) : null)));
  }
  async function apply(p, parsed) {
    stopAll();
    for (const [i, file] of p.files.entries()) await parts[i].openFile(file, parsed[i]);
    controls().forEach((n) => assign([n], [p.settings[n.id]]));
    assign(grouped(), p.grouped);
    for (const n of grouped()) if (n.tagName === 'SELECT') n.onchange();
    sectionPolicies.clear();
    for (const [k, v] of p.policies) sectionPolicies.set(k, v);
    [...modes.mix, ...modes.rewrite].forEach((c, i) => c.restore(p.choices[i]));
    $('songOptions').oninput();
    $('balance').oninput();
    $('changeAmount').dispatchEvent(new Event('input', { bubbles: true }));
    $('instruments').hidden = !$('manualParts').checked;
    $('keyboard').disabled = $('manualParts').checked;
    settingsChanged('mix');
    settingsChanged('rewrite');
    versions = p.clip.versions;
    clipSeed = p.clip.seed;
    partMixerState.restore(p.clip.mixer);
    $('analysis').textContent = p.clip.analysis;
    showVersions();
    if (versions[p.clip.active]) {
      showClip(versions[p.clip.active]);
      $('rewriteStatus').textContent = '저장된 구간을 열었습니다.';
    }
    songProject.restore(p.song);
    current = { id: p.id, created: p.created };
    title.value = p.name;
    memo.value = p.memo;
    recordingRoom.restore(p.recording);
    if(p.transcription)transcription.restore(p.transcription);
    if (p.multi) multiRoom.restore(p.multi);
    const tab = tabs.find((t) => t.hash === '#' + p.panel) || tabs[0];
    if (p.recording && !p.files.some(Boolean)) {
      document.querySelector('#spaces a[href="#lab"]').click();
      $('recordingTab').click();
    } else tab.click();
  }
  async function load(p) {
    const parsed = await prepare(p);
    if (
      (current || recordingRoom.snapshot() || parts.some((f) => f.tracks.length) || memo.value) &&
      !confirm('현재 작업을 교체합니다. 저장하지 않은 변경 사항은 사라집니다. 계속할까요?')
    )
      return;
    const backup = capture(),
      last = current;
    try {
      await apply(p, parsed);
    } catch (e) {
      await apply(backup, await prepare(backup));
      current = last;
      throw e;
    }
    say(p.name + ' · 불러왔습니다.');
  }
  function action(text, fn) {
    const button = document.createElement('button');
    button.textContent = text;
    button.onclick = () => run(fn);
    return button;
  }
  async function listProjects() {
    const headers = await store('list');
    list.replaceChildren();
    for (const h of headers.sort((a, b) => b.modified - a.modified)) {
      const row = document.createElement('div');
      row.className = 'tools projectRow';
      const label = document.createElement('span');
      label.textContent = h.name;
      const date = document.createElement('small');
      date.textContent =
        '생성 ' +
        new Date(h.created).toLocaleDateString() +
        ' · 수정 ' +
        new Date(h.modified).toLocaleString();
      label.append(date);
      if (h.titles?.length) {
        const titles = document.createElement('small');
        titles.textContent = h.titles.join(' × ');
        label.append(titles);
      }
      const menu = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = '더보기';
      menu.append(summary);
      row.append(
        label,
        action('열기', async () => load(await store('read', h.id))),
        menu,
      );
      menu.append(
        action('이름 변경', async () => {
          const name = prompt('프로젝트 이름', h.name)?.trim().slice(0, 80);
          if (!name) return;
          await store('write', { ...(await store('read', h.id)), name, modified: Date.now() });
          if (current?.id === h.id) title.value = name;
          await listProjects();
        }),
        action('복제', async () => {
          await store('write', {
            ...(await store('read', h.id)),
            id: uid(),
            name: h.name + ' 사본',
            created: Date.now(),
            modified: Date.now(),
          });
          await listProjects();
        }),
        action('삭제', async () => {
          if (!confirm(h.name + ' 프로젝트를 삭제할까요?')) return;
          await store('delete', h.id);
          if (current?.id === h.id) current = null;
          await listProjects();
          say('저장된 프로젝트를 삭제했습니다.');
        }),
      );
      list.append(row);
    }
  }
  async function save(copy) {
    const p = capture(copy);
    if (copy) p.name += ' 사본';
    await store('write', p);
    current = { id: p.id, created: p.created };
    title.value = p.name;
    say(p.name + ' · 저장했습니다.');
    await listProjects();
  }
  $('projectSave').onclick = () => run(() => save(false));
  $('projectCopy').onclick = () => run(() => save(true));
  $('projects').ontoggle = () => {
    if ($('projects').open) run(listProjects);
  };
  $('projectExport').onclick = () =>
    run(async () => {
      const p = capture();
      p.files = await Promise.all(
        p.files.map(
          (f) =>
            f &&
            new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve({ name: f.name, data: reader.result.split(',')[1] });
              reader.onerror = () => reject(reader.error);
              reader.readAsDataURL(f);
            }),
        ),
      );
      downloadMidi([JSON.stringify(p)], p.name + '.midiroom.json', 'application/json');
    });
  $('projectImport').onclick = () => $('projectFile').click();
  $('projectFile').onchange = () =>
    run(async () => {
      const file = $('projectFile').files[0];
      $('projectFile').value = '';
      if (!file) return;
      if (file.size > 128 * 1024 * 1024) throw Error('128MB 이하 프로젝트를 선택하세요.');
      const p = JSON.parse(await file.text());
      validate(p);
      p.files = p.files.map((f) => {
        if (!f) return null;
        const bytes = atob(f.data);
        if (bytes.length > 20 * 1024 * 1024) throw Error('MIDI 파일은 20MB까지 지원합니다.');
        return new File([Uint8Array.from(bytes, (c) => c.charCodeAt(0))], f.name);
      });
      p.id = uid();
      p.created = p.modified = Date.now();
      await load(p);
      if (current?.id === p.id) {
        await store('write', p);
        await listProjects();
      }
    });
})();
