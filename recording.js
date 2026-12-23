'use strict';
const recordingRoom = (() => {
  const el = (k) => $('recording' + k);
  const status = (s) => (el('Status').textContent = s);
  const compact = matchMedia('(max-width: 820px), (pointer: coarse)').matches;
  const maxSize = compact ? 32 : 96,
    maxTime = compact ? 300 : 600,
    rate = 44100;
  el('Limit').textContent =
    '이 브라우저가 디코딩할 수 있는 MP3 · WAV · FLAC · M4A · OGG만 지원합니다. 이 기기에서 처리 · ' +
    maxSize +
    ' MB, 3초~' +
    maxTime / 60 +
    '분';
  let report = null,
    buffer = null,
    task = null,
    lastFile = null;
  const pitch = 'C C♯ D E♭ E F F♯ G A♭ A B♭ B'.split(' ');
  const keyName = (k) => (k ? pitch[k.key] + (k.mode === 'minor' ? '단조' : '장조') : '판단 보류');
  const time = (t) => formatTime(t);
  const list = (xs) => (xs.length ? xs.join(' · ') : '검출 안 됨');
  const cursor = document.querySelector('#waveBox span');
  let bounds=null;
  let source,
    gain,
    offset = 0,
    started = 0,
    animation;
  function position() {
    return source ? Math.min(buffer.duration, offset + audio.currentTime - started) : offset;
  }
  function tick() {
    cursor.style.left = (buffer ? (position() / buffer.duration) * 100 : 0) + '%';
    if (source) animation = requestAnimationFrame(tick);
  }
  function halt() {
    cancelAnimationFrame(animation);
    if (source) {
      source.onended = null;
      source.stop();
      source.disconnect();
      source = null;
      gain.disconnect();
      gain = null;
    }
    el('Play').textContent = '재생';
  }
  const player = {
    isRecording: true,
    get title() {
      return report.name;
    },
    get playing() {
      return !!source;
    },
    get position() {
      return position();
    },
    refreshVolume() {
      if (gain) gain.gain.value = +$('mixVolume').value / 100;
    },
    reset() {
      halt();
      bounds=null;
      offset = 0;
      tick();
      activePlayers.delete(player);
      if (transport?.player === player) transport = null;
    },
    toggle() {
      if (source) {
        offset = position();
        halt();
        return;
      }
      if (!buffer) return;
      if (transport?.player !== player) stopAll();
      audio ||= new AudioContext();
      audio.resume().catch(() => {
        player.reset();
        status('브라우저에서 오디오 재생을 허용하세요.');
      });
      const from=bounds?.start??0,to=bounds?.end??buffer.duration;
      if(offset>=to)offset=from;
      source = audio.createBufferSource();
      source.buffer = buffer;
      gain = audio.createGain();
      player.refreshVolume();
      source.connect(gain).connect(audio.destination);
      source.onended = () => player.reset();
      started = audio.currentTime;
      source.start(0,offset,to-offset);
      activePlayers.add(player);
      transport = { player, from, to, seek };
      el('Play').textContent = '일시정지';
      tick();
    },
  };
  function seek(value) {
    if (!buffer) return;
    const resume = !!source;
    halt();
    offset = Math.max(bounds?.start??0, Math.min(value, bounds?.end??buffer.duration));
    if (resume) player.toggle();
    else tick();
  }
  el('Play').onclick = () => player.toggle();
  $('wavePlot').onclick = (e) => seek((e.offsetX / e.currentTarget.clientWidth) * (buffer?.duration || 0));
  function plot(id, data, beats) {
    const c = $(id),
      ctx = c.getContext('2d'),
      h = c.height,
      w = c.width;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#b9f274';
    const max = Math.max(...data) || 1;
    data.forEach((v, i) => {
      const y = (v / max) * h * 0.94;
      ctx.fillRect(
        (i * w) / data.length,
        beats ? (h - y) / 2 : h - y,
        Math.max(1, (w / data.length) * 0.92),
        y,
      );
    });
    if (beats) {
      ctx.fillStyle = '#ffffff77';
      for (const t of beats) ctx.fillRect((t / report.result.duration) * w, 0, 1, h);
    }
  }
  // Whitelist fields on import. The profile is always derived from validated measurements.
  function validate(x) {
    function require(ok) {
      if (!ok) throw Error('지원하지 않거나 손상된 음원 분석 자료입니다.');
    }
    function num(n, min = 0, max = 1e8) {
      require(Number.isFinite(n) && n >= min && n <= max);
      return n;
    }
    function str(s) {
      require(typeof s === 'string' && s.trim() && s.length <= 512);
      return s;
    }
    function vector(a, count, max = 1e4, min = 0) {
      require(Array.isArray(a) && a.length === count);
      return a.map((v) => num(v, min, max));
    }
    function key(k) {
      if (k === null) return null;
      require(Number.isInteger(k.key) && ['major', 'minor'].includes(k.mode));
      return { key: num(k.key, 0, 11), mode: k.mode, strength: num(k.strength, 0, 1) };
    }
    const tempo = (b) => (b === null ? null : num(b, 30, 300));
    require(
      x?.format === 'room-audio-1' && Number.isFinite(Date.parse(str(x.date))) && typeof x.fast === 'boolean',
    );
    const a = x.result,
      duration = num(a.duration, 3, 600),
      blocks = Math.ceil(duration / 2);
    function stamps(v) {
      require(Array.isArray(v) && v.length <= 8000 && v.every((t, i) => !i || t > v[i - 1]));
      return vector(v, v.length, duration + 0.001);
    }
    require(
      a.chords.length === blocks && a.segments.length === Math.ceil(duration / 12) && a.similar.length <= 100,
    );
    const result = {
      duration,
      bpm: tempo(a.bpm),
      key: key(a.key),
      rms: num(a.rms, 1e-7, 100),
      peak: num(a.peak, 1e-7, 100),
      dynamics: a.dynamics === null ? null : num(a.dynamics),
      flux: num(a.flux),
      centroid: num(a.centroid, 0, 22050),
      rolloff: num(a.rolloff, 0, 22050),
      wave: vector(a.wave, 900),
      bins: vector(a.bins, 48, 1),
      bands: vector(a.bands, 3, 1),
      energy: vector(a.energy, blocks),
      chroma: vector(a.chroma, 12, 1),
      mfcc: vector(a.mfcc, 13, 1e5, -1e5),
      changes: stamps(a.changes),
      beats: stamps(a.beats),
      onsets: stamps(a.onsets),
      chords: a.chords.map(key),
      similar: a.similar.map((pair) => vector(pair, 2, duration)),
      segments: a.segments.map((s, i) => ({
        start: num(s.start, i * 12, i * 12),
        bpm: tempo(s.bpm),
        key: key(s.key),
      })),
    };
    require(
      Array.isArray(x.picks) && x.picks.length <= 10002 && Number.isInteger(x.channels) && x.rate === rate,
    );
    return {
      format: x.format,
      date: x.date,
      name: str(x.name),
      size: num(x.size, 1, 96 * 1024 ** 2),
      rate,
      sourceRate: x.sourceRate == null ? null : num(x.sourceRate, 8000, 384000),
      channels: num(x.channels, 1, 2),
      fast: x.fast,
      result,
      profile: externalProfiles.recording(x.name, result),
      picks: x.picks.map((t) => ({
        title: str(t.title),
        artist: str(t.artist),
        id: str(t.id),
        score: num(t.score, 0, 100),
      })),
    };
  }
  function recommendations() {
    el('List').textContent =
      report.picks.map((x) => x.artist + ' · ' + x.title + ' · 예상 ' + x.score + '점').join('\n') ||
      '저장된 추천이 없습니다.';
  }
  function repeatedPattern(times) {
    const counts = new Map();
    let top = '',
      count = 1;
    for (let i = 4; i < times.length; i++) {
      const gaps = times.slice(i - 4, i).map((t, j) => Math.round((times[i - 3 + j] - t) * 20) * 50);
      const key = gaps.join(' / ');
      const n = (counts.get(key) || 0) + 1;
      counts.set(key, n);
      if (n > count) {
        top = key;
        count = n;
      }
    }
    return top ? top + ' ms · ' + count + '회 (겹치는 창 포함)' : '미확인';
  }
  function show() {
    el('Result').hidden = !report;
    el('Save').disabled = !report;
    if (!report) return;
    const r = report.result;
    el('Title').textContent = report.name;
    el('Info').textContent = [
      time(r.duration),
      (report.size / 1048576).toFixed(2) + ' MB',
      report.channels + '채널',
      report.sourceRate ? '원본 ' + report.sourceRate + ' Hz' : '원본 Hz 미확인',
      '분석 ' + report.rate + ' Hz',
      report.fast ? '빠르게' : '정밀하게',
      new Date(report.date).toLocaleString(),
    ].join(' · ');
    el('Summary').textContent =
      '추정  ' +
      (r.bpm ? Math.round(r.bpm) + ' BPM' : '템포 미확인') +
      ' · ' +
      keyName(r.key) +
      (r.key ? ' · 조성 상관도 ' + r.key.strength.toFixed(2) : '');
    el('Recommend').disabled = !(r.bpm && r.key);
    el('Play').disabled = !buffer;
    el('Hint').textContent = buffer
      ? '세로선은 추정 비트 · 파형을 눌러 이동'
      : '저장된 분석입니다. 재생하려면 원본을 다시 분석하세요.';
    plot('wavePlot', r.wave, r.beats);
    plot('frequencyPlot', r.bins);
    plot('energyPlot', r.energy);
    const db = (x) => (20 * Math.log10(x)).toFixed(1) + ' dBFS';
    el('Measures').textContent =
      '모노 신호 측정 · RMS ' +
      db(r.rms) +
      ' · 피크 ' +
      db(r.peak) +
      ' · 2초 RMS 편차(P95–P5) ' +
      (r.dynamics === null ? '자료 부족' : r.dynamics.toFixed(1) + ' dB');
    el('Tone').textContent =
      '저·중·고역 (250 Hz, 2 kHz 경계) ' +
      r.bands.map((v) => (v * 100).toFixed(1) + '%').join(' / ') +
      '\n스펙트럼 중심 ' +
      Math.round(r.centroid) +
      ' Hz · 85% 롤오프 ' +
      Math.round(r.rolloff) +
      ' Hz · 플럭스 ' +
      r.flux.toFixed(4) +
      '\n평균 MFCC 0–12 · ' +
      r.mfcc.map((v) => v.toFixed(2)).join(', ');
    el('Harmony').textContent =
      '크로마 · ' +
      r.chroma.map((v, i) => pitch[i] + ' ' + (100 * v).toFixed(1) + '%').join('  ') +
      '\n12초 구간 추정\n' +
      r.segments
        .map(
          (s) =>
            time(s.start) +
            '  ' +
            keyName(s.key) +
            ' · ' +
            (s.bpm ? Math.round(s.bpm) + ' BPM' : '템포 미확인'),
        )
        .join('\n') +
      '\n2초 단위 3화음 추정\n' +
      r.chords
        .map((k, i) => time(i * 2) + ' ' + (k ? pitch[k.key] + (k.mode === 'minor' ? 'm' : '') : '—'))
        .join(' / ') +
      '\n화성 변화 · ' +
      list(r.changes.map(time)) +
      '\n크로마·에너지가 유사한 6초 구간 시작 · ' +
      list(r.similar.map((a) => a.map(time).join(' ↔ ')));
    el('Rhythm').textContent =
      '반복되는 온셋 간격 (4개 연속, 50ms 단위) · ' +
      repeatedPattern(r.onsets) +
      '\n온셋 ' +
      r.onsets.length +
      '개 · 초당 ' +
      (r.onsets.length / r.duration).toFixed(2) +
      '개\n추정 비트(초) ' +
      list(r.beats) +
      '\n온셋(초) ' +
      list(r.onsets);
    recommendations();
  }
  function cancel() {
    if (!task) return;
    task.abort();
    task = null;
    busy(false);
    status('분석을 취소했습니다.');
  }
  function busy(on) {
    for (const id of ['Run', 'Depth', 'Load', 'File']) el(id).disabled = on;
    $('pitchRun').disabled=on||!buffer;
    el('Progress').hidden = el('Cancel').hidden = !on;
  }
  function restore(data, decoded = null) {
    cancel();
    player.reset();
    lastFile = null;
    window.dispatchEvent(new CustomEvent('recordingreference'));
    report = data || null;
    buffer = decoded;
    if (!decoded) el('File').value = '';
    if (data) el('Depth').selectedIndex = data.fast ? 0 : 1;
    status('');
    show();
    window.dispatchEvent(new Event('recordingchange'));
  }
  // decodeAudioData resamples to the context rate. Keep source headers separate.
  function headerRate(bytes) {
    const b = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 262144));
    const view = new DataView(b.buffer, b.byteOffset, b.length);
    const is = (at, s) => [...s].every((c, j) => b[at + j] === c.charCodeAt(0));
    function read() {
      if (b.length < 48) return null;
      if (is(0, 'RIFF') && is(8, 'WAVE')) {
        for (let at = 12; at + 16 <= b.length;) {
          if (is(at, 'fmt ')) return view.getUint32(at + 12, true);
          const size = view.getUint32(at + 4, true);
          at += 8 + size + (size % 2);
        }
      }
      if (is(0, 'fLaC') && (b[4] & 127) === 0) return view.getUint32(18) >>> 12;
      if (is(0, 'OggS')) {
        const at = 27 + b[26];
        if (is(at, '\x01vorbis') && at + 16 <= b.length) return view.getUint32(at + 12, true);
      }
      if (is(4, 'ftyp')) {
        for (let i = 8; i + 46 <= b.length; i++)
          if (b[i] === 115 && is(i, 'stsd') && is(i + 16, 'mp4a') && i + 46 <= b.length) return view.getUint16(i + 44);
        return null;
      }
      let at = is(0, 'ID3') ? 10 + b[9] + 128 * b[8] + 16384 * b[7] + 2097152 * b[6] : 0;
      for (; at < Math.min(b.length - 4, 262144); at++) {
        if (b[at] !== 255 || (b[at + 1] & 230) !== 226) continue;
        const version = (b[at + 1] >> 3) & 3,
          index = (b[at + 2] >> 2) & 3;
        if (version !== 1 && index !== 3 && b[at + 2] >> 4 !== 15)
          return [44100, 48000, 32000][index] / (version === 3 ? 1 : version === 2 ? 2 : 4);
      }
    }
    const hz = read();
    return hz >= 8000 && hz <= 384000 ? hz : null;
  }
  function inspect(file, signal) {
    return new Promise((resolve, reject) => {
      const media = new Audio(),
        url = URL.createObjectURL(file);
      const timer = setTimeout(() => done(false), 12000);
      const abort = () => done(false);
      function done(ok) {
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        const seconds = media.duration;
        media.onloadedmetadata = media.onerror = null;
        media.removeAttribute('src');
        URL.revokeObjectURL(url);
        if (!ok || !Number.isFinite(seconds))
          reject(Error('재생 시간을 확인할 수 없습니다. 브라우저 코덱 또는 파일을 확인하세요.'));
        else resolve(seconds);
      }
      signal.addEventListener('abort', abort);
      media.preload = 'metadata';
      media.onloadedmetadata = () => done(true);
      media.onerror = () => done(false);
      media.src = url;
    });
  }
  function compute(data, fast, signal) {
    return new Promise((resolve, reject) => {
      const worker = new Worker('./audio-worker.js');
      const finish = (result, error) => {
        worker.terminate();
        error ? reject(Error(error)) : resolve(result);
      };
      signal.addEventListener('abort', () => finish(null, '취소'), { once: true });
      worker.onmessage = ({ data }) => {
        if (data.progress != null) {
          el('Progress').value = data.progress;
          status('음원 분석 중 · ' + data.progress + '%');
        } else finish(data.result, data.error);
      };
      worker.onerror = () => finish(null, '음원 분석 모듈 로드 실패');
      worker.postMessage({ samples: data, rate, fast }, [data.buffer]);
    });
  }
  el('Run').onclick = async () => {
    const file = el('File').files[0],
      fast = !el('Depth').selectedIndex;
    if (
      !file ||
      !file.size ||
      file.size > maxSize * 1048576 ||
      !/[.](mp3|wav|ogg|flac|m4a)$/i.test(file.name)
    )
      return status('형식 및 파일 크기를 확인하세요.');
    if (lastFile === file && report?.fast === fast) return status('이미 분석한 음원입니다.');
    const job = new AbortController(),
      signal = job.signal;
    task = job;
    busy(true);
    el('Progress').value = 0;
    status('음원 확인 및 디코딩 중…');
    try {
      const duration = await inspect(file, signal);
      if (duration < 3 || duration > maxTime) throw Error('지원 길이 초과 또는 3초 미만입니다.');
      player.reset();
      buffer = null;
      window.dispatchEvent(new Event('recordingunload'));
      lastFile = null;
      el('Play').disabled = true;
      if (report) el('Hint').textContent = '이전 분석 결과 · 원음 재생을 위해 다시 분석하세요.';
      const bytes = await file.arrayBuffer();
      if (signal.aborted) return;
      const sourceRate = headerRate(bytes);
      const decoded = await new OfflineAudioContext(1, 1, rate).decodeAudioData(bytes);
      if (signal.aborted) return;
      if (decoded.numberOfChannels > 2 || decoded.duration < 3 || decoded.duration > maxTime)
        throw Error('모노·스테레오 및 지원 길이를 확인하세요.');
      const mono = decoded.getChannelData(0).slice();
      if (decoded.numberOfChannels === 2) {
        const right = decoded.getChannelData(1);
        for (let i = 0; i < mono.length; i++) mono[i] = (mono[i] + right[i]) / 2;
      }
      const result = await compute(mono, fast, signal);
      if (signal.aborted) return;
      const record = validate({
        format: 'room-audio-1',
        date: new Date().toISOString(),
        name: file.name,
        size: file.size,
        sourceRate,
        channels: decoded.numberOfChannels,
        rate,
        fast,
        result,
        picks: [],
      });
      task = null;
      busy(false);
      restore(record, decoded);
      lastFile = file;
      status(
        result.key && result.bpm ? '분석 완료' : '분석 완료 · BPM 또는 조성 근거가 부족해 추천은 보류합니다.',
      );
    } catch (e) {
      if (!signal.aborted)
        status(e.name === 'EncodingError' ? '디코딩 실패 · 손상된 파일 또는 미지원 코덱입니다.' : e.message);
    } finally {
      if (task === job) {
        task = null;
        busy(false);
      }
    }
  };
  el('Cancel').onclick = cancel;
  el('Recommend').onclick = () => {
    $('partnerTab').click();
    window.dispatchEvent(new CustomEvent('recordingreference', { detail: report.profile }));
  };
  el('Projects').onclick = () => $('toProjects').click();
  el('Save').onclick = () =>
    downloadMidi([JSON.stringify(report)], report.name + '.analysis.json', 'application/json');
  el('Load').onclick = () => el('Import').click();
  el('Import').onchange = async () => {
    const f = el('Import').files[0];
    el('Import').value = '';
    if (!f) return;
    try {
      if (f.size > 8 * 1024 * 1024) throw Error();
      restore(validate(JSON.parse(await f.text())));
      status('분석을 불러왔습니다.');
    } catch {
      status('분석 JSON 형식이나 크기(8 MB)를 확인하세요.');
    }
  };
  return {
    snapshot: () => report,
    decoded:()=>buffer,
    player,
    excerpt(start,end,relative=0){
      if(!buffer)return;
      stopAll();
      bounds={start,end};
      offset=start+relative;
      player.toggle();
    },
    restore,
    validate,
    remember(profile, items, append) {
      if (report?.profile !== profile) return;
      if (!append) report.picks = [];
      report.picks.push(
        ...items.map(({ t, score }) => ({ title: t.title, artist: t.artist, id: t.id, score })),
      );
      recommendations();
    },
  };
})();
