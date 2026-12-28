const test = require('node:test');
const assert = require('node:assert/strict');
require('../extension/checkpoint.js');
const Checkpoint = globalThis.CnmoocRecoveryCheckpoint;
const media = time => ({ currentTime: time, duration: 900, readyState: 4, seeking: false, error: null });
function store() {
  const map = new Map();
  return { getItem: key => map.get(key) || null, setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key) };
}
test('reload restores only a position actually observed for this lesson, replaying two seconds', () => {
  const storage = store(), before = new Checkpoint(storage, 'lesson-1');
  before.observe(media(280)); before.prepare(media(280));
  const after = new Checkpoint(storage, 'lesson-1'), video = media(0);
  assert.equal(after.restore(video), true); assert.equal(video.currentTime, 278);
  assert.equal(new Checkpoint(storage, 'lesson-2').restore(media(0)), false);
});
test('error resets and load events cannot overwrite the saved playback position with zero', () => {
  const checkpoint = new Checkpoint(store(), 'lesson');
  checkpoint.observe(media(300)); checkpoint.prepare({ ...media(0), error: { code: 3 } });
  checkpoint.observe(media(0)); assert.equal(checkpoint.position, 300);
  const video = media(0); checkpoint.restore(video); assert.equal(video.currentTime, 298);
});
test('metadata must load before restoring and a failed seek remains pending', () => {
  const checkpoint = new Checkpoint(store(), 'lesson'); checkpoint.prepare(media(100));
  assert.equal(checkpoint.restore({ ...media(0), readyState: 0 }), false);
  assert.equal(checkpoint.pending, true);
  const broken = media(0); Object.defineProperty(broken, 'currentTime', { set: () => { throw new Error('not ready'); } });
  assert.equal(checkpoint.restore(broken), false); assert.equal(checkpoint.pending, true);
});
test('repeated page reloads keep failure backoff, while ended lessons clear checkpoints', () => {
  const storage = store(), first = new Checkpoint(storage, 'lesson');
  first.setFailures(5); first.prepare(media(100));
  const second = new Checkpoint(storage, 'lesson'); assert.equal(second.failures, 5);
  second.clear(); assert.equal(new Checkpoint(storage, 'lesson').pending, false);
});
test('ignores malformed and expired checkpoints without interrupting playback', () => {
  const storage = store(); storage.setItem('lesson', 'not json');
  assert.equal(new Checkpoint(storage, 'lesson').position, 0);
  storage.setItem('lesson', JSON.stringify({ position: 100, pending: true, at: 1 }));
  assert.equal(new Checkpoint(storage, 'lesson', () => 90000000).pending, false);
});
