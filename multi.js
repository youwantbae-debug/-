'use strict';
const multiRoom = (() => {
  const { roles, percussion, hits, correct, suppressBleed } = multiCore;
  const ids = Object.keys(roles),
    el = (k) => $('multi' + k),
    say = (s) => (el('Status').textContent = s);
  let project,
    job,
    failed = [],
    retryProject,
    retryConfig,
    selection,
    undo = [],
    redo = [],
    boxes = [];
  const view = () => project.tracks.filter((t) => !el('View').value || t.id === el('View').value);
  const version = () => el('Version').value;
  let audition = null;
  const level = (role) => {
    const t = project.tracks.find((x) => multiCore.label(x) === role);
    if (audition === t && t) return t.volume;
    return !t || t.mute || (!t.solo && project.tracks.some((x) => x.solo)) ? 0 : t.volume;
  };
  const player = makePlayer(
    $('mixVolume'),
    () => {},
    (e) => {
      if (e) say(e.message);
    },
    level,
  );
  player.reset = () => player.stop();
  player.title = '다중 트랙 MIDI';
  el('Target').replaceChildren(...Array.from($('pitchTarget').options, (o) => new Option(o.text, o.value)));
  $('editHit').add(new Option('미분류', ''));
  for (const [k, name] of Object.entries(percussion)) $('editHit').add(new Option(name, k));
  for (const id of ids) {
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML =
      '<label><input id="include' +
      id +
      '" type="checkbox" checked>' +
      stems.names[id] +
      '</label><label>민감도 <input id="sense' +
      id +
      '" type="range" value="' +
      roles[id].sensitivity +
      '"></label>' +
      (id === 'drums'
        ? ''
        : '<label>최소 ms <input id="min' +
          id +
          '" type="number" min="0" max="1000" value="' +
          roles[id].min +
          '"></label>');
    el('Groups').append(row);
  }
  function mode() {
    const quick = el('Mode').value === 'quick';
    $('quickResult').hidden = $('quickOptions').hidden = !quick;
    $('multi').hidden = quick;
    el('Custom').hidden = el('Mode').value !== 'custom';
    el('Custom').open = !el('Custom').hidden;
    $('stemRun').hidden = !quick;
    if (!quick && !project && !stems.find('bass')) $('stemPanel').open = true;
    player.stop();
    if (!quick && project) requestAnimationFrame(draw);
  }
  el('Mode').onchange = mode;
  function cancel() {
    if (!job) return;
    job.abort();
    if (stems.working) $('stemStop').click();
  }
  el('Cancel').onclick = cancel;
  function reset() {
    cancel();
    player.stop();
    project = null;
    failed = [];
    retryProject = retryConfig = null;
    undo = [];
    redo = [];
    selection = null;
    boxes = [];
    el('Retry').hidden = el('Result').hidden = true;
    el('Mode').value = 'quick';
    mode();
    say('');
  }
  window.addEventListener('recordingchange', reset);
  window.addEventListener('recordingunload', cancel);
  function busy(v) {
    el('Progress').hidden = el('Cancel').hidden = !v;
    for (const k of ['Run', 'Mode', 'Retry']) el(k).disabled = v;
    el('Result').inert = el('Custom').inert = v;
    $('pitchInputs').inert = v;
  }
  function settings() {
    const custom = el('Mode').value === 'custom';
    return ids
      .filter((id) => !custom || $('include' + id).checked)
      .map((id) => ({
        id,
        sensitivity: custom ? +$('sense' + id).value : roles[id].sensitivity,
        min: custom && id !== 'drums' ? +$('min' + id).value : roles[id].min,
      }));
  }
  async function run(retry) {
    const buf = recordingRoom.decoded();
    if (!buf || job || stems.working || !$('pitchProgress').hidden)
      return say('음원 분석을 먼저 완료하세요.');
    const config = retry
      ? retryConfig
      : { start: +$('pitchStart').value, end: +$('pitchEnd').value, items: settings() };
    if (!config) return;
    const { start, end, items } = config;
    if (!items.length || items.some((t) => !Number.isInteger(t.min) || t.min < 0 || t.min > 1000))
      return say('그룹과 최소 길이(0~1000ms)를 확인하세요.');
    if (start < 0 || end - start < 0.25 || end > buf.duration + 0.0001 || end - start > 300.00001)
      return say('음원 안에서 0.25~300초를 선택하세요.');
    if (!retry && project && !confirm('새 결과가 생성되면 현재 다중 트랙 수정본을 교체합니다. 계속할까요?'))
      return;
    $('pitchStart').value = start;
    $('pitchEnd').value = end;
    const controller = (job = new AbortController()),
      signal = job.signal;
    stopAll();
    pitchEngine.dispose();
    busy(true);
    el('Progress').value = 0;
    const begin = performance.now(),
      errors = [],
      report = recordingRoom.snapshot();
    const next = retry
      ? retryProject
      : {
          start,
          duration: Math.round(end * 44100) / 44100 - Math.round(start * 44100) / 44100,
          bpm: report.result.bpm || 120,
          tracks: [],
          custom: el('Mode').value === 'custom',
          meter: '4/4',
          separation: 'demucs@1.0.0',
        };
    const todo = retry ? items.filter((t) => failed.includes(t.id)) : items;
    try {
      $('stemPanel').open = true;
      say('1 / 2 · 음원 분리 준비 중…');
      await stems.ensure(start, end);
      signal.throwIfAborted();
      $('pitchInputs').inert = true;
      retryProject = next;
      failed = todo.map((t) => t.id);
      retryConfig = config;
      for (const [i, opt] of todo.entries()) {
        const { id, sensitivity } = opt,
          stem = stems.find(id);
        const update = (stage, pct) => {
          say('2 / 2 · ' + stems.names[id] + ' ' + stage + ' · ' + Math.round(pct) + '%');
          el('Progress').value = (i + pct / 100) / todo.length;
        };
        update('검출', 0);
        try {
          const raw =
            id === 'drums'
              ? await hits(stem.buffer, sensitivity, signal)
              : await pitchEngine.infer(
                  stem.buffer,
                  { start: 0, end: stem.duration, sensitivity },
                  signal,
                  update,
                );
          signal.throwIfAborted();
          const t = {
            ...opt,
            manual: '',
            program: roles[id].program,
            volume: 1,
            solo: false,
            mute: false,
            raw,
            model: id === 'drums' ? 'FFT onset' : 'Basic Pitch',
          };
          t.clean = correct(t, stem.duration, report.profile.scale);
          t.edited = structuredClone(t.clean);
          next.tracks.push(t);
          failed = failed.filter((k) => k !== id);
        } catch (e) {
          if (signal.aborted) break;
          errors.push(stems.names[id] + ' ' + e.message);
        }
      }
      if (report !== recordingRoom.snapshot()) return;
      if (next.tracks.length) {
        next.tracks.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
        const acc = next.tracks.find((t) => t.id === 'other');
        if (acc && todo.some((t) => t.id === 'other')) {
          suppressBleed(next.tracks);
          acc.edited = structuredClone(acc.clean);
        }
        restore(next);
      }
      el('Retry').hidden = !failed.length;
      say(
        (signal.aborted ? '취소 · ' : '') +
          '성공 ' +
          (todo.length - failed.length) +
          ' / ' +
          todo.length +
          ' · ' +
          ((performance.now() - begin) / 1000).toFixed(1) +
          '초 ' +
          errors.join(' · '),
      );
    } catch (e) {
      if (report === recordingRoom.snapshot()) say(signal.aborted ? '취소했습니다.' : e.message);
    } finally {
      job = null;
      busy(false);
    }
  }
  el('Run').onclick = () => run(false);
  el('Retry').onclick = () => run(true);
  function notes(tracks) {
    return tracks.flatMap((t) => {
      const a = t[version()].filter((n) => n.key !== null);
      const bend =
        t.id !== 'drums' && !a.some((n, i) => i && n.start < a[i - 1].start + a[i - 1].duration - 1e-7);
      return a.map((n) => ({
        ...n,
        bends: bend ? n.bends.filter(([s]) => s < n.duration) : [],
        program: t.program,
        channel: roles[t.id].channel,
        role: multiCore.label(t),
        arranged: true,
        transcribed: true,
      }));
    });
  }
  function file(tracks = project.tracks) {
    const data = notes(tracks);
    if (!data.length) {
      say('저장할 음표가 없습니다.');
      return;
    }
    const bpm = project.bpm,
      factor = 1e6 / Math.round(6e7 / bpm);
    for (const n of data) {
      n.beat = n.start * factor;
      n.beats = n.duration * factor;
    }
    return new File(
      midiBytes(data, bpm, Math.ceil(project.duration * factor * 960) / 3840),
      tracks.map((t) => t.id).join('-') + '.mid',
      { type: 'audio/midi' },
    );
  }
  function save(tracks) {
    const f = file(tracks);
    if (f) downloadMidi([f], f.name);
  }
  el('Save').onclick = () => save();
  el('Use').onclick = () => {
    const f = file();
    if (f) transcription.send(f, el('Target').value);
  };
  function position() {
    const p = transport?.player;
    if (!project || !p) return 0;
    return Math.max(
      0,
      Math.min(
        project.duration,
        p === recordingRoom.player
          ? p.position - project.start
          : p === player || p === stems.player
            ? p.position
            : 0,
      ),
    );
  }
  function play(tracks) {
    const data = notes(tracks).sort((a, b) => a.start - b.start);
    if (!data.length) return say('재생할 음표가 없습니다.');
    const pos = position();
    stopAll();
    audition = tracks.length === 1 && tracks !== project.tracks ? tracks[0] : null;
    player.play(data, pos >= project.duration ? 0 : pos, project.duration, () => false, 0);
  }
  el('Play').onclick = () => play(project.tracks);
  el('Listen').onclick = () =>
    recordingRoom.excerpt(project.start, project.start + project.duration, position());
  el('Mix').onclick = () => stems.playAt(position());
  el('Bpm').onchange = () => {
    const v = +el('Bpm').value;
    if (v >= 30 && v <= 300) project.bpm = v;
    el('Bpm').value = project.bpm;
  };
  function rows() {
    el('Rows').replaceChildren();
    for (const t of project.tracks) {
      const row = document.createElement('div');
      row.className = 'row';
      row.innerHTML =
        '<strong></strong><button>듣기</button><button>Solo</button><button>Mute</button><input type="range" max="150"><select></select><button>MIDI</button>';
      const [name, listen, solo, mute, volume, program, download] = row.children;
      name.style.color = roles[t.id].color;
      name.textContent = stems.names[t.id] + ' · ' + t[version()].filter((n) => n.key !== null).length + '음';
      listen.onclick = () => play([t]);
      for (const [button, k] of [
        [solo, 'solo'],
        [mute, 'mute'],
      ]) {
        button.classList.toggle('primary', !!t[k]);
        button.setAttribute('aria-pressed', !!t[k]);
        button.onclick = () => {
          audition = null;
          t[k] = !t[k];
          button.classList.toggle('primary', t[k]);
          button.setAttribute('aria-pressed', t[k]);
          player.refreshLevels();
        };
      }
      volume.setAttribute('aria-label', stems.names[t.id] + ' 음량');
      volume.value = t.volume * 100;
      volume.oninput = () => {
        t.volume = volume.value / 100;
        player.refreshLevels();
      };
      program.setAttribute('aria-label', stems.names[t.id] + ' 재생 악기');
      program.hidden = t.id === 'drums';
      for (const [id, label] of Object.entries(instruments)) program.add(new Option(label, id));
      program.value = t.program;
      program.onchange = () => {
        player.stop();
        t.program = +program.value;
      };
      if (t.id !== 'drums') {
        const details = document.createElement('details'),
          summary = document.createElement('summary'),
          choice = document.createElement('select');
        summary.textContent = '재작곡 역할';
        choice.setAttribute('aria-label', stems.names[t.id] + ' 역할');
        choice.add(new Option('자동 분석', ''));
        for (const [role, text] of Object.entries(multiCore.manual)) choice.add(new Option(text, role));
        choice.value = t.manual || '';
        choice.onchange = () => {
          player.stop();
          t.manual = choice.value;
        };
        details.append(summary, choice);
        row.append(details);
      }
      download.onclick = () => save([t]);
      el('Rows').append(row);
    }
  }
  const roll = el('Roll'),
    ctx = roll.getContext('2d');
  function draw() {
    if (!project) return;
    const tracks = view(),
      drum = tracks.some((t) => t.id === 'drums'),
      height = drum ? 202 : 296;
    const w = (roll.width = Math.min(12000, Math.max(600, el('Scroll').clientWidth) * +el('Zoom').value));
    el('Strip').style.width = w + 'px';
    boxes = [];
    let low = 108,
      high = 21;
    for (const t of tracks)
      if (t.id !== 'drums')
        for (const n of t[version()]) {
          low = Math.min(low, n.key);
          high = Math.max(high, n.key);
        }
    const h = Math.min(18, height / Math.max(1, high - low + 1));
    const x = (s) => 68 + ((w - 68) * s) / project.duration;
    ctx.font = '11px sans-serif';
    ctx.fillStyle = '#999';
    for (let i = 0; i < project.duration; i += Math.max(1, Math.ceil((55 * project.duration) / (w - 68)))) {
      ctx.fillText(i + 's', x(i), 12);
      ctx.fillRect(x(i), 16, 1, 2);
    }
    for (let k = low; k <= high; k++)
      if (k % 4 === 0 || k === low) ctx.fillText('MIDI ' + k, 4, 29 + (high - k) * h);
    const keys = [36, 38, 42, 46, null];
    if (drum) keys.forEach((k, j) => ctx.fillText(percussion[k] || '미분류', 4, 235 + j * 19));
    for (const t of tracks)
      for (const [index, n] of t[version()].entries()) {
        const hit = t.id === 'drums',
          y = hit ? 222 + keys.indexOf(n.key) * 19 : 20 + (high - n.key) * h;
        const box = {
          t,
          index,
          n,
          x: x(n.start),
          y,
          w: Math.max(3, x(n.duration) - 68),
          h: hit ? 15 : Math.max(3, h - 1),
        };
        boxes.push(box);
        ctx.fillStyle = selection?.n === n ? 'white' : roles[t.id].color;
        ctx.fillRect(box.x, y, box.w, box.h);
      }
    const unknown = tracks.flatMap((t) => t[version()]).filter((n) => n.key === null).length;
    el('Info').textContent =
      '분리 잔류음과 누락을 원음으로 확인하세요. 음표를 눌러 수정하세요. 미분류 타격 ' +
      unknown +
      '개는 재생과 저장에서 제외됩니다.';
  }
  function redraw() {
    player.stop();
    selection = null;
    el('Edit').hidden = true;
    el('Undo').disabled = !undo.length || version() === 'raw';
    el('Redo').disabled = !redo.length || version() === 'raw';
    el('Reset').disabled = version() === 'raw';
    rows();
    draw();
  }
  el('View').onchange = el('Version').onchange = redraw;
  el('Zoom').oninput = draw;
  roll.onclick = (e) => {
    const x = e.offsetX,
      y = e.offsetY;
    const b = boxes.findLast((a) => x >= a.x && x <= a.x + a.w && y >= a.y && y <= a.y + a.h);
    if (!b || version() === 'raw') {
      if (x >= 68 && transport && [player, stems.player, recordingRoom.player].includes(transport.player))
        transport.seek(
          ((x - 68) / (roll.width - 68)) * project.duration +
            (transport.player === recordingRoom.player ? project.start : 0),
        );
      return;
    }
    selection = b;
    const { n, t } = b;
    el('Edit').hidden = false;
    $('editKey').parentElement.hidden = t.id === 'drums';
    $('editHit').hidden = t.id !== 'drums';
    $('editHit').value = n.key ?? '';
    $('editKey').value = n.key ?? 0;
    $('editStart').value = n.start;
    $('editLength').value = n.duration;
    $('editVelocity').value = n.velocity;
    draw();
  };
  function checkpoint(items) {
    return items.map((t) => [t, t.edited]);
  }
  function apply(items, fn) {
    undo.push(checkpoint(items));
    if (undo.length > 20) undo.shift();
    redo = [];
    fn();
    redraw();
  }
  function back(a, b) {
    if (!a.length) return;
    const saved = a.pop();
    b.push(checkpoint(saved.map(([t]) => t)));
    for (const [t, notes] of saved) t.edited = notes;
    redraw();
  }
  el('Undo').onclick = () => back(undo, redo);
  el('Redo').onclick = () => back(redo, undo);
  el('Reset').onclick = () => apply(view(), () => view().forEach((t) => (t.edited = structuredClone(t.raw))));
  $('editDelete').onclick = () => {
    const { t, n } = selection;
    apply([t], () => (t.edited = t.edited.filter((a) => a !== n)));
  };
  $('editApply').onclick = () => {
    const { t, n } = selection;
    const key = t.id === 'drums' ? Number($('editHit').value) : $('editKey').valueAsNumber,
      start = $('editStart').valueAsNumber,
      duration = $('editLength').valueAsNumber,
      velocity = $('editVelocity').valueAsNumber;
    if (
      !(
        Number.isInteger(key) &&
        key >= 0 &&
        key <= 127 &&
        start >= 0 &&
        duration > 0 &&
        start + duration <= project.duration + 0.000001 &&
        Number.isInteger(velocity) &&
        velocity > 0 &&
        velocity <= 127
      ) ||
      (t.id === 'drums' && !percussion[key])
    )
      return say('음높이, 구간, 강도 또는 타격 종류를 확인하세요.');
    if (
      t.edited.some(
        (a) =>
          a !== n &&
          a.key === key &&
          a.start < start + duration - 1e-6 &&
          start < a.start + a.duration - 1e-6,
      )
    )
      return say('같은 트랙의 같은 음이 겹칩니다.');
    apply(
      [t],
      () =>
        (t.edited = t.edited
          .map((a) => (a === n ? { ...a, key, start, duration, velocity } : a))
          .sort((a, b) => a.start - b.start)),
    );
  };
  function restore(data) {
    project = data;
    if (!job) {
      failed = [];
      retryConfig = retryProject = null;
      el('Retry').hidden = true;
    }
    undo = [];
    redo = [];
    el('Mode').value = data.custom ? 'custom' : 'multi';
    mode();
    $('pitchStart').value = data.start;
    $('pitchEnd').value = data.start + data.duration;
    $('pitchPanel').open = true;
    for (const id of ids) {
      const t = data.tracks.find((t) => t.id === id);
      $('include' + id).checked = !!t;
      if (t) {
        $('sense' + id).value = t.sensitivity;
        if (id !== 'drums') $('min' + id).value = t.min;
      }
    }
    el('Result').hidden = false;
    el('Version').value = 'edited';
    el('Bpm').value = data.bpm;
    el('View').replaceChildren(
      new Option('전체 트랙', ''),
      ...data.tracks.map((t) => new Option(stems.names[t.id], t.id)),
    );
    el('Listen').disabled = !recordingRoom.decoded();
    el('Mix').disabled = !aligned();
    redraw();
  }
  function aligned() {
    const t = stems.find('bass');
    return (
      t &&
      project &&
      Math.abs(t.start - project.start) < 0.00005 &&
      Math.abs(t.duration - project.duration) < 0.00005
    );
  }
  setInterval(() => {
    if (!project || $('multi').hidden || !$('pitchPanel').open) return;
    el('Mix').disabled = !aligned();
    el('Strip').lastElementChild.style.left = 68 + (position() / project.duration) * (roll.width - 68) + 'px';
  }, 100);
  return { snapshot: () => project, restore, file };
})();
