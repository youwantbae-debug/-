'use strict';
const musicalProfile = (() => {
  const bound = (x) => Math.max(0, Math.min(1, x));
  const avg = (items, fn) => items.reduce((s, n, i) => s + Number(fn(n, i)), 0) / Math.max(1, items.length);
  const off = (n) => Math.abs(n.beat - Math.round(n.beat)) > 0.12;
  function extract(lanes, hist, progression) {
    const programs = Array(128).fill(0),
      melodic = Array(128).fill(0),
      kits = new Map(),
      pulse = new Map(),
      motifs = new Map();
    let total = 0,
      drum = 0,
      sync = 0,
      swing = 0,
      straight = 0,
      accent = 0,
      volume = 0,
      velocity2 = 0,
      hold = 0,
      bass = 0,
      bassHold = 0,
      bassSync = 0,
      poly = 0,
      steps = 0,
      leap = 0,
      register = 0;
    for (const l of lanes) {
      const ns = l.notes;
      const low = l.role === 'Bass' || (l.program >= 32 && l.program <= 39);
      if (l.drum) kits.set(l.program, (kits.get(l.program) || 0) + ns.length);
      else programs[l.program] += Math.sqrt(ns.length);
      if (!l.drum && l.role.includes('Melody')) melodic[l.program] += Math.sqrt(ns.length);
      const signature = [];
      for (const [i, n] of ns.entries()) {
        total++;
        drum += Number(l.drum);
        const f = n.beat % 1;
        if (Math.abs(f - 2 / 3) < 0.055) swing++;
        if (Math.abs(f - 0.5) < 0.055) straight++;
        sync += Number(off(n));
        accent += Number(Math.abs(n.beat - 2 * Math.round(n.beat / 2)) < 0.09);
        volume += n.velocity;
        velocity2 += n.velocity * n.velocity;
        if (l.drum && ![35, 36, 38, 40].includes(n.key)) continue;
        const time = Math.round((n.beat % 4) * 12) / 12;
        if (time < 4) pulse.set(time, (pulse.get(time) || 0) + n.velocity);
        if (l.drum) continue;
        hold += Math.min(3, n.beats);
        register += n.key;
        if (low) {
          bass++;
          bassHold += n.beats;
          bassSync += Number(off(n));
          continue;
        }
        const prev = ns[i - 1];
        if (prev && n.beat - prev.beat < 0.055) {
          poly++;
          continue;
        }
        if (signature.length && n.beat - signature.at(-1).beat < 3) {
          steps++;
          leap += Math.min(12, Math.abs(n.key - signature.at(-1).key));
        }
        signature.push(n);
      }
      for (let i = 0; i + 3 < signature.length; i += 2) {
        const group = signature.slice(i, i + 4);
        if (group.at(-1).beat - group[0].beat > 4) continue;
        const shape = group.map((n) => ({
          interval: n.key - group[0].key,
          time: Math.round((n.beat - group[0].beat) * 12) / 12,
          beats: n.beats,
          velocity: n.velocity,
        }));
        const id = shape.map((n) => n.interval + '/' + n.time).join();
        const item = motifs.get(id) || { count: 0, shape, label: l.label };
        item.count++;
        motifs.set(id, item);
      }
    }
    const pitched = Math.max(1, total - drum);
    const family = (a, b) =>
      programs.slice(a, b).reduce((a, b) => a + b, 0) /
      Math.max(
        1,
        programs.reduce((a, b) => a + b, 0),
      );
    const active = hist.filter((h) => h.some(Boolean));
    const variable = avg(progression, (t, i) => (t && i && t[0] !== progression[i - 1]?.[0] ? 1 : 0));
    const complexity = avg(active, (h) => bound((h.filter((x) => x > Math.max(...h) * 0.22).length - 2) / 5));
    return {
      programs,
      melodic,
      kits: [...kits],
      motifs: [...motifs.values()].sort((a, b) => b.count - a.count).slice(0, 6),
      pulse: [...pulse].sort((a, b) => b[1] - a[1]).slice(0, 8),
      drum: drum / total,
      sync: sync / total,
      swing: swing / (swing + straight + 3),
      accent: accent / total,
      strength: volume / total / 127,
      dynamics: Math.sqrt(Math.max(0, velocity2 / total - (volume / total) ** 2)) / 64,
      hold: hold / pitched,
      register: register / pitched,
      leap: leap / Math.max(1, steps),
      density: total / hist.length,
      poly: poly / pitched,
      bass: bass / total,
      bassHold: bassHold / Math.max(1, bass),
      bassSync: bassSync / Math.max(1, bass),
      guitar: family(24, 32),
      electric: family(26, 32),
      synth: family(80, 104) + family(38, 40),
      strings: family(40, 56),
      confidence: bound(pitched / 20) * bound(active.length / 3),
      variable,
      complexity,
    };
  }
  function random(seed) {
    let state = seed >>> 0;
    return () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
  }
  function direction(files, opt, seed) {
    const rng = random(Math.imul(seed + 11, 2654435761));
    const mix = (fn) => files.reduce((s, f) => s + f.weight * fn(f.profile), 0);
    const p = {};
    for (const k of Object.keys(files[0].profile))
      if (typeof files[0].profile[k] === 'number') p[k] = mix((f) => f[k]);
    const style = opt.style,
      change = opt.change * (0.35 + 0.65 * p.confidence);
    const drive = bound(
      p.drum * 1.1 +
        0.12 * p.accent +
        0.09 * p.dynamics +
        p.sync * 0.4 +
        p.strength * 0.25 +
        Math.min(0.17, p.density / 100) +
        (style === '록' || style === '힙합' ? 0.25 : style === '발라드' ? -0.38 : 0),
    );
    const acoustic = bound(p.strings + p.hold * 0.36 + (style === '발라드' ? 0.4 : 0));
    const electronic = bound(p.synth + (style === '힙합' ? 0.55 : 0));
    const jazz = bound(p.swing + p.complexity * 0.3 + (style === '재즈' ? 0.8 : 0));
    const variation = () => change * (rng() - 0.5);
    const guitar = style === '록' || p.guitar * 1.6 + drive * 0.36 + variation() > 0.56;
    const sparse = p.drum === 0 && p.bass === 0 && p.density < 10 && p.strings < 0.25;
    const broken = p.poly * 0.65 + acoustic * 0.3 + 0.25 + variation() > 0.52;
    const walking = jazz + 0.16 * p.variable + variation() > 0.68;
    const sustain = !walking && p.bassSync < 0.27 && (p.bassHold > 1.15 || acoustic + variation() > 0.68);
    const swing = style === '재즈' ? Math.max(0.78, p.swing) : p.swing;
    const pulse = new Map();
    for (const f of files)
      for (const [t, v] of f.profile.pulse) pulse.set(t, (pulse.get(t) || 0) + v * f.weight);
    const rhythm = [...pulse]
      .filter(([t, w]) => w && t > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2 + opt.rich)
      .map(([t]) => t);
    const programs = {},
      used = new Set();
    function choose(role, choices) {
      const scores = choices
        .filter(([id]) => !used.has(id))
        .map(([id, fit]) => {
          const presence = mix((f) => {
            const melodic = role === 'melody' || role === 'counter';
            return (
              (f.programs[id] / Math.max(...f.programs, 1)) * (melodic ? 0.55 : 1) +
              (melodic ? (0.55 * f.melodic[id]) / Math.max(1, ...f.melodic) : 0)
            );
          });
          const sibling = [...used].some((n) => n >> 3 === id >> 3);
          return [id, fit + presence * (1.6 - change) - 0.35 * sibling + variation() * 0.95];
        });
      const id = scores.sort((a, b) => b[1] - a[1])[0][0];
      programs[role] = id;
      used.add(id);
    }
    const high = bound((p.register - 50) / 20);
    const winds = [
      [73, 0.3 + high * 0.35],
      [65, 0.25 + drive * 0.48],
      [40, 0.32 + acoustic * 0.55],
      [68, 0.24 + acoustic * 0.3],
      [71, 0.34 + p.hold * 0.12],
      [11, 0.48 - p.hold * 0.1],
      [80, 0.22 + electronic],
      [56, 0.13 + drive * 0.48],
    ];
    const sources = [
      ...new Set(
        files.flatMap((f) =>
          f.weight
            ? f.profile.programs.flatMap((w, i) => (w && i < 96 && (i < 32 || i >= 40) ? [i] : []))
            : [],
        ),
      ),
    ];
    choose('melody', [...winds, ...sources.map((id) => [id, 0.32 + (id >= 40 ? 0.16 : 0)])]);
    choose('keys', [
      [0, 0.6 + p.poly],
      [4, 0.34 + jazz * 0.45 + electronic * 0.45],
      [5, 0.32 + electronic * 0.45],
      [16, 0.2 + p.electric],
      [6, 0.1 + acoustic * 0.25],
    ]);
    choose('guitar', [
      [24, 0.4 + acoustic * 0.5],
      [25, 0.48 + p.guitar * 0.25],
      [26, 0.3 + jazz * 0.45],
      [27, 0.3 + drive * 0.36],
      [28, 0.1 + p.sync * 0.72 + (p.hold < 0.4 ? 0.16 : 0)],
      [29, style === '록' ? 1 : 0.12 + p.electric],
      [30, 0.08 + p.electric * 0.7 + (style === '록' ? 0.45 : 0)],
    ]);
    choose('counter', [
      ...winds,
      [42, 0.22 + acoustic * 0.52],
      [0, 0.45],
      [4, 0.24 + electronic * 0.4],
      [24, 0.32 + acoustic * 0.4],
      [27, 0.28 + drive * 0.5],
      [81, 0.15 + electronic * 0.8],
    ]);
    choose('pad', [
      [48, 0.54 + acoustic * 0.4],
      [49, 0.4 + p.hold * 0.2],
      [50, 0.25 + electronic * 0.5],
      [89, 0.33 + electronic * 0.67],
      [92, 0.27 + electronic * 0.5],
    ]);
    choose('bass', [
      [32, 0.38 + acoustic * 0.55 + jazz * 0.3],
      [33, 0.55 + drive * 0.23],
      [34, 0.22 + p.electric + (style === '록' ? 0.45 : 0)],
      [35, 0.27 + jazz * 0.45],
      [36, 0.12 + p.bassSync * 0.7],
      [38, 0.18 + electronic],
      [39, 0.13 + electronic],
    ]);
    if (opt.bass === 'soft') programs.bass = 32;
    const kit = files
      .flatMap((f) => f.profile.kits.map(([id, n]) => [id, n * f.weight]))
      .filter(([id, n]) => n && [0, 8, 16, 24, 25, 32, 40, 48].includes(id))
      .sort((a, b) => b[1] - a[1])[0]?.[0];
    programs.drums =
      kit && change < 0.7
        ? kit
        : electronic > 0.52
          ? 25
          : style === '록'
            ? 16
            : jazz > 0.56
              ? 32
              : acoustic > 0.62
                ? 40
                : drive > 0.73
                  ? 8
                  : 0;
    return {
      ...p,
      sparse,
      programs,
      drive,
      acoustic,
      electronic,
      guitar,
      broken,
      walking,
      sustain,
      swing,
      change,
      rhythm: [0, ...rhythm].sort((a, b) => a - b),
      drums: p.drum > 0 || (opt.manual && opt.roles?.includes('drums')),
      phase: rng(),
      shift: rng() < 0.5 ? -1 : 1,
    };
  }
  function fingerprint(result) {
    const pitch = [],
      rhythm = [],
      voices = new Set(),
      bars = new Map();
    let prev;
    for (const n of result.notes) {
      voices.add(n.role + '/' + n.program);
      if (n.role === 'melody') {
        pitch.push(prev === undefined ? 0 : n.key - prev);
        prev = n.key;
      }
      const b = Math.floor(n.beat / 4);
      if (!bars.has(b)) bars.set(b, new Set());
      bars.get(b).add(n.role);
      rhythm.push(n.role + '/' + Math.round(n.beat * 12));
    }
    return [
      pitch,
      rhythm,
      result.symbols,
      [...voices].sort(),
      result.sections?.map((s) => s.title + s.size) || [...bars.values()].map((s) => [...s].sort().join()),
    ];
  }
  function similarity(a, b) {
    if (!a || !b) return 0;
    return avg(a, (seq, i) => {
      const other = b[i];
      if (!seq.length && !other.length) return 1;
      if (i === 1 || i === 3) {
        const items = new Set(other);
        return seq.filter((x) => items.has(x)).length / Math.max(seq.length, other.length);
      }
      return seq.filter((x, j) => x === other[j]).length / Math.max(seq.length, other.length);
    });
  }
  function performance(notes) {
    const kicks = notes.filter((n) => n.channel === 9 && [35, 36].includes(n.key));
    const times = new Set(kicks.map((n) => Math.round(n.beat * 8)));
    const bass = notes.filter((n) => n.role === 'bass');
    const line = notes.filter((n) => n.role === 'melody');
    const steps = avg(line, (n, i) => (i ? Number(Math.abs(n.key - line[i - 1].key) <= 5) : 1));
    const resolved = avg(line, (n, i) => {
      if (!i) return true;
      const jump = n.key - line[i - 1].key;
      const answer = line[i + 1]?.key - n.key;
      return Math.abs(jump) < 7 || (jump * answer < 0 && Math.abs(answer) <= 3);
    });
    const pocket = times.size && bass.length ? avg(bass, (n) => times.has(Math.round(n.beat * 8))) : 0.5;
    const contour = new Set(line.map((n, i) => (i ? n.key - line[i - 1].key : 0)));
    return 0.3 * steps + 0.25 * resolved + 0.36 * pocket + 0.32 * bound(contour.size / 7);
  }
  return { extract, direction, random, fingerprint, similarity, performance };
})();
