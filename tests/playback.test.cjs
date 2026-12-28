const test = require('node:test');
const assert = require('node:assert/strict');
require('../extension/playback.js');
const Preferences = globalThis.CnmoocPlaybackPreferences;
const Settings = globalThis.CnmoocPlaybackSettings;
const media = () => ({ tagName: 'VIDEO', playbackRate: 1, defaultPlaybackRate: 1, muted: false, defaultMuted: false, volume: 0.65 });

test('defaults to 2x and mute on every new video, preserving the volume slider', () => {
  const preferences = new Preferences();
  for (const video of [media(), media()]) {
    preferences.apply(video);
    assert.equal(video.playbackRate, 2);
    assert.equal(video.defaultPlaybackRate, 2);
    assert.equal(video.muted, true);
    assert.equal(video.defaultMuted, true);
    assert.equal(video.volume, 0.65);
  }
});
test('switches independently restore normal speed or sound', () => {
  const video = media();
  new Preferences().apply(video);
  new Preferences({ doubleSpeed: false }).apply(video);
  assert.equal(video.playbackRate, 1);
  assert.equal(video.muted, true);
  new Preferences({ autoMute: false }).apply(video);
  assert.equal(video.playbackRate, 2);
  assert.equal(video.muted, false);
  assert.equal(video.defaultMuted, false);
});
test('idempotent media updates cannot create ratechange/volumechange loops', () => {
  const video = media();
  const preferences = new Preferences();
  preferences.apply(video);
  let writes = 0;
  for (const key of ['playbackRate', 'defaultPlaybackRate', 'muted', 'defaultMuted']) {
    const value = video[key];
    Object.defineProperty(video, key, { get: () => value, set: () => { writes++; } });
  }
  preferences.apply(video);
  assert.equal(writes, 0);
});

function fixture(initial) {
  const data = initial ? { [Settings.KEY]: initial } : {};
  const listeners = [];
  const events = new Map();
  const video = media();
  const doc = { querySelectorAll: () => [video], addEventListener: (name, fn) => events.set(name, fn) };
  const storage = {
    local: { get: async () => ({ ...data }), set: async patch => {
      Object.assign(data, patch);
      const changes = Object.fromEntries(Object.entries(patch).map(([key, newValue]) => [key, { newValue }]));
      listeners.forEach(fn => fn(changes, 'local'));
    } },
    onChanged: { addListener: fn => listeners.push(fn) },
  };
  return { settings: new Settings(storage, doc), storage, doc, video, events, data };
}
test('persists switches across page instances without resetting the other switch', async () => {
  const first = fixture();
  await first.settings.ready;
  await first.settings.update({ doubleSpeed: false });
  const nextPage = new Settings(first.storage, first.doc);
  await nextPage.ready;
  assert.deepEqual(nextPage.preferences.toJSON(), { doubleSpeed: false, autoMute: true, autoResume: true });
  await nextPage.update({ autoMute: false });
  assert.deepEqual(first.settings.preferences.toJSON(), { doubleSpeed: false, autoMute: false, autoResume: true });
  assert.equal(first.video.muted, false);
});
test('reapplies saved settings when a new player starts', async () => {
  const { settings, events } = fixture({ doubleSpeed: true, autoMute: true });
  await settings.ready;
  const newVideo = media();
  events.get('play')({ target: newVideo });
  assert.equal(newVideo.playbackRate, 2);
  assert.equal(newVideo.muted, true);
});
test('rolls back media and preferences after a storage failure', async () => {
  const { settings, storage, video } = fixture();
  await settings.ready;
  storage.local.set = async () => { throw new Error('storage unavailable'); };
  await assert.rejects(settings.update({ doubleSpeed: false, autoMute: false, autoResume: true }), /storage unavailable/);
  assert.equal(video.playbackRate, 2);
  assert.equal(video.muted, true);
});
test('migrates existing settings and persists auto-resume independently', async () => {
  const f = fixture({ doubleSpeed: false, autoMute: false });
  await f.settings.ready;
  assert.deepEqual(f.settings.preferences.toJSON(), { doubleSpeed: false, autoMute: false, autoResume: true });
  await f.settings.update({ autoResume: false });
  const nextPage = new Settings(f.storage, f.doc);
  await nextPage.ready;
  assert.deepEqual(nextPage.preferences.toJSON(), { doubleSpeed: false, autoMute: false, autoResume: false });
});
