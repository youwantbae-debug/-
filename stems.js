'use strict';
const stems = (() => {
  let finish;
  $('forgetModel').onclick = async () => {
    dispose();
    try {
      await caches.delete('room-htdemucs-1.0.0');
      status('모델 캐시 삭제 완료');
    } catch {
      status('캐시 접근 불가');
    }
  };

  const names = {
    original: '원본',
    strict: '잔음 억제',
    vocals: '보컬',
    bass: '베이스',
    other: '반주 혼합',
    drums: '드럼',
  };
  const target = $('stemTarget'),
    status = (s) => ($('stemStatus').textContent = s);
  let tracks = [],
    worker,
    timer,
    working = false,
    offset = 0,
    started,
    nodes = [],
    master,
    original = false;
  function levels() {
    const solo = tracks.some((t) => t.solo);
    for (const t of tracks)
      if (t.gain)
        t.gain.gain.setTargetAtTime(!t.mute && (!solo || t.solo) ? t.volume : 0, audio.currentTime, 0.01);
  }
  function halt() {
    for (const s of nodes) {
      s.onended = null;
      s.stop();
      s.disconnect();
    }
    nodes = [];
    master?.disconnect();
    master = null;
    for (const t of tracks) t.gain = null;
  }
  const player = {
    isRecording: true,
    get title() {
      return original ? '원본 구간' : '분리 믹스';
    },
    get playing() {
      return !!nodes.length;
    },
    get position() {
      return offset + (nodes.length ? Math.max(0, audio.currentTime - started) : 0);
    },
    refreshVolume() {
      if (master) master.gain.value = +$('mixVolume').value / 100;
    },
    reset() {
      halt();
      offset = 0;
      activePlayers.delete(player);
      if (transport?.player === player) transport = null;
    },
    toggle() {
      if (nodes.length) {
        offset = this.position;
        halt();
        return;
      }
      if (!tracks.length) return;
      if (transport?.player !== player) stopAll();
      audio ||= new AudioContext();
      audio.resume().catch(() => player.reset());
      master = audio.createGain();
      master.connect(audio.destination);
      this.refreshVolume();
      const to = tracks[0].duration;
      if (offset >= to) offset = 0;
      for (const t of original ? [{ buffer: recordingRoom.decoded() }] : tracks) {
        const s = audio.createBufferSource();
        s.buffer = t.buffer;
        t.gain = audio.createGain();
        s.connect(t.gain).connect(master);
        nodes.push(s);
      }
      levels();
      started = audio.currentTime + 0.025;
      nodes[0].onended = () => player.reset();
      for (const s of nodes) s.start(started, offset + (original ? tracks[0].start : 0), to - offset);
      activePlayers.add(player);
      transport = {
        player,
        from: 0,
        to,
        seek(value) {
          const resume = player.playing;
          halt();
          offset = Math.min(to, Math.max(0, value));
          if (resume) player.toggle();
        },
      };
    },
  };
  function play(mode) {
    const pos = transport?.player === player ? player.position : 0;
    stopAll();
    offset = pos;
    original = mode;
    player.toggle();
  }
  $('stemOriginal').onclick = () => play(true);
  $('stemMix').onclick = () => play(false);
  function render() {
    $('stemRows').replaceChildren();
    $('stemResult').hidden = !tracks.length;
    target.options.length = 2;
    for (const t of tracks) {
      if (t.id !== 'drums') target.add(new Option(t.name, t.id));
      const row = document.createElement('div');
      row.className = 'row';
      row.innerHTML =
        '<strong></strong><button aria-pressed="false">Solo</button><button aria-pressed="false">Mute</button><input type="range" value="100" max="150"><button>WAV</button>';
      const [title, solo, mute, volume, wav] = row.children;
      title.textContent = t.name;
      volume.setAttribute('aria-label', t.name + ' 음량');
      volume.oninput = () => {
        t.volume = volume.value / 100;
        levels();
      };
      for (const [button, k] of [
        [solo, 'solo'],
        [mute, 'mute'],
      ])
        button.onclick = () => {
          button.setAttribute('aria-pressed', (t[k] = !t[k]));
          button.classList.toggle('primary', t[k]);
          levels();
        };
      wav.onclick = async () => {
        const { samplesToWav } = await import('./assets/stems/wav-utils.js');
        downloadMidi(
          [
            samplesToWav(
              [0, 1].map((i) => t.buffer.getChannelData(i)),
              44100,
              true,
            ),
          ],
          t.id + '.wav',
          'audio/wav',
        );
      };
      $('stemRows').append(row);
    }
  }
  $('stemFile').onchange = () => dispose();
  function dispose() {
    clearTimeout(timer);
    worker?.terminate();
    worker = null;
  }
  function busy(v) {
    working = v;
    $('forgetModel').disabled = v;
    $('stemHistory').disabled = v;
    for (const k of [
      'stemTarget',
      'stemRun',
      'stemFile',
      'pitchStart',
      'pitchEnd',
      'pitchAll',
      'pitchRun',
      'stemClear',
    ])
      $(k).disabled = v;
    $('stemStop').hidden = $('stemProgress').hidden = !v;
  }
  function fail(s) {
    dispose();
    busy(false);
    status(s);
    finish?.(Error(s));
    finish = null;
  }
  $('stemStop').onclick = () => fail('분리를 취소했습니다.');
  function clear() {
    player.reset();
    tracks = [];
    target.value = 'original';
    render();
    fail('');
  }
  $('stemClear').onclick = clear;
  for (const event of ['recordingunload', 'recordingchange']) window.addEventListener(event, clear);
  $('stemRun').onclick = () => {
    const buf = recordingRoom.decoded(),
      file = $('stemFile').files[0],
      from = Math.round(+$('pitchStart').value * 44100),
      to = Math.min(buf?.length, Math.round(+$('pitchEnd').value * 44100));
    if (working) return;
    if (!buf) return status('먼저 음원을 분석하세요.');
    if (!file && !$('allowModel').checked)
      return status('개인·연구용 조건에 동의하거나 직접 파일을 선택하세요.');
    if (file && ![174263526, 98176342].includes(file.size))
      return status('모델 준비 방법을 확인하고 htdemucs.onnx를 선택하세요.');
    if (
      !$('pitchStart').value ||
      from < 0 ||
      to - from < 11025 ||
      to - from > 44100 * 300 ||
      +$('pitchEnd').value > buf.duration + 0.0001
    )
      return status('음원 안에서 0.25~300초를 선택하세요.');
    stopAll();
    pitchEngine.dispose();
    busy(true);
    clearTimeout(timer);
    $('stemProgress').removeAttribute('value');
    status('모델 확인 및 로딩 중…');
    const t0 = performance.now();
    try {
      const w = (worker ||= new Worker('./stem-worker.js', { type: 'module' }));
      w.onerror = () => fail('모델 실행 실패 · PC에서 더 짧은 구간으로 재시도하세요.');
      w.onmessage = ({ data: d }) => {
        if (w !== worker) return;
        if (d.error) return fail(d.error);
        if (d.download != null) {
          $('stemProgress').value = d.download / 100;
          return status('모델 다운로드 및 압축 해제 ' + d.download + '%');
        }
        if (d.loading) return status('검증 완료 · 모델 로딩 중…');
        if (!d.tracks) {
          $('stemProgress').value = d.done / d.total;
          return status('분리 중 · ' + d.done + ' / ' + d.total);
        }
        try {
          const sourceId = crypto.randomUUID();
          const next = ['vocals', 'bass', 'drums', 'other'].map((id) => {
            const buffer = new AudioBuffer({ numberOfChannels: 2, length: to - from, sampleRate: 44100 });
            d.tracks[id].channelData.forEach((a, i) => {
              if (a.length !== buffer.length || !a.every(Number.isFinite)) throw Error('분리 출력 오류');
              buffer.copyToChannel(a, i);
            });
            return {
              id,
              name: names[id],
              sourceId,
              buffer,
              start: from / 44100,
              duration: buffer.duration,
              model: 'htdemucs',
              volume: 1,
              analysis: null,
            };
          });
          player.reset();
          tracks = next;
          target.value = 'original';
          render();
          busy(false);
          status(
            (from / 44100).toFixed(2) +
              '–' +
              (to / 44100).toFixed(2) +
              '초 · 분리 완료 · 처리 ' +
              ((performance.now() - t0) / 1000).toFixed(1) +
              '초',
          );
          if (finish) {
            dispose();
            finish();
            finish = null;
          } else timer = setTimeout(dispose, 30000);
        } catch (e) {
          fail(e.message);
        }
      };
      const channels = [0, 1].map((i) => buf.getChannelData(i % buf.numberOfChannels).slice(from, to));
      w.postMessage(
        { file, channels, allow: $('allowModel').checked },
        channels.map((a) => a.buffer),
      );
    } catch (e) {
      fail(e.message);
    }
  };
  return {
    names,
    player,
    dispose,
    playAt(pos) {
      stopAll();
      offset = pos;
      original = false;
      player.toggle();
    },
    ensure(start, end) {
      const t = tracks[0];
      if (t && Math.abs(start - t.start) < 0.00005 && Math.abs(end - start - t.duration) < 0.00005) {
        dispose();
        return Promise.resolve();
      }
      if (working) return Promise.reject(Error('분리 중입니다.'));
      return new Promise((resolve, reject) => {
        finish = (e) => (e ? reject(e) : resolve());
        $('stemRun').onclick();
        if (!working && finish) {
          finish(Error($('stemStatus').textContent));
          finish = null;
        }
      });
    },
    get working() {
      return working;
    },
    find: (id) => tracks.find((t) => t.id === id),
  };
})();
