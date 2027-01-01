import { useLayoutEffect, useRef } from 'react';
import { createBank, type Bank } from './bank';
import { createFlakes } from './flakes';
import { play } from './snowballs';
import styles from './snowfall.module.css';

const surfaces = [
  { selector: '[data-snow="prompt"] button', label: 'Copy prompt', depth: 60 },
  { selector: '[data-snow="payments"] a', label: 'Payments and integrations', depth: 44 },
  { selector: '[data-snow="tokens"] a', label: 'Fungible tokens', depth: 44 },
  { selector: '[data-snow="acton"] > div', label: 'Acton', depth: 76 },
];

function start(layer: HTMLDivElement, canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D) {
  const dots = document.getElementById('home-dots')!;
  const flakes = createFlakes(
    parseFloat(dots.style.backgroundSize),
    dots.getBoundingClientRect().top,
  );
  dots.hidden = true;
  const banks: Bank[] = [];
  for (const { selector, label, depth } of surfaces) {
    const surface = document.querySelector<HTMLElement>(selector);
    if (!surface) continue;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = styles.bank;
    button.ariaLabel = `Gather snow on ${label}. Activate twice to build a snowman.`;
    button.title = 'Sweep to roll a snowball, then drop it above another to build a snowman';
    layer.append(button);
    banks.push(createBank(surface, button, depth, flakes.scatter));
  }
  const { realign, move } = play(layer, banks);
  let width = 0;
  let height = 0;
  let scroll = 0;

  function measure() {
    width = document.documentElement.clientWidth;
    height = window.innerHeight;
    const rect = layer.getBoundingClientRect();
    const bounds = banks.map(({ surface }) => ({
      box: surface.getBoundingClientRect(),
      corner: parseFloat(getComputedStyle(surface).borderTopLeftRadius),
    }));
    banks.forEach((bank, i) => bank.measure(bounds[i].box, rect, bounds[i].corner));
    realign();
  }

  function resize() {
    const scale = Math.min(devicePixelRatio, 1.5);
    measure();
    canvas.width = width * scale;
    canvas.height = height * scale;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    flakes.resize(width, height);
  }

  function landed(x: number, y: number, distance: number) {
    for (const bank of banks) {
      if (bank.land(x, y + scroll, distance)) return true;
    }
    return false;
  }

  let previous = 0;
  let frame = 0;
  function animate(now: number) {
    frame = requestAnimationFrame(animate);
    if (now - previous < 1000 / 30 - 1) return;
    const dt = Math.min((now - previous) / 1000, 0.08);
    previous = now;
    scroll = window.scrollY;
    ctx.clearRect(0, 0, width, height);
    flakes.draw(ctx, dt, now / 1000, document.documentElement.classList.contains('dark'), landed);
    for (const bank of banks) bank.paint();
  }

  function visibility() {
    cancelAnimationFrame(frame);
    if (!document.hidden) frame = requestAnimationFrame(animate);
  }
  const observer = new ResizeObserver(measure);
  observer.observe(layer);
  for (const bank of banks) observer.observe(bank.surface);
  resize();
  window.addEventListener('pointermove', move);
  window.addEventListener('pointermove', flakes.move);
  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', visibility);
  visibility();

  return () => {
    dots.hidden = false;
    layer.onpointerup = layer.onlostpointercapture = null;
    layer.replaceChildren();
    cancelAnimationFrame(frame);
    observer.disconnect();
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointermove', flakes.move);
    window.removeEventListener('resize', resize);
    document.removeEventListener('visibilitychange', visibility);
  };
}

export default function Snowfall() {
  const layer = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (layer.current && canvas.current && ctx) return start(layer.current, canvas.current, ctx);
  }, []);

  return (
    <>
      <canvas
        ref={canvas}
        aria-hidden
        className="pointer-events-none fixed inset-0 -z-10 size-full"
      />
      <div ref={layer} className="pointer-events-none absolute inset-0 z-30 overflow-clip" />
    </>
  );
}
