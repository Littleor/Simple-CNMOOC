(() => {
  'use strict';
  const Queue = globalThis.CnmoocLessonQueue;

  class CourseAutoplay {
    constructor(context, playback) {
      Object.assign(this, { context, playback, currentId: context.currentId });
      this.lessons = [];
      this.state = { enabled: false, completed: [] };
      this.running = false;
      this.switching = false;
      this.bound = new WeakSet();
      this.video = null;
      this.releaseLock = null;
      this.generation = 0;
      this.timer = null;
      this.playRequest = null;
      this.checkpoint = new globalThis.CnmoocRecoveryCheckpoint(sessionStorage,
        `cnmooc.recovery.${context.id}.${context.currentId || 'catalog'}`);
      this.recovery = new globalThis.CnmoocPlaybackRecovery({
        getVideo: () => this.video,
        isEnabled: () => this.running && !this.switching && this.playback.preferences.autoResume,
        resume: () => { void this.play(); },
        reloadPlayer: () => this.reloadPlayer(),
        reloadPage: () => this.reloadPage(),
        report: message => this.status(message),
        getFailures: () => this.checkpoint.failures,
        setFailures: value => this.checkpoint.setFailures(value),
      });
    }

    async loadCatalog() {
      const response = await fetch(this.context.catalog, {
        credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw new Error(`目录请求失败（${response.status}）`);
      const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
      const lessons = Queue.fromDocument(doc);
      if (!lessons.length) throw new Error('目录暂不可用，请检查登录状态或网络');
      if (this.currentId && !lessons.some(lesson => lesson.id === this.currentId)) {
        throw new Error('当前视频不在本课程目录中');
      }
      this.lessons = lessons;
      this.updateLesson();
    }

    async init() {
      try {
        await this.playback.ready;
        const stored = (await chrome.storage.local.get(this.context.key))[this.context.key];
        if (stored) this.state = {
          enabled: stored.enabled === true,
          completed: Array.isArray(stored.completed) ? stored.completed.filter(id => /^\d+$/.test(id)) : [],
        };
      } catch (error) { this.initialError = error.message; }
      this.mount();
      this.observer = new MutationObserver(() => this.discoverVideo());
      this.observer.observe(document.body, { childList: true, subtree: true });
      this.discoverVideo();
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local' || !changes[this.context.key]) return;
        if (changes[this.context.key].newValue?.enabled === false && this.running) void this.stop(false);
      });
      window.addEventListener('pagehide', () => this.cleanup(), { once: true });
      window.addEventListener('online', () => { if (this.running) this.recovery.online(); });
      if (this.state.enabled) await this.start();
      else {
        try { await this.loadCatalog(); }
        catch (error) { this.status(error.message); return; }
        this.status(this.initialError || '已就绪，点击“开始辅助播放”');
      }
    }

    mount() {
      if (this.host) return;
      this.host = document.createElement('div');
      this.host.id = 'cnmooc-autoplay-panel';
      Object.assign(this.host.style, { position: 'fixed', right: '18px', bottom: '18px', zIndex: '2147483647' });
      const root = this.host.attachShadow({ mode: 'open' });
      root.innerHTML = `
        <style>
          :host { all: initial; }
          section {
            width: 292px;
            padding: 16px;
            border-radius: 12px;
            background: #fff;
            color: #172b4d;
            box-shadow: 0 3px 24px #0003;
            border: 1px solid #d7e0eb;
            font: 14px/1.6 system-ui, sans-serif;
          }
          strong { font-size: 15px; }
          p { margin: 7px 0; overflow-wrap: anywhere; }
          #lesson { font-size: 12px; color: #536579; }
          #status { min-height: 44px; }
          button {
            padding: 7px 12px;
            border: 0;
            border-radius: 6px;
            background: #1968d5;
            color: #fff;
            cursor: pointer;
            font: inherit;
          }
          button:disabled { opacity: .6; cursor: wait; }
          small { display: block; margin-top: 9px; color: #536579; font-size: 12px; }
          label { display: flex; align-items: center; gap: 8px; margin: 9px 0; cursor: pointer; }
          input { width: 16px; height: 16px; accent-color: #1968d5; }
        </style>
        <section aria-label="Simple CNMOOC 观看助手">
          <strong>Simple CNMOOC</strong>
          <p id="lesson"></p>
          <p id="status" role="status" aria-live="polite"></p>
          <button id="toggle">开始辅助播放</button>
          <label><input type="checkbox" id="double-speed" role="switch">默认二倍速（2×）</label>
          <label><input type="checkbox" id="auto-mute" role="switch">自动静音</label>
          <label><input type="checkbox" id="auto-resume" role="switch">自动恢复播放（暂停／卡住／报错）</label>
          <small>看完自动切换 · 点击停止后保持停止</small>
        </section>`;
      this.message = root.querySelector('#status');
      this.lessonLabel = root.querySelector('#lesson');
      this.button = root.querySelector('#toggle');
      const controls = [['#double-speed', 'doubleSpeed'], ['#auto-mute', 'autoMute'], ['#auto-resume', 'autoResume']]
        .map(([selector, key]) => [root.querySelector(selector), key]);
      this.playback.subscribe(preferences => {
        for (const [input, key] of controls) input.checked = preferences[key];
        if (!preferences.autoResume) {
          this.recovery.stop();
          if (this.running && this.video?.paused) this.status('视频已暂停，自动恢复已关闭');
        } else if (this.running && this.currentId) {
          this.recovery.start();
          this.recovery.tick();
        }
        this.progress();
      });
      for (const [input, key] of controls) {
        input.addEventListener('change', async () => {
          input.disabled = true;
          try { await this.playback.update({ [key]: input.checked }); }
          catch (error) { this.status(`播放设置未保存：${error.message}`); }
          finally { input.disabled = false; }
        });
      }
      this.button.addEventListener('click', () => { if (this.running) void this.stop(); else void this.start(); });
      document.body.append(this.host);
      this.updateLesson();
    }

    status(text) {
      if (this.message && this.message.textContent !== text) this.message.textContent = text;
      if (this.button) this.button.textContent = this.running ? '停止辅助播放' : '开始辅助播放';
    }

    updateLesson() {
      if (!this.lessonLabel) return;
      const lesson = this.lessons.find(item => item.id === this.currentId);
      this.lessonLabel.textContent = lesson?.title || (this.currentId ? '正在读取当前视频…' : `课程视频 · 共 ${this.lessons.length} 节`);
    }

    async save() { await chrome.storage.local.set({ [this.context.key]: this.state }); }

    async start() {
      if (this.starting || this.running) return;
      this.starting = true;
      this.button.disabled = true;
      const generation = ++this.generation;
      try {
        const acquired = await new Promise((resolve, reject) => {
          navigator.locks.request(`cnmooc-autoplay-${this.context.id}`, { ifAvailable: true }, lock => {
            if (!lock) { resolve(false); return; }
            return new Promise(release => { this.releaseLock = release; resolve(true); });
          }).catch(reject);
        });
        if (!acquired) { this.status('另一个课程标签页正在续播，请先在那里停止'); return; }
        if (generation !== this.generation) { this.releaseLock?.(); this.releaseLock = null; return; }
        this.running = true;
        this.switching = false;
        this.state.enabled = true;
        this.button.disabled = false;
        this.status('正在读取课程目录…');
        await this.save();
        if (!this.running || generation !== this.generation) return;
        if (this.currentId) this.recovery.start();
        await this.loadCatalog();
        if (!this.running || generation !== this.generation) return;
        const current = this.lessons.find(lesson => lesson.id === this.currentId);
        if (!current || current.done || this.state.completed.includes(current.id)) {
          this.navigate(Queue.next(this.lessons, this.currentId, this.state.completed));
          return;
        }
        if (current.locked) throw new Error('当前视频尚未解锁');
        this.discoverVideo();
        void this.play();
      } catch (error) {
        if (this.running && generation === this.generation) {
          this.recovery.request(`暂时无法开始：${error.message}`, 'page');
        } else this.status(`续播未启动：${error.message}`);
      } finally {
        this.starting = false;
        this.button.disabled = false;
      }
    }

    discoverVideo() {
      if (!this.currentId) return;
      const video = document.querySelector('video');
      if (!video || this.bound.has(video)) return;
      this.video = video;
      this.playRequest = null;
      this.playback.apply(video);
      this.bound.add(video);
      video.addEventListener('ended', event => { void this.ended(event, video); });
      video.addEventListener('loadedmetadata', () => {
        if (this.running && !this.switching && video === this.video) void this.play();
      });
      video.addEventListener('playing', () => { if (this.running && video === this.video) this.progress(); });
      video.addEventListener('pause', () => {
        if (!this.running || this.switching || video !== this.video || video.ended) return;
        this.checkpoint.observe(video, true);
        if (!this.recovery.request(video.error ? '视频解码或加载出错' : '视频已暂停', video.error ? 'media' : 'play')) {
          this.status('视频已暂停，自动恢复已关闭');
        }
      });
      video.addEventListener('canplay', () => {
        if (this.running && !this.switching && video === this.video && video.paused) void this.play();
      });
      video.addEventListener('timeupdate', () => this.progress());
      video.addEventListener('error', () => {
        if (!this.running || this.switching || video !== this.video) return;
        this.checkpoint.prepare(video);
        if (!this.recovery.request('视频解码或加载出错', 'media')) this.status('视频出错，自动恢复已关闭');
      });
      if (this.running && !this.switching) void this.play();
    }

    async play() {
      if (!this.running || this.switching) return;
      const video = this.video;
      if (!video) { this.status('等待视频播放器加载，将自动重试…'); return; }
      if (video.error) { this.recovery.request('视频解码或加载出错', 'media'); return; }
      if (video.ended) { this.recovery.request('本节已结束，重新检查目录', 'page'); return; }
      if (this.playRequest?.video === video) return;
      const request = { video };
      this.playRequest = request;
      try {
        this.playback.apply(video);
        this.checkpoint.restore(video);
        await video.play();
        if (!this.running && video === this.video) video.pause();
        else if (this.running && !this.switching) this.progress();
      } catch (error) {
        if (!this.running || this.switching) return;
        const reason = error.name === 'NotAllowedError' ? '浏览器暂未允许播放，可点击播放器；将继续重试' : `播放中断：${error.message}`;
        this.recovery.request(reason, video.error ? 'media' : 'play');
      } finally {
        if (this.playRequest === request) this.playRequest = null;
      }
    }

    reloadPlayer() {
      if (!this.running || this.switching || !this.video) return;
      this.checkpoint.prepare(this.video);
      this.playRequest = null;
      this.video.load();
      this.playback.apply(this.video);
    }

    async reloadPage() {
      const generation = this.generation;
      const recoveryEpoch = this.recovery.epoch;
      this.checkpoint.prepare(this.video);
      const stored = (await chrome.storage.local.get(this.context.key))[this.context.key];
      if (!this.running || this.switching || generation !== this.generation ||
          recoveryEpoch !== this.recovery.epoch || stored?.enabled !== true) return;
      location.reload();
    }

    progress() {
      const video = this.video;
      if (!this.running || this.switching || !video || video.error || video.paused || video.ended) return;
      // play() may have started before metadata arrived; restore once it is actually playable.
      this.checkpoint.restore(video);
      this.checkpoint.observe(video);
      this.recovery.observe(video);
      const format = seconds => Number.isFinite(seconds) ?
        `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}` : '--:--';
      this.status(`正在播放 ${format(video.currentTime)} / ${format(video.duration)} · ${video.playbackRate}×${video.muted ? ' · 静音' : ''} · 待播 ${Queue.remaining(this.lessons, this.state.completed)} 节`);
    }

    async ended(event, video) {
      if (!this.running || this.switching || video !== this.video || !Queue.isNaturalEnd(event, video)) return;
      this.recovery.cancel();
      this.checkpoint.clear();
      this.switching = true;
      const generation = this.generation;
      this.state.completed = [...new Set([...this.state.completed, this.currentId])];
      try { await this.save(); }
      catch (error) {
        this.switching = false;
        this.recovery.request(`保存状态失败：${error.message}`, 'page');
        return;
      }
      if (!this.running || generation !== this.generation) return;
      this.status('本节播放结束，3 秒后切换下一节…');
      this.timer = setTimeout(async () => {
        try {
          await this.loadCatalog();
          if (this.running && generation === this.generation) this.navigate(Queue.next(this.lessons, this.currentId, this.state.completed));
        } catch (error) {
          this.switching = false;
          this.recovery.request(`暂时无法切换：${error.message}`, 'page');
        }
      }, 3000);
    }

    navigate(lesson) {
      if (!this.running) return;
      if (!lesson) {
        void this.stop(false);
        this.status('所有已解锁视频均已看完');
        return;
      }
      this.recovery.stop();
      this.switching = true;
      this.status(`正在切换：${lesson.title}`);
      location.assign(`/study/initplay/${lesson.id}.mooc`);
    }

    async stop(pause = true) {
      this.running = false;
      this.starting = false;
      this.switching = false;
      ++this.generation;
      this.recovery.stop();
      clearTimeout(this.timer);
      this.state.enabled = false;
      this.checkpoint.observe(this.video, true);
      this.releaseLock?.(); this.releaseLock = null;
      if (pause) this.video?.pause();
      this.status('辅助播放已停止');
      try { await this.save(); }
      catch (error) { this.status(`本页已停止，设置未保存：${error.message}`); }
    }

    cleanup() {
      this.running = false;
      ++this.generation;
      this.recovery.stop();
      this.checkpoint.observe(this.video, true);
      clearTimeout(this.timer);
      this.observer?.disconnect();
      this.releaseLock?.(); this.releaseLock = null;
    }
  }

  globalThis.CnmoocCourseAutoplay = CourseAutoplay;
  const playback = new globalThis.CnmoocPlaybackSettings(chrome.storage, document);
  const launch = () => {
    const context = globalThis.CnmoocCourseContext.fromDocument(document, location.pathname);
    if (context) void new CourseAutoplay(context, playback).init();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', launch, { once: true });
  else launch();
})();
