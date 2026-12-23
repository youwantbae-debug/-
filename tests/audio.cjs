const { test } = require('node:test');
const assert = require('node:assert/strict');
const analyze = require('../audio-worker.js');
require('../external-profile.js');
const sr = 44100;
function fixture(bpm, root, minor, seconds = 24) {
  const data = new Float32Array(sr * seconds);
  for (let i = 0; i < (seconds * bpm) / 60; i++) {
    const start = Math.round((i * sr * 60) / bpm);
    for (let j = 0; j < (sr * 54) / bpm && start + j < data.length; j++) {
      const t = j / sr;
      const tone = (n) =>
        Math.sin(2 * Math.PI * 440 * 2 ** ((root + n - 69) / 12) * t);
      data[start + j] =
        (0.32 * tone(0) + 0.2 * tone(minor ? 3 : 4) + 0.16 * tone(7)) *
          Math.exp(-4 * t) +
        (j < 500 ? 0.25 * Math.sin(2 * Math.PI * 1900 * t) : 0);
    }
  }
  return data;
}
for (const [bpm, root, minor] of [
  [120, 60, false],
  [90, 57, true],
  [150, 67, false],
  [100, 62, true],
]) {
  test('triad pulse ' + bpm, () => {
    const pcm = fixture(bpm, root, minor);
    for (const fast of [true, false]) {
      const r = analyze(pcm, sr, fast, () => {});
      const track = externalProfiles.recording('test.wav', r);
      assert.equal(track.source, 'Audio');
      assert.equal(track.key, root % 12);
      assert.equal(track.mode, minor ? 'minor' : 'major');
      assert.equal(track.instruments, null);
      assert.equal(track.rhythm, null);
      assert.ok(Math.abs(track.bpm - bpm) < 1);
      const expected = (24 * bpm) / 60;
      const hits = r.beats.filter(
        (t) => Math.abs(t - (Math.round((t * bpm) / 60) * 60) / bpm) < 0.05,
      ).length;
      console.log({
        fast,
        bpm,
        measured: r.bpm,
        expected,
        beats: r.beats.length,
        hits,
      });
      assert.ok(hits >= expected * 0.9);
      assert.ok(Math.abs(r.bands.reduce((a, b) => a + b) - 1) < 1e-5);
      assert.ok(r.mfcc.every(Number.isFinite));
    }
  });
}
test('reject silence and retain a real tempo change', () => {
  const samples = new Float32Array(24 * sr);
  assert.throws(() => analyze(samples, sr, true, () => {}));
  samples.set(fixture(90, 57, true, 12));
  samples.set(fixture(120, 60, false, 12), sr * 12);
  const r = analyze(samples, sr, false, () => {});
  assert.deepEqual(
    r.segments.map((s) => Math.round(s.bpm)),
    [90, 120],
  );
});
