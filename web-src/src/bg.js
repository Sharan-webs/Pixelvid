// A slow wireframe terrain that drifts toward the viewer. Pure canvas 2D.
export function startTerrain(canvas) {
  if (window.__noTerrain) return () => {};
  const ctx = canvas.getContext("2d");
  let w = 0, h = 0, dpr = 1, raf = 0, last = 0, alive = true;
  const COLS = 30, ROWS = 24;
  const specks = Array.from({ length: 38 }, (_, i) => ({ x: (i * 97.3) % 1, y: (i * 53.7) % 1, s: 0.4 + ((i * 31) % 10) / 10, v: 0.004 + ((i * 17) % 7) / 2200 }));

  function resize() {
    dpr = Math.min(1.5, window.devicePixelRatio || 1);
    w = canvas.clientWidth; h = canvas.clientHeight;
    canvas.width = Math.max(1, w * dpr); canvas.height = Math.max(1, h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resize();
  window.addEventListener("resize", resize);

  const height = (c, r, t) =>
    Math.sin(c * 0.55 + r * 0.31 + t * 0.35) * 0.55 + Math.sin(c * 0.21 - r * 0.47 + t * 0.2) * 0.45;

  function frame(ts) {
    if (!alive) return;
    raf = requestAnimationFrame(frame);
    if (ts - last < 40) return;
    last = ts;
    const t = ts / 1000;
    ctx.clearRect(0, 0, w, h);

    const horizon = h * 0.46;
    const speed = 0.55;
    const base = t * speed;
    const shift = base - Math.floor(base);
    const rowOff = Math.floor(base);
    const pts = [];
    for (let r = 0; r <= ROWS; r++) {
      const d = 1 + (r - shift) * 0.42;
      const k = 1 / d;
      const row = [];
      for (let c = 0; c <= COLS; c++) {
        const wx = (c - COLS / 2) * 0.62;
        const hy = height(c, r + rowOff, t) * 0.55;
        row.push([w / 2 + wx * k * w * 0.62, horizon + (1.15 - hy) * k * h * 0.36, k]);
      }
      pts.push(row);
    }
    ctx.lineWidth = 1;
    for (let r = ROWS; r >= 0; r--) {
      const row = pts[r];
      const k = row[0][2];
      const a = Math.min(0.5, k * 0.5) * (r > ROWS - 5 ? (ROWS - r) / 5 : 1);
      ctx.strokeStyle = `rgba(134,168,255,${a.toFixed(3)})`;
      ctx.beginPath();
      row.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
      ctx.stroke();
      if (r < ROWS) {
        ctx.strokeStyle = `rgba(134,168,255,${(a * 0.55).toFixed(3)})`;
        ctx.beginPath();
        const next = pts[r + 1];
        for (let c = 0; c <= COLS; c += 3) {
          ctx.moveTo(row[c][0], row[c][1]);
          ctx.lineTo(next[c][0], next[c][1]);
        }
        ctx.stroke();
      }
    }
    // drifting specks above the horizon
    ctx.fillStyle = "rgba(210,222,255,0.55)";
    for (const s of specks) {
      s.y -= s.v * 0.4; s.x += s.v * 0.25;
      if (s.y < 0) s.y = 1; if (s.x > 1) s.x = 0;
      ctx.globalAlpha = 0.25 + 0.5 * Math.abs(Math.sin(t * s.s + s.x * 9));
      ctx.fillRect(s.x * w, s.y * horizon, s.s * 1.5, s.s * 1.5);
    }
    ctx.globalAlpha = 1;
  }
  raf = requestAnimationFrame(frame);
  return () => { alive = false; cancelAnimationFrame(raf); window.removeEventListener("resize", resize); };
}
