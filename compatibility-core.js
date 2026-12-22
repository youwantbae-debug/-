'use strict';
// Each metric is 0..1. Missing observations never enter the weighted denominator.
const compatibility = (() => {
  const { analyzeTracks, estimateKey, classify, estimateChords, clamp } = arrangementEngine;
  const weights = [
    [30, 20, 20, 10, 15, 5],
    [36, 25, 12, 7, 16, 4],
    [32, 15, 20, 8, 21, 4],
    [26, 10, 26, 10, 26, 2],
    [12, 8, 40, 20, 16, 4],
    [22, 15, 18, 8, 25, 12],
  ];
  const valid = Number.isFinite;
  const avg = (xs) => {
    const vs = xs.filter(valid);
    return vs.length ? vs.reduce((x, y) => x + y, 0) / vs.length : null;
  };
  const pc = (x) => (x + 120) % 12;
  const ratio = (x, y) => (x == null || y == null ? null : Math.min(x, y) / Math.max(x, y, 0.001));
  const common = (x, y) =>
    x?.length && y?.length ? x.filter((k) => y.includes(k)).length / Math.max(x.length, y.length) : null;
  const phase = (n) => Math.round(n.beat * 4) % 16;
  const strong = (n) => phase(n) % 8 === 0;
  const role = (l) =>
    l.drum || l.role === 'Percussion'
      ? 'drums'
      : l.role === 'Bass'
        ? 'bass'
        : l.role.includes('Melody')
          ? 'lead'
          : 'back';
  const span = (ns) => ns.reduce(([lo, hi], n) => [Math.min(lo, n.key), Math.max(hi, n.key)], [128, -1]);
  function keyInfo(hist) {
    const pitches = hist.reduce((a, h) => a.map((v, i) => v + h[i]), Array(12).fill(0));
    const total = pitches.reduce((a, b) => a + b);
    if (!total) return null;
    const key = estimateKey(hist);
    const fit = key.scale.reduce((s, i) => s + pitches[i], 0) / total;
    return { ...key, confidence: fit * Math.min(1, pitches.filter(Boolean).length / 7, total / 12) };
  }
  function describe(lanes, hist, start, profile) {
    const length = hist.length,
      key = keyInfo(hist);
    const chords = estimateChords(hist, key);
    const parts = lanes
      .map((l) => {
        const notes = l.notes,
          kind = role(l);
        return {
          id: l.track.index,
          name: l.track.name,
          kind,
          role: l.role,
          program: l.program,
          range: span(notes),
          density: notes.length / length,
          mean: l.avg,
          confidence: l.confidence,
          notes,
        };
      })
      .sort((a, b) => b.confidence - a.confidence || b.density - a.density);
    const all = parts.flatMap((l) => l.notes);
    const by = (k) => parts.filter((l) => l.kind === k).flatMap((l) => l.notes);
    const line = pitchedOnsets(parts.find((l) => l.kind === 'lead')?.notes || [], -1);
    const intervals = [],
      phrases = [];
    let last;
    line.forEach((n, i) => {
      if (i) intervals.push(n.key - line[i - 1].key);
      if (!i || n.beat - last > 1) {
        phrases.push(0);
      }
      phrases[phrases.length - 1]++;
      last = n.beat + n.beats;
    });
    const beatDensity = Array(length * 4).fill(0);
    for (const n of all) beatDensity[Math.floor(n.beat)]++;
    const rhythm = (notes) => [...new Set(notes.map(phase))];
    const changes = chords.map((t, i) =>
      i && t && chords[i - 1] ? Number(t[0] !== chords[i - 1][0]) : null,
    );
    const section = {
      start,
      length,
      key,
      chords,
      changes,
      density: all.length / length,
      count: all.length,
      parts: parts.map(({ notes, ...rest }) => rest),
      beatDensity,
      intervals,
      phrases,
      sync: profile.sync,
      complexity: profile.complexity,
      motifs: profile.motifs,
      accent: all.filter(strong).length / all.length,
      pattern: rhythm(all),
      repeat: 1 - rhythm(all).length / all.length,
      line,
      bass: by('bass').filter(strong),
      bassPattern: rhythm(by('bass')),
      drums: rhythm(by('drums')),
      back: rhythm(by('back')),
      lead: rhythm(line),
    };
    section.nonChord = avg(
      line.map((n) => {
        const chord = chords[Math.floor(n.beat / 4)];
        return chord ? Number(!chord.includes(pc(n.key))) : null;
      }),
    );
    section.chordFit = fit(line, chords, 0);
    return section;
  }
  function profileMidi(tracks, file, size) {
    const first = tracks[0];
    if (!first) throw Error('음표가 없습니다.');
    const seconds = first.beatTime(Math.max(...tracks.map((t) => t.endBeat)));
    const tempos = first.tempos.slice(1).map((t) => ({ seconds: t.seconds, bpm: 60000000 / t.value }));
    const meters = first.meters;
    tracks.forEach((t, i) => (t.index = i));
    normalizeMeters({ tracks, changes: meters });
    const bars = Math.ceil(Math.max(...tracks.map((t) => t.endBeat)) / 4);
    if (!bars || bars > 10000) throw Error('1~10,000마디 MIDI를 선택하세요.');
    const data = analyzeTracks(tracks, file, bars);
    const lanes = tracks.flatMap((track) => {
      return arrangementEngine.instrumentGroups(track).map((notes) => ({
        track,
        notes,
        drum: notes[0].channel === 9,
        ...classify(notes, track.name, bars),
      }));
    });
    const full = describe(lanes, data.hist, 1, data.profile);
    const windows = [];
    // Sample active two-bar boundaries across the file. Keep only bounded pairs.
    const length = Math.min(size, bars);
    const starts = [
      ...new Set(data.phrases.flatMap((p, i) => (p.length ? [Math.min(i * 2, bars - length)] : []))),
    ];
    for (let i = 0; i < Math.min(14, starts.length); i++) {
      const offset =
        starts[Math.round((i * (starts.length - 1)) / Math.max(1, Math.min(14, starts.length) - 1))];
      const slice = lanes.flatMap((l) => {
        const notes = l.notes
          .filter((n) => n.beat + n.beats > offset * 4 && n.beat < (offset + length) * 4)
          .map((n) => ({
            ...n,
            beat: Math.max(0, n.beat - offset * 4),
            beats: Math.min(n.beat + n.beats, (offset + length) * 4) - Math.max(n.beat, offset * 4),
          }));
        return notes.length ? [{ ...l, notes, ...classify(notes, l.track.name, length) }] : [];
      });
      if (!slice.length) continue;
      const hist = data.hist.slice(offset, offset + length);
      const w = describe(
        slice,
        hist,
        offset + 1,
        musicalProfile.extract(slice, hist, data.progression.slice(offset, offset + length)),
      );
      if (tempos.length && first.fourFour)
        w.bpm = (60 * length * 4) / (first.beatTime((offset + length) * 4) - first.beatTime(offset * 4));
      windows.push(w);
    }
    return {
      source: 'midi',
      tracks,
      seconds,
      tempos,
      meters,
      bars,
      full,
      windows,
      bpm: tempos.length ? (60 * first.timeBeat(seconds)) / seconds : null,
      meter: meters.map((m) => m.numerator + '/' + m.denominator).join(' → ') || null,
    };
  }
  function fit(notes, chords, shift) {
    return avg(
      notes.map((n) => {
        const c = chords[Math.floor(n.beat / 4)];
        if (!c) return null;
        const k = pc(n.key + shift);
        if (c.includes(k)) return 1;
        const close = c.some((x) => [1, 11].includes(pc(k - x)));
        return strong(n) || n.beats >= 1 ? (close ? 0 : 0.4) : 0.75;
      }),
    );
  }
  function compare(a, b, A, B, purpose) {
    const scale = common(a.key?.scale, b.key?.scale);
    const shift = scale === 1 || scale == null ? 0 : pc(a.key.root - b.key.root + 6) - 6;
    const moved = b.chords.map((c) => c?.map((k) => pc(k + shift)));
    const harmony = avg([
      avg(a.chords.map((c, i) => common(c, moved[i]))),
      fit(a.line, moved, 0),
      fit(b.line, a.chords, shift),
      fit(a.bass, moved, 0),
      fit(b.bass, a.chords, shift),
      avg(a.changes.map((x, i) => (x == null || b.changes[i] == null ? null : Number(x === b.changes[i])))),
    ]);
    const retention = avg(
      b.parts
        .filter((t) => t.kind !== 'drums')
        .map((t) => {
          const [lo, hi] = t.kind === 'bass' ? [28, 48] : t.kind === 'lead' ? [48, 88] : [40, 84];
          const loss = (delta) => Math.max(0, lo - t.range[0] - delta) + Math.max(0, t.range[1] + delta - hi);
          return 1 - clamp((loss(shift) - loss(0)) / 12, 0, 1);
        }),
    );
    const key =
      scale == null
        ? null
        : avg([
            scale,
            retention,
            common(
              a.key.scale,
              b.key.scale.map((k) => pc(k + shift)),
            ),
            1 - Math.abs(shift) / 12,
            avg(
              b.parts
                .filter((t) => t.kind !== 'drums')
                .map((t) => Number(t.range[0] + shift >= 0 && t.range[1] + shift <= 127)),
            ),
          ]);
    const space = (x, y) => {
      const c = common(x, y);
      return c == null ? null : 1 - c * 0.6;
    };
    const meter = A.meter && B.meter ? Number(A.meter === B.meter) : null;
    const rhythm = avg([
      meter,
      meter,
      common(a.pattern, b.pattern),
      1 - Math.abs(a.accent - b.accent),
      1 - Math.abs(a.repeat - b.repeat),
      space(a.lead, b.back),
      space(b.lead, a.back),
      common(a.bassPattern, b.drums),
      common(b.bassPattern, a.drums),
    ]);
    const tempoA = a.bpm ?? A.bpm,
      tempoB = b.bpm ?? B.bpm;
    const adjusted =
      tempoA && tempoB
        ? [tempoB, tempoB / 2, tempoB * 2].sort((x, y) => ratio(tempoA, y) - ratio(tempoA, x))[0]
        : tempoB;
    const tempo = adjusted && tempoA ? ratio(tempoA, adjusted) ** 3 * (adjusted === tempoB ? 1 : 0.92) : null;
    const kinds = (x) => new Set(x.parts.map((t) => t.kind));
    const left = kinds(a),
      right = kinds(b),
      union = new Set([...left, ...right]);
    const distinct = [...union].filter((k) => left.has(k) !== right.has(k)).length / union.size;
    const overlap = avg(
      a.parts.flatMap((x) =>
        b.parts
          .filter((y) => y.kind === x.kind && x.kind !== 'drums')
          .map((y) => Number(x.range[1] < y.range[0] + shift || x.range[0] > y.range[1] + shift)),
      ),
    );
    const focus = ['', 'lead', 'back', 'bass', 'drums'][purpose];
    const roles = avg([
      distinct,
      union.size / 4,
      overlap,
      focus ? Number(union.has(focus)) : null,
      focus ? Number(union.has(focus)) : null,
    ]);
    const register = (x) => avg(x.parts.filter((t) => t.kind !== 'drums').map((t) => t.mean));
    const mood = avg([
      tempo,
      ratio(register(a), register(b)),
      ratio(a.density, b.density),
      scale == null ? null : Number(a.key.name.slice(-2) === b.key.name.slice(-2)),
      1 - Math.abs(a.sync - b.sync),
      scale == null ? null : 1 - Math.abs(a.complexity - b.complexity),
    ]);
    const metrics = [harmony, key, rhythm, tempo, roles, purpose === 5 ? 1 - mood : mood];
    const result = aggregate(metrics, purpose);
    return {
      ...result,
      confidence:
        result.coverage *
        Math.min(1, a.count / 32, b.count / 32) *
        (0.65 + 0.35 * Math.min(a.key?.confidence || 0, b.key?.confidence || 0)) *
        (meter == null ? 0.9 : 1),
      shift,
      bpm: Math.round(clamp(avg([tempoA, adjusted]) || 120, 40, 220)),
      half: adjusted !== tempoB,
    };
  }
  // External profiles can supply sparse observations without inventing notes or instrumental roles.
  function aggregate(metrics, purpose) {
    const w = weights[purpose],
      available = w.reduce((s, v, i) => s + (valid(metrics[i]) ? v : 0), 0);
    const score = available && metrics.reduce((s, v, i) => s + (valid(v) ? v * w[i] : 0), 0) / available;
    return { metrics, score: available ? score : null, coverage: available / 100 };
  }
  function estimateExternal(a, b, purpose = 0) {
    const tempo =
      a.bpm > 0 && b.bpm > 0 ? Math.max(...[0.5, 1, 2].map((f) => ratio(a.bpm, b.bpm * f) ** 3)) : null;
    return {
      source: 'external',
      ...aggregate([null, common(a.scale, b.scale), null, tempo, null, null], purpose),
    };
  }
  return { profileMidi, estimateExternal, compare, weights, fit };
})();
