'use strict';
const transcription = (() => {
  const el = (k) => $('pitch' + k),
    status = (message) => (el('Status').textContent = message);
  const preview = makePlayer(
    $('mixVolume'),
    () => {},
    (e) => {
      if (e) status(e.message);
    },
  );
  preview.reset = () => preview.stop();
  preview.title = '채보 MIDI';
  let take = null,
    notes = [],
    job = null;
  const numeric = ['Bpm', 'Min', 'Low', 'High', 'Grid', 'Program'];
  const controls = [...numeric, 'Mode', 'Version', 'Wheel', 'Denoise'];
  for (const [id, name] of Object.entries(instruments)) el('Program').add(new Option(name, id));
  const history = [],
    picker = $('stemHistory'),
    target = $('stemTarget');
  const presets = {
    original: [50, 80, 21, 108, 'all'],
    strict: [35, 110, 21, 108, 'all'],
    bass: [44, 95, 24, 52, 'low'],
    vocals: [46, 100, 40, 88, 'lead'],
    other: [44, 95, 21, 108, 'all'],
  };
  function remember(item) {
    if (!history.includes(item)) {
      history.unshift(item);
      history.splice(6);
    }
    picker.replaceChildren(
      ...history.map(
        (x, i) =>
          new Option(
            stems.names[x.source || 'original'] +
              ' · ' +
              x.start +
              '–' +
              x.end +
              '초 · ' +
              x.raw.length +
              '음',
            i,
          ),
      ),
    );
    picker.value = history.indexOf(item);
  }
  picker.onchange = () => {
    if (!job && !stems.working) transcription.restore(history[+picker.value]);
  };
  target.onchange = () => {
    const track = stems.find(target.value);
    if (track) {
      el('Start').value = track.start;
      el('End').value = track.start + track.duration;
    }
    const values = presets[target.value];
    ['Sense', 'Min', 'Low', 'High', 'Mode'].forEach((k, i) => (el(k).value = values[i]));
    mark();
    status('대상에 맞춘 설정입니다. MIDI 변환 시작을 눌러 적용하세요.');
  };
  function describe(list) {
    const pitch = [0, 0, 0],
      length = [0, 0, 0],
      events = [];
    let count = 0,
      max = 0;
    for (const n of list) {
      pitch[n.key < 48 ? 0 : n.key < 72 ? 1 : 2]++;
      length[n.duration < 0.1 ? 0 : n.duration < 0.5 ? 1 : 2]++;
      events.push([n.start, 1], [n.start + n.duration, -1]);
    }
    for (const [, delta] of events.sort((a, b) => a[0] - b[0] || a[1] - b[1]))
      max = Math.max(max, (count += delta));
    return (
      '저·중·고음 (<48 / 48~71 / 72+) ' +
      pitch.join('/') +
      ' · 길이 (<100 / 100~499 / 500+ ms) ' +
      length.join('/') +
      ' · 최대 동시 ' +
      max +
      ' · 원본 중 잡음 후보 (80ms 미만 또는 강도 33 미만) ' +
      take.raw.filter((n) => n.velocity < 33 || n.duration < 0.08).length +
      '개' +
      (take.ms ? ' · 추출 ' + (take.ms / 1000).toFixed(2) + '초' : '')
    );
  }
  function options() {
    return Object.fromEntries(
      controls.map((k) => [
        k,
        el(k).type === 'checkbox' ? el(k).checked : numeric.includes(k) ? +el(k).value : el(k).value,
      ]),
    );
  }
  function valid(o) {
    return (
      o &&
      controls.every((k) => {
        const c = el(k),
          v = o[k];
        if (c.type === 'checkbox') return typeof v === 'boolean';
        if (c.tagName === 'SELECT')
          return [...c.options].some((x) => (numeric.includes(k) ? Number(x.value) === v : x.value === v));
        return Number.isFinite(v) && v >= +c.min && v <= +c.max && (k === 'Bpm' || Number.isInteger(v));
      }) &&
      o.Low <= o.High
    );
  }
  function validate(t, report) {
    const bad = () => {
      throw Error('MIDI 변환 자료 형식 오류');
    };
    if (
      !report ||
      !valid(t.opt) ||
      !Array.isArray(t.raw) ||
      t.raw.length > 50000 ||
      ![t.start, t.end, t.sensitivity].every(Number.isFinite) ||
      t.start < 0 ||
      t.end > report.result.duration + 0.001 ||
      t.end - t.start < 0.25 ||
      t.sensitivity < 0 ||
      t.sensitivity > 100
    )
      bad();
    let at = 0;
    const raw = t.raw.map((n) => {
      if (
        !n ||
        !Number.isInteger(n.key) ||
        n.key < 21 ||
        n.key > 108 ||
        !Number.isInteger(n.velocity) ||
        n.velocity < 1 ||
        n.velocity > 127 ||
        !Number.isFinite(n.start) ||
        n.start < at ||
        !Number.isFinite(n.duration) ||
        n.duration <= 0 ||
        n.start + n.duration > t.end - t.start + 0.001 ||
        !Array.isArray(n.bends) ||
        n.bends.length > Math.ceil(n.duration * 100) + 2 ||
        !n.bends.every(
          (b) =>
            Array.isArray(b) &&
            b.length === 2 &&
            Number.isFinite(b[0]) &&
            b[0] >= 0 &&
            b[0] <= n.duration &&
            Number.isInteger(b[1]) &&
            Math.abs(b[1]) <= 6,
        )
      )
        bad();
      at = n.start;
      return { key: n.key, velocity: n.velocity, start: n.start, duration: n.duration, bends: n.bends };
    });
    return {
      raw,
      source: Object.hasOwn(presets, t.source) ? t.source : 'original',
      start: t.start,
      end: t.end,
      sensitivity: t.sensitivity,
      opt: Object.fromEntries(controls.map((k) => [k, t.opt[k]])),
    };
  }
  function draw() {
    const canvas = el('Roll'),
      zoom = +el('Zoom').value;
    el('Strip').style.width = zoom * 100 + '%';
    canvas.width = Math.min(8192, zoom * 1050);
    const w = canvas.width,
      h = canvas.height,
      ctx = canvas.getContext('2d');
    const duration = take.end - take.start;
    let lo = 108,
      hi = 21;
    for (const n of notes) {
      lo = Math.min(lo, n.key);
      hi = Math.max(hi, n.key);
    }
    if (!notes.length) return;
    const dy = (h - 34) / Math.max(12, hi - lo + 1);
    ctx.font = '14px sans-serif';
    for (let k = lo; k <= hi; k++) {
      const y = 8 + (hi - k) * dy;
      if (k % 12 === 0 || k === lo || k === hi) {
        ctx.fillStyle = '#34353a';
        ctx.fillRect(0, y, w, 1);
        if (k === lo || k === hi || dy > 3) {
          ctx.fillStyle = '#ddd';
          ctx.fillText(String(k), 3, y + 10);
        }
      }
    }
    const x = (s) => 36 + ((w - 36) * s) / duration;
    const stride = Math.max(1, Math.ceil(duration / (zoom * 8)));
    ctx.fillStyle = '#bababa';
    for (let t = 0; t < duration; t += stride) ctx.fillText((take.start + t).toFixed(1) + 's', x(t), h - 5);
    ctx.fillStyle = '#b9f274';
    for (const n of notes) {
      ctx.globalAlpha = 0.35 + (0.65 * n.velocity) / 127;
      ctx.fillRect(
        x(n.start),
        8 + (hi - n.key) * dy,
        Math.max(1, ((w - 36) * n.duration) / duration),
        Math.max(2, dy - 1),
      );
    }
  }
  function refresh() {
    if (!take) return;
    preview.stop();
    const o = { ...options(), Source: take.source };
    const ok = valid(o);
    if (ok) take.opt = o;
    const raw = take.raw,
      d = take.end - take.start;
    notes = ok
      ? o.Version === 'raw'
        ? raw
        : refinePitch(raw, o, d, recordingRoom.snapshot().profile.scale)
      : [];
    $('stemStats').textContent = describe(notes);
    const poly = notes.some((n, i) => i && notes[i - 1].start + notes[i - 1].duration > n.start + 1e-7);
    const wheel = o.Wheel && !poly;
    notes = notes.map((n) => ({
      ...n,
      channel: 0,
      program: o.Program,
      bends: wheel ? n.bends.filter(([t]) => t < n.duration) : [],
    }));
    el('Output').hidden = false;
    el('Count').textContent = ok
      ? take.start +
        '–' +
        take.end +
        '초 · 추출 ' +
        raw.length +
        '개 · 현재 ' +
        notes.length +
        '개' +
        (poly && o.Wheel ? ' · 동시음은 벤드 제외' : '') +
        (notes.length ? '' : ' · 음역 또는 검출 조건을 확인하세요.')
      : 'BPM과 음역, 길이 범위를 확인하세요.';
    for (const k of ['Play', 'Save', 'Use']) el(k).disabled = !notes.length;
    el('Listen').disabled = !recordingRoom.decoded();
    draw();
  }
  el('Roll').onclick = (e) => {
    if (!take || !transport) return;
    const fraction = Math.max(
      0,
      (e.offsetX / e.currentTarget.clientWidth - 36 / e.currentTarget.width) /
        (1 - 36 / e.currentTarget.width),
    );
    if (transport.player === preview) transport.seek(fraction * (take.end - take.start));
    if (transport.player === recordingRoom.player)
      transport.seek(take.start + fraction * (take.end - take.start));
  };
  setInterval(() => {
    if (!take || !el('Roll').offsetWidth) return;
    const bar = el('Strip').querySelector('i');
    const time =
      transport?.player === preview
        ? preview.position
        : transport?.player === recordingRoom.player
          ? recordingRoom.player.position - take.start
          : -1;
    const ratio = time / (take.end - take.start),
      left = 36 / el('Roll').width;
    bar.hidden = ratio < 0 || ratio > 1;
    bar.style.left = (left + ratio * (1 - left)) * 100 + '%';
  }, 60);
  el('Zoom').oninput = draw;
  for (const k of controls)
    el(k).onchange = () => {
      if (k === 'Mode' && el(k).value === 'range') el('Advanced').open = true;
      if (k === 'Low' || k === 'High') el('Mode').value = 'range';
      refresh();
    };
  function range() {
    const duration = recordingRoom.snapshot()?.result.duration || 0;
    el('Start').value = 0;
    el('End').value = duration.toFixed(4);
    mark();
  }
  function mark() {
    const d = recordingRoom.snapshot()?.result.duration || 1;
    const marker = $('pitchSelection');
    marker.style.left = Math.max(0, Math.min(100, (+el('Start').value / d) * 100)) + '%';
    marker.style.right = Math.max(0, Math.min(100, 100 - (el('End').value / d) * 100)) + '%';
    marker.hidden = !el('Panel').open;
    if (
      take &&
      (+el('Start').value !== take.start ||
        +el('End').value !== take.end ||
        +el('Sense').value !== take.sensitivity)
    )
      status('이전 변환 결과입니다. 구간이나 민감도 변경 후 다시 변환하세요.');
  }
  el('All').onclick = range;
  el('Panel').ontoggle = mark;
  for (const k of ['Start', 'End', 'Sense']) el(k).oninput = mark;
  function busy(value) {
    $('multiMode').disabled = value;
    picker.disabled = value;
    el('Inputs').disabled = value;
    el('Run').disabled = value || !recordingRoom.decoded();
    el('Cancel').hidden = el('Progress').hidden = !value;
  }
  function cancel() {
    if (job) {
      job.abort();
      job = null;
      status('변환을 취소했습니다.');
    }
    busy(false);
  }
  el('Cancel').onclick = cancel;
  window.addEventListener('recordingunload', () => {
    cancel();
    el('Listen').disabled = true;
  });
  window.addEventListener('recordingchange', () => {
    cancel();
    preview.stop();
    history.length = 0;
    picker.replaceChildren();
    take = null;
    notes = [];
    status(recordingRoom.decoded() ? '' : '원본을 재생하거나 다시 변환하려면 음원을 다시 분석하세요.');
    el('Output').hidden = true;
    el('Panel').open = false;
    range();
    el('Bpm').value = recordingRoom.snapshot()?.result.bpm || 120;
  });
  el('Run').onclick = async () => {
    const buf = recordingRoom.decoded();
    if (!buf || job || stems.working) return;
    const source = target.value,
      track = stems.find(source);
    const start = +el('Start').value,
      end = +el('End').value,
      sensitivity = +el('Sense').value;
    if (!el('Start').value || start < 0 || end > buf.duration + 0.0001 || end - start < 0.25)
      return status('음원 안에서 0.25초 이상 선택하세요.');
    if (!valid(options())) return status('BPM, 음역과 최소 음표 길이를 확인하세요.');
    if (track && (start < track.start - 0.00005 || end > track.start + track.duration + 0.00005))
      return status('분리한 범위 안에서 선택하세요.');
    if (
      take &&
      source === take.source &&
      (!track || take.sourceId === track.sourceId) &&
      start === take.start &&
      end === take.end &&
      sensitivity === take.sensitivity
    ) {
      refresh();
      status('기존 추출 음표를 재사용했습니다.');
      return;
    }
    const controller = (job = new AbortController());
    stopAll();
    busy(true);
    el('Progress').value = 0;
    status('모델 준비 중…');
    const t = performance.now();
    try {
      const raw = await pitchEngine.infer(
        track?.buffer || buf,
        {
          start: track ? Math.max(0, start - track.start) : start,
          end: track ? Math.min(track.duration, end - track.start) : end,
          sensitivity,
        },
        controller.signal,
        (stage, pct) => {
          status(stage + ' · ' + Math.floor(pct) + '%');
          el('Progress').value = pct;
        },
      );
      if (job !== controller) return;
      take = {
        start,
        end,
        sensitivity,
        raw,
        opt: options(),
        source,
        sourceId: track?.sourceId,
        ms: performance.now() - t,
      };
      if (track) track.analysis = { start, end, sensitivity, count: raw.length };
      remember(take);
      refresh();
      status('변환 완료 · ' + ((performance.now() - t) / 1000).toFixed(1) + '초');
    } catch (e) {
      if (job === controller) status(e.message);
    } finally {
      if (job === controller) {
        job = null;
        busy(false);
      }
    }
  };
  el('Listen').onclick = () => recordingRoom.excerpt(take.start, take.end);
  el('Play').onclick = () => {
    stopAll();
    preview.play(notes, 0, take.end - take.start);
  };
  function file() {
    const bpm = take.opt.Bpm,
      ppqn = 960;
    const factor = 1e6 / Math.round(60e6 / bpm);
    const data = notes.map((n) => ({
      ...n,
      arranged: true,
      role: 'Basic Pitch',
      beat: n.start * factor,
      beats: n.duration * factor,
    }));
    const length = Math.ceil((take.end - take.start) * factor * ppqn) / (4 * ppqn);
    return new File(
      midiBytes(data, bpm, length, ppqn),
      recordingRoom.snapshot().name.replace(/\.[^.]*$/, '') + '-' + take.opt.Version + '.mid',
      { type: 'audio/midi' },
    );
  }
  el('Save').onclick = () => {
    const f = file();
    downloadMidi([f], f.name);
  };
  el('Use').onclick = () => send(file(), el('Target').value);
  async function send(f, target) {
    try {
      if (target === '0' || target === '1') {
        const part = parts[+target];
        if (
          (part.original || rewriteResult || songProject.snapshot().result) &&
          !confirm(part.name + ' 파일을 변환 결과로 교체할까요? 기존 생성 결과도 초기화됩니다.')
        )
          return;
        const tracks = parseMidi(await f.arrayBuffer());
        stopAll();
        await part.openFile(f, tracks);
        location.hash = 'files';
        return;
      }
      const [id, tab, button] = {
        profile: ['singleFile', 'profileTab', 'analyzeSingle'],
        recommend: ['partnerFile', 'partnerTab', 'partnerMidi'],
        ref: ['referenceMidi', 'matchTab'],
        candidate: ['candidateMidi', 'matchTab'],
      }[target];
      if ($(id).files.length && !confirm('기존 선택 파일을 이 MIDI로 교체할까요?')) return;
      const transfer = new DataTransfer();
      transfer.items.add(f);
      $(id).files = transfer.files;
      $(id).dispatchEvent(new Event('change'));
      $(tab).click();
      if (button) $(button).click();
    } catch (e) {
      status(e.message);
    }
  };
  return {
    validate,
    send,
    snapshot: () => take,
    restore(data) {
      take = data;
      remember(data);
      target.value = stems.find(data.source) || data.source === 'strict' ? data.source : 'original';
      el('Panel').open = true;
      for (const k of controls) el(k)[el(k).type === 'checkbox' ? 'checked' : 'value'] = take.opt[k];
      el('Start').value = take.start;
      el('End').value = take.end;
      el('Sense').value = take.sensitivity;
      refresh();
      mark();
    },
  };
})();
