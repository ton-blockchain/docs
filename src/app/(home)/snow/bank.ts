const spacing = 8;
const maxBallRadius = 26;
const packedDepth = 6;

function makePowder(ctx: CanvasRenderingContext2D, width: number, depth: number) {
  const image = ctx.createImageData(width, depth);
  const phase = Math.random() * Math.PI * 2;
  for (let x = 0; x < width; x++) {
    const drift = Math.sin(x / 37 + phase) + Math.sin(x / 13);
    for (let y = 0; y < depth; y++) {
      const patch = 0.5 + 0.16 * (drift + Math.sin(x / 8 + y / 6));
      const grain = Math.random() ** 5;
      const base = Math.max(0, 1 - (depth - y) / (7 + 2 * drift));
      const shade = 1 + patch * (4 + 30 * grain) + 10 * base * base;
      const i = (y * width + x) * 4;
      image.data[i] = 255 - shade;
      image.data[i + 1] = 255 - shade * 0.76;
      image.data[i + 2] = 255 - shade * 0.48;
      image.data[i + 3] = 255;
    }
  }
  return image;
}

export function createBank(
  surface: HTMLElement,
  button: HTMLButtonElement,
  depth: number,
  scatter: (x: number, y: number, area: number) => void,
) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  button.append(canvas);
  const phase = Math.random() * Math.PI * 2;
  let powder: ImageData;
  let heights = new Float64Array(0);
  let limits = new Float32Array(0);
  let step = spacing;
  let dirty = false;
  const bank = {
    surface,
    button,
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    measure(rect: DOMRect, layer: DOMRect, corner: number) {
      bank.x = rect.left - layer.left + corner / 2;
      bank.y = rect.top - layer.top + 1;
      const width = Math.max(spacing, rect.width - corner);
      if (bank.width !== width) {
        bank.width = width;
        canvas.width = Math.ceil(width);
        canvas.height = depth;
        powder = makePowder(ctx, canvas.width, depth);
        const length = Math.ceil(bank.width / spacing) + 1;
        step = bank.width / (length - 1);
        const previous = heights;
        heights = new Float64Array(length);
        limits = new Float32Array(length);
        const slope = Math.min(bank.width / 2, depth + corner);
        for (let i = 1; i < length - 1; i++) {
          const edge = Math.min(i, length - 1 - i) * step;
          const t = Math.min(1, edge / slope);
          const taper = t * t * (3 - 2 * t);
          const drift =
            0.92 + 0.05 * Math.sin(i * 0.22 + phase) + 0.03 * Math.sin(i * 0.53 - phase);
          limits[i] = taper * depth * drift;
          if (previous.length) {
            const j = Math.round((i * (previous.length - 1)) / (length - 1));
            heights[i] = Math.min(limits[i], previous[j]);
          }
        }
      }
      Object.assign(button.style, {
        left: bank.x + 'px',
        top: bank.y - depth + 'px',
        width: bank.width + 'px',
        height: depth + 'px',
      });
      dirty = true;
      bank.paint();
    },
    land(x: number, y: number, distance: number) {
      if (y < bank.y - depth || y > bank.y + distance || x < bank.x || x > bank.x + bank.width)
        return false;
      const i = Math.round((x - bank.x) / step);
      const top = bank.y - heights[i];
      // Lower cards need some flakes to pass through the ledges above them.
      if (y < top || y - distance >= top || Math.random() < 0.4) return false;
      for (let j = Math.max(0, i - 4); j <= Math.min(i + 4, heights.length - 1); j++) {
        if (heights[j] >= limits[j]) continue;
        const deposit = (5 - Math.abs(i - j)) * 0.15235 * (limits[j] / depth);
        heights[j] = Math.min(limits[j], heights[j] + deposit);
        dirty = true;
      }
      return true;
    },
    collect(x: number, radius: number, clearance = 0) {
      const i = Math.round((x - bank.x) / step);
      let area = 0;
      let crest = 0;
      for (let j = Math.max(0, i - 7); j <= Math.min(i + 7, heights.length - 1); j++) {
        const slope = clearance + Math.max(0, Math.abs(i - j) - 1.5) * step * 1.6;
        const take = heights[j] - slope;
        if (take <= 0) continue;
        area += take * step;
        crest = Math.max(crest, heights[j]);
        heights[j] = slope;
      }
      if (!area) return radius;
      scatter(x, bank.y - crest, area);
      dirty = true;
      if (radius >= maxBallRadius) return radius;
      return Math.min(
        maxBallRadius,
        Math.cbrt(radius ** 3 + (3 * area * packedDepth) / (4 * Math.PI)),
      );
    },
    restore(x: number, radius: number) {
      const area = (4 * Math.PI * radius ** 3) / (3 * packedDepth);
      function mound(i: number, peak: number) {
        const offset = bank.x + i * step - x;
        const height = peak - offset ** 2 / (16 * peak);
        return Math.max(heights[i], Math.min(limits[i], height));
      }

      let low = 0;
      let high = depth + bank.width / 4;
      while (high - low > 0.0001) {
        const peak = (low + high) / 2;
        let added = 0;
        for (let i = 1; i < heights.length - 1; i++) {
          added += (mound(i, peak) - heights[i]) * step;
        }
        if (added < area) low = peak;
        else high = peak;
      }
      for (let i = 1; i < heights.length - 1; i++) heights[i] = mound(i, high);
      const crest = heights[Math.min(heights.length - 1, Math.round((x - bank.x) / step))];
      scatter(x, bank.y - Math.max(radius, crest), area);
      dirty = true;
    },
    paint() {
      if (!dirty) return;
      let path = 'M0 ' + depth;
      bank.height = 0;
      for (let i = 1; i < heights.length - 1; i++) {
        bank.height = Math.max(bank.height, heights[i]);
        const x = i * step;
        const y = depth - heights[i];
        const midX = x + step / 2;
        const midY = depth - (heights[i] + heights[i + 1]) / 2;
        path += ` Q${x.toFixed(1)} ${y.toFixed(1)} ${midX.toFixed(1)} ${midY.toFixed(1)}`;
      }
      path += ` L${bank.width} ${depth}`;
      button.style.clipPath = `path('${path} Z')`;
      ctx.putImageData(powder, 0, 0);
      const ridge = new Path2D(path);
      ctx.strokeStyle = 'rgb(106 142 175 / 3%)';
      ctx.lineWidth = 7;
      ctx.stroke(ridge);
      ctx.lineWidth = 2;
      ctx.stroke(ridge);
      dirty = false;
    },
  };
  return bank;
}

export type Bank = ReturnType<typeof createBank>;
