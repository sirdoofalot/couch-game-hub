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

    tone(freq, duration, type = 'sine', gainLevel = 0.18, delay = 0) {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(gainLevel, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    }

    playBuzz() {
      this.tone(880, 0.14, 'triangle', 0.24, 0);
      this.tone(1174.66, 0.22, 'triangle', 0.22, 0.07);
    }

    playUnlock() {
      this.tone(660, 0.1, 'sine', 0.12, 0);
    }

    playCursorMove() {
      this.tone(520, 0.045, 'sine', 0.08, 0);
    }

    playCorrect() {
      this.tone(523.25, 0.14, 'triangle', 0.2, 0);
      this.tone(659.25, 0.14, 'triangle', 0.2, 0.09);
      this.tone(783.99, 0.16, 'triangle', 0.22, 0.18);
      this.tone(1046.5, 0.34, 'triangle', 0.24, 0.27);
    }

    playIncorrect() {
      this.tone(195, 0.22, 'sawtooth', 0.14, 0);
      this.tone(145, 0.34, 'sawtooth', 0.16, 0.14);
    }

    playDailyDouble() {
      const notes = [440, 554.37, 659.25, 880, 659.25, 880, 1108.73];
      notes.forEach((n, idx) => {
        this.tone(n, 0.16, 'triangle', 0.2, idx * 0.08);
      });
    }

    playVictory() {
      const notes = [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5];
      notes.forEach((n, idx) => {
        this.tone(n, idx === notes.length - 1 ? 0.55 : 0.16, 'triangle', 0.22, idx * 0.1);
      });
    }
  }

  window.SoundFX = new SoundFX();
})();
