'use strict';
// Same profile, match and composer as the existing audition worker, isolated from live settings.
importScripts('./compatibility-worker.js');
// Purpose presets are fixed. Local choices never feed back into scoring.
const purposeWeights = [
  [30, 20, 15, 20, 10, 5],
  [30, 15, 10, 30, 10, 5],
  [32, 18, 20, 15, 10, 5],
  [25, 27, 20, 18, 5, 5],
  [20, 35, 15, 15, 10, 5],
  [25, 20, 15, 15, 20, 5],
];
const avg = (xs) => {
  const data = xs.filter(Number.isFinite);
  return data.length ? data.reduce((a, b) => a + b) / data.length : null;
};
const ratio = (a, b) => Math.min(a, b) / Math.max(1, a, b);
const phase = (n) => Math.round(n.beat * 4) % 16;
const strong = (n) => phase(n) % 8 === 0;
function assess(t, r) {
  const { notes, chords, metrics } = t;
  const m = metrics.map((x) => (x == null ? null : x / 100));
  const lead = notes.filter((n) => n.role === 'melody');
  const chord = (n) => chords[Math.floor(n.beat / 4)] || [];
  const fits = (n) => chord(n).includes(n.key % 12);
  const voice = [],
    resolution = [];
  for (const [i, n] of lead.entries()) {
    const next = lead[i + 1];
    if (next) voice.push(1 - Math.min(1, Math.abs(n.key - next.key) / 12));
    if (!fits(n)) {
      const resolves =
        next && next.beat - n.beat - n.beats < 0.6 && Math.abs(next.key - n.key) <= 2 && fits(next);
      resolution.push(resolves ? 1 : strong(n) || n.beats > 1 ? 0 : 0.75);
    }
  }
  const accented = avg(
    lead.map((n, i) =>
      !strong(n)
        ? null
        : Number(
            fits(n) || (lead[i + 1] && Math.abs(lead[i + 1].key - n.key) <= 2 && fits(lead[i + 1])) || false,
          ),
    ),
  );
  const harmony = avg([
    accented,
    m[0],
    m[2],
    m[3],
    avg(resolution),
    avg(voice),
    avg(chords.slice(1).map((c, i) => Number(c.some((k) => chords[i].includes(k))))),
  ]);
  const bars = chords.map(() => []),
    levels = new Map(),
    files = [0, 0],
    patterns = new Set();
  const ranges = {
    melody: [48, 91],
    bass: [28, 48],
    guitar: [40, 84],
    keys: [45, 84],
    counter: [48, 84],
    pad: [48, 84],
  };
  const bass = [],
    kicks = new Set(),
    sourceBass = new Set();
  for (const p of r.sources) for (const n of p) if (n.bass) sourceBass.add(phase(n));
  for (const n of notes) {
    bars[Math.floor(n.beat / 4)].push(n);
    levels.set(n.role, (levels.get(n.role) || 0) + n.velocity ** 2 * n.beats);
    if (n.file === 0 || n.file === 1) files[n.file]++;
    if (n.role === 'bass') bass.push(n);
    if (n.channel === 9 && [35, 36].includes(n.key)) kicks.add(Math.round(n.beat * 8));
  }
  for (const bar of bars) patterns.add(bar.map((n) => n.role + phase(n)).join(','));
  const flow = avg(bars.slice(1).map((b, i) => ratio(b.length, bars[i].length)));
  const rhythm = avg([
    m[4],
    flow,
    kicks.size ? avg(bass.map((n) => Number(kicks.has(Math.round(n.beat * 8))))) : null,
    Number(notes.some(strong) && notes.some((n) => !strong(n))),
  ]);
  const range = avg(
    notes.map((n) => {
      const limits = ranges[n.role];
      return limits ? Number(n.key >= limits[0] && n.key <= limits[1]) : null;
    }),
  );
  const low = avg(
    bass.map((b) =>
      Number(
        !bars[Math.floor(b.beat / 4)].some(
          (n) =>
            n.channel !== 9 &&
            n.role !== 'bass' &&
            n.key - b.key < 5 &&
            n.beat < b.beat + b.beats &&
            b.beat < n.beat + n.beats,
        ),
      ),
    ),
  );
  const instruments = avg([range, m[1], low, Math.min(1, levels.size / 4)]);
  const representation = (2 * Math.min(...files)) / Math.max(1, files[0] + files[1]);
  const shape = avg(
    lead.filter((n) => Number.isFinite(n.original)).map((n) => Number(Math.abs(n.original - n.key) <= 12)),
  );
  // Compare phrase boundaries against source onsets, separately from pitch contour.
  const boundaries = (xs) =>
    new Set(
      xs
        .filter((n, i) => !i || n.beat - xs[i - 1].beat - xs[i - 1].beats > 0.75)
        .map((n) => Math.round(n.beat * 2)),
    );
  const produced = boundaries(lead);
  const phrases = avg(
    r.sources.map((src, i) => {
      const source = src
        .filter((n) => n.index === r.selected[i]?.id && n.channel !== 9)
        .sort((a, b) => a.beat - b.beat);
      return avg([...boundaries(source)].map((t) => Number(produced.has(t))));
    }),
  );
  const preservation = avg([
    representation,
    representation,
    m[6],
    shape,
    phrases,
    sourceBass.size ? avg(bass.map((n) => Number(sourceBass.has(phase(n))))) : null,
  ]);
  const structure = avg([
    flow,
    1 - Math.abs(patterns.size / bars.length - 0.65),
    Number(bars[0].length > 0 && bars.at(-1).length > 0),
    lead.length ? Number(fits(lead.at(-1))) : null,
    avg(resolution),
  ]);
  const power = [...levels.values()];
  const leadShare = levels.has('melody') ? Math.min(1, levels.get('melody') / Math.max(...power)) : null;
  const balance = avg([leadShare, m[5], 1 - Math.max(...power) / power.reduce((a, b) => a + b)]);
  const values = [harmony, rhythm, instruments, preservation, structure, balance];
  const weights = purposeWeights[r.purpose];
  return { values, score: values.reduce((sum, x, i) => sum + x * weights[i], 0), representation };
}
function optimize(A, B, { size, purpose, deep, fixed }) {
  const matchData = match(A, B, purpose);
  const { segments, length, roles } = matchData;
  const plans = [
    ['균형', 0, '자동', 1, 0.5],
    ['멜로디', 0, '팝', 0, 0.35],
    ['리듬·베이스', 2, '자동', 2, 0.55],
    ['서정', 1, '발라드', 1, 0.32],
    ['창의적 결합', 1, '자동', 2, 0.8],
  ];
  const focus = [0, 1, 3, 2, 2, 4][purpose];
  const enabled = plans.filter(
    ([, k], i) => i === 0 || i === 4 || (k === 2 ? roles[2] || roles[3] : roles[k] || (i === 3 && roles[0])),
  );
  enabled.sort(
    (x, y) =>
      Number(y === plans[0]) * 2 -
      Number(x === plans[0]) * 2 +
      Number(y === plans[focus]) -
      Number(x === plans[focus]),
  );
  const pool = [],
    cache = new Map(),
    profileCache = new Map();
  const limit = deep ? enabled.length * 2 : Math.min(3, enabled.length);
  let baseline,
    attempts = 0;
  const start = Date.now();
  for (let i = 0; i < limit; i++) {
    if (i && Date.now() - start > (deep ? 9000 : 3500)) break;
    postMessage({ message: '편곡 후보 평가 ' + (i + 1) + ' / ' + limit });
    const [title, k, style, rich, change] = enabled[i % enabled.length];
    const segment = segments[fixed || i === 0 ? 0 : i % segments.length];
    const len = !fixed && i >= enabled.length && length >= 8 ? length / 2 : length;
    const starts = segment.starts;
    const data = [A, B].map((f, j) => {
      const id = j + '/' + starts[j] + '/' + len;
      if (!cache.has(id)) {
        const offset = 4 * (starts[j] - 1);
        const notes = f.tracks.flatMap((track, index) =>
          track.notes
            .filter((n) => n.beat >= offset && n.beat < offset + len * 4)
            .map((n) => ({
              beat: n.beat - offset,
              beats: Math.min(n.beats, offset + len * 4 - n.beat),
              key: n.key,
              velocity: n.velocity,
              program: n.program,
              channel: n.channel,
              bass: n.program >= 32 && n.program <= 39,
              index,
            })),
        );
        const w = f.windows.find((x) => x.start === starts[j]);
        cache.set(id, { notes, w });
      }
      return cache.get(id);
    });
    const selected =
      i === 0
        ? matchData.selected
        : data.map(
            ({ w }, j) =>
              w.parts
                .filter((p) => Math.ceil([A, B][j].tracks[p.id].endBeat / 4) >= starts[j] + len - 1)
                .sort(
                  (a, b) =>
                    Number(b.kind === ['lead', 'back', 'bass'][k]) -
                    Number(a.kind === ['lead', 'back', 'bass'][k]),
                )[0],
          );
    const key = data[i % 2].w.key || matchData.key;
    const bpm = Math.min(
      220,
      Math.max(40, Math.round(matchData.bpm * (style === '발라드' ? 0.92 : k === 2 ? 1.04 : 1))),
    );
    const weight =
      i === 0 ? matchData.weight : roles[k] ? (roles[k].file === 0 ? 0.62 : 0.38) : matchData.weight;
    const r = {
      length: len,
      bpm,
      key,
      weight,
      purpose,
      segments: [segment],
      selected,
      clip: !!(A.tracks[0].fourFour && B.tracks[0].fourFour && selected.every(Boolean)),
      sources: data.map((x) => x.notes),
    };
    const make = (options, seed) => {
      attempts++;
      const trial = audition(A, B, r, { options, seed, cache: profileCache });
      return { trial, options, ...assess(trial, r) };
    };
    const options =
      i === 0
        ? {
            style: '자동',
            rich: 1,
            change: purpose === 5 ? 0.75 : 0.5,
            bass: purpose === 3 ? 'strong' : 'auto',
          }
        : { style, rich, change, bass: k === 2 ? 'strong' : 'auto' };
    let best;
    try {
      best = make(options, i);
    } catch (error) {
      if (!i) throw error;
      console.warn('편곡 후보 제외', title, error.message);
      continue;
    }
    if (!i) baseline = best.score;
    const before = best.score;
    for (let round = 0; round < (deep ? 2 : 1); round++) {
      if (Date.now() - start > (deep ? 9000 : 3500)) break;
      const v = best.values;
      const weak = v.indexOf(Math.min(...v));
      const patch = [
        { change: 0.25, rich: 0 },
        { style: '팝', rich: 1 },
        { rich: 0, bass: 'soft' },
        { change: 0.18 },
        { change: 0.45, rich: 1 },
        { rich: 0, keys: false },
      ][weak];
      let next;
      try {
        next = make({ ...best.options, ...patch }, i + round + 11);
      } catch (error) {
        console.warn('기존 후보 유지', error.message);
        break;
      }
      if (
        next.score > best.score &&
        next.representation >= best.representation - 0.08 &&
        next.trial.notes.length >= best.trial.notes.length * 0.65 &&
        new Set(next.trial.notes.map((n) => n.role)).size >=
          Math.min(3, new Set(best.trial.notes.map((n) => n.role)).size)
      )
        best = next;
      else break;
    }
    const fingerprint = musicalProfile.fingerprint(best.trial.result);
    fingerprint[3] = [...new Set(best.trial.notes.map((n) => n.role))].sort();
    pool.push({ ...r, ...best, title, before, fingerprint });
  }
  const winners = [];
  for (const x of pool.sort((a, b) => b.score - a.score)) {
    if (
      winners.some(
        (y) => y.title === x.title || musicalProfile.similarity(x.fingerprint, y.fingerprint) > 0.84,
      )
    )
      continue;
    // Keep source notes for A/B playback; discard internal ranking arrays.
    winners.push(x);
    if (winners.length === 5) break;
  }
  return {
    winners: winners.map(({ fingerprint, ...entry }) => entry),
    baseline,
    attempts,
    precision: matchData.score,
  };
}
self.onmessage = async ({ data }) => {
  try {
    const [A, B] = await Promise.all(data.files.map((f, i) => read(f, i, data.size)));
    postMessage(optimize(A, B, data));
  } catch (e) {
    postMessage({ error: e.message });
  }
};
