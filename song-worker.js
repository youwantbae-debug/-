'use strict';
importScripts('./musical-profile.js', './ensemble.js', './arrange.js');
const { channels, analyzeTracks, compose, harmony, scales, triadsFor, chordName, nearest, clamp, mean } =
  arrangementEngine;
const progress = (message) => postMessage({ message });
const unique = (items) => [...new Set(items)];
const inSection = (n, s) => n.beat >= s.start * 4 && n.beat < s.end * 4;
const isHook = (s) => s.title.includes('Chorus') && s.title !== 'Pre-Chorus';
const pitched = (l) => !l.drum && !['Bass', 'Percussion'].includes(l.role) && l.program < 120;

// Convert source measures to a common four-beat grid, preserving within-bar positions.
function normalizeMeters({ tracks, changes }) {
  if (!changes.some((m) => m.numerator !== 4 || m.denominator !== 4)) return;
  const grid = [{ beat: 0, mapped: 0, factor: 1 }];
  for (const m of changes.sort((a, b) => a.beat - b.beat)) {
    if (!m.numerator || m.denominator > 128) throw Error('지원하지 않는 박자 정보입니다.');
    const last = grid.at(-1);
    grid.push({
      beat: m.beat,
      mapped: last.mapped + (m.beat - last.beat) * last.factor,
      factor: m.denominator / m.numerator,
    });
  }
  function map(beat) {
    let lo = 0,
      hi = grid.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (grid[mid].beat <= beat) lo = mid;
      else hi = mid;
    }
    return grid[lo].mapped + (beat - grid[lo].beat) * grid[lo].factor;
  }
  for (const t of tracks) {
    t.endBeat = map(t.endBeat);
    for (const n of t.notes) {
      const end = map(n.beat + n.beats);
      n.beat = map(n.beat);
      n.beats = end - n.beat;
    }
  }
}

function inspect(input, file) {
  normalizeMeters(input);
  const { tracks, seconds, tempos, meters } = input;
  const end = Math.max(...tracks.map((t) => t.endBeat));
  const bars = Math.ceil(end / 4);
  if (!bars || bars > 10000) throw Error('파일 길이는 1~10,000마디까지 분석할 수 있어요.');
  const data = analyzeTracks(tracks, file, bars);
  const blocks = [],
    counts = new Map(),
    drumCounts = new Map();
  for (const lanes of data.phrases)
    for (const lane of lanes.filter((l) => l.drum)) {
      for (const n of lane.notes) {
        if (![35, 36, 38, 40].includes(n.key)) continue;
        const time = Math.round((n.beat % 4) * 2) / 2;
        if (time === 4) continue;
        const id = n.key + '-' + time;
        const hit = drumCounts.get(id) || {
          time,
          key: n.key,
          velocity: 0,
          count: 0,
          origin: { file, label: lane.label },
        };
        hit.count++;
        hit.velocity += n.velocity;
        drumCounts.set(id, hit);
      }
    }
  const pulse = [...drumCounts.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 3)
    .map((hit) => ({ ...hit, velocity: Math.round((0.76 * hit.velocity) / hit.count) }));
  for (let start = 0; start < bars; start += 4) {
    const lanes = data.phrases.slice(start / 2, start / 2 + 2).flat();
    const notes = lanes.flatMap((l) => l.notes);
    if (!notes.length) continue;
    const lead = lanes.filter(pitched).sort((a, b) => b.scores['Main Melody'] - a.scores['Main Melody'])[0];
    const line = pitchedOnsets(lead?.notes || [], -1).slice(0, 12);
    const shape = line.map((n, i) => [
      Math.round((n.beat % 8) * 2),
      i ? Math.sign(n.key - line[i - 1].key) : 0,
    ]);
    const signature = JSON.stringify(
      shape.length ? shape : notes.slice(0, 12).map((n) => Math.round((n.beat % 8) * 2)),
    );
    counts.set(signature, (counts.get(signature) || 0) + 1);
    const density = notes.length / 4;
    const groove = mean(
      lanes.filter((l) => l.drum || l.role === 'Bass'),
      (l) => Math.min(1, l.density / 6),
    );
    const strength = mean(notes, (n) => n.velocity / 127);
    blocks.push({
      start,
      signature,
      density,
      strength,
      groove,
      melody: Math.min(1, line.length / 8),
      lead: lead?.label,
    });
  }
  if (!blocks.length) throw Error('분석할 음표가 없습니다.');
  const max = Math.max(...blocks.map((b) => b.density));
  for (const b of blocks) {
    b.energy = 0.5 * Math.sqrt(b.density / max) + 0.35 * b.strength + 0.15 * b.groove;
    b.repeat = Math.min(1, (counts.get(b.signature) - 1) / 2);
  }
  const bpm = Math.round((end * 60) / seconds);
  const summary = {
    bars,
    bpm,
    seconds,
    meters,
    tempos,
    key: data.key.name,
    blocks: blocks.length,
    repeats: blocks.filter((b) => b.repeat).length,
    analysis: data.report.filter((r) => r.includes('Ch ')),
    chords: data.progression.map(chordName),
  };
  return { ...data, pulse, blocks, summary };
}

