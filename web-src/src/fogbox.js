// The "generating" box: slow white fog and soft random shapes drifting on a light canvas.
// It replaces the live video preview. Everything is random per run, drawn at low
// resolution (the browser scales it up, which gives the soft look for free) and stops
// completely when stop() is called.

const W = 260;
const H = 160;
const TAU = Math.PI * 2;

const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

// white fog with faint cool tints, so it reads as air and not as colour
const FOG = ["255,255,255", "255,255,255", "255,255,255", "236,243,255", "244,240,255", "232,246,250"];
// shapes are pale and sit under the fog
const SHAPE = ["188,206,255", "206,196,255", "190,228,240", "214,220,236", "255,214,224"];

function makeBlob(big) {
  return {
    x: rnd(0.1, 0.9) * W,
    y: rnd(0.1, 0.9) * H,
    r: big ? rnd(55, 105) : rnd(26, 58),
    ax: rnd(18, big ? 60 : 85),
    ay: rnd(10, big ? 40 : 55),
    sx: rnd(0.08, big ? 0.22 : 0.4) * (Math.random() < 0.5 ? -1 : 1),
    sy: rnd(0.07, big ? 0.2 : 0.36) * (Math.random() < 0.5 ? -1 : 1),
    px: rnd(0, TAU),
    py: rnd(0, TAU),
    a: big ? rnd(0.3, 0.6) : rnd(0.22, 0.5),
    // the size slowly breathes
    pr: rnd(0, TAU),
    sr: rnd(0.1, 0.3),
    c: pick(FOG),
  };
}

function makeShape() {
  return {
    kind: pick(["circle", "ring", "tri", "square", "pill"]),
    x: rnd(0, 1) * W,
    y: rnd(0, 1) * H,
    s: rnd(12, 34),
    rot: rnd(0, TAU),
    vr: rnd(-0.25, 0.25),
    vx: rnd(-7, 7),
    vy: rnd(-5, 5),
    a: rnd(0.16, 0.34),
    c: pick(SHAPE),
  };
}

function drawShape(ctx, s) {
  ctx.save();
  ctx.translate(s.x, s.y);
  ctx.rotate(s.rot);
  const col = `rgba(${s.c},${s.a})`;
  ctx.fillStyle = col;
  ctx.strokeStyle = col;
  ctx.lineWidth = 3;
  ctx.beginPath();
  if (s.kind === "circle") ctx.arc(0, 0, s.s, 0, TAU);
  else if (s.kind === "ring") ctx.arc(0, 0, s.s, 0, TAU);
  else if (s.kind === "tri") {
    ctx.moveTo(0, -s.s);
    ctx.lineTo(s.s * 0.9, s.s * 0.7);
    ctx.lineTo(-s.s * 0.9, s.s * 0.7);
    ctx.closePath();
  } else if (s.kind === "square") ctx.rect(-s.s * 0.75, -s.s * 0.75, s.s * 1.5, s.s * 1.5);
  else {
    const w = s.s * 1.7, h = s.s * 0.7, r = h;
    ctx.moveTo(-w + r, -h);
    ctx.lineTo(w - r, -h);
    ctx.arc(w - r, 0, h, -Math.PI / 2, Math.PI / 2);
    ctx.lineTo(-w + r, h);
    ctx.arc(-w + r, 0, h, Math.PI / 2, (Math.PI * 3) / 2);
    ctx.closePath();
  }
  if (s.kind === "ring") ctx.stroke();
  else ctx.fill();
  ctx.restore();
}

function drawBlob(ctx, b, t) {
  const x = b.x + Math.sin(t * b.sx + b.px) * b.ax;
  const y = b.y + Math.cos(t * b.sy + b.py) * b.ay;
  const r = b.r * (1 + 0.14 * Math.sin(t * b.sr + b.pr));
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, `rgba(${b.c},${b.a})`);
  g.addColorStop(0.55, `rgba(${b.c},${b.a * 0.45})`);
  g.addColorStop(1, `rgba(${b.c},0)`);
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

/** Starts the fog inside `host` (an element). Returns stop(). */
export function startFog(host) {
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  c.className = "fog";
  host.append(c);
  const ctx = c.getContext("2d");

  const back = Array.from({ length: 7 }, () => makeBlob(true));
  const shapes = Array.from({ length: 7 }, makeShape);
  const mid = Array.from({ length: 8 }, () => makeBlob(true));
  const front = Array.from({ length: 9 }, () => makeBlob(false));
  const tint = rnd(0, 1); // each run leans a little warmer or cooler
  let raf = 0;
  let last = 0;
  let t = rnd(0, 50);
  let alive = true;
  let seen = false;

  const stop = () => {
    alive = false;
    cancelAnimationFrame(raf);
    c.remove();
  };

  const frame = (now) => {
    if (!alive) return;
    // the box stops itself once it has been shown and then removed from the page
    if (c.isConnected) seen = true;
    else if (seen) return stop();
    raf = requestAnimationFrame(frame);
    // 30 frames a second is plenty for slow fog and keeps the phone cool while it renders
    if (now - last < 33) return;
    const dt = Math.min(0.1, (now - last) / 1000 || 0.033);
    last = now;
    t += dt;

    const bg = ctx.createLinearGradient(0, 0, W * 0.6, H);
    bg.addColorStop(0, tint < 0.5 ? "#f7f9ff" : "#f8f8ff");
    bg.addColorStop(1, tint < 0.5 ? "#e4ebf7" : "#e8e9f6");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    back.forEach((b) => drawBlob(ctx, b, t));
    shapes.forEach((s) => {
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.rot += s.vr * dt;
      const m = s.s * 2;
      if (s.x < -m) s.x = W + m;
      else if (s.x > W + m) s.x = -m;
      if (s.y < -m) s.y = H + m;
      else if (s.y > H + m) s.y = -m;
      drawShape(ctx, s);
    });
    mid.forEach((b) => drawBlob(ctx, b, t * 1.15 + 9));
    front.forEach((b) => drawBlob(ctx, b, t * 1.4 + 21));

    // a very soft edge, so the box feels like a window into the air
    const v = ctx.createRadialGradient(W / 2, H / 2, H * 0.45, W / 2, H / 2, W * 0.75);
    v.addColorStop(0, "rgba(255,255,255,0)");
    v.addColorStop(1, "rgba(214,222,238,0.38)");
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, W, H);
  };
  raf = requestAnimationFrame(frame);

  return stop;
}
