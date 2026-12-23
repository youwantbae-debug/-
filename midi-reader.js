'use strict';
function parseMidi(buffer) {
  const view = new DataView(buffer);
  let pos = 0, limit = view.byteLength;
  function number(size) {
    if (pos + size > limit) throw Error('MIDI 데이터가 잘렸습니다.');
    const value = size === 1 ? view.getUint8(pos)
      : size === 2 ? view.getUint16(pos) : view.getUint32(pos);
    pos += size;
    return value;
  }
  function variable() {
    let value = 0;
    for (let i = 0; i < 4; i++) {
      const byte = number(1);
      value = value * 128 + (byte & 127);
      if (!(byte & 128)) return value;
    }
    throw Error('MIDI 이벤트 길이가 올바르지 않습니다.');
  }
  if (number(4) !== 0x4d546864) throw Error('표준 MIDI 파일을 선택하세요.');
  const header = number(4);
  if (header < 6 || header + 8 > limit) throw Error('MIDI 헤더가 올바르지 않습니다.');
  const format = number(2), count = number(2), ppqn = number(2);
  if (format > 1 || !ppqn || ppqn & 32768) {
    throw Error('박 기반 MIDI 형식 0 또는 1을 열어 주세요.');
  }
  pos = header + 8;
  const tempos = [{ tick: 0, value: 500000 }];
  const tracks = [];
  const programs = Array.from({length: 16}, () => []);
  let fourFour = true;
  const meters = [];
  for (let tr = 0; tr < count; tr++) {
    if (number(4) !== 0x4d54726b) throw Error('MIDI 트랙을 읽을 수 없습니다.');
    const size = number(4);
    limit = pos + size;
    if (limit > view.byteLength) throw Error('MIDI 트랙이 잘렸습니다.');
    const active = new Map(), notes = [];
    let tick = 0, running = 0, name = '';
    while (pos < limit) {
      tick += variable();
      let status = number(1);
      if (status < 128) {
        if (!running) throw Error('MIDI 상태 바이트가 없습니다.');
        pos--;
        status = running;
      } else if (status < 240) running = status;
      if (status === 255 || status === 240 || status === 247) {
        const type = status === 255 ? number(1) : -1;
        if (status !== 255) running = 0;
        const length = variable();
        const end = pos + length;
        if (end > limit) throw Error('MIDI 이벤트가 잘렸습니다.');
        if (type === 3) {
          name = new TextDecoder().decode(new Uint8Array(buffer, pos, length))
            .replaceAll('\0', '').trim();
        }
        if (type === 81 && length === 3) {
          const value = number(1) * 65536 + number(1) * 256 + number(1);
          if (value > 0) tempos.push({ tick, value });
        }
        if (type === 88 && length >= 2) {
          const numerator = number(1), denominator = number(1);
          meters.push({beat:tick/ppqn, numerator, denominator:2 ** denominator});
          fourFour = fourFour && numerator === 4 && denominator === 2;
        }
        pos = end;
        if (type === 47) break;
        continue;
      }
      const kind = status >> 4, channel = status & 15;
      if (kind < 8 || kind > 14) throw Error('지원하지 않는 MIDI 이벤트입니다.');
      const key = number(1), velocity = kind === 12 || kind === 13 ? 0 : number(1);
      if (key > 127 || velocity > 127) throw Error('MIDI 음표 정보가 올바르지 않습니다.');
      if (kind === 12) programs[channel].push({tick, order: pos, program: key});
      const id = channel * 128 + key;
      if (kind === 14 && ['Basic Pitch','Vocal Melody','Bass','Accompaniment'].includes(name.split(' [MR:')[0]) && active.size === 1) {
        const shift = ((velocity * 128 + key) - 8192) * 6 / 8192;
        for (const queue of active.values()) {
          const note = queue[0];
          if (note?.channel === channel) (note.bends ??= []).push([tick, shift]);
        }
      }
      if (kind === 9 && velocity) {
        const note = { tick, order: pos, end: tick + 1, channel, key, velocity };
        notes.push(note);
        if (!active.has(id)) active.set(id, []);
        active.get(id).push(note);
      } else if (kind === 8 || kind === 9) {
        const queue = active.get(id);
        const note = queue?.shift();
        if (note) note.end = Math.max(note.tick + 1, tick);
        if (!queue?.length) active.delete(id);
      }
    }
    pos = limit;
    limit = view.byteLength;
    if (notes.length) tracks.push({ endTick: tick, name: name || `트랙 ${tr + 1}`, notes });
  }

  tempos.sort((a, b) => a.tick - b.tick);
  let seconds = 0, lastTick = 0, rate = .5 / ppqn;
  for (const tempo of tempos) {
    seconds += (tempo.tick - lastTick) * rate;
    lastTick = tempo.tick;
    rate = tempo.value / 1e6 / ppqn;
    Object.assign(tempo, { seconds, rate });
  }
  function tempoAt(field, value) {
    let low = 0, high = tempos.length;
    while (low + 1 < high) {
      const mid = (low + high) >> 1;
      if (tempos[mid][field] <= value) low = mid;
      else high = mid;
    }
    return tempos[low];
  }
  function beatTime(beat) {
    const tick = beat * ppqn, t = tempoAt('tick', tick);
    return t.seconds + (tick - t.tick) * t.rate;
  }
  function timeBeat(time) {
    const t = tempoAt('seconds', time);
    return (t.tick + (time - t.seconds) / t.rate) / ppqn;
  }
  for (const events of programs) events.sort((a,b) => a.tick - b.tick || a.order - b.order);
  return tracks.map(track => {
    const cursors = Array(16).fill(0);
    let endBeat = track.endTick / ppqn;
    for (const note of track.notes) {
      const changes = programs[note.channel];
      let i = cursors[note.channel];
      while (i < changes.length && (changes[i].tick < note.tick ||
        (changes[i].tick === note.tick && changes[i].order < note.order))) i++;
      cursors[note.channel] = i;
      note.program = changes[i - 1]?.program ?? 0;
      note.beat = note.tick / ppqn;
      note.beats = (note.end - note.tick) / ppqn;
      note.start = beatTime(note.beat);
      if (note.bends) note.bends = note.bends.map(([tick, shift]) => [beatTime(tick / ppqn) - note.start, shift]);
      note.duration = beatTime(note.end / ppqn) - note.start;
      endBeat = Math.max(endBeat, note.end / ppqn);
    }
    return { ...track, tempos, meters, fourFour, beatTime, timeBeat, endBeat, ppqn };
  });
}
