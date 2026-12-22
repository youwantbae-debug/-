// Run with node tests/compatibility.cjs from the repository root.
const assert = require('node:assert/strict');
const fs = require('node:fs'),
  vm = require('node:vm');
const load = (file) => vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: file });
const ctx = vm.createContext({ self: {}, TextDecoder, importScripts: (...files) => files.forEach(load) });
load('compatibility-worker.js');
const html = fs.readFileSync('index.html', 'utf8');
vm.runInContext(html.slice(html.indexOf('function midiBytes'), html.indexOf('function downloadMidi')), ctx);
function source(name, { bpm = 100, roles = ['lead'], shift = 0, meter = '4/4', variable = false } = {}) {
  const notes = [];
  for (let bar = 0; bar < 16; bar++) {
    const root = [0, 5, 7, 0][bar % 4] + shift + (variable && bar >= 8 ? 6 : 0);
    for (const role of roles) {
      const [program, channel, keys] = {
        lead: [73, 0, [60, 64, 67, 72]],
        bass: [33, 1, [36, 43]],
        drums: [0, 9, [36, 38, 36, 38]],
        conflict: [0, 2, [61, 64, 70]],
      }[role];
      keys.forEach((key, i) =>
        notes.push({
          arranged: true,
          role,
          program,
          channel,
          key: key + (channel === 9 ? 0 : root),
          beat: 4 * bar + (role === 'conflict' ? 0 : (i * 4) / keys.length),
          beats: role === 'conflict' ? 3.9 : 0.85,
          velocity: 90,
        }),
      );
    }
  }
  const chunks = ctx.midiBytes(notes, bpm, 16, 960, [], meter);
  if (variable) {
    // Insert a second Set Tempo event at tick 30720 and shorten the EOT delta.
    const t = chunks[1];
    const data = Buffer.concat([
      t.slice(0, -6),
      Buffer.from([129, 240, 0, 255, 81, 3, 7, 161, 32, 129, 240, 0, 255, 47, 0]),
    ]);
    data.writeUInt32BE(data.length - 8, 4);
    chunks[1] = data;
  }
  return new File(chunks, name);
}
async function run() {
  const base = source('base');
  const candidates = [
    source('near', { bpm: 104 }),
    source('transpose', { shift: 5 }),
    source('double', { bpm: 200 }),
    source('slow', { bpm: 69 }),
    source('waltz', { meter: '3/4' }),
    source('rhythm', { roles: ['bass', 'drums'] }),
    source('conflict', { roles: ['conflict'] }),
    source('identical'),
    source('band', { roles: ['lead', 'bass', 'drums'] }),
    source('modulate', { variable: true }),
    source('drums', { roles: ['drums'] }),
    new File([], 'bad'),
  ];
  const input = { base, candidates, size: 4, purpose: 0 };
  let batch;
  ctx.postMessage = (m) => {
    if (m.error) throw Error(m.error);
    if (m.results) batch = m;
  };
  await ctx.self.onmessage({ data: input });
  assert.equal(batch.errors.length, 1, batch.errors.join());
  const rows = batch.results;
  const result = (name) => rows.find((r) => candidates[r.index].name === name);
  for (const r of rows) {
    console.log(
      candidates[r.index].name,
      Math.round(100 * r.score),
      r.initial && Math.round(100 * r.initial),
      r.trial && Math.round(100 * r.trial.score),
    );
    assert(r.score >= 0 && r.score <= 1);
  }
  assert.equal(rows.filter((r) => r.trial?.notes.length).length, 3);
  assert(result('near').metrics[0] > result('conflict').metrics[0]);
  const external = vm.runInContext('compatibility.estimateExternal', ctx);
  assert.equal(external({}, {}).score, null);
  assert.equal(external({ bpm: 100 }, { bpm: 200 }).coverage, 0.1);
  assert.equal(result('drums').metrics[1], null);
  assert.equal(result('waltz').clip, false);
  assert(result('rhythm').metrics[4] > result('identical').metrics[4]);
  assert(result('double').metrics[3] > result('slow').metrics[3]);
  assert(result('near').metrics[2] > result('waltz').metrics[2]);
  assert(result('transpose').metrics[1] > 0.6);
  assert.equal(result('modulate').b.tempos.length, 2);
  assert(new Set(result('modulate').b.keys.map((x) => x[1])).size > 1);
  const scores = new Set();
  for (let purpose = 0; purpose < 6; purpose++) {
    await ctx.self.onmessage({
      data: { base, candidates: [candidates[5]], purpose, size: purpose % 2 ? 8 : 16 },
    });
    const r = batch.results[0];
    assert.equal(r.length, purpose % 2 ? 8 : 16);
    scores.add(r.score);
  }
  assert(scores.size > 3);
  // A fresh worker imports compatibility-worker once.
  vm.runInContext(
    fs.readFileSync('optimize-worker.js', 'utf8').replace("importScripts('./compatibility-worker.js')", ''),
    ctx,
  );
  ctx.postMessage = (m) => {
    if (m.error) throw Error(m.error);
    if (m.winners) batch = m;
  };
  for (const f of candidates.slice(0, -1)) {
    batch = null;
    await ctx.self.onmessage({ data: { files: [base, f], size: 4, purpose: 0, fixed: true } });
    assert(batch.winners.length && batch.attempts <= 6);
    assert(batch.winners[0].score >= batch.baseline);
    for (const x of batch.winners) {
      assert(x.score >= x.before && x.score <= 100);
      assert.equal(x.values.length, 6);
      assert.deepEqual(x.trial.result.notes, x.trial.notes);
      assert.deepEqual(x.segments[0].starts, batch.winners[0].segments[0].starts);
    }
  }
  console.log('Optimization checks passed');
}
run();