function settings(files, options) {
  const w = options.weight;
  files[0].weight = w;
  files[1].weight = 1 - w;
  const average = (field) => files.reduce((total, f) => total + f.summary[field] * f.weight, 0);
  const meters = unique(files[w >= 0.5 ? 0 : 1].summary.meters);
  const meter = meters.length === 1 && ['3/4', '6/8'].includes(meters[0]) ? meters[0] : '4/4';
  const factor = meter === '4/4' ? 1 : 0.75;
  const rates = files.map((f) => f.summary.bpm * factor);
  const slow = rates[0] < rates[1] ? 0 : 1;
  if (rates[1 - slow] > 1.75 * rates[slow] && rates[slow] < 92 && w > 0 && w < 1) rates[slow] *= 2;
  const bpm = options.bpm || clamp(Math.round(w * rates[0] + (1 - w) * rates[1]), 55, 185);
  const seconds = options.seconds || clamp(average('seconds'), 60, 240);
  const length = Math.max(6, Math.round((seconds * bpm) / (480 * factor)) * 2);
  const style = options.style;
  const key = options.keyIndex < 0 ? files[w >= 0.5 ? 0 : 1].key : scales[options.keyIndex];
  return { ...options, bpm, length, style, key, keys: true, meter, factor };
}

// Allocate whole two-bar phrases. Longer choruses get the spare phrases.
function form(files, opt) {
  const { length, style, direction: d } = opt;
  const hook = files.some((f) => f.weight > 0 && f.summary.repeats > 1);
  const titles = length === 6 ? ['Intro'] : ['Intro', 'Verse 1'];
  if (length >= 32 && ((hook && d.phase * d.change < 0.58) || d.drive > 0.65 || style === '록'))
    titles.push('Pre-Chorus');
  titles.push('Chorus');
  if (length >= 40) titles.push('Verse 2');
  if (length >= 56 || (length >= 36 && (style === '재즈' || d.complexity + d.change * d.phase > 0.55)))
    titles.push('Bridge');
  if (length >= 32) titles.push('Final Chorus');
  titles.push('Outro');
  const energy = {
    Intro: 0.58,
    'Verse 1': 0.78,
    'Verse 2': 0.83,
    'Pre-Chorus': 0.91,
    Chorus: 0.97,
    Bridge: 0.74,
    'Final Chorus': 1,
    Outro: 0.62,
  };
  const list = titles.map((title) => ({
    title,
    energy: clamp(energy[title] + (d.drive - 0.5) * 0.09 + (d.phase - 0.5) * d.change * 0.12, 0.48, 1),
    size: 2,
    weight: ['Intro', 'Outro'].includes(title)
      ? 1
      : title.startsWith('Verse') || title.endsWith(' Chorus') || title === 'Chorus'
        ? 3
        : 1.6,
  }));
  for (let used = list.length * 2; used < length; used += 2) {
    const part = list.reduce((a, b) => (a.size / a.weight <= b.size / b.weight ? a : b));
    part.size += 2;
  }
  let start = 0;
  return list.map((s) => {
    const section = { ...s, start, end: start + s.size };
    start += s.size;
    return section;
  });
}

