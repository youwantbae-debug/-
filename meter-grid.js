'use strict';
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
