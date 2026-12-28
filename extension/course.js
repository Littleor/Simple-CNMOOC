(() => {
  'use strict';
  class CourseContext {
    static fromDocument(doc, pathname) {
      const catalog = pathname.match(/^\/portal\/session\/unitNavigation\/(\d+)\.mooc$/);
      // courseOpenId is the teaching session; courseId identifies a different resource.
      const id = catalog?.[1] || doc.querySelector('#courseOpenId')?.value?.trim();
      if (!/^\d+$/.test(id || '')) return null;
      return {
        id,
        catalog: `/portal/session/unitNavigation/${id}.mooc`,
        key: `cnmooc.autoplay.${id}`,
        currentId: pathname.match(/^\/study\/initplay\/(\d+)\.mooc$/)?.[1] || null,
      };
    }
  }
  globalThis.CnmoocCourseContext = CourseContext;
})();