function chooseBlock(f, s, used, variant, offset) {
  const score = (b) => {
    const fit = 1 - Math.abs(s.energy - b.energy);
    const theme = isHook(s)
      ? 0.7 * b.repeat + 0.65 * b.melody
      : s.title === 'Bridge'
        ? 0.4 * (1 - b.repeat)
        : s.title.startsWith('Verse')
          ? 0.5 * b.melody
          : 0.25 * (1 - b.groove);
    return 2 * fit + theme - (used.get(b.start) || 0) * 0.48;
  };
  const ranked = [...f.blocks].sort((a, b) => score(b) - score(a));
  const block = ranked[(variant + offset) % Math.min(4, ranked.length)];
  used.set(block.start, (used.get(block.start) || 0) + 1);
  return block;
}

function blueprint(files, opt, v, previous, target) {
  const sections = previous ? previous.sections.map((s) => ({ ...s })) : form(files, opt);
  const used = files.map(() => new Map());
  const mapped = files.map((f) => ({ ...f, phrases: [], hist: [], progression: [] }));
  const song = [];
  const pulse = files
    .filter((f) => f.weight > 0)
    .flatMap((f) => f.pulse.map((h) => ({ ...h, score: (h.count * f.weight) / f.summary.bars })))
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
  let hook;
  for (const [index, s] of sections.entries()) {
    const old = previous?.sections[index];
    const fixed = old && index !== target;
    const version = fixed ? old.version : v;
    s.version = version;
    s.blocks = [];
    const next = sections[index + 1] || s;
    for (let bar = s.start; bar < s.end; bar += 4) {
      const offset = (bar - s.start) / 4;
      const reprise = isHook(s) && offset === 0 && hook;
      const blocks = files.map((f, i) => {
        const saved = fixed ? old.blocks[offset].starts[i] : reprise ? hook.starts[i] : undefined;
        return saved !== undefined
          ? f.blocks.find((b) => b.start === saved)
          : chooseBlock(f, s, used[i], version + i, offset);
      });
      const affinity = blocks.map((b, i) => b.melody + 0.55 * b.repeat + 1.4 * files[i].weight);
      const lead = fixed
        ? old.blocks[offset].lead
        : reprise
          ? hook.lead
          : affinity[0] - affinity[1] + 0.8 * Math.cos((index + offset + version) * 2) > 0
            ? 0
            : 1;
      const block = { starts: blocks.map((b) => b.start), lead };
      s.blocks.push(block);
      if (isHook(s) && !hook) hook = block;
      for (let p = bar; p < Math.min(s.end, bar + 4); p += 2) {
        const energy = s.energy + (next.energy - s.energy) * 0.4 * ((p - s.start) / s.size);
        const endEnergy = p + 2 === s.end ? (s.energy + next.energy) / 2 : energy;
        const roles = opt.roles.filter((r) => {
          if (s.title === 'Intro') return !['counter', 'drums', 'bass'].includes(r);
          if (s.title === 'Outro') return !['counter', 'drums'].includes(r);
          if (s.title === 'Bridge') return r !== 'pad' && (r !== 'drums' || p > s.start);
          return true;
        });
        song.push({
          title: s.title,
          energy,
          endEnergy,
          roles: roles.length ? roles : opt.roles,
          lead,
          variation: version + offset,
          pulse: s.title === 'Bridge' ? [] : pulse,
        });
        for (const [i, f] of files.entries()) {
          let src = blocks[i].start + p - bar;
          if (!f.phrases[src / 2]?.length) src = blocks[i].start;
          if (!f.phrases[src / 2]?.length) src += 2;
          const dest = mapped[i];
          dest.phrases.push(
            f.phrases[src / 2].map((l) => ({
              ...l,
              notes: l.notes.map((n) => ({ ...n, beat: n.beat + 4 * (p - src) })),
            })),
          );
          for (let j = 0; j < 2; j++) {
            dest.hist.push(f.hist[src + j] || Array(12).fill(0));
            dest.progression.push(f.progression[src + j] || null);
          }
        }
      }
    }
  }
  const chords = harmony(mapped, opt.key, { ...opt, song }, v);
  const triads = triadsFor(opt.key);
  const tonic = triads[0],
    dominant = triads.find((t) => t[0] === opt.key.scale[4]);
  const chorus = sections.find(isHook);
  for (const [i, s] of sections.entries()) {
    if (previous && i !== target) {
      for (let b = s.start; b < s.end; b++) chords[b] = previous.chords[b];
      continue;
    }
    if (isHook(s) && s !== chorus) {
      for (let b = 0; b < Math.min(4, s.size, chorus.size); b++)
        chords[s.start + b] = chords[chorus.start + b];
    }
    if (i && isHook(s)) chords[s.start] = tonic;
    if (isHook(sections[i + 1] || { title: '' })) chords[s.end - 1] = dominant;
    if (i && s.title === 'Bridge') chords[s.start] = triads[3];
  }
  chords[opt.length - 2] = dominant;
  chords[opt.length - 1] = tonic;
  return { sections, song, mapped, chords };
}

