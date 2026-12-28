(() => {
  'use strict';
  class LessonQueue {
    static fromDocument(doc) {
      const seen = new Set();
      return Array.from(doc.querySelectorAll('a.linkPlay[itemtype="10"]'))
        .map(anchor => ({
          id: anchor.getAttribute('itemid'),
          title: (anchor.getAttribute('title') || anchor.textContent).trim(),
          done: Boolean(anchor.querySelector('.icon-play-done')),
          locked: anchor.getAttribute('lock') !== '0',
        }))
        .filter(lesson => {
          if (!/^\d+$/.test(lesson.id || '') || seen.has(lesson.id)) return false;
          seen.add(lesson.id);
          return true;
        });
    }

    static next(lessons, currentId = null, completed = []) {
      const done = new Set(completed);
      const position = lessons.findIndex(lesson => lesson.id === currentId);
      const ordered = position < 0 ? lessons : [
        ...lessons.slice(position + 1), ...lessons.slice(0, position),
      ];
      return ordered.find(lesson => !lesson.done && !lesson.locked && !done.has(lesson.id)) || null;
    }

    static remaining(lessons, completed = []) {
      const done = new Set(completed);
      return lessons.filter(lesson => !lesson.done && !lesson.locked && !done.has(lesson.id)).length;
    }

    static isNaturalEnd(event, video) {
      return Boolean(event.isTrusted && video.ended && !video.error &&
        Number.isFinite(video.duration) && video.duration > 0 &&
        video.currentTime >= video.duration - 1);
    }
  }
  globalThis.CnmoocLessonQueue = LessonQueue;
})();
