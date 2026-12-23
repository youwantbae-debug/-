'use strict';
// Hann-windowed radix-2 FFT. Reuse tables and scratch buffers across frames.
function spectrum(size) {
  const re = new Float64Array(size),
    im = new Float64Array(size);
  const rev = new Uint16Array(size);
  const cos = re.map((_, i) => Math.cos((2 * Math.PI * i) / size));
  const sin = re.map((_, i) => -Math.sin((2 * Math.PI * i) / size));
  const mag = new Float64Array(size / 2);
  for (let i = 1; i < size; i++) rev[i] = (rev[i >> 1] >> 1) | (((i & 1) * size) / 2);
  return (samples, offset) => {
    im.fill(0);
    for (let i = 0; i < size; i++) re[rev[i]] = (samples[offset + i] || 0) * (0.5 - 0.5 * cos[i]);
    for (let half = 1; half < size; half *= 2) {
      const step = size / (2 * half);
      for (let b = 0; b < size; b += 2 * half)
        for (let j = b, k = 0; j < b + half; j++, k += step) {
          const a = j + half,
            x = cos[k] * re[a] - sin[k] * im[a],
            y = sin[k] * re[a] + cos[k] * im[a];
          re[a] = re[j] - x;
          im[a] = im[j] - y;
          re[j] += x;
          im[j] += y;
        }
    }
    for (let i = 0; i < mag.length; i++) mag[i] = Math.sqrt(re[i] ** 2 + im[i] ** 2) / size;
    return mag;
  };
}
const zeros = (n) => Array(n).fill(0);
const sum = (a) => a.reduce((x, y) => x + y, 0);
const unit = (a) => {
  const total = sum(a);
  return a.map((x) => (total ? x / total : 0));
};
const round = (x) => Math.round(x * 10000) / 10000;
const profiles = [
  [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
  [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],
];
function harmony(v, triad = false) {
  if (!sum(v)) return null;
  const options = [];
  for (let root = 0; root < 12; root++)
    for (let minor = 0; minor < 2; minor++) {
      const template = triad
        ? zeros(12).map((_, i) => ([0, minor ? 3 : 4, 7].includes(i) ? 1 : 0))
        : profiles[minor];
      const mean = sum(template) / 12;
      let dot = 0,
        xx = 0,
        yy = 0;
      for (let j = 0; j < 12; j++) {
        const x = v[(j + root) % 12] - 1 / 12,
          y = template[j] - mean;
        dot += x * y;
        xx += x * x;
        yy += y * y;
      }
      if (xx > 1e-8) options.push({ root, minor, fit: dot / Math.sqrt(xx * yy) });
    }
  options.sort((a, b) => b.fit - a.fit);
  const best = options[0];
  if (!best || best.fit < (triad ? 0.48 : 0.37) || best.fit - options[1].fit < 0.015) return null;
  return { key: best.root, mode: best.minor ? 'minor' : 'major', strength: round(best.fit) };
}
// Period from adjacent and skipped onset intervals. Do not infer beats from silence.
function pulse(times, step) {
  if (times.length < 5) return null;
  const votes = zeros(201);
  for (let i = 1; i < times.length; i++)
    for (let j = 1; j <= 4 && i >= j; j++) {
      let bpm = 60 / (times[i] - times[i - j]);
      let weight = 1 / j;
      while (bpm > 200) {
        bpm /= 2;
        weight *= 0.78;
      }
      if (bpm < 50) continue;
      const width = Math.max(2, (bpm * bpm * step) / 60);
      for (let k = Math.max(50, Math.floor(bpm - width)); k <= Math.min(200, bpm + width); k++)
        votes[k] += weight * Math.max(0, 1 - Math.abs(k - bpm) / width);
    }
  const peak = Math.max(...votes);
  if (peak < times.length * 0.09) return null;
  const period = 60 / votes.indexOf(peak),
    intervals = [];
  for (let i = 1; i < times.length; i++) {
    const gap = times[i] - times[i - 1],
      multiples = Math.round(gap / period);
    if (multiples && Math.abs(gap - period * multiples) < Math.max(0.04, step * 2))
      intervals.push(gap / multiples);
  }
  const dt = intervals.length ? sum(intervals) / intervals.length : period;
  return round(60 / dt);
}
function analyze(samples, sr, fast, progress) {
  const n = 4096,
    hop = fast ? 1024 : 512,
    step = hop / sr,
    fft = spectrum(n);
  const duration = samples.length / sr,
    wave = zeros(900),
    bands = zeros(3),
    bins = zeros(48);
  const blocks = Array.from({ length: Math.ceil(duration / 2) }, () => ({
    power: 0,
    count: 0,
    chroma: zeros(12),
  }));
  let power = 0,
    peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]),
      b = blocks[Math.floor(i / (sr * 2))],
      k = Math.floor((i * wave.length) / samples.length);
    power += a * a;
    b.power += a * a;
    b.count++;
    wave[k] = Math.max(wave[k], a);
    peak = Math.max(peak, a);
  }
  if (!Number.isFinite(power) || power < samples.length * 1e-12)
    throw Error('분석할 수 있는 신호가 없습니다.');
  const mel = (f) => 2595 * Math.log10(1 + f / 700);
  const filters = zeros(n / 2).map((_, k) => (27 * mel((k * sr) / n)) / mel(sr / 2));
  const previous = new Float64Array(n / 2),
    flux = [],
    chroma = zeros(12),
    mfcc = zeros(13);
  let centroid = 0,
    rolloff = 0,
    frames = 0;
  for (let start = 0; start < samples.length; start += hop) {
    if (!(flux.length % 100)) progress(Math.floor((95 * start) / samples.length));
    const mag = fft(samples, start),
      bank = zeros(26);
    let mass = 0,
      moment = 0,
      energy = 0,
      rise = 0;
    const block = blocks[Math.min(blocks.length - 1, Math.floor((start + n / 2) / (sr * 2)))];
    for (let k = 1; k < mag.length; k++) {
      const m = mag[k],
        p = m * m,
        f = (k * sr) / n;
      energy += p;
      mass += m;
      moment += m * f;
      rise += Math.max(0, m - previous[k]);
      previous[k] = m;
      bins[Math.min(47, Math.floor((filters[k] * 48) / 27))] += p;
      bands[f < 250 ? 0 : f < 2000 ? 1 : 2] += p;
      const l = Math.floor(filters[k]),
        w = filters[k] - l;
      if (l > 0) bank[l - 1] += p * (1 - w);
      if (l < 26) bank[l] += p * w;
      if (f > 65 && f < 2000 && m > 1e-5 && m > mag[k - 1] && m >= mag[k + 1]) {
        const shift = (0.5 * (mag[k - 1] - mag[k + 1])) / (mag[k - 1] - 2 * m + mag[k + 1]);
        const pc = Math.round(69 + 12 * Math.log2(((k + shift) * sr) / n / 440)) % 12;
        chroma[pc] += m;
        block.chroma[pc] += m;
      }
    }
    flux.push(rise);
    if (!mass) continue;
    frames++;
    centroid += moment / mass;
    let acc = 0;
    for (let k = 1; k < mag.length; k++) {
      acc += mag[k] ** 2;
      if (acc >= energy * 0.85) {
        rolloff += (k * sr) / n;
        break;
      }
    }
    for (let j = 0; j < 26; j++) {
      const log = Math.log(bank[j] + 1e-12);
      for (let c = 0; c < 13; c++) mfcc[c] += log * Math.cos((Math.PI * c * (j + 0.5)) / 26);
    }
  }
  if (!frames) throw Error('유효 주파수를 확인할 수 없습니다.');
  const onsets = [];
  for (let i = 1; i < flux.length - 1; i++) {
    const local = flux.slice(Math.max(0, i - 8), i + 9);
    const at = (i * hop + n / 2) / sr;
    if (
      at < duration &&
      flux[i] > flux[i - 1] &&
      flux[i] >= flux[i + 1] &&
      flux[i] > (1.65 * sum(local)) / local.length + peak * 0.002 &&
      at - (onsets.at(-1) ?? -1) > 0.09
    )
      onsets.push(round(at));
  }
  const bpm = pulse(onsets, step),
    beats = [],
    segments = [];
  // Estimate local tempo independently, anchor grids to detected attacks.
  for (let start = 0; start < duration; start += 12) {
    const local = onsets.filter((x) => x >= start && x < start + 12);
    const tempo = pulse(local, step);
    const region = blocks.slice(start / 2, start / 2 + 6);
    const vector = unit(chroma.map((_, j) => sum(region.map((b) => b.chroma[j]))));
    segments.push({ start, bpm: tempo, key: harmony(vector) });
    if (!tempo) continue;
    const dt = 60 / tempo;
    // Include an initial attack only if the signal starts on the inferred grid.
    const attack = start === 0 && wave[0] > peak*.1 && Math.abs(local[0]-dt)<.045;
    for (let t = attack ? 0 : local[0]; t <= local.at(-1)+.06 && t < Math.min(start + 12, duration); t += dt) {
      const hit = local.find((a) => Math.abs(a - t) < 0.06);
      if (hit !== undefined) t = hit;
      if (!beats.length || t - beats.at(-1) > dt * 0.55) beats.push(round(t));
    }
  }
  const rms = Math.sqrt(power / samples.length),
    energy = blocks.map((b) => Math.sqrt(b.power / b.count));
  const sorted = energy.filter((x) => x > 1e-6).sort((a, b) => a - b);
  const quant = (q) => sorted[Math.floor(q * sorted.length)];
  const vectors = blocks.map((b) => unit(b.chroma));
  const chords = vectors.map((v) => harmony(v, true));
  const changes = [],
    similar = [];
  for (let i = 1; i < vectors.length; i++) {
    if (
      chords[i] &&
      chords[i - 1] &&
      (chords[i].key !== chords[i - 1].key || chords[i].mode !== chords[i - 1].mode)
    )
      changes.push(i * 2);
    if (i % 3 || i < 3 || !sum(vectors[i])) continue;
    let best = 0.92,
      match = null;
    for (let j = 0; j <= i - 3 && i + 3 <= vectors.length; j += 3) {
      let diff = 0;
      for (let k = 0; k < 3; k++) {
        diff += sum(vectors[i + k].map((x, m) => Math.abs(x - vectors[j + k][m])));
        diff += Math.abs(energy[i + k] - energy[j + k]) / peak;
      }
      if (1 - diff / 9 > best) {
        best = 1 - diff / 9;
        match = j * 2;
      }
    }
    if (match != null) similar.push([match, i * 2]);
  }
  return {
    duration,
    bpm,
    key: harmony(unit(chroma)),
    chroma: unit(chroma),
    rms,
    peak,
    dynamics: sorted.length > 1 ? 20 * Math.log10(quant(0.95) / quant(0.05)) : null,
    centroid: centroid / frames,
    rolloff: rolloff / frames,
    flux: sum(flux) / flux.length,
    mfcc: mfcc.map((x) => x / frames),
    bands: unit(bands),
    bins: unit(bins),
    wave,
    energy,
    segments,
    chords,
    changes,
    similar,
    onsets,
    beats,
  };
}
if (typeof module !== 'undefined') module.exports = analyze;
else
  self.onmessage = ({ data }) => {
    try {
      const result = analyze(data.samples, data.rate, data.fast, (progress) => postMessage({ progress }));
      postMessage({ result });
    } catch (e) {
      postMessage({ error: e.message });
    }
  };
