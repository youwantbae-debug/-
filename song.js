'use strict';
(() => {
  let result,
    worker,
    options,
    seed = 0,
    selected = 0,
    position = 0,
    sectionOnly = false,
    paused = false,
    renderJob;
  const status = (text) => ($('songStatus').textContent = text);
  const clock = (seconds) =>
    Math.floor(Math.round(seconds) / 60) + ':' + String(Math.round(seconds) % 60).padStart(2, '0');
  const seconds = (bar) => (bar * 240 * result.factor) / result.bpm;
  const current = () => result.sections[selected];
  const songLevel = (role) => mixer.level(role) * (result?.trim[role] ?? 1);
  const mixer = createMixer(
    'song',
    () => player.refreshLevels(),
    () => {
      if (player.running) play(position, sectionOnly);
    },
  );
  const player = makePlayer(
    $('mixVolume'),
    update,
    (error) => {
      paused = false;
      $('songPause').textContent = '일시정지';
      status(error ? error.message : '재생 완료');
    },
    songLevel,
  );
  player.title = '전체 곡 재작곡';
  player.isSong = true;
  player.reset = () => {
    player.stop();
    paused = false;
    $('songPause').textContent = '일시정지';
    if (result) update(0);
  };
  let lastBar = -1;
  function update(time) {
    position = time;
    $('songSeek').value = time;
    $('songClock').textContent = clock(time) + ' / ' + clock(seconds(result.length));
    const bar = Math.floor((time * result.bpm) / (240*result.factor));
    if (lastBar === bar) return;
    lastBar = bar;
    [...$('timeline').children].forEach((button, i) => {
      const s = result.sections[i];
      button.setAttribute('aria-current', time >= seconds(s.start) && time < seconds(s.end));
    });
  }
  function play(from, local) {
    stopAll();
    paused = false;
    sectionOnly = local;
    $('songPause').textContent = '일시정지';
    const to = seconds(local ? current().end : result.length);
    if (from >= to) from = local ? seconds(current().start) : 0;
    update(from);
    const rate = 60 * result.factor / result.bpm;
    const timed = result.notes.map((n) => ({ ...n, start: n.beat * rate, duration: n.beats * rate }));
    player.play(timed, from, to, () => local && $('loopSection').checked, seconds(current().start));
  }
  $('songPlay').onclick = () => {
    $('loopSection').checked = false;
    play(0, false);
  };
  $('songPause').onclick = () => {
    if (player.running) {
      player.stop();
      paused = true;
      $('songPause').textContent = '이어서 재생';
    } else if (paused) play(position, sectionOnly);
  };
  $('songStop').onclick = player.reset;
  $('stopAll').addEventListener('click', player.reset);
  $('songSeek').oninput = () => {
    const time = $('songSeek').valueAsNumber;
    $('loopSection').checked = false;
    if (player.running) play(time, false);
    else {
      sectionOnly = false;
      paused = true;
      $('songPause').textContent = '이어서 재생';
      update(time);
    }
  };
  $('playSection').onclick = () => play(seconds(current().start), true);
  $('loopSection').onchange = () => {
    if ($('loopSection').checked) play(seconds(current().start), true);
  };
  $('songMidi').onclick = () =>
    downloadMidi(
      midiBytes(result.notes, result.bpm, result.length, 960, result.sections,result.meter),
      'midi-room-song.mid',
    );

  function describe(s) {
    const bars = s.blocks
      .map((b) =>
        b.starts
          .map((start, i) => '파일 ' + (i + 1) + ' ' + (start + 1) + '마디')
          .filter((_, i) => (i ? options.weight < 1 : options.weight > 0))
          .join(' + '),
      )
      .join(' / ');
    return [
      s.title +
        ' · ' +
        (s.start + 1) +
        '–' +
        s.end +
        '마디 · ' +
        clock(seconds(s.start)) +
        '–' +
        clock(seconds(s.end)),
      result.symbols.slice(s.start, s.end).join(' – '),
      s.roles.map((r) => partNames[r]).join(', '),
      '참고 구간 시작 · ' + bars,
      '사용한 소재 · ' + s.sources.join(' / '),
    ].join('\n');
  }
  function select(index) {
    selected = index;
    [...$('timeline').children].forEach((button, i) => button.setAttribute('aria-pressed', i === index));
    $('sectionName').textContent =
      current().title + ' · ' + (current().start + 1) + '–' + current().end + '마디';
    $('sectionInfo').style.whiteSpace = 'pre-line';
    $('sectionInfo').textContent = describe(current()).split('\n').slice(1).join('\n');
  }
  window.songProject = {
    snapshot:()=>({result,options,seed,selected,mixer:mixer.snapshot()}),
    restore(state){
      ({result,options,seed,selected}=state);
      mixer.restore(state.mixer);
      if(result){display();status('저장된 전체 곡을 열었습니다.')}
    }
  };
  function display() {
    $('songConfig').open = false;
    $('songResult').hidden = false;
    $('songTitle').textContent = [
      clock(seconds(result.length)),
      result.length + '마디',
      result.bpm + ' BPM',
      result.meter,
      result.key,
      result.style,
    ].join(' · ');
    lastBar = -1;
    drawLanes('songLanes',result);
    $('timeline').replaceChildren();
    result.sections.forEach((s, i) => {
      const button = document.createElement('button');
      button.style.flexGrow = s.size;
      button.style.borderTopWidth = Math.round(s.energy * 9) + 'px';
      const names = {Intro:'도입부','Verse 1':'전개 1','Verse 2':'전개 2','Pre-Chorus':'고조',Chorus:'후렴',Bridge:'전환부','Final Chorus':'마지막 후렴',Outro:'마무리'};
      button.textContent = (names[s.title] || s.title) + '\n' + clock(seconds(s.start)) + '–' + clock(seconds(s.end));
      button.onclick = () => {
        select(i);
        play(seconds(s.start), $('loopSection').checked);
      };
      $('timeline').append(button);
    });
    $('songSeek').max = seconds(result.length);
    $('songReport').textContent = [
      ...result.sections.map(describe),
      ...result.files.map((f, i) =>
        [
          '파일 ' + (i + 1) + ' · ' + parts[i].name + ' · ' + f.bars + '마디 · ' + f.key,
          f.tempos.join(' → ') +
            ' BPM · ' +
            f.meters.join(' → ') +
            ' · 4마디 소재 ' +
            f.blocks +
            '개 · 반복 소재 ' +
            f.repeats +
            '개',
          f.chords.join(' '),
          ...f.analysis,
        ].join('\n'),
      ),
    ].join('\n\n');
    mixer.show(result.notes);
    select(selected);
    update(seconds(current().start));
    $('generateSong').textContent = '전체 곡 다시 생성';
  }
  arrangementEngine.scales.forEach((key, i) => $('songKey').add(new Option(key.name, i)));
  for (const [role, label] of Object.entries(partNames)) {
    const el = document.createElement('label');
    el.innerHTML = '<input type="checkbox" checked value="' + role + '"> ' + label;
    $('songRoles').append(el);
  }
  $('songOptions').oninput = () => {
    $('durationBox').hidden = $('songLength').value !== 'custom';
    $('ratioValue').textContent = $('songRatio').value + ' : ' + (100 - $('songRatio').value);
    $('changeValue').textContent = $('songChange').value + '%';
    $('songRoles').hidden = !$('songManual').checked;
    if (result) status('변경한 설정은 전체 곡을 다시 생성할 때 적용됩니다.');
  };
  function readOptions() {
    const manual = $('songManual').checked;
    const roles = manual
      ? [...$('songRoles').querySelectorAll(':checked')].map((n) => n.value)
      : Object.keys(partNames);
    const custom = $('songLength').value === 'custom';
    if (custom && (!$('durationInput').value || !$('durationInput').checkValidity()))
      throw Error('길이를 30~600초로 입력하세요.');
    if (!$('songTempo').checkValidity()) throw Error('BPM을 40~220으로 입력하세요.');
    if (!roles.some((r) => r !== 'bass' || $('songBass').value !== 'off'))
      throw Error('연주할 악기를 한 개 이상 선택하세요.');
    return {
      manual,
      roles,
      seconds: custom ? $('durationInput').valueAsNumber : +$('songLength').value,
      bpm: +$('songTempo').value,
      style: $('songStyle').value,
      weight: +$('songRatio').value / 100,
      change: +$('songChange').value / 100,
      bass: $('songBass').value,
      rich: $('songRich').selectedIndex,
      keyIndex: +$('songKey').value,
    };
  }
  function busy(value) {
    $('generateSong').disabled = value || !parts.every((p) => p.tracks.length);
    $('songOptions').disabled = value;
    $('cancelSong').hidden = !value;
    $('songResult').inert = value;
  }
  function cancel() {
    if (worker) {
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
    }
    worker = null;
    renderJob = null;
    busy(false);
  }
  $('cancelSong').onclick = () => {
    cancel();
    status('작업을 취소했습니다.');
  };
  window.songFilesChanged = () => {
    cancel();
    player.reset();
    result = null;
    $('songRows').replaceChildren();
    $('songReport').textContent = '';
    selected = 0;
    seed = 0;
    $('songConfig').open = true;
    $('songResult').hidden = true;
    $('generateSong').textContent = '전체 곡 생성';
    status(
      parts.every((p) => p.tracks.length)
        ? '두 곡을 분석할 준비가 됐어요.'
        : 'MIDI 파일 두 개를 열어 주세요.',
    );
  };
  function inputData(part) {
    const first = part.tracks[0];
    const tempos = first.tempos
      .filter((t, i, a) => t.tick !== a[i + 1]?.tick)
      .map((t) => Math.round(60000000 / t.value))
      .filter((v, i, a) => v !== a[i - 1]);
    const meters = first.meters.map((m) => m.numerator + '/' + m.denominator);
    const tracks = part.tracks.map(({ name, endBeat, notes }) => ({ name, endBeat, notes }));
    return {
      tracks,
      changes: first.meters,
      meters: meters.length ? meters : ['4/4'],
      tempos,
      seconds: first.beatTime(Math.max(...tracks.map((t) => t.endBeat))),
    };
  }
  function generate(edit) {
    try {
      const config = edit ? options : readOptions();
      const inputs = parts.map(inputData);
      stopAll();
      player.reset();
      busy(true);
      status('전체 곡 분석 준비 중…');
      worker = new Worker('./song-worker.js');
      worker.onerror = (e) => {
        e.preventDefault();
        cancel();
        status('편곡 오류 · ' + e.message);
      };
      worker.onmessage = ({ data }) => {
        if (data.message) {
          status(data.message);
          return;
        }
        cancel();
        if (data.error) {
          status(data.error);
          return;
        }
        options = config;
        result = data.result;
        if (!edit) {
          selected = 0;
          mixer.reset();
          $('loopSection').checked = false;
        }
        seed += 3;
        display();
        status(edit ? '선택한 구간을 다시 만들었습니다.' : '세 가지 편곡을 비교해 완성곡을 선택했습니다.');
      };
      worker.postMessage({
        inputs,
        options: config,
        seed,
        prior: !edit&&result?musicalProfile.fingerprint(result):null,
        previous: edit ? result : null,
        target: edit ? selected : null,
      });
    } catch (error) {
      cancel();
      status(error.message);
    }
  }
  $('generateSong').onclick = () => generate(false);
  $('redoSection').onclick = () => generate(true);

  // Render overlapping windows so releases and the compressor settle before each cut.
  $('songWav').onclick = async () => {
    const job = {};
    renderJob = job;
    player.reset();
    busy(true);
    try {
      status('WAV 음원 준비 중…');
      const response = await fetch('./assets/TimGM6mb.sf2');
      if (!response.ok) throw Error('음원 로딩 실패');
      const bytes = await response.arrayBuffer();
      const rate = 32000,
        frames = Math.ceil(seconds(result.length) * rate);
      const header = new DataView(new ArrayBuffer(44));
      const tag = (index, name) => [...name].forEach((c, i) => header.setUint8(index + i, c.charCodeAt(0)));
      tag(0, 'RIFF');
      tag(8, 'WAVE');
      tag(12, 'fmt ');
      tag(36, 'data');
      for (const [i, n] of [
        [4, 36 + frames * 4],
        [16, 16],
        [24, rate],
        [28, rate * 4],
        [40, frames * 4],
      ])
        header.setUint32(i, n, true);
      for (const [i, n] of [
        [20, 1],
        [22, 2],
        [32, 4],
        [34, 16],
      ])
        header.setUint16(i, n, true);
      const chunks = [header.buffer];
      const masterVolume = +$('mixVolume').value * 0.0065;
      const beat = 60 * result.factor / result.bpm;
      for (let start = 0; start < frames; start += rate * 10) {
        if (renderJob !== job) return;
        status('WAV 변환 중 · ' + Math.floor((100 * start) / frames) + '%');
        const count = Math.min(frames - start, rate * 10),
          warm = Math.min(start, rate * Math.ceil(4 * beat + 3));
        const offset = (start - warm) / rate;
        const ctx = new OfflineAudioContext(2, count + warm, rate);
        const bank = readSoundFont(bytes, ctx),
          master = ctx.createGain(),
          outputs = new Map();
        master.gain.value = masterVolume;
        connectMaster(ctx, master);
        for (const n of result.notes) {
          const time = n.beat * beat - offset;
          if (time >= (count + warm) / rate) break;
          if (time < 0 || !songLevel(n.role)) continue;
          if (!outputs.has(n.role)) {
            const node = ctx.createGain();
            node.gain.value = songLevel(n.role);
            connectPart(ctx, node, n.role, master);
            outputs.set(n.role, node);
          }
          bank.play({ ...n, duration: n.beats * beat }, time, outputs.get(n.role));
        }
        const buffer = await ctx.startRendering();
        if (renderJob !== job) return;
        const pcm = new Int16Array(count * 2);
        for (let channel = 0; channel < 2; channel++) {
          const samples = buffer.getChannelData(channel);
          for (let i = 0; i < count; i++)
            pcm[2 * i + channel] = Math.round(32767 * Math.max(-1, Math.min(1, samples[warm + i])));
        }
        chunks.push(new Blob([pcm]));
      }
      downloadMidi(chunks, 'midi-room-song.wav', 'audio/wav');
      status('스테레오 WAV 파일을 저장했습니다.');
    } catch (error) {
      if (renderJob === job) status(error.message);
    } finally {
      if (renderJob === job) cancel();
    }
  };
})();
