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
      gain.gain.exponentialRampToValueAtTime(gainLevel, now + 0.015);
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

    playDrawStart() {
      this.tone(440, 0.1, 'triangle', 0.15, 0);
      this.tone(587.33, 0.12, 'triangle', 0.15, 0.07);
      this.tone(880, 0.18, 'triangle', 0.18, 0.15);
    }

    playCorrect() {
      this.tone(587.33, 0.11, 'triangle', 0.2, 0);
      this.tone(880, 0.14, 'triangle', 0.2, 0.08);
      this.tone(1174.66, 0.24, 'triangle', 0.22, 0.16);
    }

    playHint() {
      this.tone(740, 0.08, 'sine', 0.1, 0);
    }

    playTick() {
      this.tone(920, 0.045, 'sine', 0.11, 0);
    }

    playTurnEnd() {
      this.tone(523.25, 0.15, 'triangle', 0.16, 0);
      this.tone(659.25, 0.18, 'triangle', 0.16, 0.1);
      this.tone(783.99, 0.28, 'triangle', 0.18, 0.2);
    }

    playVictory() {
      const notes = [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5, 1318.5];
      notes.forEach((n, idx) => {
        this.tone(n, idx === notes.length - 1 ? 0.6 : 0.15, 'triangle', 0.22, idx * 0.1);
      });
    }
  }

  window.SoundFX = new SoundFX();
})();
