'use strict';
// Shared by the clip composer and the song worker. Times stay on the MIDI export grid.
const ensemble = (() => {
  const tuning = [40, 45, 50, 55, 59, 64];
  const tick = (t) => Math.round(t * 960) / 960;
  const end = (n) => n.beat + n.beats;
  const overlap = (a, b) => Math.min(end(a), end(b)) - Math.max(a.beat, b.beat);
  const cache = new Map();
  // Contiguous strings, at most four stopped notes and a four-fret hand position.
  function shapes(chord) {
    const id = chord.join();
    if (cache.has(id)) return cache.get(id);
    const result = [];
    function extend(string, hand, low = 13, high = 0, fingers = 0) {
      if (hand.length >= 2 && new Set(hand.map((n) => n.key % 12)).size >= 2) result.push(hand);
      if (string === 6 || hand.length === 5) return;
      for (let fret = 0; fret <= 12; fret++) {
        const key = tuning[string] + fret;
        if (key <= (hand.at(-1)?.key ?? 0) || !chord.includes(key % 12)) continue;
        const min = fret ? Math.min(low, fret) : low,
          max = Math.max(high, fret);
        if (max - min > 3 || (fret && fingers >= 4)) continue;
        extend(string + 1, [...hand, { key, string, fret }], min, max, fingers + Number(fret > 0));
      }
    }
    for (let i = 0; i < 5; i++) extend(i, []);
    cache.set(id, result);
    return result;
  }
  const distance = (k, keys) => Math.min(12, ...keys.map((x) => Math.abs(x - k)));
  function grip(chord, next, parts, last, count, power) {
    const tones = power ? [chord[0], chord[2]] : chord;
    let best,
      cost = Infinity;
    const bass = parts.filter((n) => n.role === 'bass');
    const line = parts.filter((n) => n.role === 'melody' && n.beats > 0.3);
    for (const hand of shapes(tones)) {
      const bottom = hand[0].key;
      const pcs = new Set(hand.map((n) => n.key % 12));
      let score = 2 * Math.abs(count - hand.length) + 3 * (tones.length - pcs.size);
      if (bottom % 12 !== chord[0]) score += power ? 12 : bass.length ? 0.45 : 2;
      if (bass.some((n) => bottom - n.key < 6)) score += 4;
      for (const { key, string, fret } of hand) {
        const prev = last.find((n) => n?.string === string);
        score +=
          fret * 0.075 +
          (fret ? 0 : -0.25) +
          (prev?.key === key ? -0.45 : prev?.key ? Math.abs(prev.key - key) * 0.16 : 0.2);
        if (next?.includes(key % 12)) score -= 0.22;
        if (line.some((n) => Math.abs(n.key - key) < 2)) score += 1.3;
        if (key > 69) score += 0.6;
      }
      if (score < cost) {
        best = hand;
        cost = score;
      }
    }
    return best;
  }
  function guitar(events, parts, plan, last) {
    if (!events.length) return [];
    const { chord, next, d, energy, bar, bpm, factor, seed } = plan;
    const program = events[0].program;
    const distorted = program === 29 || program === 30;
    const power = distorted && (chord[2] - chord[0] + 12) % 12 === 7;
    const busy = parts.filter((n) => n.role === 'melody').length > 6;
    const nylon = program === 24;
    const count = power ? 3 : busy || events[0].answer ? 3 : energy > 0.86 && !d.sparse ? 5 : 4;
    const hand = grip(chord, next, parts, last, count, power);
    if (!hand) return [];
    last.splice(0, last.length, ...hand);
    const output = [];
    const beatsPerSecond = bpm / (60 * factor);
    const picking = !distorted && program !== 28 && (nylon || d.broken || d.acoustic > 0.55);
    const strokes = [];
    for (const n of events) if (!strokes.length || n.beat - strokes.at(-1).beat > 0.09) strokes.push(n);
    for (const [i, n] of strokes.entries()) {
      const gap = (strokes[i + 1]?.beat ?? 4 * (bar + 1)) - n.beat;
      const up = n.beat % 1 >= 0.42 && n.beat % 1 < 0.89;
      const cut = program === 28 || (!nylon && up && (d.sync > 0.35 || gap < 0.54));
      const riff = n.answer || (distorted && up && d.drive > 0.56);
      const pick = picking && strokes.length > 1;
      const index = (i + bar + seed) % hand.length;
      let strings = up ? hand.slice(-3).reverse() : hand;
      if (riff) strings = [hand[index]];
      else if (pick) strings = nylon && i === 0 ? [hand[0], hand.at(-1)] : [hand[i === 0 ? 0 : index]];
      const step = pick
        ? 0
        : Math.min(
            (gap * 0.42) / strings.length,
            beatsPerSecond * (cut ? 0.006 : distorted ? 0.009 : up ? 0.011 : 0.019 - 0.006 * d.drive),
          );
      const ring = cut
        ? 0.115 * beatsPerSecond
        : pick
          ? Math.max(n.beats, 1.1)
          : Math.min(gap * 0.94, Math.max(n.beats, distorted ? 0.38 : 0.72));
      for (const [j, pos] of strings.entries()) {
        const beat = tick(n.beat + j * step);
        const beats = tick(Math.min(4 * (bar + 1) - beat, ring - j * step));
        if (beats < 0.035) continue;
        const accent = (up ? 0.84 : 1) * (1 - 0.052 * j) * (distorted ? 0.9 : nylon ? 0.94 : 1);
        output.push({
          ...n,
          ...pos,
          beat,
          beats,
          velocity: Math.max(1, Math.round(n.velocity * accent)),
          stroke: riff ? 'riff' : pick ? (nylon ? 'finger' : 'pick') : cut ? 'cut' : up ? 'up' : 'down',
        });
      }
    }
    return output;
  }

  // A strong or sustained minor second needs space unless it belongs to the harmony
  // or resolves by step. Brief passing notes still follow the source contour.
  function conflict(n, m, chord) {
    const duration = overlap(n, m);
    if (duration < 0.001) return 0;
    const gap = Math.abs(n.key - m.key);
    if (!gap) return 6;
    if (m.role === 'bass' && n.key - m.key < 5) return 6;
    if (duration < 0.32 && Math.abs(n.beat - Math.round(n.beat)) > 0.09) return 0;
    if ([1, 11].includes(gap % 12)) {
      if (gap > 1 && (m.resolves || n.resolves || [m, n].every((x) => chord.includes(x.key % 12))))
        return 0.4;
      return 4;
    }
    return gap <= 2 && duration > 0.4 ? 1.5 : 0;
  }

  function balance(notes, chords, opt) {
    const bars = chords.map(() => []);
    for (const n of notes) bars[Math.floor(n.beat / 4)].push(n);
    const out = [],
      hand = [],
      voices = new Map();
    let movement = 0,
      steps = 0;
    for (const [bar, events] of bars.entries()) {
      events.sort((a, b) => a.beat - b.beat);
      if (opt.edit && (bar < opt.edit.start || bar >= opt.edit.end)) {
        out.push(...events);
        for (const n of events)
          if (n.role === 'guitar') {
            const i = hand.findIndex((p) => p.string === n.string);
            if (i < 0) hand.push(n);
            else hand[i] = n;
          }
        for (const role of ['keys', 'pad', 'counter'])
          voices.set(
            role,
            events.filter((n) => n.role === role).map((n) => n.key),
          );
        continue;
      }
      const chord = chords[bar],
        next = chords[bar + 1],
        energy = opt.energies[bar];
      const parts = events.filter((n) => n.role !== 'guitar');
      const attacks = events.filter((n) => n.role === 'guitar');
      const plan = { ...opt, chord, next, energy, bar };
      const lead = parts.filter((n) => n.role === 'melody');
      const kicks = parts.filter((n) => n.role === 'drums' && [35, 36].includes(n.key));
      for (const [i, n] of lead.entries()) {
        const to = lead[i + 1];
        if (to && Math.abs(n.key - to.key) <= 2 && chord.includes(to.key % 12) && to.beat - end(n) < 0.18)
          n.resolves = true;
      }
      // Pull nearby attacks into the same pocket without quantizing intentional offbeats.
      for (const n of [...parts, ...attacks]) {
        const anchors =
          n.role === 'bass' ? kicks : ['keys', 'guitar'].includes(n.role) ? [...kicks, ...lead] : [];
        const anchor = anchors.find((m) => Math.abs(m.beat - n.beat) < 0.08);
        if (anchor && n.beats > 0.13 && n.beat % 2 !== 0) {
          const delta = tick((anchor.beat - n.beat) * 0.65);
          n.beat = tick(n.beat + delta);
          n.beats = tick(n.beats - delta);
        }
      }
      // Keep the root on downbeats. Shorten long clashes on weaker bass
      // attacks or move to a nearby chord tone, preserving approaches to the next root.
      for (const n of parts.filter((n) => n.role === 'bass' && n.beat % 2 !== 0)) {
        const held = lead.filter((m) => overlap(m, n) > 0.45 && !m.resolves);
        const clashes = (k) => held.some((m) => [1, 11].includes(Math.abs(k - m.key) % 12));
        if (!clashes(n.key)) continue;
        const alternate = [0, 1, 2, 3, 4, 5]
          .flatMap((i) => [n.key - i, n.key + i])
          .find((k) => k >= 28 && k <= 46 && chord.includes(k % 12) && !clashes(k));
        if (alternate !== undefined) n.key = alternate;
        else n.beats = tick(0.38);
      }
      const accepted = parts.filter((n) => ['melody', 'bass', 'drums'].includes(n.role));
      const played = guitar(attacks, parts, plan, hand);
      const nextVoices = new Map();
      for (const role of ['guitar', 'keys', 'counter', 'pad']) {
        const prev = voices.get(role) || [],
          current = [];
        const candidates = role === 'guitar' ? played : parts.filter((n) => n.role === role);
        for (const n of candidates) {
          const others = accepted.filter((m) => m.channel !== 9 && m.role !== role && overlap(n, m) > 0.001);
          const crowded = others.filter((m) => m.beat <= n.beat + 0.08).length;
          if (role === 'pad' && crowded >= 6) continue;
          if (
            role === 'keys' &&
            others.some((m) => m.role === 'guitar' && Math.abs(m.beat - n.beat) < 0.09) &&
            crowded >= 4
          )
            continue;
          const original = n.key;
          const options = [original];
          if (role !== 'guitar') {
            const lo = role === 'keys' ? 48 : 55,
              hi = role === 'pad' ? 76 : 73;
            for (let k = lo; k <= hi; k++)
              if (k % 12 === original % 12 || (role === 'pad' && chord.includes(k % 12))) options.push(k);
          }
          let best = Infinity,
            pitch;
          for (const key of options) {
            n.key = key;
            if (current.some((m) => m.key === key && Math.abs(m.beat - n.beat) < 0.025)) continue;
            const loss =
              others.reduce((s, m) => s + conflict(n, m, chord), 0) +
              0.055 * Math.abs(key - original) +
              (prev.length ? 0.12 * distance(key, prev) : 0);
            if (loss < best) {
              best = loss;
              pitch = key;
            }
          }
          n.key = pitch ?? original;
          if (best >= 3.8) {
            const first = others.filter((m) => conflict(n, m, chord) >= 3).sort((a, b) => a.beat - b.beat)[0];
            if (first && first.beat - n.beat > 0.24) n.beats = tick(first.beat - n.beat - 0.025);
            else if (!first || !first.resolves || role === 'counter' || n.key === first.key) continue;
          }
          if (crowded >= 4) n.velocity = Math.max(1, Math.round(n.velocity * 0.87));
          current.push(n);
          accepted.push(n);
          if (prev.length && role !== 'counter') {
            movement += distance(n.key, prev);
            steps++;
          }
        }
        if (current.length)
          nextVoices.set(
            role,
            current.map((n) => n.key),
          );
      }
      for (const [role, keys] of nextVoices) voices.set(role, keys);
      out.push(...accepted);
    }
    return { notes: out, leading: steps ? 1 - movement / (12 * steps) : 0.5 };
  }
  return { balance, shapes };
})();
