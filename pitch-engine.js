'use strict';
const pitchEngine = (() => {
  let worker, idle;
  function dispose() {
    clearTimeout(idle);
    worker?.terminate();
    worker = null;
  }
  // Windowed sinc anti-alias filter for 44.1 -> 22.05 kHz, only one window in flight.
  const taps = Array.from({ length: 25 }, (_, j) => {
    const i = j - 12;
    return i
      ? (Math.sin(0.47 * Math.PI * i) / (Math.PI * i)) * (0.54 + 0.46 * Math.cos((Math.PI * i) / 12))
      : 0.47;
  });
  function infer(buffer, { start, end, sensitivity }, signal, update) {
    return new Promise((resolve, reject) => {
      clearTimeout(idle);
      const w = (worker ||= new Worker('./pitch-worker.js'));
      const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
      const from = Math.round(start * 44100),
        to = Math.round(end * 44100);
      function fail(message) {
        dispose();
        signal.removeEventListener('abort', abort);
        reject(Error(message));
      }
      function abort() {
        fail('변환을 취소했습니다.');
      }
      signal.addEventListener('abort', abort, { once: true });
      w.onerror = () => fail('AI 모듈을 불러올 수 없습니다. 다시 시도하세요.');
      w.onmessage = ({ data: d }) => {
        if (w !== worker) return;
        if (d.error) return fail('변환 실패 · ' + d.error);
        if (d.load != null) update('모델 준비', d.load);
        if (d.request != null) {
          update('음표 추출', d.progress * 100);
          const samples = new Float32Array(d.size);
          for (let i = 0; i < samples.length; i++) {
            const pos = from + 2 * (i + d.request);
            if (pos < from || pos >= to) continue;
            let value = 0;
            for (let j = 0; j < taps.length; j++) {
              const k = pos + j - 12;
              if (k >= from && k < to)
                value +=
                  taps[j] *
                  (channels.length === 1 ? channels[0][k] : (channels[0][k] + channels[1][k]) * 0.5);
            }
            samples[i] = value;
          }
          w.postMessage({ samples }, [samples.buffer]);
        }
        if (d.notes) {
          w.onmessage = w.onerror = null;
          signal.removeEventListener('abort', abort);
          idle = setTimeout(dispose, 90000);
          resolve(d.notes);
        }
      };
      w.postMessage({ begin: true, duration: end - start, sensitivity });
    });
  }
  return { infer, dispose };
})();

function refinePitch(raw, opt, duration, scale = null) {
  const step = opt.Grid ? 60 / opt.Bpm / opt.Grid : 0;
  const used = new Map(),
    out = [];
  for (const note of raw) {
    const { key, velocity, start, duration: length } = note;
    if (length * 1000 < opt.Min || key < opt.Low || key > opt.High || (opt.Mode === 'low' && key > 52))
      continue;
    if (opt.Denoise && velocity < 33) continue;
    const t = step ? Math.round(start / step) * step : start;
    if (t >= duration) continue;
    const n = { ...note, start: t, duration: Math.min(length, duration - t) };
    const prev = used.get(key);
    if (prev && t - prev.start < 0.035) {
      if (n.velocity <= prev.velocity) continue;
      prev.duration = 0;
    } else if (prev && prev.start + prev.duration > t) prev.duration = t - prev.start;
    used.set(key, n);
    out.push(n);
  }
  // Reject weak, synchronous octave partials only in the corrected take.
  const clean = out.filter((n, i) => {
    if (!n.duration || n.duration * 1000 < opt.Min) return false;
    if (!opt.Denoise) return true;
    for (let j = Math.max(0, i - 88); j < out.length && j < i + 88 && out[j].start - n.start < 0.06; j++) {
      if (n.start - out[j].start >= 0.06) continue;
      const p = out[j];
      if (
        p.duration &&
        Math.abs(n.key - p.key) === 12 &&
        n.velocity < p.velocity * 0.62 &&
        n.duration < p.duration * 0.85
      )
        return false;
    }
    return true;
  });
  if (opt.Mode === 'low' && opt.Source === 'bass' && opt.Denoise) return joinFragments(clean, false);
  if (opt.Mode !== 'lead') return clean;
  // A small tie-breaker for competing attacks; never retune a detected pitch.
  const rank = (n) => n.key + n.velocity * 0.32 + (scale?.includes(n.key % 12) ? 1.5 : 0);
  const melody = [];
  for (const n of clean) {
    const p = melody.at(-1);
    if (p && n.start - p.start < 0.065) {
      if (rank(n) > rank(p)) melody[melody.length - 1] = n;
    } else {
      if (p) p.duration = Math.min(p.duration, n.start - p.start);
      melody.push(n);
    }
  }
  return (opt.Source === 'vocals' && opt.Denoise ? joinFragments(melody, true) : melody).filter(
    (n) => n.duration * 1000 >= opt.Min,
  );
}

// Only join adjacent fragments in monophonic presets. Keep strong re-attacks.
function joinFragments(notes, voice) {
  const out = [];
  for (const n of notes) {
    const p = out.at(-1);
    if (
      p &&
      p.key === n.key &&
      n.start - p.start - p.duration <= (voice ? 0.048 : 0.022) &&
      (n.duration < 0.18 || p.duration < 0.16) &&
      n.velocity <= p.velocity * (voice ? 1.08 : 1)
    ) {
      const shift = n.start - p.start;
      p.bends = p.bends.filter(([t]) => t < shift).concat(n.bends.map(([t, v]) => [t + shift, v]));
      p.duration = Math.max(p.duration, shift + n.duration);
    } else out.push(n);
  }
  return out;
}
