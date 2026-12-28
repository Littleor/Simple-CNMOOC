const test = require('node:test');
const assert = require('node:assert/strict');
require('../extension/queue.js');
require('../extension/checkpoint.js');
require('../extension/resume.js');
const data = new Map();
globalThis.sessionStorage = {
  getItem: key => data.get(key), setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key),
};
globalThis.document = { readyState: 'loading', addEventListener() {} };
globalThis.CnmoocPlaybackSettings = class {};
globalThis.chrome = { storage: { local: {} } };
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
  locks: { request: (name, options, callback) => callback({ name }) }, onLine: true,
} });
require('../extension/content.js');
const Controller = globalThis.CnmoocCourseAutoplay;

function fixture() {
  data.clear();
  const key = 'test-course';
  let stored = { enabled: true, completed: [] }, reloads = 0;
  chrome.storage.local = { get: async () => ({ [key]: stored }), set: async patch => { stored = patch[key]; } };
  globalThis.location = { reload: () => { reloads++; } };
  const controller = new Controller({ id: '1', currentId: '10', key }, {
    preferences: { autoResume: true }, apply() {},
  });
  controller.button = { disabled: false, textContent: '' };
  controller.message = { textContent: '' };
  controller.video = { readyState: 4, currentTime: 120, duration: 900, error: null,
    pause() { this.paused = true; }, play: async () => {} };
  return { controller, key, reloads: () => reloads, stored: () => stored };
}
test('a recovery page reload persists the observed position', async () => {
  const f = fixture(); f.controller.running = true;
  await f.controller.reloadPage();
  assert.equal(f.reloads(), 1);
  const record = new globalThis.CnmoocRecoveryCheckpoint(sessionStorage, 'cnmooc.recovery.1.10');
  assert.equal(record.pending, true); assert.equal(record.position, 120);
});
test('explicit stop wins even while the reload awaits a storage read', async () => {
  const f = fixture(); f.controller.running = true;
  let resolve;
  chrome.storage.local.get = () => new Promise(done => { resolve = done; });
  const pending = f.controller.reloadPage();
  await f.controller.stop();
  resolve({ [f.key]: { enabled: true } });
  await pending;
  assert.equal(f.reloads(), 0);
  assert.equal(f.controller.running, false);
  assert.equal(f.stored().enabled, false);
  assert.equal(f.controller.video.paused, true);
});
test('another tab stopping the course prevents recovery from reloading it', async () => {
  const f = fixture(); f.controller.running = true;
  chrome.storage.local.get = async () => ({ [f.key]: { enabled: false } });
  await f.controller.reloadPage(); assert.equal(f.reloads(), 0);
});
test('a catalog failure keeps the authorized run enabled and schedules recovery', async () => {
  const f = fixture(), actions = [];
  f.controller.recovery = { start() {}, request: (message, kind) => actions.push(kind), stop() {} };
  f.controller.loadCatalog = async () => { throw new Error('temporary network failure'); };
  await f.controller.start();
  assert.equal(f.controller.running, true);
  assert.equal(f.stored().enabled, true);
  assert.equal(f.controller.button.disabled, false);
  assert.deepEqual(actions, ['page']);
  f.controller.cleanup();
});
test('a browser playback rejection schedules another attempt without stopping the run', async () => {
  const f = fixture(), actions = [];
  f.controller.running = true;
  f.controller.video.play = async () => { const error = new Error('click required'); error.name = 'NotAllowedError'; throw error; };
  f.controller.recovery = { request: (message, kind) => actions.push(kind) };
  await f.controller.play();
  assert.equal(f.controller.running, true);
  assert.deepEqual(actions, ['play']);
});
test('late metadata still restores a checkpoint when an earlier play request resolves', async () => {
  const f = fixture(); f.controller.running = true;
  f.controller.checkpoint.observe({ ...f.controller.video, currentTime: 280 });
  f.controller.checkpoint.prepare({ ...f.controller.video, currentTime: 280 });
  f.controller.video.readyState = 0; f.controller.video.duration = NaN; f.controller.video.currentTime = 0;
  let resolvePlay;
  f.controller.video.play = () => new Promise(resolve => { resolvePlay = resolve; });
  f.controller.recovery = { observe() {}, request() {} };
  const pending = f.controller.play();
  f.controller.video.readyState = 4; f.controller.video.duration = 900;
  f.controller.video.paused = false;
  resolvePlay(); await pending;
  assert.equal(f.controller.video.currentTime, 278);
  assert.equal(f.controller.checkpoint.pending, false);
});
