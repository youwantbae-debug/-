'use strict';
const multiCore = (() => {
  const roles = {
    vocals: {
      name: 'Vocal Melody',
      channel: 0,
      program: 73,
      sensitivity: 46,
      min: 100,
      Low: 40,
      High: 88,
      Mode: 'lead',
      color: '#c7f974',
    },
    bass: {
      name: 'Bass',
      channel: 1,
      program: 33,
      sensitivity: 44,
      min: 95,
      Low: 24,
      High: 52,
      Mode: 'low',
      color: '#82cafa',
    },
    other: {
      name: 'Accompaniment',
      channel: 2,
      program: 0,
      sensitivity: 44,
      min: 95,
      Low: 21,
      High: 108,
      Mode: 'all',
      color: '#d5abff',
    },
    drums: {
      name: 'Drums',
      channel: 9,
      program: 0,
      sensitivity: 50,
      min: 0,
      Low: 0,
      High: 127,
      Mode: 'hits',
      color: '#ffaf71',
    },
  };
  const manual = {
    'Main Melody': '메인 멜로디',
    'Counter Melody': '보조 멜로디',
    Bass: '베이스',
    Chord: '화음',
    Pad: '패드',
    Strings: '스트링',
  };
  function label(t) {
    return roles[t.id].name + (t.manual ? ' [MR:' + t.manual + ']' : '');
  }
  const percussion = { 36: '킥', 38: '스네어', 42: '닫힌 하이햇', 46: '열린 하이햇' };
  function hits(buffer, sensitivity, signal) {
    return new Promise((resolve, reject) => {
      const w = new Worker('./drum-worker.js');
      const abort = () => finish(Error('취소'));
      function finish(error, result) {
        w.terminate();
        signal.removeEventListener('abort', abort);
        error ? reject(error) : resolve(result);
      }
      signal.addEventListener('abort', abort, { once: true });
      w.onerror = () => finish(Error('타격 분석 실패'));
      w.onmessage = (e) => finish(null, e.data.notes);
      const l = buffer.getChannelData(0),
        r = buffer.getChannelData(1),
        samples = l.map((x, i) => (x + r[i]) * 0.5);
      w.postMessage({ samples, sensitivity }, [samples.buffer]);
    });
  }
  function correct(t, duration, scale) {
    if (t.id === 'drums') return structuredClone(t.raw);
    const { Low, High, Mode } = roles[t.id];
    const list = refinePitch(
      t.raw,
      { Low, High, Mode, Source: t.id, Min: t.min, Denoise: true, Grid: 0 },
      duration,
      scale,
    );
    if (t.id !== 'bass') return list;
    const mono = [];
    for (const n of list) {
      const p = mono.at(-1);
      if (p && p.start + p.duration > n.start) {
        if (n.start - p.start < 0.055) {
          if (n.velocity - n.key * 0.4 > p.velocity - p.key * 0.4) mono.pop();
          else continue;
        } else if (n.velocity < p.velocity * 0.58 && n.key >= p.key + 12) continue;
        else p.duration = n.start - p.start;
      }
      mono.push(n);
    }
    return mono.filter((n) => n.duration * 1000 >= t.min);
  }
  function suppressBleed(tracks) {
    const acc = tracks.find((t) => t.id === 'other');
    if (!acc) return;
    const melody = tracks
      .filter((t) => ['vocals', 'bass'].includes(t.id))
      .flatMap((t) => t.clean)
      .sort((a, b) => a.start - b.start);
    let j = 0;
    acc.clean = acc.clean.filter((n) => {
      while (j < melody.length && melody[j].start < n.start - 0.035) j++;
      for (let i = j; i < melody.length && melody[i].start <= n.start + 0.035; i++) {
        const m = melody[i];
        if (m.key === n.key && n.velocity < m.velocity * 0.54 && Math.abs(m.duration - n.duration) < 0.085)
          return false;
      }
      return true;
    });
  }
  function validate(x, report) {
    const check = (ok) => {
      if (!ok) throw Error('다중 MIDI 프로젝트 형식 오류');
    };
    check(
      report &&
        Number.isFinite(x.start) &&
        x.start >= 0 &&
        Number.isFinite(x.duration) &&
        x.duration >= 0.249 &&
        x.duration <= 300 &&
        x.start + x.duration <= report.result.duration + 0.001 &&
        Number.isFinite(x.bpm) &&
        x.bpm >= 30 &&
        x.bpm <= 300,
    );
    check(
      Array.isArray(x.tracks) &&
        x.tracks.length <= 4 &&
        new Set(x.tracks.map((t) => t.id)).size === x.tracks.length,
    );
    for (const t of x.tracks) {
      check(
        !t.manual || (t.id !== 'drums' && typeof t.manual === 'string' && Object.hasOwn(manual, t.manual)),
      );
      check(
        typeof t.id === 'string' &&
          Number.isInteger(t.sensitivity) &&
          t.sensitivity >= 0 &&
          t.sensitivity <= 100 &&
          Number.isInteger(t.min) &&
          t.min >= 0 &&
          t.min <= 1000,
      );
      check(
        Object.hasOwn(roles, t.id) &&
          Number.isInteger(t.program) &&
          t.program >= 0 &&
          t.program <= 127 &&
          Number.isFinite(t.volume) &&
          t.volume >= 0 &&
          t.volume <= 1.5,
      );
      for (const k of ['raw', 'clean', 'edited']) {
        check(Array.isArray(t[k]) && t[k].length <= 50000);
        for (const n of t[k])
          check(
            (t.id === 'drums'
              ? n.key === null || (Number.isInteger(n.key) && Object.hasOwn(percussion, n.key))
              : Number.isInteger(n.key) && n.key >= 0 && n.key <= 127) &&
              Number.isFinite(n.start) &&
              n.start >= 0 &&
              Number.isFinite(n.duration) &&
              n.duration > 0 &&
              n.start + n.duration <= x.duration + 0.001 &&
              Number.isInteger(n.velocity) &&
              n.velocity > 0 &&
              n.velocity <= 127 &&
              Array.isArray(n.bends) &&
              n.bends.every(
                (b) =>
                  Array.isArray(b) &&
                  b.length === 2 &&
                  Number.isFinite(b[0]) &&
                  b[0] >= 0 &&
                  Number.isInteger(b[1]) &&
                  Math.abs(b[1]) <= 6,
              ),
          );
      }
    }
    return x;
  }
  return { roles, manual, label, percussion, hits, correct, suppressBleed, validate };
})();
