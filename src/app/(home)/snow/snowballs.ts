import type { Bank } from './bank';
import styles from './snowfall.module.css';

const tapTolerance = 5;
const doubleTapMs = 350;

type Ball = {
  button: HTMLButtonElement;
  bank: Bank;
  position: number;
  radius: number;
  headRadius: number;
  settling: boolean;
};

function center(ball: Ball) {
  const { bank, position, radius } = ball;
  return bank.x + Math.max(radius, Math.min(position * bank.width, bank.width - radius));
}

function place(ball: Ball, x = center(ball), y = ball.bank.y - ball.radius) {
  const { button, radius } = ball;
  button.style.width = button.style.height = 2 * radius + 'px';
  button.style.transform = `translate(${x - radius}px, ${y - radius}px)`;
}

function crossesCenter(other: Ball, radius: number, x: number, y: number, dx: number, dy: number) {
  const ox = x - center(other);
  const oy = y - (other.bank.y - other.radius);
  const t = Math.max(0, Math.min(1, (ox * dx + oy * dy) / (dx * dx + dy * dy)));
  return (ox - t * dx) ** 2 + (oy - t * dy) ** 2 <= radius ** 2;
}

export function play(layer: HTMLElement, banks: Bank[]) {
  const balls: Ball[] = [];
  let rolling: Ball | undefined;
  let dragging: Ball | undefined;
  let startX = 0;
  let startY = 0;
  let pressedAt: number | undefined;
  let lastTap: { ball: Ball; time: number; pointerType: string } | undefined;
  let restored: { bank: Bank; x: number; time: number } | undefined;

  function add(bank: Bank, x: number, radius: number, keep?: Ball) {
    if (balls.length >= 16) remove(balls[0] === keep ? balls[1] : balls[0]);
    const button = document.createElement('button');
    button.type = 'button';
    layer.append(button);
    const ball = {
      button,
      bank,
      position: (x - bank.x) / bank.width,
      radius,
      headRadius: 0,
      settling: false,
    };
    balls.push(ball);
    shape(ball);
    button.onpointerdown = (event) => drag(event, ball);
    button.onclick = (event) => {
      if (event.detail !== 0 || dragging || ball.settling) return;
      lastTap = undefined;
      rolling = undefined;
      if (ball.headRadius) return split(ball);
      const base = findBase(ball.bank, ball);
      if (base) {
        stack(base, ball);
        base.button.focus();
      } else {
        crumble(ball);
        ball.bank.button.focus();
      }
    };
    return ball;
  }

  function remove(ball: Ball) {
    balls.splice(balls.indexOf(ball), 1);
    ball.button.remove();
  }

  function findBase(bank: Bank, except?: Ball) {
    return balls.find(
      (ball) => ball.bank === bank && ball !== except && !ball.headRadius && !ball.settling,
    );
  }

  function shape(ball: Ball, headRadius = 0) {
    ball.headRadius = headRadius;
    const snowman = headRadius > 0;
    const { button } = ball;
    button.className = styles.ball;
    button.classList.toggle(styles.snowman, snowman);
    if (snowman) {
      button.style.setProperty('--head-size', 2 * headRadius + 'px');
      button.append(document.createElement('span'));
    } else {
      button.style.removeProperty('--head-size');
      button.replaceChildren();
    }
    button.title = snowman
      ? 'Click to break apart or drag off the edge'
      : 'Drop above another snowball to build a snowman or onto it to merge. Double-click or double-tap to crumble.';
    button.ariaLabel = snowman ? 'Snowman' : 'Snowball';
  }

  function gather(bank: Bank, x: number, keep?: Ball) {
    const ball = rolling?.bank === bank ? rolling : add(bank, x, 7, keep);
    ball.position = (x - bank.x) / bank.width;
    ball.radius = bank.collect(x, ball.radius);
    place(ball);
    return ball;
  }

  function stack(base: Ball, incoming: Ball) {
    const headRadius = Math.min(base.radius, incoming.radius);
    base.radius = Math.max(base.radius, incoming.radius);
    remove(incoming);
    shape(base, headRadius);
    place(base);
  }

  function combine(ball: Ball, x: number, y: number, held: boolean) {
    let base: Ball | undefined;
    let nearest = Infinity;
    let stackable = false;
    for (const other of balls) {
      if (other === ball || other === dragging || other.headRadius || other.settling) continue;
      const dx = x - center(other);
      const up = other.bank.y - other.radius - y;
      const distance = Math.hypot(dx, up);
      if (distance >= nearest) continue;

      const diameter = 2 * other.radius;
      const above = up > 0 && Math.abs(dx) <= distance / 2;
      const canStack = held && above && distance >= 0.5 * diameter && distance <= 1.7 * diameter;
      if (!canStack && distance > ball.radius + other.radius) continue;
      base = other;
      nearest = distance;
      stackable = canStack;
    }

    if (!base) return false;
    if (stackable) {
      stack(base, ball);
    } else {
      base.radius = Math.cbrt(base.radius ** 3 + ball.radius ** 3);
      remove(ball);
      place(base);
    }
    return true;
  }

  function split(ball: Ball) {
    const { bank, radius, headRadius } = ball;
    const direction = ball.position < 0.5 ? 1 : -1;
    const offset = direction * (radius + headRadius + 4);
    const head = add(bank, center(ball) + offset, headRadius, ball);
    shape(ball);
    place(head);
    head.settling = true;
    const fall = head.button.animate(
      [
        { translate: `${center(ball) - center(head)}px ${headRadius / 3 - 2 * radius}px` },
        { translate: '0 0' },
      ],
      { duration: 240, easing: 'ease-in' },
    );
    fall.onfinish = () => {
      head.settling = false;
    };
  }

  function drop(ball: Ball, x: number, y: number) {
    let target: Bank | undefined;
    for (const bank of banks) {
      if (x < bank.x || x > bank.x + bank.width || y > bank.y + 12) continue;
      if (!target || bank.y < target.y) target = bank;
    }
    const bottom = target ? target.y : window.scrollY + window.innerHeight + 4 * ball.radius;
    const distance = bottom - ball.radius - y;
    if (target) {
      ball.bank = target;
      ball.position = (x - target.x) / target.width;
      place(ball);
    } else {
      balls.splice(balls.indexOf(ball), 1);
      ball.button.style.pointerEvents = 'none';
      ball.button.tabIndex = -1;
      place(ball, x, bottom - ball.radius);
    }
    function land() {
      ball.settling = false;
      if (!target) ball.button.remove();
      else if (!ball.headRadius && balls.includes(ball)) {
        combine(ball, center(ball), ball.bank.y - ball.radius, false);
      }
    }
    if (distance <= 0) return land();
    ball.settling = true;
    const fall = ball.button.animate([{ translate: `0 ${-distance}px` }, { translate: '0 0' }], {
      duration: Math.sqrt((2 * distance) / 1800) * 1000,
      easing: 'cubic-bezier(0.33, 0, 0.67, 0.33)',
    });
    fall.onfinish = land;
  }

  function drag(event: PointerEvent, ball: Ball) {
    if (dragging || !event.isPrimary || event.button !== 0) return;
    rolling = undefined;
    dragging = ball;
    pressedAt = !ball.settling && event.currentTarget === ball.button ? event.timeStamp : undefined;
    ball.settling = false;
    startX = event.pageX;
    startY = event.pageY;
    for (const animation of ball.button.getAnimations()) animation.cancel();
    layer.setPointerCapture(event.pointerId);
    ball.button.style.zIndex = '2';
  }

  for (const bank of banks) {
    const { button } = bank;
    button.onpointermove = (event) => {
      const horizontal = Math.abs(event.movementX) > Math.abs(event.movementY);
      if (!dragging && !rolling && event.pointerType === 'mouse' && !event.buttons && horizontal) {
        if (restored?.bank === bank && Math.abs(event.pageX - restored.x) <= tapTolerance) return;
        restored = undefined;
        rolling = add(bank, event.pageX, 7);
      }
    };
    button.onpointerdown = (event) => {
      if (!dragging && event.isPrimary && event.button === 0) {
        if (
          restored?.bank === bank &&
          event.timeStamp - restored.time <= doubleTapMs &&
          Math.abs(event.pageX - restored.x) <= tapTolerance
        ) {
          return;
        }
        restored = undefined;
        drag(event, gather(bank, event.pageX));
      }
    };
    button.onclick = (event) => {
      if (event.detail !== 0 || dragging) return;
      lastTap = undefined;
      rolling = undefined;
      const base = findBase(bank);
      const x = bank.x + bank.width * (base ? 0.35 : 0.8);
      const next = gather(bank, x, base);
      if (base) stack(base, next);
    };
  }

  function dissolve(ball: Ball, x: number, y: number, duration: number) {
    balls.splice(balls.indexOf(ball), 1);
    const { button, radius } = ball;
    button.disabled = true;
    button.style.pointerEvents = 'none';
    const transform = `translate(${x - radius}px, ${y - radius}px) scale(0.2)`;
    const animation = button.animate(
      [
        { transform: button.style.transform, opacity: 1 },
        { transform, opacity: 0 },
      ],
      { duration, easing: 'ease-in', fill: 'forwards' },
    );
    animation.onfinish = () => button.remove();
  }

  function crumble(ball: Ball) {
    const x = center(ball);
    ball.bank.restore(x, ball.radius);
    dissolve(ball, x, ball.bank.y, 120);
  }

  function roll(ball: Ball, x: number, y: number) {
    if (ball.headRadius) return;
    const dx = x - startX;
    const dy = y - startY;
    const initialBottom = startY + ball.radius;
    startX = x;
    startY = y;
    // Leave diagonal lifts and descents available for stacking.
    if (Math.abs(dx) <= 2 * Math.abs(dy)) return;

    // Half the nominal bank spacing keeps fast swipes from skipping columns.
    const steps = Math.ceil(Math.abs(dx) / 4);
    const stepX = dx / steps;
    const stepY = dy / steps;
    for (let i = steps - 1; i >= 0; i--) {
      const px = x - i * stepX;
      const py = y - i * stepY;
      for (const bank of banks) {
        if (px < bank.x || px > bank.x + bank.width || py > bank.y) continue;
        if (initialBottom < bank.y - bank.height - 1) continue;
        const clearance = bank.y - py - ball.radius;
        if (clearance < bank.height) {
          ball.radius = bank.collect(px, ball.radius, Math.max(0, clearance));
        }
        if (initialBottom < bank.y - 1 || py + ball.radius < bank.y - 1) continue;

        for (let j = 0; j < balls.length; j++) {
          const other = balls[j];
          if (other.bank !== bank || other.headRadius || other.settling) continue;
          if (other.radius >= ball.radius) continue;
          if (!crossesCenter(other, ball.radius, px, py, stepX, stepY)) continue;
          ball.radius = Math.cbrt(ball.radius ** 3 + other.radius ** 3);
          dissolve(other, px, py, 100);
          j = -1; // Growth can bring previously checked balls within reach.
        }
      }
    }
  }

  function move(event: PointerEvent) {
    if (!event.isPrimary) return;
    // The rolling ball can block pointer moves from reaching the bank.
    if (rolling) {
      const { bank } = rolling;
      if (
        event.buttons ||
        event.pageY < bank.y - bank.height - 5 ||
        event.pageY > bank.y + 5 ||
        event.pageX < bank.x ||
        event.pageX > bank.x + bank.width
      ) {
        rolling = undefined;
      } else {
        gather(bank, event.pageX);
      }
    }
    if (!dragging || !layer.hasPointerCapture(event.pointerId)) return;
    if (pressedAt !== undefined) {
      if (Math.hypot(event.pageX - startX, event.pageY - startY) <= tapTolerance) return;
      pressedAt = undefined;
    }
    roll(dragging, event.pageX, event.pageY);
    place(dragging, event.pageX, event.pageY);
  }
  layer.onpointerup = (event) => {
    const ball = dragging;
    if (!ball || !layer.hasPointerCapture(event.pointerId)) return;
    const { pageX: x, pageY: y } = event;
    dragging = undefined;
    ball.button.style.zIndex = '';
    const previous = lastTap;
    lastTap = undefined;
    if (pressedAt !== undefined && Math.hypot(x - startX, y - startY) <= tapTolerance) {
      if (ball.headRadius) return split(ball);
      const { timeStamp: time, pointerType } = event;
      if (time - pressedAt > doubleTapMs) return;
      if (
        previous?.ball === ball &&
        previous.pointerType === pointerType &&
        time - previous.time <= doubleTapMs
      ) {
        restored = { bank: ball.bank, x, time };
        crumble(ball);
      } else {
        lastTap = { ball, time, pointerType };
      }
      return;
    }
    roll(ball, x, y);
    if (!ball.headRadius && combine(ball, x, y, true)) return;
    drop(ball, x, y);
  };
  layer.onlostpointercapture = (event) => {
    if (dragging && event.target === layer) {
      lastTap = undefined;
      dragging.button.style.zIndex = '';
      if (dragging.button.isConnected) place(dragging);
      dragging = undefined;
    }
  };
  function realign() {
    for (const ball of balls) if (ball !== dragging) place(ball);
  }
  return { realign, move };
}
