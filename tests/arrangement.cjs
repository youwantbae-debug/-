// Run with node tests/arrangement.cjs. Exercise the browser worker with no DOM or dependencies.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
let result;
function load(file) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), context, { filename: file });
}
const context = vm.createContext({
  self: {},
  importScripts: (...files) => files.forEach(load),
  postMessage(data) {
    if (data.error) throw Error(data.error);
    if (data.result) result = structuredClone(data.result);
  },
});
load('song-worker.js');
const profile = vm.runInContext('musicalProfile', context);

function source(programs, bpm, rhythm, meter = '4/4') {
  const [numerator, denominator] = meter.split('/').map(Number);
  const unit = numerator / denominator;
  const tracks = programs.map((program, i) => {
    const channel = program < 0 ? 9 : i;
    const notes = [];
    for (let bar = 0; bar < 12; bar++) {
      const root = [0, 5, 9, 7, 4, 2, 5, 7][bar % 8];
      rhythm.forEach((t, j) => {
        const key =
          channel === 9
            ? [36, 42, 38, 42][j % 4]
            : program >= 32 && program < 40
              ? 34 + root
              : 57 + root + [0, 2, 5, 7, 4, 2, 0, 5][j] + (i % 2) * 5;
        notes.push({
          beat: (bar * 4 + t) * unit,
          beats: (rhythm.length === 2 ? 1.85 : 0.39) * unit,
          channel,
          key,
          program: Math.max(0, program),
          velocity: 60 + j * 6,
        });
      });
    }
    return { name: '', notes, endBeat: 48 * unit };
  });
  return {
    tracks,
    seconds: (48 * unit * 60) / bpm,
    changes: [{ beat: 0, numerator, denominator }],
    meters: [meter],
    tempos: [bpm],
  };
}
function run(inputs, seed = 0, change = 0.6, prior = null, bass = 'auto') {
  result = null;
  const options = {
    roles: vm.runInContext('Object.keys(channels)', context),
    weight: 0.5,
    change,
    bass,
    style: '자동',
    seconds: 60,
    rich: 1,
    keyIndex: -1,
  };
  context.self.onmessage({ data: structuredClone({ inputs, seed, options, prior }) });
  assert.ok(result?.notes.length && Number.isFinite(result.score));
  const stringsFree = Array(6).fill(0);
  let end = 0;
  for (const n of result.notes) {
    assert.ok(n.beats > 0 && n.key >= 0 && n.key <= 127 && n.program >= 0 && n.program <= 127);
    assert.equal(n.channel === 9, n.role === 'drums');
    if (n.role === 'guitar') {
      assert.equal(n.key, [40, 45, 50, 55, 59, 64][n.string] + n.fret);
      assert.ok(n.fret >= 0 && n.fret <= 12 && n.beat >= stringsFree[n.string] - 1e-6);
      stringsFree[n.string] = n.beat + n.beats;
      assert.ok(result.chords[Math.floor(n.beat / 4)].includes(n.key % 12));
    }
    if (n.role === 'bass') {
      assert.ok(n.key >= 28 && n.key <= 46 && n.beat >= end - 1e-6 && bass !== 'off');
      end = n.beat + n.beats;
    }
  }
  return result;
}
const straight = [0, 1, 2, 3];
const piano = source([0], 68, straight);
const band = source([29, 34, 27, -1], 155, [0, 0.75, 1.5, 2, 3.25]);
const synth = source([80, 89, 38, -1], 106, [0, 2 / 3, 1, 5 / 3, 2, 8 / 3, 3, 11 / 3]);
const strings = source([40, 42, 48], 78, [0, 2]);
const counters = new Set();
for (const pair of [
  [piano, piano],
  [strings, strings],
  [band, band],
  [synth, synth],
  [piano, band],
  [strings, synth],
]) {
  const a = run(pair);
  assert.deepEqual(a.notes, run(pair).notes);
  const prior = profile.fingerprint(a);
  const b = run(pair, 3, 0.6, prior);
  assert.ok(profile.similarity(prior, profile.fingerprint(b)) < 0.95);
  assert.notDeepEqual(run(pair, 0, 0).notes, run(pair, 0, 1).notes);
  if (pair.every((s) => s.tracks.every((t) => t.notes[0].channel !== 9)))
    assert.ok(!a.notes.some((n) => n.channel === 9));
  for (const n of a.notes) if (n.role === 'counter') counters.add(n.program);
}
assert.ok(counters.size > 1);
run([band, synth], 0, 0.6, null, 'off');
for (const meter of ['3/4', '6/8']) {
  const input = source([24, 73], 100, [0, 2], meter);
  const song = run([input, structuredClone(input)]);
  assert.equal(song.meter, meter);
  assert.equal(song.bpm, 100);
}
console.log('Arrangement checks passed. Counter programs:', [...counters]);

