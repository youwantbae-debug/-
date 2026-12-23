'use strict';
// Spotify Basic Pitch ICASSP 2022 graph, framing from basic-pitch-ts (Apache-2.0).
const dir = new URL('./assets/pitch/', location.href).href;
const size = 43844,
  hop = 36164,
  rate = 22050,
  trim = 15;
let model;
async function asset(file, base, weight) {
  const response = await fetch(dir + file, { cache: 'force-cache' });
  if (!response.ok) throw Error('모델 다운로드 실패 · ' + response.status);
  const length = +response.headers.get('content-length');
  if (!response.body || !length) return response.arrayBuffer();
  const reader = response.body.getReader(),
    parts = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    total += value.length;
    postMessage({ load: base + Math.min(1, total / length) * weight });
  }
  return new Blob(parts).arrayBuffer();
}
async function load() {
  postMessage({ load: 0 });
  importScripts(dir + 'tf.min.js', dir + 'tf-backend-wasm.min.js');
  tf.wasm.setWasmPaths(dir);
  tf.wasm.setThreadsCount(1);
  try {
    if (!(await tf.setBackend('wasm'))) throw Error();
  } catch {
    await tf.setBackend('cpu');
  }
  await tf.ready();
  const graph = JSON.parse(new TextDecoder().decode(await asset('model.json', 15, 15)));
  const weightData = await asset('group1-shard1of1.bin', 30, 70);
  model = await tf.loadGraphModel(
    tf.io.fromMemory({
      modelTopology: graph.modelTopology,
      weightSpecs: graph.weightsManifest[0].weights,
      weightData,
    }),
  );
  postMessage({ ready: tf.getBackend() });
}
function predict(data) {
  return tf.tidy(() => {
    const batch = tf.tensor3d(data, [1, size, 1]);
    const tensors = model.execute(batch, ['Identity_1', 'Identity_2', 'Identity']);
    return tensors.map((t) => t.dataSync().slice());
  });
}
// Decode consecutive windows as one stream: retain active notes across
// overlapping predictions and discard the 15 context frames at each edge.
let active, notes, threshold, step, duration, offset, lastEnergy;
function close(i) {
  const n = active[i];
  if (!n) return;
  active[i] = null;
  const end = Math.min(duration, n.last + step);
  if (end - n.start < 0.021) return;
  const velocity = Math.max(1, Math.min(127, Math.round((127 * n.sum) / n.count)));
  notes.push({ key: i + 21, start: n.start, duration: end - n.start, velocity, bends: n.bends });
  if (notes.length > 50000) throw Error('음표가 너무 많습니다. 구간을 줄여 주세요.');
}
function decode([frames, onsets, contours]) {
  const count = frames.length / 88 - trim * 2;
  step = hop / rate / count;
  for (let j = 0; j < count; j++) {
    const time = offset / rate + j * step;
    if (time >= duration) break;
    for (let i = 0; i < 88; i++) {
      const k = (j + trim) * 88 + i,
        a = frames[k],
        o = onsets[k];
      const attack = o >= threshold && o > onsets[k - 88] && o >= onsets[k + 88];
      const rise = a - lastEnergy[i] > 0.09;
      if (active[i] && attack && time - active[i].start > 0.09) close(i);
      if (!active[i] && (attack || (rise && a > threshold + 0.19))) {
        active[i] = { start: time, last: time, sum: 0, count: 0, bends: [] };
      }
      lastEnergy[i] = a;
      const n = active[i];
      if (!n) continue;
      if (a < threshold * 0.56 && n.count) {
        if (time - n.last > 0.075) close(i);
        continue;
      }
      n.last = time;
      n.sum += a;
      n.count++;
      // Three contour bins per semitone, default MIDI pitch wheel ±2 semitones.
      let best = 0,
        bend = 0;
      for (let b = -6; b <= 6; b++) {
        const bin = i * 3 + b;
        if (bin < 0 || bin >= 264) continue;
        const strength = contours[(j + trim) * 264 + bin] * Math.exp((-b * b) / 18);
        if (strength > best) {
          best = strength;
          bend = b;
        }
      }
      if (best > 0.1 && bend !== (n.bends.at(-1)?.[1] ?? 0)) n.bends.push([time - n.start, bend]);
    }
  }
  offset += hop;
}
onmessage = async ({ data }) => {
  try {
    if (data.begin) {
      duration = data.duration;
      threshold = 0.72 - data.sensitivity * 0.0048;
      active = Array(88);
      notes = [];
      offset = 0;
      lastEnergy = new Float32Array(88);
      if (!model) await load();
    } else decode(predict(data.samples));
    if (offset < duration * rate) {
      postMessage({ request: offset - trim * 256, size, progress: offset / (duration * rate) });
    } else {
      for (let i = 0; i < 88; i++) close(i);
      notes.sort((a, b) => a.start - b.start || a.key - b.key);
      postMessage({ notes });
      notes = null;
    }
  } catch (error) {
    postMessage({ error: error.message });
  }
};
