'use strict';
// Reuse the analysis FFT. The new handler only deals with isolated percussion.
importScripts('./audio-worker.js');
self.onmessage = ({ data: { samples, sensitivity } }) => {
  const fft = spectrum(1024),
    hop = 256,
    frames = [],
    flux = [];
  let prev = [0, 0, 0],
    peak = 0;
  for (let i = -512; i < samples.length; i += hop) {
    const mag = fft(samples, i),
      band = [0, 0, 0];
    for (let k = 1; k < 360; k++) band[k < 4 ? 0 : k < 100 ? 1 : 2] += mag[k] ** 2;
    const energy = band.map(Math.sqrt);
    const rise = energy.reduce((s, x, j) => s + Math.max(0, x - prev[j]), 0);
    frames.push(energy);
    flux.push(rise);
    peak = Math.max(peak, rise);
    prev = energy;
  }
  const notes = [];
  for (let i = 1; i < flux.length - 1; i++) {
    // Quiet cymbals may be far below the strongest kick. Only lower the floor for bright attacks.
    const bright = frames[i][2] > frames[i][0] * 2;
    if (
      flux[i] < Math.max(0.00005, peak * ((bright ? 0.049 : 0.085) * Math.exp(-sensitivity * 0.031))) ||
      flux[i] <= flux[i - 1] ||
      flux[i] < flux[i + 1]
    )
      continue;
    const nearby = flux.slice(Math.max(0, i - 10), i + 11);
    if (flux[i] < Math.max(...nearby) || flux[i] < (nearby.reduce((a, b) => a + b) / nearby.length) * 2.1)
      continue;
    const [low, mid, high] = [0, 1, 2].map((k) => Math.max(...frames.slice(i, i + 8).map((b) => b[k])));
    const tail = frames.slice(i + 20, i + 32).reduce((s, x) => s + x[2], 0) / 12;
    let key = null;
    if (low > mid * 1.37 && low > high * 1.25) key = 36;
    else if ((high > mid * 0.85 || (high > mid * 0.26 && tail > high * 0.32)) && high > low * 2)
      key = tail > high * 0.12 ? 46 : 42;
    else if (mid > low * 0.82 && mid > high * 1.3) key = 38;
    const start = (i * hop) / 44100;
    const band = key === 36 ? 0 : key === 38 ? 1 : 2;
    const floor = [low, mid, high][band] * 0.13;
    let end = i + 5;
    while (end < frames.length && end - i < 86 && frames[end][band] > floor && flux[end] < flux[i] * 0.9)
      end++;
    const duration = Math.min(((end - i) * hop) / 44100, samples.length / 44100 - start);
    if (duration > 0.003)
      notes.push({
        key,
        start,
        duration,
        velocity: Math.max(1, Math.round(120 * Math.pow(flux[i] / peak, 0.32))),
        bends: [],
      });
  }
  postMessage({ notes });
};