// Shape a single continuous performance before the shared engine resolves note-offs.
function connect(notes, plan, opt, previous, target, programs) {
  const { sections, chords } = plan;
  const allowed = (role) => opt.roles.includes(role);
  const enabled = (r) =>
    allowed(r) && (r !== 'drums' || opt.direction.drums) && (r !== 'bass' || opt.bass !== 'off');

  const add = (role, beat, beats, key, velocity, source) => {
    if (enabled(role))
      notes.push({
        role,
        beat,
        beats,
        key,
        velocity,
        channel: channels[role],
        program: programs[role],
        arranged: true,
        source,
      });
  };
  const remove = (filter) => {
    let write = 0;
    for (const n of notes) if (!filter(n)) notes[write++] = n;
    notes.length = write;
  };
  if (previous) {
    const s = sections[target];
    remove((n) => !inSection(n, s));
    for (const n of previous.notes) if (!inSection(n, s)) notes.push({ ...n });
    for (const n of previous.notes) programs[n.role] = n.program;
    for (const n of notes) n.program = programs[n.role];
  }
  const line = (s) =>
    notes.filter((n) => inSection(n, s) && n.role === 'melody').sort((a, b) => a.beat - b.beat);
  const chorus = sections.find(isHook);
  let theme = line(chorus).filter((n) => n.beat < chorus.start * 4 + 8);
  // A regenerated hook keeps the recognizable first bar of the original refrain.
  if (previous && isHook(sections[target])) {
    const reference = previous.sections.find(isHook);
    theme = previous.notes.filter(
      (n) => n.role === 'melody' && n.beat >= reference.start * 4 && n.beat < reference.start * 4 + 8,
    );
  }
  for (const [i, s] of sections.entries()) {
    if (previous && i !== target) continue;
    const start = s.start * 4,
      end = s.end * 4;
    // Recall the opening hook with a changed answer, and thin it for the ending.
    if (theme.length && (isHook(s) || s.title === 'Outro')) {
      const outro = s.title === 'Outro';
      const repeats = outro
        ? [start]
        : Array.from({ length: Math.ceil(s.size / 4) }, (_, j) => start + 16 * j);
      for (const at of repeats) {
        if (at === chorus.start * 4 && !previous) continue;
        remove((n) => n.role === 'melody' && n.beat >= at && n.beat < at + 8);
        theme.forEach((n, j) => {
          if (outro && j % 2) return;
          const beat = at + n.beat - chorus.start * 4;
          const chord = chords[Math.floor(beat / 4)];
          const alter = outro || (beat - at >= 4 && j % 2);
          const key = alter ? nearest(n.key + (outro ? -3 : s.version % 2 ? 2 : -2), chord, 60, 84) : n.key;
          notes.push({
            ...n,
            beat,
            key,
            velocity: clamp(Math.round(n.velocity * (outro ? 0.72 : 1.05)), 1, 127),
          });
        });
      }
    }
    if (s.title === 'Bridge') {
      for (const n of line(s)) {
        n.key = nearest(n.key - 3 * opt.change, chords[Math.floor(n.beat / 4)], 60, 80);
        n.beats = Math.min(Math.round(n.beats * 1.25 * 960) / 960, end - n.beat, 4 - (n.beat % 4));
      }
    }
    // With sparse inputs or a restricted lineup, avoid silent phrases.
    for (let beat = start; beat < end; beat += 8) {
      if (notes.some((n) => n.beat >= beat && n.beat < beat + 8)) continue;
      const role = ['melody', 'keys', 'guitar', 'pad', 'counter', 'bass', 'drums'].find(enabled);
      const chord = chords[beat / 4];
      for (let j = 0; j < 4; j++) {
        const key =
          role === 'drums'
            ? j % 2
              ? 38
              : 36
            : role === 'bass'
              ? nearest(37, [chord[0]], 28, 46)
              : nearest(65, [chord[j % 3]], 55, 76);
        add(role, beat + j, role === 'drums' ? 0.25 : 0.75, key, 65, '화음 리듬');
      }
    }
  }
  // Resolve joins after all hook substitutions. Only the active section is editable.
  for (const [i, s] of sections.entries()) {
    if (previous && i !== target) continue;
    const end = s.end * 4;
    const next = sections[i + 1];
    if (i > 0 && previous) {
      const preceding = sections[i - 1];
      for (const role of ['melody', 'bass']) {
        const prior = notes.filter((n) => inSection(n, preceding) && n.role === role).at(-1);
        const first = notes
          .filter((n) => inSection(n, s) && n.role === role)
          .sort((a, b) => a.beat - b.beat)[0];
        if (!prior || !first || Math.abs(first.key - prior.key) < 8) continue;
        const limits = role === 'bass' ? [28, 46] : [60, 84];
        first.key = nearest(prior.key, [first.key % 12], ...limits);
      }
    }
    if (next) {
      const last = line(s).at(-1),
        first = line(next)[0];
      if (last && first && Math.abs(first.key - last.key) > 5) {
        const mid = nearest((first.key + last.key) / 2, opt.key.scale, 60, 83);
        remove((n) => n.role === 'melody' && n.beat >= end - 0.5 && n.beat < end);
        add('melody', end - 0.5, 0.4375, mid, 72, '구간 연결음');
      }
      if (next.energy > s.energy + 0.1 && s.title !== 'Intro') {
        remove((n) => n.role === 'drums' && n.beat >= end - 1 && n.beat < end);
        [38, 47, 45].forEach((k, j) =>
          add('drums', end - 1 + [0, 0.5, 0.75][j], 0.1875, k, 68 + j * 10, '드럼 필인'),
        );
      }
      if (previous) {
        const tail = notes.filter((n) => inSection(n, s) && n.role === 'bass').at(-1);
        const nextBass = notes.find((n) => inSection(n, next) && n.role === 'bass');
        if (tail && nextBass && Math.abs(tail.key - nextBass.key) > 6)
          tail.key = nearest(nextBass.key, chords[Math.floor(tail.beat / 4)], 28, 46);
      }
    } else {
      remove((n) => n.beat >= end - 4);
      const tonic = chords.at(-1);
      add('melody', end - 4, 3.5, nearest(line(s).at(-1)?.key || 68, [tonic[0]], 60, 80), 73, '종지');
      const role = (opt.direction.guitar ? ['guitar', 'keys', 'pad'] : ['keys', 'guitar', 'pad']).find(enabled);
      if (role) for (const k of tonic) add(role, end - 4, 3.75, nearest(57, [k], 50, 66), 60, '종지');
      if (!role && !enabled('melody')) {
        if (enabled('counter')) add('counter', end - 4, 3.5, nearest(64, [tonic[0]], 56, 74), 65, '종지');
        else if (enabled('bass')) add('bass', end - 4, 1.5, nearest(38, [tonic[0]], 28, 46), 65, '종지');
        else add('drums', end - 4, 0.5, 49, 76, '종지');
      }
    }
  }
}
function quality(result, plan, opt) {
  const { sections, chords } = plan;
  const { notes } = result;
  const lines = sections.map((s) => notes.filter((n) => inSection(n, s)));
  let transitions = 0;
  for (let i = 1; i < lines.length; i++) {
    const before = lines[i - 1],
      after = lines[i];
    const jump = (role) => {
      const a = before.filter((n) => n.role === role).at(-1),
        b = after.find((n) => n.role === role);
      return a && b ? Math.min(1, Math.abs(a.key - b.key) / 12) : 0.3;
    };
    const bar = sections[i].start;
    const shared = chords[bar].some((k) => chords[bar - 1].includes(k));
    const exit = before.filter((n) => n.beat >= bar * 4 - 4),
      entry = after.filter((n) => n.beat < bar * 4 + 4);
    const density = Math.abs(exit.length - entry.length) / Math.max(1, entry.length + exit.length);
    const dynamic = Math.abs(mean(exit, (n) => n.velocity) - mean(entry, (n) => n.velocity)) / 127;
    const common = unique(entry.map((n) => n.role)).filter((r) => exit.some((n) => n.role === r)).length;
    transitions +=
      1 - jump('melody') + (1 - jump('bass')) + 0.35 * shared + 0.1 * common - 0.5 * density - dynamic;
  }
  const hooks = sections
    .filter(isHook)
    .map((s) =>
      notes.filter((n) => n.role === 'melody' && n.beat >= s.start * 4 && n.beat < s.start * 4 + 8),
    );
  const unity = mean(hooks, (h) => mean(h, (n, i) => Number(n.key === hooks[0][i]?.key)));
  const arc =
    Number(
      lines[0].length / sections[0].size <
        lines[sections.findIndex(isHook)].length / sections.find(isHook).size,
    ) + Number(notes.some((n) => n.beat >= (opt.length - 1) * 4 && n.key % 12 === opt.key.root));
  const participation = unique(notes.map((n) => n.file).filter((i) => i !== undefined)).length;
  return result.score + transitions / (lines.length - 1) + unity + 0.4 * arc + 0.5 * participation;
}
function generate(files, opt, v, previous, target) {
  const instrumentVersion = previous?.instrumentVersion ?? v;
  const direction = musicalProfile.direction(files, opt, v);
  if (previous) {
    const stable = musicalProfile.direction(files, opt, instrumentVersion);
    direction.guitar = stable.guitar;
    direction.programs = stable.programs;
  }
  opt = { ...opt, direction };
  const plan = blueprint(files, opt, v, previous, target);
  const result = compose(
    plan.mapped,
    {
      ...opt,
      instrumentVersion,
      edit: previous ? plan.sections[target] : null,
      song: plan.song,
      chords: plan.chords,
      finish: (notes, chords, programs) => connect(notes, plan, opt, previous, target, programs),
    },
    v,
  );
  if (!result.notes.length) throw Error('선택한 악기로 연주할 소재가 없어요.');
  const score = quality(result, plan, opt);
  if (previous) {
    const s = plan.sections[target];
    const before = previous.notes.filter((n) => inSection(n, s));
    const after = result.notes.filter((n) => inSection(n, s));
    if (
      before.length === after.length &&
      before.every(
        (n, i) =>
          n.beat === after[i].beat &&
          n.key === after[i].key &&
          n.beats === after[i].beats &&
          n.role === after[i].role,
      )
    )
      return null;
  }
  for (const s of plan.sections) {
    const events = result.notes.filter((n) => inSection(n, s));
    s.sources = unique(events.filter((n) => n.source).map((n) => n.source));
    s.roles = unique(events.map((n) => n.role));
  }
  // Compensate for dense parts and source dynamics once per song, retaining accents.
  const trim = { ...previous?.trim };
  for (const role of unique(result.notes.map((n) => n.role))) {
    const events = result.notes.filter((n) => n.role === role);
    const power = mean(events, (n) => (n.velocity / 90) ** 2);
    const coverage = events.reduce((total, n) => total + n.beats, 0) / (4 * opt.length);
    trim[role] ??= clamp(1 / Math.sqrt(Math.max(0.2, power) * Math.max(1, coverage)), 0.72, 1.18);
  }
  return {
    ...result,
    trim,
    score,
    sections: plan.sections,
    chords: plan.chords,
    key: opt.key.name,
    style: opt.style,
    version: v,
    meter: opt.meter,
    factor: opt.factor,
    instrumentVersion,
    files: files.map((f) => f.summary),
  };
}
self.onmessage = ({ data }) => {
  try {
    const { inputs, options, previous, target, seed, prior } = data;
    const files = inputs.map((x, i) => {
      progress('파일 ' + (i + 1) + ' · 전체 트랙과 반복 음형 분석');
      return inspect(x, i);
    });
    const opt = settings(files, options);
    progress('곡 구조와 주요 주제 설계');
    let best;
    for (let i = 0; i < 3; i++) {
      progress('편곡 및 연결 평가 · ' + (i + 1) + ' / 3');
      const result = generate(files, opt, seed + i, previous, target);
      if (!result) continue;
      const similarity = musicalProfile.similarity(prior, musicalProfile.fingerprint(result));
      const rank = result.score - 1.5 * similarity - (similarity > 0.88 ? 4 : 0);
      if (!best || rank > best.rank) best = { ...result, rank };
    }
    if (!best) throw Error('현재 소재로 다른 편곡을 찾지 못했어요. 악기 구성을 늘려 보세요.');
    postMessage({ result: best });
  } catch (error) {
    postMessage({ error: error.message });
  }
};
