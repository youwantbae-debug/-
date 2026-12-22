'use strict';
importScripts(
  './external-profile.js',
  './midi-reader.js',
  './meter-grid.js',
  './musical-profile.js',
  './ensemble.js',
  './arrange.js',
  './compatibility-core.js',
);
const sectionPolicies = new Map(),
  trackPolicies = new WeakMap();
const { compare, profileMidi } = compatibility;
const { analyzeTracks, compose, chordName } = arrangementEngine;
const percent = (x) => (Number.isFinite(x) ? Math.round(100 * x) : null);
function brief(f) {
  const { full, tempos, meters, seconds, bars, bpm } = f;
  return {
    seconds,
    bars,
    bpm,
    tempos,
    meters,
    key: full.key,
    parts: full.parts,
    complexity: full.complexity,
    sync: full.sync,
    fit: full.chordFit,
    nonChord: full.nonChord,
    melodyDensity: full.line.length / bars,
    phraseLength: full.phrases.length ? full.line.length / full.phrases.length : null,
    changes: full.changes.filter(Boolean).length,
    motifs: full.motifs.filter((m) => m.count > 1).length,
    keys: f.windows.map((w) => [w.start, w.key?.name]),
  };
}
function match(A, B, purpose) {
  if (!A.windows.length || !B.windows.length) throw Error('연주 가능한 구간이 없습니다.');
  const whole = compare(A.full, B.full, A, B, purpose);
  const pairs = [];
  for (const a of A.windows)
    for (const b of B.windows) {
      const pair = compare(a, b, A, B, purpose);
      pairs.push({ a, b, pair, rank: pair.score * (0.65 + 0.35 * pair.confidence) });
    }
  const { a, b, pair } = pairs.sort((x, y) => y.rank - x.rank)[0];
  const length = Math.min(a.length, b.length);
  const kinds = ['lead', 'back', 'bass', 'drums'];
  const choices = [a, b].flatMap((x, file) => x.parts.map((p) => ({ ...p, file })));
  const roles = kinds.map(
    (k) =>
      choices
        .filter((p) => p.kind === k)
        .sort((x, y) => y.confidence - x.confidence || y.density - x.density)[0],
  );
  const priority = [0, 0, 1, 2, 3, 0][purpose];
  const selected = [a, b].map((x, i) => {
    const usable = (p) => Math.ceil([A, B][i].tracks[p.id].endBeat / 4) >= x.start + length - 1;
    return [roles[priority], ...roles].find((p) => p?.file === i && usable(p)) || x.parts.find(usable);
  });
  const key = a.key || b.key;
  const clip = A.tracks[0].fourFour && B.tracks[0].fourFour && selected.every(Boolean);
  const weighted = (x, y) => (x == null ? y : y == null ? x : 0.4 * x + 0.6 * y);
  const metrics = whole.metrics.map((v, i) => weighted(v, pair.metrics[i]));
  const weight = roles[priority] ? (roles[priority].file === 0 ? 0.6 : 0.4) : 0.5;
  return {
    a: brief(A),
    b: brief(B),
    score: weighted(whole.score, pair.score),
    confidence: weighted(whole.confidence, pair.confidence),
    metrics,
    roles,
    selected,
    clip,
    weight,
    key,
    length,
    purpose,
    bpm: pair.bpm,
    half: pair.half,
    shift: a.key && b.key ? pair.shift : null,
    segments: pairs.slice(0, 3).map(({ a, b, pair }) => ({
      starts: [a.start, b.start],
      metrics: pair.metrics,
      score: pair.score,
      progressions: [a, b].map((w) => w.chords.slice(0, length).map(chordName)),
    })),
  };
}
function audition(A, B, r, variant) {
  const files = [A, B].map((f, i) => {
    const start = r.segments[0].starts[i];
    const track = r.selected[i]?.id;
    const id = [i, start, r.length, track].join('/');
    let profile = variant?.cache?.get(id);
    if (!profile) {
      profile = analyzeTracks(f.tracks, i, r.length, start, f.tracks[track]);
      variant?.cache?.set(id, profile);
    }
    return { ...profile, weight: i ? 1 - r.weight : r.weight };
  });
  let chords;
  const opt = {
    length: r.length,
    bpm: r.bpm,
    key: r.key || undefined,
    style: '자동',
    bass: r.purpose === 3 ? 'strong' : 'auto',
    change: r.purpose === 5 ? 0.75 : 0.5,
    rich: 1,
    keys: true,
    song: [],
    finish: (_, c) => (chords = c),
  };
  if (variant) Object.assign(opt, variant.options);
  const result = compose(files, opt, variant?.seed ?? 0);
  if (!result.notes.length) throw Error('시험 연주에 사용할 음이 없습니다.');
  const pitched = result.notes.filter((n) => n.channel !== 9);
  const melody = pitched.filter((n) => n.role === 'melody');
  const bass = pitched.filter((n) => n.role === 'bass');
  const originals = melody.filter((n) => Number.isFinite(n.original));
  const share = (xs, test) => (xs.length ? xs.filter(test).length / xs.length : null);
  let active = [],
    clashes = 0,
    unisons = 0,
    stacked = 0;
  for (const n of pitched) {
    active = active.filter((m) => m.beat + m.beats > n.beat + 0.12);
    const other = active.filter((m) => m.role !== n.role);
    clashes += Number(other.some((m) => [1, 11].includes(Math.abs(m.key - n.key) % 12)));
    unisons += Number(other.some((m) => m.key === n.key));
    stacked += Number(
      other.some((m) => Math.abs(m.beat - n.beat) < 0.05 && (m.role === 'melody' || n.role === 'melody')),
    );
    active.push(n);
  }
  const n = pitched.length;
  const contour = share(
    originals.slice(1),
    (x, i) => Math.sign(x.key - originals[i].key) === Math.sign(x.original - originals[i].original),
  );
  const changed = share(originals, (x) => x.key !== x.original);
  const counts = new Map();
  for (const note of result.notes) counts.set(note.role, (counts.get(note.role) || 0) + 1);
  const balance = 1 - Math.max(...counts.values()) / result.notes.length;
  const tests = [
    n ? 1 - clashes / n : null,
    n ? 1 - unisons / n : null,
    compatibility.fit(melody, chords, 0),
    compatibility.fit(bass, chords, 0),
    n ? 1 - stacked / n : null,
    balance,
    contour,
  ];
  const values = tests.filter(Number.isFinite);
  return {
    ...(variant ? { result, chords } : {}),
    symbols: result.symbols,
    notes: result.notes,
    metrics: [...tests, changed].map(percent),
    score: values.reduce((x, y) => x + y, 0) / values.length,
  };
}
async function read(file, i, size) {
  if (file.size > 20 * 1024 * 1024) throw Error('20MB 초과');
  return profileMidi(parseMidi(await file.arrayBuffer()), i, size);
}
self.onmessage = async ({ data: { base, candidates, size, purpose } }) => {
  try {
    if (!candidates)
      return postMessage({ profile: externalProfiles.midi(await read(base, 0, size), base.name) });
    const A = await read(base, 0, size),
      results = [],
      errors = [];
    for (const [index, file] of candidates.entries()) {
      postMessage({ message: '후보 ' + (index + 1) + ' / ' + candidates.length + ' 분석 중' });
      try {
        const B = await read(file, 1, Math.min(size, A.bars));
        results.push({
          ...match(B.bars < Math.min(A.bars, size) ? await read(base, 0, B.bars) : A, B, purpose),
          index,
        });
      } catch (e) {
        errors.push(file.name + ' · ' + e.message);
      }
    }
    results.sort((a, b) => b.score - a.score);
    for (const r of results.slice(0, 3)) {
      postMessage({ message: candidates[r.index].name + ' · 시험 재작곡 중' });
      try {
        r.trial = audition(A, await read(candidates[r.index], 1, size), r);
        r.initial = r.score;
        r.score = 0.9 * r.score + 0.1 * r.trial.score;
      } catch (e) {
        r.issue = e.message;
      }
    }
    postMessage({ results: results.sort((a, b) => b.score - a.score), errors });
  } catch (e) {
    postMessage({ error: e.message });
  }
};
