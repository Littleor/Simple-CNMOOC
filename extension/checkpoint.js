(() => {
  'use strict';
  class RecoveryCheckpoint {
    constructor(storage, key, now = Date.now) {
      Object.assign(this, { storage, key, now });
      this.position = 0;
      this.pending = false;
      this.failures = 0;
      this.savedAt = 0;
      try {
        const value = JSON.parse(storage.getItem(key));
        if (value && Number.isFinite(value.position) && value.position >= 0 &&
            now() - value.at < 86400000 && now() >= value.at) {
          this.position = value.position;
          this.pending = value.pending === true;
          this.failures = Math.max(0, Math.min(20, Number(value.failures) || 0));
        }
      } catch { /* A missing bookmark must never prevent playback. */ }
    }

    save() {
      try {
        this.storage.setItem(this.key, JSON.stringify({
          position: this.position, pending: this.pending, failures: this.failures, at: this.now(),
        }));
        this.savedAt = this.now();
      } catch { /* The current page can still recover if session storage is unavailable. */ }
    }

    observe(video, force = false) {
      if (!video || this.pending || video.error || video.seeking || video.readyState < 2 ||
          !Number.isFinite(video.currentTime) || video.currentTime < 0) return;
      this.position = video.currentTime;
      if (force || this.now() - this.savedAt >= 3000) this.save();
    }

    prepare(video) {
      this.observe(video);
      this.pending = true;
      this.save();
    }

    restore(video) {
      if (!this.pending || !video || video.error || video.readyState < 1 ||
          !Number.isFinite(video.duration) || video.duration <= 0) return false;
      // Replay two seconds of already observed material; never skip past the saved position.
      const target = Math.max(0, Math.min(this.position, video.duration) - 2);
      try { video.currentTime = target; }
      catch { return false; }
      this.position = target;
      this.pending = false;
      this.save();
      return true;
    }

    setFailures(value) { this.failures = value; this.save(); }
    clear() {
      this.position = 0;
      this.pending = false;
      this.failures = 0;
      try { this.storage.removeItem(this.key); } catch { /* Optional cleanup. */ }
    }
  }
  globalThis.CnmoocRecoveryCheckpoint = RecoveryCheckpoint;
})();
