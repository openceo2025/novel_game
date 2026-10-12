// BGM（ループ・フェードイン/アウト・音量）と効果音の再生
export class AudioManager {
  constructor() {
    this.bgm = null; // {el, assetId, base}
    this.bgmVolume = 0.7;
    this.seVolume = 0.8;
    this.fades = new Set();
    this.unlocked = false;
    this.pendingBgm = null;
  }

  setVolumes(bgm, se) {
    this.bgmVolume = bgm;
    this.seVolume = se;
    if (this.bgm) this.bgm.el.volume = clamp(this.bgm.base * this.bgmVolume);
  }

  /** ブラウザの自動再生制限のため、ユーザー操作後に呼ぶ */
  unlock() {
    if (this.unlocked) return;
    this.unlocked = true;
    if (this.pendingBgm) {
      const p = this.pendingBgm;
      this.pendingBgm = null;
      this.playBgm(p.url, p.opts);
    }
  }

  playBgm(url, { assetId, volume = 100, loop = true, fadeIn = 0, assetVolume = 100 } = {}) {
    if (!url) return;
    const base = (volume / 100) * (assetVolume / 100);
    if (this.bgm && this.bgm.assetId === assetId && !this.bgm.el.paused) {
      this.bgm.base = base;
      this.bgm.el.loop = loop;
      this.fadeTo(this.bgm.el, clamp(base * this.bgmVolume), 300);
      return;
    }
    if (!this.unlocked) {
      this.pendingBgm = { url, opts: { assetId, volume, loop, fadeIn, assetVolume } };
      return;
    }
    this.stopBgm(fadeIn ? Math.min(fadeIn, 800) : 200);
    const el = new Audio(url);
    el.loop = loop;
    el.preload = 'auto';
    el.volume = fadeIn ? 0 : clamp(base * this.bgmVolume);
    el.play().catch(() => {
      // 再生できなかった場合は次のユーザー操作で再試行
      this.unlocked = false;
      this.pendingBgm = { url, opts: { assetId, volume, loop, fadeIn, assetVolume } };
    });
    this.bgm = { el, assetId, base };
    if (fadeIn) this.fadeTo(el, clamp(base * this.bgmVolume), fadeIn);
  }

  stopBgm(fadeOut = 0) {
    this.pendingBgm = null;
    const cur = this.bgm;
    this.bgm = null;
    if (!cur) return;
    if (!fadeOut) {
      cur.el.pause();
      return;
    }
    this.fadeTo(cur.el, 0, fadeOut, () => cur.el.pause());
  }

  playSe(url, volume = 100) {
    if (!url || !this.unlocked) return;
    const el = new Audio(url);
    el.volume = clamp((volume / 100) * this.seVolume);
    el.play().catch(() => {});
  }

  fadeTo(el, target, ms, done) {
    const start = el.volume;
    const t0 = performance.now();
    const f = { stop: false };
    this.fades.add(f);
    const tick = () => {
      if (f.stop) return;
      const k = Math.min(1, (performance.now() - t0) / ms);
      el.volume = clamp(start + (target - start) * k);
      if (k < 1) requestAnimationFrame(tick);
      else {
        this.fades.delete(f);
        done?.();
      }
    };
    requestAnimationFrame(tick);
  }

  dispose() {
    for (const f of this.fades) f.stop = true;
    this.bgm?.el.pause();
    this.bgm = null;
    this.pendingBgm = null;
  }
}

const clamp = (v) => Math.max(0, Math.min(1, v));
