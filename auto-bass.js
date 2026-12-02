// File starts are independent; all candidate times below are relative to the arrangement.
const trackPolicies = new WeakMap();
const sectionPolicies = new Map();

function refreshBassCandidates(file) {
  const box = $('bassCandidates' + file);
  box.replaceChildren();
  for (const track of parts[file].tracks) {
    if (!track.fourFour || !track.notes.some(n => n.channel !== 9)) continue;
    const label = document.createElement('label'), select = document.createElement('select');
    label.append(track.name + ' ', select);
    for (const [name, value] of [['자동 판별','auto'],['후보에 포함','include'],['제외','exclude']]) {
      select.add(new Option(name, value));
    }
    select.onchange = () => { trackPolicies.set(track, select.value); invalidateRewrite(); };
    box.append(label);
  }
}

function showSectionPolicy() {
  const count = Math.ceil($('rewriteLength').valueAsNumber / 2);
  const input = $('bassSection');
  input.max = Number.isSafeInteger(count) && count > 0 ? count : 1;
  const valid = Number.isInteger(input.valueAsNumber) && input.valueAsNumber >= 1 && input.valueAsNumber <= count;
  const start = (input.valueAsNumber - 1) * 2;
  $('sectionRange').textContent = valid ? (start + 1) + '~' + Math.min(start + 2, $('rewriteLength').valueAsNumber) + '마디' : '범위 안의 구간 번호를 입력하세요.';
  $('sectionSource').disabled = !valid;
  $('sectionSource').value = sectionPolicies.get(start) || 'auto';
}

function candidateSections(track, firstBar, length) {
  const windows = new Map(), start = (firstBar - 1) * 4, end = start + length * 4;
  for (const note of track.notes) {
    if (note.beat >= end) break;
    if (note.channel === 9 || note.beat + note.beats <= start) continue;
    const onset = Math.max(0, note.beat - start);
    const stop = Math.min(length * 4, note.beat + note.beats - start);
    for (let section = Math.floor(onset / 8); section * 8 < stop; section++) {
      if (!windows.has(section)) windows.set(section, []);
      const beat = Math.max(section * 8, onset);
      windows.get(section).push({...note, beat, beats:Math.min(stop, section * 8 + 8) - beat});
    }
  }
  return windows;
}

function evaluateBass(material, chords, start, end, ceiling, lastKey, include, melody) {
  let tagged = 0, low = 0, overlaps = 0, soundingUntil = -1;
  for (const n of material) {
    if (n.program >= 32 && n.program <= 39) tagged++;
    if (n.key <= 55) low++;
    if (n.beat < soundingUntil - .08) overlaps++;
    soundingUntil = Math.max(soundingUntil, n.beat + n.beats);
  }
  const count = material.length, isBass = tagged >= count / 2;
  if (!include && !isBass && (low < count * .7 || overlaps > count * .25)) return null;
  const notes = [];
  let fit = 0, weight = 0, melodyIndex = 0, clashes = 0;
  for (const n of pitchedOnsets(material, 1)) {
    const chord = chords[Math.floor(n.beat / 4) % chords.length];
    const strong = Math.abs(n.beat - Math.round(n.beat / 2) * 2) < .08;
    const w = strong ? 3 : 1;
    weight += w;
    if (chord.includes(n.key % 12)) fit += w;
    let key = n.key;
    if (key > 64) continue;
    if (strong && !chord.includes(key % 12)) key = nearestChordKey(key, chord);
    while (key > ceiling) key -= 12;
    while (key < 28) key += 12;
    if (key > ceiling) continue;
    while (melodyIndex < melody.length && melody[melodyIndex].beat + melody[melodyIndex].beats <= n.beat) melodyIndex++;
    const lead = melody[melodyIndex];
    if (strong && lead && lead.beat <= n.beat && [1, 6, 11].includes((lead.key - key) % 12)) clashes += w;
    const last = notes.at(-1);
    if (last && last.key === key && n.beat - last.beat < .25) {
      last.beats = Math.max(last.beats,n.beat + n.beats - last.beat);
      continue;
    }
    if (last) last.beats = Math.min(last.beats, n.beat - last.beat);
    notes.push({...n, role:'bass', key, velocity:Math.round(24 + n.velocity * .55)});
  }
  if (!notes.length) return null;
  const density = material.length / (end - start);
  const coverage = notes.reduce((sum,n) => sum + n.beats, 0) / (end-start);
  const jump = lastKey == null ? 0 : Math.abs(notes[0].key - lastKey);
  const score = (isBass ? 1 : 0) + (3 * fit - clashes) / weight + coverage - Math.max(0,density-2) - jump / 12;
  return {score, notes};
}

function autoBassArrangement(leadNotes, chords, length) {
  const candidates = [], notes = [], sources = [];
  parts.forEach((part, file) => {
    const first = modes.rewrite[file].startBar();
    if (!Number.isSafeInteger(first) || first < 1) throw Error('두 파일의 시작 마디를 1 이상의 정수로 입력하세요.');
    for (const track of part.tracks) {
      const policy = trackPolicies.get(track);
      if (!track.fourFour || policy === 'exclude') continue;
      candidates.push({file, track, include:policy === 'include', sections:candidateSections(track, first, length)});
    }
  });
  const ceilings = new Map(), melodySections = new Map();
  for (const n of leadNotes) {
    for (let s = Math.floor(n.beat / 8); s*8 < Math.min(length*4,n.beat+n.beats); s++) {
      if (!melodySections.has(s)) melodySections.set(s, []);
      melodySections.get(s).push(n);
      ceilings.set(s, Math.min(ceilings.get(s) ?? 52, n.key - 1));
    }
  }
  let previous;
  for (let bar = 0; bar < length; bar += 2) {
    const section = bar / 2, start = bar * 4, end = Math.min(length,bar+2)*4;
    const policy = sectionPolicies.get(bar) || 'auto';
    const ceiling = ceilings.get(section) ?? 52, lastKey = notes.at(-1)?.key;
    let best;
    for (const c of candidates) {
      if (policy !== 'auto' && policy !== String(c.file+1)) continue;
      const material = c.sections.get(section);
      if (!material) continue;
      const result = evaluateBass(material,chords,start,end,ceiling,lastKey,c.include,melodySections.get(section) ?? []);
      if (!result) continue;
      if (policy === "auto" && !c.include && result.score < 0) continue;
      const score = result.score + (previous?.file === c.file ? .35 : 0) + (previous === c ? .1 : 0);
      if (!best || score > best.score) best = {candidate:c, notes:result.notes, score};
    }
    previous = best?.candidate;
    let label = '쉼';
    if (best) {
      for (const n of best.notes) notes.push(n);
      label = '파일 ' + (previous.file+1) + ' (' + previous.track.name + ')';
    } else if (policy !== 'none') {
      for (let beat = start; beat < end; beat += 4) {
        const root = chords[(beat/4) % chords.length][0];
        const options = Array.from({length:25}, (_,i)=>28+i).filter(k=>k<=ceiling && k%12===root);
        if (!options.length) continue;
        const target = notes.at(-1)?.key ?? 36;
        const key = options.reduce((a,b)=>Math.abs(a-target)<=Math.abs(b-target)?a:b);
        notes.push({role:'bass', beat, beats:4, key, velocity:76});
        label = '새 베이스';
      }
    }
    sources.push((bar+1)+'~'+(end/4)+'마디: '+label);
  }
  return {notes,sources};
}
