(function () {
  class SoundFX {
    constructor() {
      this.ctx = null;
      this.muted = false;
    }

    ensureContext() {
      if (this.muted) return null;
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    setMuted(muted) {
      this.muted = Boolean(muted);
    }

    tone(freq, duration, type = 'sine', gainLevel = 0.16, delay = 0) {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(gainLevel, now + 0.014);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    }

    playJoin() {
      this.tone(523.25, 0.1, 'triangle', 0.14, 0);
      this.tone(659.25, 0.14, 'triangle', 0.14, 0.07);
    }

    playLockIn() {
      this.tone(740, 0.08, 'triangle', 0.16, 0);
      this.tone(987.77, 0.12, 'triangle', 0.14, 0.05);
    }

    playTick(urgent = false) {
      this.tone(urgent ? 920 : 600, 0.045, 'sine', urgent ? 0.12 : 0.06, 0);
    }

    playRoundStart() {
      this.tone(440, 0.1, 'triangle', 0.15, 0);
      this.tone(554.37, 0.1, 'triangle', 0.15, 0.07);
      this.tone(659.25, 0.18, 'triangle', 0.17, 0.14);
    }

    playRevealMeld() {
      // Shimmering Mind Meld (+3) fanfare!
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
      notes.forEach((n, idx) => {
        this.tone(n, idx === notes.length - 1 ? 0.42 : 0.15, 'triangle', 0.2, idx * 0.07);
      });
    }

    playRevealNormal() {
      this.tone(440, 0.12, 'sine', 0.14, 0);
      this.tone(587.33, 0.2, 'sine', 0.14, 0.09);
    }

    playSuddenDeath() {
      const notes = [330, 392, 493.88, 659.25];
      notes.forEach((n, idx) => {
        this.tone(n, 0.18, 'sawtooth', 0.1, idx * 0.09);
      });
    }

    playVictory() {
      const notes = [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5, 1318.5];
      notes.forEach((n, idx) => {
        this.tone(n, idx === notes.length - 1 ? 0.65 : 0.15, 'triangle', 0.22, idx * 0.1);
      });
    }
  }

  window.SoundFX = new SoundFX();
})();
