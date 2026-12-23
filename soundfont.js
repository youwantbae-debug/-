// Sample player for the bundled TimGM6mb SF2. SF2 chunk offsets are little-endian.
function readSoundFont(bytes, context) {
  const view = new DataView(bytes);
  const tag = offset => String.fromCharCode(...new Uint8Array(bytes, offset, 4));
  const word = offset => view.getUint16(offset, true);
  const long = offset => view.getUint32(offset, true);
  if (tag(0) !== 'RIFF' || tag(8) !== 'sfbk') throw Error('SF2 파일 형식을 확인하세요.');
  const tables = {};
  function scan(start, end) {
    for (let p = start; p + 8 <= end;) {
      const size = long(p + 4), data = p + 8;
      if (data + size > end) throw Error('SoundFont 데이터가 잘렸습니다.');
      if (tag(p) === 'LIST') scan(data + 4, data + size);
      else tables[tag(p)] = {data, size};
      p = data + size + size % 2;
    }
  }
  scan(12, bytes.byteLength);
  function zones(table, first, last) {
    const bag = tables[table + 'bag'].data, gen = tables[table + 'gen'].data;
    const items = [];
    for (let i = first; i < last; i++) {
      const zone = {};
      for (let j = word(bag + i * 4); j < word(bag + (i + 1) * 4); j++) {
        const p = gen + 4 * j;
        zone[word(p)] = view.getInt16(p + 2, true);
      }
      items.push(zone);
    }
    return items;
  }
  const presets = new Map(), buffers = new Map();
  const {data, size} = tables.phdr;
  for (let p = data; p + 38 < data + size; p += 38) {
    const regions = [];
    for (const preset of zones('p', word(p + 24), word(p + 62))) {
      if (preset[41] === undefined) continue;
      const inst = tables.inst.data + preset[41] * 22;
      let global = {};
      for (const zone of zones('i', word(inst + 20), word(inst + 42))) {
        if (zone[53] === undefined) global = zone;
        else regions.push({...global, ...zone});
      }
    }
    presets.set(word(p + 22) * 128 + word(p + 20), regions);
  }
  function sample(id) {
    if (buffers.has(id)) return buffers.get(id);
    const h = tables.shdr.data + id * 46, start = long(h + 20), rate = long(h + 36);
    const pcm = new Int16Array(bytes, tables.smpl.data + start * 2, long(h + 24) - start);
    const buffer = context.createBuffer(1, pcm.length, rate);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) channel[i] = pcm[i] / 32768;
    const rms = Math.sqrt(channel.reduce((total,x) => total+x*x,0) / channel.length);
    const result = {buffer, rms, rate, loopStart: long(h + 28) - start, loopEnd: long(h + 32) - start,
      pitch: view.getUint8(h + 40), correction: view.getInt8(h + 41)};
    buffers.set(id, result);
    return result;
  }
  function play(note, time, destination, fallback=false) {
    const regions = presets.get((note.channel===9?128*128:0)+(note.program??0)) || [];
    const sources = [];
    const guitar = note.arranged && note.channel !== 9 && note.program >= 24 && note.program <= 30;
    for (const z of regions) {
      const range = z[43] ?? 0x7f00;
      const velocityRange = z[44] ?? 0x7f00;
      if (note.velocity < (velocityRange & 255) || note.velocity > (velocityRange >>> 8)) continue;
      if (note.key < (range & 255) || note.key > (range >>> 8)) continue;
      const s = sample(z[53]), src = context.createBufferSource();
      src.buffer = s.buffer;
      const cents = (note.key - (z[58] ?? s.pitch)) * (z[56] ?? 100) +
        (z[51] || 0) * 100 + (z[52] || 0) + s.correction;
      src.playbackRate.value = 2 ** (cents / 1200);
      for (const [seconds, shift] of note.bends || []) {
        const relative = Math.max(0, seconds - (note.bendOffset || 0));
        if (relative < note.duration) src.detune.setValueAtTime(shift * 100 / 3, time + relative);
      }
      if (z[54] & 1) {
        src.loopStart = (s.loopStart + (z[2] || 0)) / s.rate;
        src.loopEnd = (s.loopEnd + (z[3] || 0)) / s.rate;
        src.loop = src.loopStart >= 0 && src.loopEnd > src.loopStart && src.loopEnd <= s.buffer.duration;
      }
      const gain = context.createGain(), pan = context.createStereoPanner();
      pan.pan.value = Math.max(-1, Math.min(1, (z[17] || 0) / 500));
      // TimGM guitar loops repeat only a few milliseconds of the waveform.
      // Follow the SF2 modulation envelope with a gentle floor to retain pick detail.
      const filter = guitar && z[8] !== undefined ? context.createBiquadFilter() : null;
      if (filter) {
        filter.type = 'lowpass';
        filter.Q.value = -3;
        const hz = level => Math.min(context.sampleRate*.45, Math.max(2900,
          8.176 * 2 ** ((z[8] + (z[11] || 0)*level)/1200)));
        const start = time + 2 ** ((z[27] ?? -12000)/1200);
        filter.frequency.setValueAtTime(hz(1),time);
        filter.frequency.setValueAtTime(hz(1),start);
        filter.frequency.exponentialRampToValueAtTime(hz(1-(z[29]||0)/1000),
          start + 2 ** ((z[28] ?? -12000)/1200));
        src.connect(filter).connect(gain);
      } else src.connect(gain);
      gain.connect(pan).connect(destination);
      const trim = note.arranged ? Math.max(.55, Math.min(2, .13 / (s.rms || .13))) : 1;
      const peak = trim * Math.max(.00001, .65 * (note.velocity / 127) ** 1.6 * 10 ** (-(z[48] || 0) / 200));
      const attack = Math.max(note.arranged ? .004 : 0, 2 ** ((z[34] ?? -12000) / 1200));
      const hold = 2 ** ((z[35] ?? -12000) / 1200);
      const decay = 2 ** ((z[36] ?? -12000) / 1200);
      const sustain = peak * 10 ** (-(z[37] || 0) / 200);
      const release = Math.max(.015, Math.min(guitar ? (note.stroke==='cut' ? .045 : .16) : 3, 2 ** ((z[38] ?? -12000) / 1200)));
      const d = note.duration;
      gain.gain.setValueAtTime(0, time);
      gain.gain.linearRampToValueAtTime(peak * Math.min(1, d / attack), time + Math.min(d, attack));
      if (d > attack) gain.gain.setValueAtTime(peak, time + Math.min(d, attack + hold));
      if (d > attack + hold) {
        const fraction = Math.min(1, (d - attack - hold) / decay);
        if (guitar) {
          // SF2 volume decay is a rate in dB, not linear amplitude interpolation.
          const elapsed = d - attack - hold;
          const db = Math.min((z[37] || 0)/10, 100*fraction);
          const tail = note.program >= 29 ? 1.6 : note.program === 28 ? 16 : 4;
          gain.gain.exponentialRampToValueAtTime(peak * 10 ** (-Math.max(db,tail*elapsed)/20), time+d);
        } else gain.gain.linearRampToValueAtTime(peak + (sustain - peak) * fraction, time + attack + hold + decay * fraction);
      }
      gain.gain.setTargetAtTime(0, time + d, release / 5);
      src.onended = () => { src.disconnect(); filter?.disconnect(); gain.disconnect(); pan.disconnect(); };
      src.start(time);
      src.stop(time + d + release);
      sources.push(src);
    }
    if (!sources.length && !fallback) {
      const program = ({bass:33,guitar:note.program===25?24:25,pad:48,counter:11,melody:73})[note.role] ?? 0;
      return play({...note,program,velocity:Math.max(1,Math.round(note.velocity*.72))},time,destination,true);
    }
    return sources;
  }
  return {play};
}

let soundFontPromise;
function loadSoundFont(context) {
  if (!soundFontPromise) {
    const status = document.getElementById('soundStatus');
    status.textContent = '악기 소리 불러오는 중…';
    soundFontPromise = fetch(new URL('./assets/TimGM6mb.sf2', document.baseURI)).then(async response => {
      if (!response.ok) throw Error('HTTP ' + response.status);
      const bank = readSoundFont(await response.arrayBuffer(), context);
      status.textContent = '';
      return bank;
    }).catch(error => {
      soundFontPromise = null;
      status.textContent = '악기 소리를 열 수 없어요 (' + error.message + '). 연결을 확인하고 다시 재생하세요.';
      throw Error(status.textContent);
    });
  }
  return soundFontPromise;
}
