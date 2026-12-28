(() => {
  'use strict';
  class PlaybackRecovery {
    constructor({ getVideo, isEnabled, resume, reloadPlayer, reloadPage, report,
      getFailures = () => 0, setFailures = () => {}, isOnline = () => navigator.onLine !== false,
      now = Date.now, setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = id => clearTimeout(id),
      setWatch = (fn, ms) => setInterval(fn, ms), clearWatch = id => clearInterval(id) }) {
      Object.assign(this, { getVideo, isEnabled, resume, reloadPlayer, reloadPage, report,
        getFailures, setFailures, isOnline, now, setTimer, clearTimer, setWatch, clearWatch });
      this.timer = null;
      this.watch = null;
      this.failures = getFailures();
      this.attemptsHere = 0;
      this.epoch = 0;
      this.nextAllowedAt = 0;
      this.lastTime = null;
      this.lastProgressAt = now();
      this.healthySince = null;
      this.pending = null;
    }

    start() {
      if (this.watch !== null) return;
      this.lastProgressAt = this.now();
      this.watch = this.setWatch(() => this.tick(), 5000);
    }

    cancel() {
      ++this.epoch;
      if (this.timer !== null) this.clearTimer(this.timer);
      this.timer = null;
      this.pending = null;
    }

    stop() {
      this.cancel();
      if (this.watch !== null) this.clearWatch(this.watch);
      this.watch = null;
    }

    observe(video) {
      if (!this.isEnabled() || !video || video.error || video.seeking || video.readyState < 2) return;
      const time = video.currentTime;
      if (!Number.isFinite(time)) return;
      const now = this.now();
      if (this.lastTime === null || time > this.lastTime + 0.1) {
        this.lastProgressAt = now;
        if (this.healthySince === null) this.healthySince = now;
        if (now - this.healthySince >= 15000 && this.failures > 0) {
          this.failures = 0;
          this.attemptsHere = 0;
          this.setFailures(0);
        }
        this.cancel();
      }
      this.lastTime = time;
    }

    request(reason, kind = 'play') {
      if (!this.isEnabled()) return false;
      const priorities = { play: 1, media: 2, page: 3 };
      if (this.pending && priorities[this.pending.kind] >= priorities[kind]) return true;
      this.cancel();
      const epoch = this.epoch;
      const wait = Math.max(kind === 'play' ? 1000 : 2000,
        this.failures ? Math.min(60000, 1000 * 2 ** Math.min(this.failures, 6)) : 0,
        this.nextAllowedAt - this.now());
      this.pending = { reason, kind };
      this.report(`${reason}，${Math.ceil(wait / 1000)} 秒后自动恢复…`);
      this.timer = this.setTimer(() => { void this.perform(epoch); }, wait);
      return true;
    }

    async perform(epoch) {
      if (epoch !== this.epoch || !this.isEnabled()) return;
      const pending = this.pending;
      this.timer = null;
      this.pending = null;
      if (!pending) return;
      if (!this.isOnline()) {
        this.nextAllowedAt = this.now() + 30000;
        this.request('网络离线，等待联网', pending.kind);
        return;
      }
      const video = this.getVideo();
      if (video?.ended && pending.kind !== 'page') return;
      let action = pending.kind;
      if (!video || pending.kind === 'page' || this.attemptsHere >= 4) action = 'page';
      else if (video.error || pending.kind === 'media' || this.attemptsHere >= 2 || video.readyState < 2) {
        action = this.attemptsHere >= 1 ? 'page' : 'media';
      }
      else if (!video.paused) return;
      this.failures = Math.min(20, this.failures + 1);
      this.attemptsHere++;
      this.healthySince = null;
      this.setFailures(this.failures);
      this.lastProgressAt = this.now();
      this.nextAllowedAt = this.now() + (action === 'play' ? 1500 : 15000);
      this.report(action === 'page' ? '正在刷新本节并恢复播放位置…' :
        action === 'media' ? '正在重新加载视频并恢复播放位置…' : '正在自动继续播放…');
      try {
        if (action === 'page') await this.reloadPage();
        else if (action === 'media') await this.reloadPlayer();
        else await this.resume();
      } catch (error) {
        if (epoch === this.epoch && this.isEnabled()) this.request(`恢复尚未成功：${error.message}`, 'page');
      }
    }

    tick() {
      if (!this.isEnabled() || this.pending) return;
      const video = this.getVideo();
      if (video?.ended) return;
      if (!video) {
        if (this.now() - this.lastProgressAt >= 30000) this.request('播放器未加载', 'page');
        return;
      }
      if (video.error) { this.request('视频解码或加载出错', 'media'); return; }
      if (video.paused && !video.seeking && video.readyState >= 2) { this.request('视频已暂停'); return; }
      if (this.now() - this.lastProgressAt >= (video.seeking ? 45000 : 25000)) {
        this.request(video.seeking ? '视频定位超时' : '播放进度停滞', 'media');
      }
    }

    online() {
      this.cancel();
      this.nextAllowedAt = 0;
      this.request('网络已恢复', this.getVideo()?.error ? 'media' : 'play');
    }
  }
  globalThis.CnmoocPlaybackRecovery = PlaybackRecovery;
})();
