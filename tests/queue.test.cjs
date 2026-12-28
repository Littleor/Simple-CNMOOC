const test = require('node:test');
const assert = require('node:assert/strict');
require('../extension/queue.js');
const Queue = globalThis.CnmoocLessonQueue;
const lessons = [
  { id: '1', done: true, locked: false },
  { id: '2', done: false, locked: false },
  { id: '3', done: false, locked: true },
  { id: '4', done: false, locked: false },
];

test('starts at first unfinished unlocked video', () => {
  assert.equal(Queue.next(lessons).id, '2');
});
test('skips completed and locked lessons after current video', () => {
  assert.equal(Queue.next(lessons, '2', ['2']).id, '4');
});
test('wraps to missed earlier lessons at course end', () => {
  assert.equal(Queue.next(lessons, '4', ['4']).id, '2');
});
test('does not revisit an ended video while server progress catches up', () => {
  assert.equal(Queue.next(lessons, '4', ['2', '4']), null);
  assert.equal(Queue.remaining(lessons, ['2', '4']), 0);
});
test('parses the observed directory markup, deduplicates ids, rejects invalid ids', () => {
  const anchor = (id, icon = '', lock = '0') => ({
    textContent: '测试视频',
    getAttribute: key => ({ itemid: id, title: '测试视频.mp4', lock })[key],
    querySelector: selector => selector === '.icon-play-done' && icon === 'done' ? {} : null,
  });
  const doc = { querySelectorAll: selector => {
    assert.equal(selector, 'a.linkPlay[itemtype="10"]');
    return [anchor('1', 'done'), anchor('2'), anchor('2'), anchor('3', '', '1'), anchor('x')];
  } };
  assert.deepEqual(Queue.fromDocument(doc), [
    { id: '1', title: '测试视频.mp4', done: true, locked: false },
    { id: '2', title: '测试视频.mp4', done: false, locked: false },
    { id: '3', title: '测试视频.mp4', done: false, locked: true },
  ]);
});
test('only accepts a real completed video, never synthetic ended or a loading error', () => {
  const video = { ended: true, error: null, duration: 20, currentTime: 20 };
  assert.equal(Queue.isNaturalEnd({ isTrusted: true }, video), true);
  assert.equal(Queue.isNaturalEnd({ isTrusted: false }, video), false);
  assert.equal(Queue.isNaturalEnd({ isTrusted: true }, { ...video, ended: false }), false);
  assert.equal(Queue.isNaturalEnd({ isTrusted: true }, { ...video, currentTime: 5 }), false);
  assert.equal(Queue.isNaturalEnd({ isTrusted: true }, { ...video, error: {} }), false);
  assert.equal(Queue.isNaturalEnd({ isTrusted: true }, { ...video, duration: NaN }), false);
});
