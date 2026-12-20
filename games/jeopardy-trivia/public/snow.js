(function () {
  /**
   * Smooth, lightweight HTML5 Canvas snow flurries overlay.
   * Pointer-events disabled so buzzing and clicking remain instant.
   */
  const canvas = document.getElementById('snow-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  let width = 0;
  let height = 0;
  let flakes = [];
  let running = true;
  let windPhase = 0;
  let rafId = null;

  function makeFlake(randomY = false) {
    const depth = Math.random(); // 0 = far/small, 1 = close/bright
    return {
      x: Math.random() * (width + 120) - 60,
      y: randomY ? Math.random() * height : -12 - Math.random() * 60,
      r: 1.2 + depth * 3.4,
      speedY: 0.55 + depth * 1.65,
      speedX: 0.35 + depth * 0.95,
      swayAmp: 0.4 + Math.random() * 1.1,
      swayPhase: Math.random() * Math.PI * 2,
      swaySpeed: 0.012 + Math.random() * 0.02,
      opacity: 0.28 + depth * 0.62,
      isCrystal: depth > 0.72 && Math.random() > 0.55
    };
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const targetCount = Math.min(115, Math.max(42, Math.floor((width * height) / 14000)));
    if (flakes.length < targetCount) {
      while (flakes.length < targetCount) flakes.push(makeFlake(true));
    } else if (flakes.length > targetCount) {
      flakes.length = targetCount;
    }
  }

  function drawCrystal(x, y, r) {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i;
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(a) * r * 1.5, y + Math.sin(a) * r * 1.5);
    }
    ctx.stroke();
  }

  function frame() {
    if (!running) return;
    ctx.clearRect(0, 0, width, height);

    windPhase += 0.008;
    // Gentle flurry gusts sweeping across the screen
    const gust = Math.sin(windPhase) * 0.75 + Math.sin(windPhase * 2.3) * 0.45 + 0.55;

    for (let i = 0; i < flakes.length; i++) {
      const f = flakes[i];
      f.swayPhase += f.swaySpeed;
      f.y += f.speedY;
      f.x += f.speedX * gust + Math.sin(f.swayPhase) * f.swayAmp;

      if (f.y > height + 20) {
        flakes[i] = makeFlake(false);
        continue;
      }
      if (f.x > width + 40) f.x = -30;
      if (f.x < -40) f.x = width + 30;

      if (f.isCrystal) {
        ctx.strokeStyle = `rgba(236, 250, 255, ${f.opacity * 0.85})`;
        ctx.lineWidth = 1;
        drawCrystal(f.x, f.y, f.r);
      } else {
        ctx.fillStyle = `rgba(245, 252, 255, ${f.opacity})`;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    rafId = requestAnimationFrame(frame);
  }

  window.addEventListener('resize', resize);
  resize();
  frame();

  window.SnowFX = {
    isRunning: () => running,
    setEnabled(enabled) {
      running = Boolean(enabled);
      canvas.style.display = running ? 'block' : 'none';
      if (running) {
        if (!rafId) frame();
      } else if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
        ctx.clearRect(0, 0, width, height);
      }
    }
  };
})();