// Check major, minor, suspended, seventh and power grips in all keys.
const ensemble = vm.runInContext('ensemble', context);
for (let root = 0; root < 12; root++) {
  for (const degrees of [
    [0, 4, 7],
    [0, 3, 7],
    [0, 5, 7],
    [0, 4, 7, 10],
    [0, 4, 7, 11],
    [0, 7],
  ]) {
    const tones = degrees.map((d) => (root + d) % 12);
    const shapes = ensemble.shapes(tones);
    assert.ok(shapes.some((hand) => tones.every((k) => hand.some((pos) => pos.key % 12 === k))));
    for (const hand of shapes) {
      const stopped = hand.map((p) => p.fret).filter(Boolean);
      assert.ok(stopped.length <= 4 && Math.max(...stopped) - Math.min(...stopped) <= 3);
      assert.equal(new Set(hand.map((n) => n.key)).size, hand.length);
      assert.ok(hand.every((p, i) => p.string === hand[0].string + i));
    }
  }
}
function stroke(program, bpm) {
  const events = [0, 0.5, 1].map((beat) => ({
    beat,
    beats: 0.45,
    role: 'guitar',
    channel: 4,
    velocity: 86,
    program,
  }));
  return ensemble.balance(events, [[0, 4, 7]], {
    bpm,
    seed: 0,
    factor: 1,
    d: { drive: 0.5, sync: 0.1 },
    energies: [1],
  }).notes;
}
for (const bpm of [60, 160]) {
  const hits = stroke(25, bpm);
  const down = hits.filter((n) => n.beat < 0.5),
    up = hits.filter((n) => n.beat >= 0.5 && n.beat < 1);
  assert.ok(down.length >= 3 && up.length >= 2);
  assert.ok(down[1].string > down[0].string && up[1].string < up[0].string);
  assert.ok(Math.abs((down[1].beat * 60) / bpm - 0.016) < 0.001);
  assert.ok(up[0].velocity < down[0].velocity);
}
assert.ok(stroke(24, 100).some((n) => n.stroke === 'finger'));
assert.ok(stroke(28, 100).every((n) => n.beats < 0.2));
assert.ok(stroke(30, 100).every((n) => [0, 7].includes(n.key % 12)));
const harmony = ensemble.balance(
  [
    { role: 'melody', key: 60, beat: 0, beats: 2, channel: 0 },
    { role: 'counter', key: 61, beat: 0, beats: 1, channel: 1 },
    { role: 'keys', key: 60, beat: 0, beats: 2, channel: 3 },
    { role: 'bass', key: 45, beat: 0, beats: 1, channel: 2 },
    { role: 'keys', key: 49, beat: 0, beats: 1, channel: 3 },
  ],
  [[0, 4, 7]],
  { energies: [1] },
).notes;
assert.ok(!harmony.some((n) => n.role === 'counter'));
assert.ok(harmony.filter((n) => n.role === 'keys').every((n) => n.key !== 60 && n.key > 49));
console.log('Guitar and ensemble checks passed.');
