// All course and video identifiers in this file are synthetic fixtures.
const test = require('node:test');
const assert = require('node:assert/strict');
require('../extension/course.js');
const Context = globalThis.CnmoocCourseContext;
const empty = { querySelector: () => null };

test('recognizes different courses directly from directory URLs', () => {
  for (const id of ['101', '202']) {
    assert.deepEqual(Context.fromDocument(empty, `/portal/session/unitNavigation/${id}.mooc`), {
      id, catalog: `/portal/session/unitNavigation/${id}.mooc`, key: `cnmooc.autoplay.${id}`, currentId: null,
    });
  }
});
test('uses courseOpenId from player page, not the unrelated courseId', () => {
  const doc = { querySelector: selector => ({ '#courseOpenId': { value: '202' }, '#courseId': { value: '303' } })[selector] };
  assert.equal(Context.fromDocument(doc, '/study/initplay/1001.mooc').id, '202');
  assert.equal(Context.fromDocument(doc, '/study/initplay/1001.mooc').currentId, '1001');
});
test('does not guess a course for unsupported pages or malformed identifiers', () => {
  assert.equal(Context.fromDocument(empty, '/study/initplay/1001.mooc'), null);
  assert.equal(Context.fromDocument({ querySelector: () => ({ value: '../invalid' }) }, '/study/initplay/1001.mooc'), null);
});
