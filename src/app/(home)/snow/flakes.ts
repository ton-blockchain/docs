const capacity = 720;
const stride = 4; // x, y, fall speed, sway phase
const gustRadius = 150;
const tile = 18;
const angles = 12;

function crystalStrip(color: string) {
  const strip = document.createElement('canvas');
  strip.width = tile * angles;
  strip.height = tile;
  const ctx = strip.getContext('2d')!;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.8;
  ctx.lineCap = 'round';
  for (let frame = 0; frame < angles; frame++) {
    ctx.setTransform(1, 0, 0, 1, (frame + 0.5) * tile, tile / 2);
    ctx.rotate((frame * Math.PI) / (3 * angles));
    ctx.beginPath();
    for (let arm = 0; arm < 6; arm++) {
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -8);
      ctx.moveTo(-1.6, -5.5);
      ctx.lineTo(0, -3.8);
      ctx.lineTo(1.6, -5.5);
      ctx.rotate(Math.PI / 3);
    }
    ctx.stroke();
  }
  return strip;
}

export function createFlakes(spacing: number, gridTop: number) {
  const light = crystalStrip('#779bbdb3');
  const dark = crystalStrip('#eff6fcc9');
  const flakes = new Float32Array(capacity * stride);
  let count = 0;
  let width = 0;
  let height = 0;

  const powder = new Float32Array(48 * 5); // x, page y, vx, vy, remaining seconds
  let nextPuff = 0;

  function scatter(x: number, y: number, area: number) {
    const count = Math.min(7, Math.ceil(area / 36));
    for (let n = 0; n < count; n++) {
      powder[nextPuff] = x + Math.random() * 14 - 7;
      powder[nextPuff + 1] = y + Math.random() * 6;
      powder[nextPuff + 2] = Math.random() * 156 - 78;
      powder[nextPuff + 3] = -24 - Math.random() * 86;
      powder[nextPuff + 4] = 0.18 + Math.random() * 0.22;
      nextPuff = (nextPuff + 5) % powder.length;
    }
  }

  const gusts = new Float32Array(30 * 4);
  let cursor = 0;
  let pointerX = 0;
  let pointerY = 0;
  let lastX = 0;
  let lastY = 0;
  let lastMove = -Infinity;

  function move(event: PointerEvent) {
    pointerX = event.clientX;
    pointerY = event.clientY;
    if (event.timeStamp - lastMove > 150) {
      lastX = pointerX;
      lastY = pointerY;
    }
    lastMove = event.timeStamp;
  }

  function wind(dt: number) {
    const decay = Math.exp(-2.2 * dt);
    for (let i = 0; i < gusts.length; i += 4) {
      gusts[i + 2] *= decay;
      gusts[i + 3] *= decay;
    }
    const dx = pointerX - lastX;
    const dy = pointerY - lastY;
    const distance = Math.hypot(dx, dy);
    const force = Math.min(1.8, distance / (400 * dt), 180 / Math.max(distance, 1));
    gusts[cursor] = (lastX + pointerX) / 2;
    gusts[cursor + 1] = (lastY + pointerY) / 2;
    gusts[cursor + 2] = dx * force;
    gusts[cursor + 3] = dy * force;
    cursor = (cursor + 4) % gusts.length;
    lastX = pointerX;
    lastY = pointerY;
  }

  function resize(w: number, h: number) {
    const next = Math.min(capacity, 2 * Math.ceil((w * h) / 5200));
    const columns = Math.max(1, Math.floor(w / spacing));
    const firstRow = gridTop + Math.max(0, Math.floor(-gridTop / spacing)) * spacing;
    const cells = columns * Math.ceil((h - firstRow) / spacing);
    for (let i = 0; i < next * stride; i += stride) {
      if (i < count * stride) {
        flakes[i] *= w / width;
        flakes[i + 1] *= h / height;
      } else {
        const cell = Math.floor(((i / stride + Math.random()) * cells) / next);
        flakes[i] = ((cell % columns) + 0.5) * spacing;
        flakes[i + 1] = firstRow + (Math.floor(cell / columns) + 0.5) * spacing;
        flakes[i + 2] = 24 + Math.random() * 45;
        flakes[i + 3] = Math.random() * 2 * Math.PI;
      }
    }
    width = w;
    height = h;
    count = next;
  }

  function draw(
    ctx: CanvasRenderingContext2D,
    dt: number,
    time: number,
    isDark: boolean,
    landed: (x: number, y: number, distance: number) => boolean,
  ) {
    wind(dt);
    const breeze = 6 * Math.sin(time * 0.4);
    const active = time * 1000 - lastMove < 1200;
    const crystals = isDark ? dark : light;
    ctx.fillStyle = isDark ? '#eff6fc99' : '#779bbd80';
    ctx.beginPath();
    for (let i = 0; i < count * stride; i += stride) {
      const speed = flakes[i + 2];
      const phase = flakes[i + 3];
      let vx = 13 * Math.sin(time + phase) + breeze;
      let vy = speed;
      if (active) {
        for (let j = 0; j < gusts.length; j += 4) {
          const dx = flakes[i] - gusts[j];
          const dy = flakes[i + 1] - gusts[j + 1];
          const weight = 1 - (dx * dx + dy * dy) / (gustRadius * gustRadius);
          if (weight <= 0) continue;
          vx += gusts[j + 2] * weight * weight;
          vy += gusts[j + 3] * weight * weight;
        }
      }
      let x = flakes[i] + vx * dt;
      const distance = vy * dt;
      const y = flakes[i + 1] + distance;
      if (y > height || (distance > 0 && landed(x, y, distance))) {
        flakes[i] = Math.random() * width;
        flakes[i + 1] = -5;
        continue;
      }
      if (x < 0) x += width;
      if (x > width) x -= width;
      flakes[i] = x;
      flakes[i + 1] = y;
      let radius = speed / 36;
      if (speed > 54) {
        const proximity = (speed - 54) / 15;
        const size = 3 + 5 * proximity;
        const blend = Math.min(1, 2 * proximity);
        const frame = Math.floor(phase * angles + time * (1 + 4 * proximity)) % angles;
        const angle = phase < Math.PI ? frame : angles - 1 - frame;
        ctx.globalAlpha = blend;
        ctx.drawImage(
          crystals,
          angle * tile,
          0,
          tile,
          tile,
          x - size / 2,
          y - size / 2,
          size,
          size,
        );
        if (blend === 1) continue;
        radius *= Math.sqrt(1 - blend);
      }
      ctx.moveTo(x + radius, y);
      ctx.arc(x, y, radius, 0, 2 * Math.PI);
    }
    ctx.globalAlpha = 1;
    const scroll = window.scrollY;
    for (let i = 0; i < powder.length; i += 5) {
      if (powder[i + 4] <= 0) continue;
      const x = (powder[i] += powder[i + 2] * dt);
      const y = (powder[i + 1] += powder[i + 3] * dt) - scroll;
      powder[i + 3] += 310 * dt;
      const radius = 3.5 * powder[i + 4];
      powder[i + 4] -= dt;
      ctx.moveTo(x + radius, y);
      ctx.arc(x, y, radius, 0, 2 * Math.PI);
    }
    ctx.fill();
  }

  return { resize, draw, move, scatter };
}
