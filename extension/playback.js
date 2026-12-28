(() => {
  'use strict';
  class PlaybackPreferences {
    constructor(value = {}) {
      this.doubleSpeed = value?.doubleSpeed !== false;
      this.autoMute = value?.autoMute !== false;
      this.autoResume = value?.autoResume !== false;
    }

    apply(video) {
      const rate = this.doubleSpeed ? 2 : 1;
      // Only assign changed properties: media setters emit rate/volume events.
      if (video.defaultPlaybackRate !== rate) video.defaultPlaybackRate = rate;
      if (video.playbackRate !== rate) video.playbackRate = rate;
      if (video.defaultMuted !== this.autoMute) video.defaultMuted = this.autoMute;
      if (video.muted !== this.autoMute) video.muted = this.autoMute;
    }

    toJSON() { return { doubleSpeed: this.doubleSpeed, autoMute: this.autoMute, autoResume: this.autoResume }; }
  }

  class PlaybackSettings {
    static KEY = 'cnmooc.playback.preferences';

    constructor(storage, doc) {
      this.storage = storage;
      this.doc = doc;
      this.preferences = new PlaybackPreferences();
      this.subscribers = new Set();
      // Registered at document_start, before the website starts its player.
      for (const name of ['play', 'loadedmetadata', 'ratechange', 'volumechange']) {
        doc.addEventListener(name, event => {
          if (event.target?.tagName === 'VIDEO') this.apply(event.target);
        }, true);
      }
      storage.onChanged.addListener((changes, area) => {
        if (area !== 'local' || !changes[PlaybackSettings.KEY]) return;
        this.preferences = new PlaybackPreferences(changes[PlaybackSettings.KEY].newValue);
        this.refresh();
      });
      this.ready = this.load();
    }

    async load() {
      const data = await this.storage.local.get(PlaybackSettings.KEY);
      this.preferences = new PlaybackPreferences(data[PlaybackSettings.KEY]);
      this.refresh();
    }

    apply(video) { this.preferences.apply(video); }

    refresh() {
      for (const video of this.doc.querySelectorAll('video')) this.apply(video);
      for (const callback of this.subscribers) callback(this.preferences);
    }

    subscribe(callback) {
      this.subscribers.add(callback);
      callback(this.preferences);
    }

    async update(patch) {
      const previous = this.preferences;
      this.preferences = new PlaybackPreferences({ ...previous.toJSON(), ...patch });
      this.refresh();
      try {
        await this.storage.local.set({ [PlaybackSettings.KEY]: this.preferences.toJSON() });
      } catch (error) {
        this.preferences = previous;
        this.refresh();
        throw error;
      }
    }
  }

  globalThis.CnmoocPlaybackPreferences = PlaybackPreferences;
  globalThis.CnmoocPlaybackSettings = PlaybackSettings;
})();
