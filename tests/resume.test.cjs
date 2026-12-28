const test = require('node:test');
const assert = require('node:assert/strict');
require('../extension/resume.js');
const Recovery = globalThis.CnmoocPlaybackRecovery;

function fixture() {
  let now = 100000, active = true, online = true, nextId = 0, failures = 0;
  let video = { paused: true, ended: false, error: null, seeking: false, readyState: 4, currentTime: 100 };
  const timers = new Map(), watches = new Map(), actions = [], messages = [];
  const recovery = new Recovery({
    getVideo: () => video, isEnabled: () => active, isOnline: () => online, now: () => now,
    resume: () => actions.push('play'), reloadPlayer: () => actions.push('media'), reloadPage: () => actions.push('page'),
    report: message => messages.push(message), getFailures: () => failures, setFailures: value => { failures = value; },
    setTimer: (callback, delay) => { const id = ++nextId; timers.set(id, { callback, delay }); return id; },
    clearTimer: id => timers.delete(id), setWatch: callback => { const id = ++nextId; watches.set(id, callback); return id; },
    clearWatch: id => watches.delete(id),
  });
  return { recovery, timers, watches, actions, messages,
    video: () => video, replaceVideo: value => { video = value; }, disable: () => { active = false; },
    offline: () => { online = false; }, online: () => { online = true; }, failures: () => failures,
    advance: ms => { now += ms; },
    fire: async () => {
      assert.equal(timers.size, 1);
      const [id, timer] = timers.entries().next().value;
      timers.delete(id); now += timer.delay;
      timer.callback(); await Promise.resolve(); await Promise.resolve();
    },
  };
}

test('ordinary pause resumes after one second', async () => {
  const f = fixture();
  f.recovery.request('暂停');
  assert.equal([...f.timers.values()][0].delay, 1000);
  await f.fire();
  assert.deepEqual(f.actions, ['play']);
});
test('decode errors reload the player, then escalate to a page reload', async () => {
  const f = fixture();
  f.video().error = { code: 3 };
  f.recovery.request('解码失败', 'media'); await f.fire();
  f.recovery.request('解码仍失败', 'media'); await f.fire();
  assert.deepEqual(f.actions, ['media', 'page']);
});
test('network errors follow the same recovery path without skipping a lesson', async () => {
  const f = fixture();
  f.video().error = { code: 2 };
  f.recovery.request('网络加载失败', 'media'); await f.fire();
  assert.deepEqual(f.actions, ['media']);
});
test('repeated pauses escalate and continue retrying rather than stopping permanently', async () => {
  const f = fixture();
  for (let i = 0; i < 8; i++) { f.recovery.request('再次暂停'); await f.fire(); }
  assert.deepEqual(f.actions.slice(0, 3), ['play', 'play', 'page']);
  assert.equal(f.actions.length, 8);
  assert.equal(f.failures(), 8);
  assert.ok([...f.messages].some(message => message.includes('60 秒')));
});
test('stopping cancels timers and the watchdog, including a stale callback', async () => {
  const f = fixture();
  f.recovery.start(); f.recovery.request('暂停');
  const stale = [...f.timers.values()][0].callback;
  f.disable(); f.recovery.stop(); stale();
  await Promise.resolve();
  assert.equal(f.timers.size, 0); assert.equal(f.watches.size, 0);
  assert.deepEqual(f.actions, []);
});
test('progress resuming by itself cancels unnecessary recovery', () => {
  const f = fixture();
  f.recovery.observe(f.video());
  f.recovery.request('缓冲中', 'media');
  f.video().currentTime++;
  f.recovery.observe(f.video());
  assert.equal(f.timers.size, 0);
});
test('healthy playback resets failure backoff only after sustained progress', async () => {
  const f = fixture();
  f.recovery.request('暂停'); await f.fire();
  f.recovery.observe(f.video());
  assert.equal(f.failures(), 1);
  f.advance(16000); f.video().currentTime += 20;
  f.recovery.observe(f.video());
  assert.equal(f.failures(), 0);
});
test('the watchdog notices stalled time even when paused is false', async () => {
  const f = fixture(); f.video().paused = false;
  f.recovery.start(); f.recovery.observe(f.video());
  f.advance(26000); f.recovery.tick(); await f.fire();
  assert.deepEqual(f.actions, ['media']);
});
test('the watchdog recovers a missing player and stuck seeking', async () => {
  const f = fixture(); f.replaceVideo(null); f.recovery.start(); f.advance(31000);
  f.recovery.tick(); await f.fire(); assert.deepEqual(f.actions, ['page']);
  const other = fixture(); other.video().seeking = true; other.recovery.start(); other.advance(46000);
  other.recovery.tick(); await other.fire(); assert.deepEqual(other.actions, ['media']);
});
test('offline failures wait and resume on the online event without reload loops', async () => {
  const f = fixture(); f.offline(); f.recovery.request('暂停'); await f.fire();
  assert.deepEqual(f.actions, []);
  assert.ok([...f.timers.values()][0].delay >= 30000);
  f.online(); f.recovery.online(); await f.fire();
  assert.deepEqual(f.actions, ['play']);
});
test('ended videos are never replayed by the watchdog or delayed pause recovery', async () => {
  const f = fixture(); f.recovery.request('暂停'); f.video().ended = true; await f.fire();
  f.recovery.start(); f.advance(120000); f.recovery.tick();
  assert.deepEqual(f.actions, []); assert.equal(f.timers.size, 0);
});
test('duplicate pause events do not postpone an already scheduled recovery', () => {
  const f = fixture(); f.recovery.request('暂停');
  const first = [...f.timers.keys()][0];
  f.advance(500); f.recovery.request('仍然暂停');
  assert.equal([...f.timers.keys()][0], first);
});
test('host timer calls do not receive the recovery instance as this', () => {
  const vm = require('node:vm'), fs = require('node:fs');
  const sandbox = {
    setTimeout: function () { 'use strict'; assert.equal(this, undefined); return 7; },
    clearTimeout: function (id) { 'use strict'; assert.equal(this, undefined); assert.equal(id, 7); },
    setInterval: function () { 'use strict'; assert.equal(this, undefined); return 8; },
    clearInterval: function (id) { 'use strict'; assert.equal(this, undefined); assert.equal(id, 8); },
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../extension/resume.js'), 'utf8'), sandbox);
  const recovery = new sandbox.CnmoocPlaybackRecovery({
    getVideo: () => ({}), isEnabled: () => true, resume: () => {}, report: () => {},
  });
  recovery.start(); recovery.request('暂停'); recovery.stop();
});
