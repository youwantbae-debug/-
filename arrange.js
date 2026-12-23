'use strict';
function pitchedOnsets(notes, pitchOrder) {
  const sorted = notes
    .filter((n) => n.channel !== 9)
    .sort((a, b) => a.beat - b.beat || pitchOrder * (a.key - b.key));
  return sorted.filter((note, index) => !index || note.beat !== sorted[index - 1].beat);
}

const arrangementEngine = (() => {
  const pc = (k) => ((k % 12) + 12) % 12;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const sum = (items, f) => items.reduce((s, n, i) => s + f(n, i), 0);
  const mean = (items, f) => sum(items, f) / Math.max(1, items.length);
  const best = (items, f) => items.reduce((a, b) => (f(b) > f(a) ? b : a));
  const pitches = Array.from({ length: 128 }, (_, i) => i);
  const names = 'C C# D Eb E F F# G Ab A Bb B'.split(' ');
  const strong = (n) => Math.abs(n.beat - 2 * Math.round(n.beat / 2)) < 0.09;
  const accent = (n) => strong(n) || n.beats >= 0.95;
  function nearest(target, tones, lo, hi) {
    for (let d = 0; d <= hi - lo; d++) {
      const center = clamp(Math.round(target), lo, hi);
      for (const k of [center - d, center + d]) if (k >= lo && k <= hi && tones.includes(pc(k))) return k;
    }
  }
  function classify(notes, name, bars) {
    const program = notes[0].program;
    const avg = mean(notes, (n) => n.key),
      duration = mean(notes, (n) => n.beats);
    const unique = new Set(notes.map((n) => n.key));
    const range = Math.max(...unique) - Math.min(...unique);
    const attacks = new Set(notes.map((n) => Math.round(n.beat * 12))).size;
    const poly = 1 - attacks / notes.length;
    const density = attacks / bars;
    const repetition = 1 - new Set(notes.map((n) => Math.round((n.beat % 4) * 8))).size / attacks;
    const down = mean(notes, (n) => +strong(n));
    const sustained = duration > 1.3;
    const scores = {
      'Main Melody':
        2 * (1 - poly) + Number(avg >= 58) + Number(range > 5) + Math.min(density / 5, 1) - repetition,
      'Counter Melody': 2 * (1 - poly) + Number(avg >= 53) + Number(density < 3) + 0.4 * repetition,
      Chord: 6 * poly + down + Number(sustained),
      'Piano Accompaniment':
        (program < 8 ? 2 : 0) + 4 * poly + repetition + Number(/piano/i.test(name)) * 0.4,
      'Guitar Accompaniment':
        (program >= 24 && program < 32 ? 2 : 0) +
        3 * poly +
        repetition +
        Number(/gtr|guitar/i.test(name)) * 0.4,
      Bass:
        (program >= 32 && program < 40 ? 5 : 0) +
        (avg < 49 ? 4 : 0) +
        down +
        repetition -
        3 * poly +
        Number(/bass/i.test(name)) * 0.5,
      Strings: (program >= 40 && program <= 51 ? 3.6 : 0) + Number(sustained) + poly,
      Pad: (program >= 88 && program < 104 ? 4 : 0) + 2 * Number(sustained) + poly,
      Percussion: program >= 112 && program < 120 ? 6 : 0,
    };
    if (notes[0].channel === 9)
      scores[notes.some((n) => [35, 36, 38, 40].includes(n.key)) ? 'Drums' : 'Percussion'] = 12;
    // Only honor explicit MIDI Room export hints. Prioritize the selected role over inferred scores.
    const override = /^(?:Vocal Melody|Bass|Accompaniment) \[MR:([A-Za-z ]+)\]$/.exec(name)?.[1];
    if (notes[0].channel !== 9 && override && Object.hasOwn(scores, override))
      return { role: override, manual: true, scores: { ...scores, [override]: 12 }, avg, density, program, confidence: null };
    const [[role, top], [, second]] = Object.entries(scores).sort((a, b) => b[1] - a[1]);
    return {
      role,
      confidence: Math.round(50 + 48 * (1 - Math.exp(second - top))),
      scores,
      avg,
      density,
      program,
    };
  }
  function analyze(choice, file, length) {
    const start = choice.startBar();
    crop(choice.track(), start, '', length);
    return analyzeTracks(parts[file].tracks, file, length, start, choice.track());
  }
  function instrumentGroups(track) {
    const groups = new Map();
    for (const n of track.notes) {
      const id = n.channel + '-' + n.program;
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push(n);
    }
    return [...groups.values()];
  }
  function analyzeTracks(tracks, file, length, start = 1, preferred = null) {
    const lanes = [],
      report = [];
    for (const track of tracks) {
      for (const all of instrumentGroups(track)) {
        const info = classify(all, track.name, Math.max(1, track.endBeat / 4));
        const label = '파일 ' + (file + 1) + ' · ' + track.name;
        report.push(
          label +
            ' · Ch ' +
            (all[0].channel + 1) +
            ' / GM ' +
            info.program +
            ' · ' +
            all.length +
            '음 · ' +
            info.role +
            ' ' +
            (info.manual ? '직접 지정' : info.confidence + '%'),
        );
        const offset = (start - 1) * 4;
        const notes = all
          .filter((n) => n.beat < offset + 4 * length && n.beat + n.beats > offset)
          .map((n) => ({
            ...n,
            beat: Math.max(0, n.beat - offset),
            beats: n.beats + Math.min(0, n.beat - offset),
          }));
        if (notes.length)
          lanes.push({
            file,
            label,
            track,
            notes,
            drum: all[0].channel === 9,
            preferred: track === preferred,
          });
      }
    }
    if (!lanes.length) throw Error('파일 ' + (file + 1) + '의 시작 마디를 확인하세요.');
    const hist = Array.from({ length }, () => Array(12).fill(0));
    for (const lane of lanes)
      if (!lane.drum) {
        const weight = 1 / Math.sqrt(lane.notes.length);
        for (const n of lane.notes) {
          for (let bar = Math.floor(n.beat / 4); bar < length && 4 * bar < n.beat + n.beats; bar++) {
            const overlap = Math.min(4 * bar + 4, n.beat + n.beats) - Math.max(4 * bar, n.beat);
            hist[bar][pc(n.key)] += weight * overlap * (strong(n) ? 1.5 : 1);
          }
        }
      }
    const key = estimateKey(hist);
    // Index by phrase once, including sustained notes crossing a boundary.
    const phrases = Array.from({ length: Math.ceil(length / 2) }, () => []);
    for (const lane of lanes) {
      const buckets = new Map();
      for (const n of lane.notes) {
        for (let i = Math.floor(n.beat / 8); i < phrases.length && i * 8 < n.beat + n.beats; i++) {
          if (!buckets.has(i)) buckets.set(i, []);
          buckets.get(i).push(n.beat < i * 8 ? { ...n, beat: i * 8, beats: n.beats + n.beat - i * 8 } : n);
        }
      }
      for (const [i, notes] of buckets) {
        const bar = i * 2;
        const info = classify(notes, lane.track.name, Math.min(2, length - bar));
        report.push(
          bar +
            1 +
            '–' +
            Math.min(length, bar + 2) +
            '마디 · ' +
            lane.label +
            ' · ' +
            info.role +
            ' ' +
            (info.manual ? '직접 지정' : info.confidence + '%'),
        );
        phrases[i].push({ ...lane, ...info, notes });
      }
    }
    const progression = estimateChords(hist, key);
    const profile = musicalProfile.extract(
      lanes.map((l) => ({ ...l, ...classify(l.notes, l.track.name, length) })),
      hist,
      progression,
    );
    return { key, hist, phrases, report, progression, profile };
  }
  const scales = pitches.slice(0, 12).flatMap((root) =>
    [
      [0, 2, 4, 5, 7, 9, 11],
      [0, 2, 3, 5, 7, 8, 10],
    ].map((steps, i) => ({
      root,
      scale: steps.map((k) => pc(root + k)),
      name: names[root] + (i ? '단조' : '장조'),
    })),
  );
  function estimateChords(hist, key) {
    return hist.map((h) => {
      if (!h.some(Boolean)) return null;
      return best(triadsFor(key), (t) => h[t[0]] * 1.12 + h[t[1]] + h[t[2]]);
    });
  }
  function estimateKey(hist) {
    return best(scales, (s) =>
      sum(hist, (h) => sum(s.scale, (k) => h[k] * (k === s.root ? 1.22 : k === s.scale[4] ? 1.09 : 1))),
    );
  }
  function chordName(t) {
    if (!t) return '–';
    const third = pc(t[1] - t[0]);
    return (
      names[t[0]] +
      (third === 3 ? 'm' : third === 5 ? 'sus4' : '') +
      (t.length === 4 ? (pc(t[3] - t[0]) === 11 ? 'maj7' : '7') : '')
    );
  }
  function triadsFor(key) {
    return key.scale
      .map((root, i) => [root, key.scale[(i + 2) % 7], key.scale[(i + 4) % 7]])
      .filter((t) => pc(t[2] - t[0]) === 7);
  }
  function harmony(files, key, opt, variant) {
    const manual =
      !opt.song && $('manualHarmony').checked
        ? $('rewriteChords').value.trim().split(/\s+/).map(readChord)
        : null;
    const triads = triadsFor(key);
    const d = opt.direction;
    const rng = musicalProfile.random(variant + 197);
    const transitions = new Map();
    for (const f of files)
      for (let i = 1; i < f.progression.length; i++) {
        const pair = [i - 1, i].map((j) => f.key.scale.indexOf(f.progression[j]?.[0])).join();
        transitions.set(pair, (transitions.get(pair) || 0) + f.weight);
      }
    const chords = [];
    for (let bar = 0; bar < opt.length; bar++) {
      const prev = chords.at(-1);
      const fit = (t) =>
        sum(files, (f) => {
          const h = f.hist[bar],
            shift = key.root - f.key.root;
          const degree = f.key.scale.indexOf(f.progression[bar]?.[0]);
          const sameDegree = key.scale[degree] === t[0];
          return (
            f.weight * (sum(t, (k) => h[pc(k - shift)]) / (sum(h, (x) => x) || 1) + (sameDegree ? 0.12 : 0))
          );
        });
      if (manual) {
        chords.push(manual[bar % manual.length]);
        continue;
      }
      const previous = key.scale.indexOf(prev?.[0]);
      const scores = triads.map((t) => {
        const degree = key.scale.indexOf(t[0]);
        const history = transitions.get([previous, degree].join()) || 0;
        const shared = prev?.filter((k) => t.includes(k)).length || 0;
        return (
          fit(t) +
          0.1 * Math.min(1, history) +
          0.036 * shared +
          (t[0] === prev?.[0] ? -0.32 * d.change : 0) +
          (prev && pc(t[0] - prev[0]) === 5 ? 0.1 : 0) +
          (bar === opt.length - 1 && degree === 0 ? 0.36 : 0) +
          rng() * d.change * (0.24 + d.variable * 0.23)
        );
      });
      const chosen = triads[scores.indexOf(Math.max(...scores))];
      const degree = key.scale.indexOf(chosen[0]);
      const support = (k) =>
        sum(files, (f) => {
          const h = f.hist[bar];
          return (f.weight * h[pc(k - key.root + f.key.root)]) / (sum(h, (x) => x) || 1);
        });
      const seventh = key.scale[(degree + 6) % 7],
        fourth = pc(chosen[0] + 5);
      if (
        bar + 1 < opt.length &&
        key.scale.includes(fourth) &&
        support(fourth) > support(chosen[1]) + 0.12 &&
        d.change > 0.22
      )
        chords.push([chosen[0], fourth, chosen[2]]);
      else if (
        bar + 1 < opt.length &&
        (opt.style === '재즈' || (support(seventh) > 0.12 && d.complexity > 0.16))
      )
        chords.push([...chosen, seventh]);
      else chords.push(chosen);
    }
    return chords;
  }
  function section(bar, length) {
    if (length < 6) return bar < 2 ? ['Verse', 0.84] : ['Chorus', 1];
    if (bar < 2) return ['Intro', 0.64];
    if (bar >= length - 2) return ['Outro', 0.72];
    if (bar >= length * 0.5) return ['Chorus', 1];
    if (length >= 12 && bar >= length * 0.35) return ['Build-up', 0.92];
    return ['Verse', 0.84];
  }
  const channels = { melody: 0, counter: 1, bass: 2, keys: 3, guitar: 4, pad: 5, drums: 9 };
  const velocities = {
    melody: 1.08,
    counter: 0.76,
    bass: 0.9,
    keys: 0.78,
    guitar: 0.78,
    pad: 0.64,
    drums: 0.85,
  };
  function compose(files, opt, v) {
    const { length, style, bass, rich } = opt;
    const d = opt.direction ?? musicalProfile.direction(files, opt, v);
    const change = d.change;
    const random = musicalProfile.random(Math.imul(v + 1, 2246822519));
    const contrast =
      Math.abs(files[0].profile.sync - files[1].profile.sync) +
      Math.abs(files[0].profile.hold - files[1].profile.hold) * 0.4 +
      0.4 * Math.abs(files[0].profile.swing - files[1].profile.swing) +
      0.25 * Math.abs(files[0].profile.strength - files[1].profile.strength);
    const minimal = d.sparse && !opt.manual && rich < 2;
    const key =
      opt.key ??
      files[files[0].weight > files[1].weight ? 0 : files[1].weight > files[0].weight ? 1 : v % 2].key;
    const chords = opt.chords ?? harmony(files, key, { ...opt, direction: d }, v);
    const programs = { ...d.programs };
    let previousVoicing = [];
    const energies = [];
    const notes = [],
      sections = [];
    const enabled = (r) => !opt.manual || (opt.song ? opt.roles.includes(r) : $('use-' + r).checked);
    let lastBass = 38,
      lastLead;
    for (let bar = 0; bar < length; bar += 2) {
      const phrase = opt.song?.[bar / 2];
      const [title, baseEnergy] = phrase ? [phrase.title, phrase.energy] : section(bar, length);
      const energy = phrase ? baseEnergy : clamp(baseEnergy + (d.drive - 0.5) * 0.16, 0.68, 1);
      sections.push(bar + 1 + ' ' + title);
      const lanes = files.flatMap((f) => f.phrases[bar / 2]);
      const pick = (filter, score) =>
        lanes.filter((l) => filter(l) && files[l.file].weight > 0).sort((a, b) => score(b) - score(a))[0];
      const preferred = d.phase; // phase offset for source rotation
      const source = phrase
        ? phrase.lead
        : ((bar / 2) * files[0].weight + preferred) % 1 < files[0].weight
          ? 0
          : 1;
      const pitched = (l) => !l.drum && l.role !== 'Bass' && l.role !== 'Percussion' && l.program < 120;
      // Compare each transposed phrase with the target chord before assigning the lead.
      const fit = new Map();
      for (const lane of lanes.filter(pitched)) {
        const delta = key.root - files[lane.file].key.root;
        const exposed = lane.notes.filter((n) => accent(n) || n.beats > 0.65);
        fit.set(
          lane,
          mean(exposed, (n) => Number(chords[Math.floor(n.beat / 4)]?.includes(pc(n.key + delta)))),
        );
      }
      const lead = pick(
        pitched,
        (l) =>
          l.scores['Main Melody'] +
          fit.get(l) * 1.45 +
          2 * (l.file === source) +
          0.7 * l.preferred -
          Number(l.role.includes('Accompaniment')),
      );
      const other = lead ? 1 - lead.file : 1 - source;
      const bias = (l) => 5 * (files[l.file].weight - 0.5);
      const counter = pick(
        (l) => pitched(l) && l !== lead,
        (l) => bias(l) + fit.get(l) + l.scores['Counter Melody'] + 2 * (l.file === other),
      );
      const backing = pick(
        (l) => pitched(l) && l !== lead && l !== counter,
        (l) =>
          Math.max(l.scores.Chord, l.scores['Piano Accompaniment'], l.scores['Guitar Accompaniment']) +
          (l.file === other),
      );
      const strings = pick(
        (l) => pitched(l) && ['Strings', 'Pad'].includes(l.role) && ![lead, counter, backing].includes(l),
        (l) => l.manual ? 100 : l.confidence,
      );
      const drum = pick(
        (l) => l.drum,
        (l) =>
          bias(l) +
          Math.min(l.density, 8) +
          3 * (l.file === other) -
          3 * contrast * Number(l.file !== lead?.file),
      );
      const policy = phrase ? 'auto' : sectionPolicies.get(bar) || 'auto';
      const bassPolicy = (l) => (phrase ? 'auto' : trackPolicies.get(l.track));
      const low = pick(
        (l) =>
          !l.drum &&
          bassPolicy(l) !== 'exclude' &&
          (bassPolicy(l) === 'include' || l.role === 'Bass') &&
          (policy === 'auto' || +policy === l.file + 1),
        (l) =>
          bias(l) +
          l.scores.Bass +
          (contrast > 0.5 ? 3 * Number(l.file === drum?.file) : 4 * (l.file === other)) +
          10 * (bassPolicy(l) === 'include'),
      );
      const motifFile = lead?.file ?? source;
      const motifs = files[motifFile].profile.motifs;
      const motif = motifs[(Math.floor(bar / 4) + v) % motifs.length];
      for (let b = bar; b < Math.min(length, bar + 2); b++) {
        energies[b] = energy;
        const chord = chords[b],
          base = b * 4;
        const here = (l) =>
          l?.notes
            .filter(
              (n) =>
                (n.beat >= base && n.beat < base + 4) ||
                (!l.drum && n.beat < base && n.beat + n.beats > base + 0.05),
            )
            .map((n) => (n.beat < base ? { ...n, beat: base, beats: n.beat + n.beats - base } : n)) || [];
        const add = (role, time, duration, key, velocity, lane, original) => {
          if (!enabled(role) || (phrase && !phrase.roles.includes(role))) return;
          if (phrase) {
            velocity *= 1 + ((phrase.endEnergy - energy) * (time - bar * 4)) / 8 / energy;

            if (role === 'bass' && energy < 0.81 && !strong({ beat: time })) return;
          }
          // Retain microtiming while bringing both performances toward the same subdivision.
          if (role === 'drums' && !d.drums) return;
          const program = programs[role];
          if (role === 'counter' || role === 'melody') {
            const low = program === 42 ? 48 : program === 73 ? 61 : program >= 24 && program < 32 ? 52 : 55;
            const high = program === 42 ? 71 : program >= 24 && program < 32 ? 79 : 86;
            while (key > high) key -= 12;
            while (key < low) key += 12;
            if (program === 11 || program === 45) duration *= 0.78;
            if (program >= 40 && program <= 44) duration *= 1.08;
            velocity *= program >= 56 && program < 72 ? 0.91 : 1;
          }
          const grid = Math.round(time * 4) / 4;
          let aligned = time + (grid - time) * change * (1 - d.swing) * 0.62;
          if (Math.abs((time % 1) - 0.5) < 0.05) aligned += d.swing * 0.155;
          if (opt.meter === '3/4' || opt.meter === '6/8') aligned = time;
          const beat = Math.round(aligned * 960) / 960;
          if (beat >= base + 4) return;
          notes.push({
            role,
            channel: channels[role],
            program: programs[role],
            beat,
            beats: Math.max(1, Math.round(Math.min(base + 4 - beat, duration) * 960)) / 960,
            key,
            velocity: clamp(Math.round(velocity * energy * velocities[role]), 1, 127),
            source: lane?.label,
            file: lane?.file,
            original: original?.key,
            arranged: true,
          });
        };
        const firstIndex = notes.length;
        let leadNotes = pitchedOnsets(here(lead), -1);
        // Develop the source contour in alternating questions and answers.
        if (lead && motif && change > 0.35 && ((b + v) % 3 === 1 || (change > 0.74 && b % 2))) {
          const anchor = leadNotes[0]?.key ?? Math.round(lead.avg);
          const stretch = change > 0.7 ? (b % 2 ? 0.75 : 1.25) : 1;
          const sequence = (b % 2 ? d.shift : 0) * Math.round(change * 4);
          const developed = motif.shape
            .map((m, j) => ({
              ...m,
              beat: base + Math.round(m.time * stretch * 12) / 12,
              beats: m.beats * stretch,
              key:
                anchor +
                sequence +
                Math.round(
                  m.interval * (change > 0.75 && b % 2 ? -0.68 : 1 - change * clamp(d.leap / 16, 0.1, 0.45)),
                ),
              origin: { file: motifFile, label: motif.label },
            }))
            .filter((n) => n.beat < base + 3.8);
          leadNotes = [
            ...developed,
            ...leadNotes.filter((n) => n.beat > developed.at(-1).beat + 0.35 && change < 0.78),
          ];
        }
        if (change > 0.5 && leadNotes.length > 4)
          leadNotes = leadNotes.filter((n, i) => !i || accent(n) || random() > change * 0.25);
        if (change > 0.45 && leadNotes.length >= 2) {
          const a = leadNotes[0],
            b = leadNotes[1];
          if (b.beat - a.beat > 0.8 && Math.abs(a.key - b.key) > 2)
            leadNotes.splice(1, 0, {
              ...a,
              beat: (a.beat + b.beat) / 2,
              beats: 0.27,
              key: Math.round((a.key + b.key) / 2),
              velocity: a.velocity * 0.83,
            });
        }
        if (phrase && leadNotes.length > 3 && energy < 0.7) {
          for (let k = leadNotes.length - 1; k > 0; k--)
            if (k % 2 && !accent(leadNotes[k])) leadNotes.splice(k, 1);
        }
        for (const [i, n] of leadNotes.entries()) {
          let target = n.key + key.root - files[lead.file].key.root;
          while (target < 61) target += 12;
          while (target > 83) target -= 12;
          if (!i && lastLead)
            target = best(
              [target, target - 12, target + 12].filter((k) => k >= 60 && k <= 84),
              (k) => -Math.abs(k - lastLead),
            );
          const transform = (i + b + v + (phrase?.variation || 0)) % 5 < change * 4;
          if (transform && !accent(n)) {
            target += d.shift * (b % 2 ? 2 : -2);
          }
          const clash = chord.some((t) => [1, 11].includes(pc(target - t)));
          const tones =
            accent(n) && (clash || !key.scale.includes(pc(target)) || strong(n) || transform)
              ? chord
              : transform
                ? key.scale
                : null;
          lastLead = tones ? nearest(target, tones, 60, 84) : target;
          const articulation = phrase ? 1 + change * (energy < 0.8 ? 0.25 : -0.15) : 1;
          const onset =
            transform && !accent(n) && n.beat % 1 > 0.15 ? n.beat + 0.125 * change * d.shift : n.beat;
          add('melody', onset, n.beats * articulation, lastLead, n.velocity, n.origin || lead, n);
        }
        if ((rich > 0 || opt.manual) && energy >= 0.74 && (!minimal || energy > 0.9))
          for (const n of pitchedOnsets(here(counter), -1)) {
            if (
              leadNotes.some((m) => m.beat <= n.beat + 0.15 && m.beat + m.beats > n.beat) &&
              (n.beat - base < 3 || contrast > 0.45)
            )
              continue;
            const tone = nearest(
              n.key + key.root - files[counter.file].key.root,
              accent(n) ? chord : key.scale,
              55,
              73,
            );
            if (
              notes
                .slice(firstIndex)
                .some(
                  (m) =>
                    m.role === 'melody' &&
                    m.beat < n.beat + 0.85 &&
                    m.beat + m.beats > n.beat &&
                    [0, 1, 11].includes(pc(tone - m.key)),
                )
            )
              continue;
            add('counter', n.beat, Math.min(0.85, n.beats), tone, n.velocity, counter, n);
          }
        if (
          counter &&
          rich > 0 &&
          energy >= 0.74 &&
          (!minimal || energy > 0.9) &&
          leadNotes.length &&
          !notes.slice(firstIndex).some((n) => n.role === 'counter')
        ) {
          const tail = leadNotes.at(-1);
          if (tail.beat + tail.beats <= base + 3) {
            const answer = here(counter)[0];
            if (answer)
              add(
                'counter',
                base + 3,
                0.68,
                nearest(lastLead - 5, chord, 53, 73),
                answer.velocity,
                counter,
                answer,
              );
          }
        }
        const hits = here(drum).filter(
          (n) => n.key <= 40 || !change || random() > 0.35 * change * (1 - d.drive),
        );
        if (phrase?.pulse && energy > 0.65 && change > 0.22) {
          // Keep the shared kick and backbeat underneath local drum variations.
          for (const hit of phrase.pulse) {
            if (hits.some((n) => n.key === hit.key && Math.abs(n.beat - base - hit.time) < 0.18)) continue;
            hits.push({ ...hit, beat: base + hit.time, beats: 0.18 });
          }
        }
        const kickPattern = hits.filter((n) => [35, 36].includes(n.key));
        if (
          energy > 0.65 &&
          style === '힙합' &&
          !kickPattern.some((n) => Math.abs(n.beat - base - 2.75) < 0.2)
        )
          add('drums', base + 2.75, 0.22, 36, 88);
        const kicks = kickPattern;
        const pulse = opt.meter === '3/4' ? [0, 4 / 3, 8 / 3] : opt.meter === '6/8' ? [0, 2] : d.rhythm;
        const pattern = pitchedOnsets(here(backing), 1)
          .filter((n, i) => i % Math.max(1, Math.round((1 - energy) * 5 + d.poly * 2)) === 0)
          .slice(0, rich + 3);
        const guitar = opt.manual ? enabled('guitar') && (!enabled('keys') || d.guitar) : d.guitar;
        const part = guitar ? 'guitar' : 'keys';
        const broken = d.broken && energy > 0.66;
        const grid = broken && pulse.length < 3 && (!opt.meter || opt.meter === '4/4') ? [0, 1, 2, 3] : pulse;
        const usePattern = pattern.length && (!broken || change < 0.4);
        const rhythm = usePattern
          ? pattern
          : grid.map((t) => ({
              beat: base + t,
              velocity: 70 + d.strength * 21,
              beats: broken ? 0.66 : 1 + d.hold * 0.4,
            }));
        if ((opt.manual || opt.keys || guitar) && (!minimal || !leadNotes.length || energy > 0.7))
          for (const [i, n] of rhythm.entries()) {
            // Defer the fretboard and stroke until the final melody and bass are known.
            if (guitar) {
              add(
                part,
                n.beat,
                Math.max(0.18, n.beats),
                chord[0] + 48,
                n.velocity,
                usePattern ? backing : null,
                n,
              );
              continue;
            }
            const center = 56;
            const tones = chord.map((k, j) => nearest(previousVoicing[j] ?? center, [k], 50, 69));
            previousVoicing = tones;
            const sorted = [...tones].sort((a, b) => a - b);

            for (const [j, k] of sorted.entries()) {
              if (broken && j !== (i + b + v) % tones.length) continue;
              add(
                part,
                n.beat,
                Math.min(broken ? 0.8 : d.acoustic > 0.45 ? 2.6 : 1.3, Math.max(0.32, n.beats)),
                k,
                n.velocity,
                usePattern ? backing : null,
                n,
              );
            }
          }
        // A second accompaniment answers the chord attacks on offbeats.
        if (
          (opt.manual && enabled('keys') && enabled('guitar')) ||
          (!opt.manual && rich === 2 && opt.keys && energy >= 0.84)
        ) {
          for (const [i, t] of pulse
            .map((t) => t + 0.5)
            .filter((t) => t < 4)
            .entries()) {
            if (rhythm.some((n) => Math.abs(n.beat - base - t) < 0.2)) continue;
            const before = notes.length;
            add(guitar ? 'keys' : 'guitar', base + t, 0.32, nearest(65, [chord[(i + b) % 3]], 56, 72), 68);
            if (!guitar && notes.length > before) notes.at(-1).answer = true;
          }
        }
        if (
          (opt.manual && enabled('pad')) ||
          (!opt.manual && !minimal && (rich === 2 || (rich === 1 && (strings || energy >= 0.95 || !counter))))
        )
          for (const k of chord.slice(0, 2)) {
            add(
              'pad',
              base,
              3.75,
              nearest(65, [k], 55, 76),
              here(strings)[0]?.velocity || 76,
              here(strings).length ? strings : null,
            );
          }
        if (energy > 0.65) {
          if (hits.length)
            for (const n of hits) {
              if ((energy < 0.9 || style === '발라드') && n.key > 40 && !strong(n) && n.beat % 1 > 0.1)
                continue;
              add('drums', n.beat, n.beats, n.key, n.velocity, n.origin || drum, n);
            }
          if (hits.length && rich > 0 && energy > 0.88 && change > 0.35) {
            const hat = hits.find((n) => [42, 44, 46, 51].includes(n.key));
            if (hat)
              for (const t of pulse)
                if (!hits.some((n) => Math.abs(n.beat - base - t) < 0.12))
                  add('drums', base + t, 0.12, hat.key, hat.velocity * 0.76, drum, hat);
          }
        }
        if (
          bass === 'off' ||
          (minimal && policy === 'auto' && bass === 'auto' && (change < 0.3 || energy < 0.9)) ||
          policy === 'none' ||
          energy < 0.65
        )
          continue;
        const riff = pitchedOnsets(here(low), 1);
        let attacks = [...riff, ...(policy === 'auto' ? kicks : [])];
        const walking = d.walking && change > 0.32 && energy > 0.75 && policy === 'auto';
        if (walking || !attacks.length || (d.sustain && change > 0.5)) {
          const times =
            policy === 'simple' || d.sustain
              ? [0]
              : walking && (!opt.meter || opt.meter === '4/4')
                ? [0, 1, 2, 3]
                : pulse.slice(0, 2 + rich);
          attacks = times.map((t) => ({ beat: base + t, beats: d.sustain ? 2.65 : 0.86 }));
        }
        let previous = -1,
          priorPitch;
        if (!attacks.some((n) => n.beat - base < 0.09)) attacks.push({ beat: base });
        for (const n of attacks.sort((a, b) => a.beat - b.beat)) {
          if (n.beat - previous < (bass === 'soft' ? 0.85 : 0.36) || n.beat - base > 3.8) continue;
          const fromBass = riff.includes(n);
          const motion = fromBass && priorPitch ? clamp(n.key - priorPitch, -4, 4) : 0;
          if (fromBass) priorPitch = n.key;
          const next = chords[b + 1]?.[0];
          const passing = n.beat - base >= 3.4 && next !== undefined && change > 0.35;
          const tones = strong(n)
            ? [chord[0]]
            : walking || (broken && change > 0.52 && !fromBass)
              ? [chord[n.beat - base < 2 ? 1 : 2]]
              : passing
                ? [pc(next - 1)]
                : [chord[0], chord[2]];
          const pitch = best(
            pitches.filter((k) => k >= 28 && k <= 46 && tones.includes(pc(k))),
            (k) =>
              -Math.abs(k - lastBass) -
              0.6 * Math.abs(k - lastBass - motion) -
              0.18 * Math.abs(k - 37) +
              (motion && Math.sign(k - lastBass) === Math.sign(motion) ? 3 : 0),
          );
          if (!strong(n) && pitch === lastBass && n.beat - previous < 0.72) continue;
          add(
            'bass',
            n.beat,
            Math.min(d.sustain ? 2.7 : programs.bass >= 36 ? 0.75 : 1.45, n.beats || 1.15),
            pitch,
            (n.velocity || 90) * (bass === 'strong' ? 1.22 : bass === 'soft' ? 0.8 : 1),
            fromBass ? low : kicks.includes(n) ? n.origin || drum : null,
            n,
          );
          previous = n.beat;
          lastBass = pitch;
        }
      }
    }
    if (opt.song) opt.finish(notes, chords, programs);
    const balanced = ensemble.balance(notes, chords, {
      d,
      energies,
      seed: v,
      bpm: opt.bpm,
      factor: opt.factor || 1,
      edit: opt.edit,
    });
    const strings = new Map();
    // Resolve same-key retriggers and monophonic voices on the export tick grid.
    const voices = new Map(),
      clean = [];
    for (const n of balanced.notes.sort((a, b) => a.beat - b.beat)) {
      const id = ['melody', 'counter', 'bass'].includes(n.role) ? n.role : n.role + n.key;
      const prev = voices.get(id);
      if (prev?.beat === n.beat) continue;
      if (prev) prev.beats = Math.min(prev.beats, Math.round((n.beat - prev.beat) * 960) / 960);
      if (n.role === 'guitar') {
        const previous = strings.get(n.string);
        if (previous)
          previous.beats = Math.min(previous.beats, Math.round((n.beat - previous.beat) * 960) / 960);
        strings.set(n.string, n);
      }
      voices.set(id, n);
      clean.push(n);
    }
    const symbols = chords.map(chordName);
    const summary = [
      style,
      opt.bpm + ' BPM',
      !opt.song && $('manualHarmony').checked ? '직접 지정' : key.name,
      symbols.join(' – '),
      sections.join(' / '),
    ].join(' · ');
    return {
      notes: clean,
      symbols,
      summary,
      length,
      bpm: opt.bpm,
      ppqn: 960,
      seed: v,
      score:
        evaluate(clean, chords, files, { ...opt, direction: d }) +
        musicalProfile.performance(clean) +
        0.45 * balanced.leading,
    };
  }
  function evaluate(notes, chords, files, opt) {
    const pitched = notes.filter((n) => n.channel !== 9);
    const melody = notes.filter((n) => n.role === 'melody');
    const bass = notes.filter((n) => n.role === 'bass');
    const fits = (n) => chords[Math.floor(n.beat / 4)].includes(pc(n.key));
    let clashes = 0,
      crowded = 0,
      masked = 0,
      dense = 0,
      handShift = 0,
      changes = 0;
    const fingers = new Map();
    let active = [];
    for (const n of pitched) {
      active = active.filter((m) => m.beat + m.beats > n.beat);
      if (active.some((m) => m.role !== n.role && Math.abs(n.key - m.key) < 3)) crowded++;
      if (active.some((m) => [1, 11].includes(pc(n.key - m.key)) && accent(n))) clashes++;
      if (active.length >= 7) dense++;
      if (
        active.some(
          (m) =>
            m.role !== n.role && (m.role === 'melody' || n.role === 'melody') && Math.abs(m.key - n.key) <= 2,
        )
      )
        masked++;
      if (n.role === 'guitar') {
        if (fingers.has(n.string)) {
          changes++;
          handShift += Math.min(1, Math.abs(fingers.get(n.string) - n.fret) / 7);
        }
        fingers.set(n.string, n.fret);
      }
      active.push(n);
    }
    const sourced = notes.filter((n) => n.file !== undefined);
    const ratio = mean(sourced, (n) => Number(n.file === 0));
    const patterns = Array.from({ length: opt.length }, () => []);
    for (const n of melody) patterns[Math.floor(n.beat / 4)].push(Math.round((n.beat % 4) * 4));
    const variety = new Set(patterns.map((p) => p.join(','))).size / opt.length;
    const metrics = {
      clarity: 1 - (masked + dense) / (pitched.length || 1),
      fingering: changes ? 0.4 * (1 - handShift / changes) : 0.32,
      harmony: mean(melody, (n) => (fits(n) ? 1 : accent(n) ? 0 : 0.75)),
      bassFit: bass.length ? mean(bass, (n) => Number(fits(n))) : 1,
      pulse: mean(notes, (n) => {
        const grid = opt.meter === '3/4' || opt.meter === '6/8' || opt.direction?.swing > 0.4 ? 3 : 4;
        return 1 - Math.abs(n.beat * grid - Math.round(n.beat * grid));
      }),
      separation: 1 - crowded / (pitched.length || 1),
      continuity: mean(melody, (n, i) => (i ? 1 - Math.min(1, Math.abs(n.key - melody[i - 1].key) / 12) : 1)),
      balance: 1 - Math.abs(ratio - files[0].weight),
      variety: 1 - Math.abs(variety - 0.6),
      instrumentation: Math.min(1, new Set(notes.map((n) => n.role)).size / (3 + opt.rich * 2)),
      consonance: 1 - clashes / (pitched.length || 1),
      transformation: 1 - Math.abs(mean(melody, (n) => Number(n.original !== n.key)) - opt.change),
    };
    return sum(Object.values(metrics), (x) => x);
  }
  function arrange(seed = 0, prior = null) {
    const length = lengthOf('rewrite');
    const files = modes.rewrite.map((c, i) => analyze(c, i, length));
    const weight = $('balance').valueAsNumber / 100;
    files[0].weight = weight;
    files[1].weight = 1 - weight;
    if ($('autoTempo').checked) {
      $('rewriteBpm').value = suggestedBpm(
        modes.rewrite.map((c) => ({ track: c.track(), bar: c.startBar() })),
        length,
      );
    }
    const bpm = selectedBpm('rewrite');
    const style = $('styleChoice').value;
    const opt = {
      length,
      bpm,
      style,
      bass: $('rewriteBass').value,
      change: $('changeAmount').valueAsNumber / 100,
      rich: $('rich').selectedIndex,
      manual: $('manualParts').checked,
      roles: Object.keys(channels).filter((r) => $('use-' + r).checked),
      keys: $('keyboard').checked,
    };
    const candidates = Array.from({ length: 6 }, (_, v) => compose(files, opt, seed + v))
      .filter((c) => c.notes.length)
      .sort((a, b) => b.score - a.score);
    if (!candidates.length) throw Error('연주할 파트가 없습니다. 구성이나 구간을 바꿔 주세요.');
    $('analysis').textContent = files
      .map(
        (f, i) =>
          '파일 ' +
          (i + 1) +
          ' · ' +
          f.key.name +
          ' · ' +
          f.progression.map(chordName).join(' ') +
          '\n' +
          f.report.join('\n'),
      )
      .join('\n');
    const versions = [];
    const fingerprints = prior ? [musicalProfile.fingerprint(prior)] : [];
    for (const c of candidates) c.fingerprint = musicalProfile.fingerprint(c);
    while (candidates.length && versions.length < 3) {
      const difference = (c) =>
        Math.max(0, ...fingerprints.map((f) => musicalProfile.similarity(c.fingerprint, f)));
      const rank = (c) => c.score - 1.7 * difference(c);
      candidates.sort((a, b) => rank(b) - rank(a));
      const index = candidates.findIndex((c) => difference(c) < 0.94);
      if (index < 0 && versions.length) break;
      const chosen = candidates.splice(Math.max(0, index), 1)[0];
      versions.push(chosen);
      fingerprints.push(chosen.fingerprint);
    }
    return versions;
  }
  return {
    channels,
    arrange,
    analyzeTracks,
    estimateKey,
    estimateChords,
    classify,
    instrumentGroups,
    compose,
    harmony,
    scales,
    triadsFor,
    chordName,
    nearest,
    clamp,
    mean,
  };
})();
const arrange = arrangementEngine.arrange;
