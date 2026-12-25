// The line across the page. It is still when nothing happens. While you speak it draws the
// real loudness of the microphone, starting in the middle and moving out to both sides.
// When the browser's own voice is talking there is no sound to measure, so a plain slow
// curve only means "speaking".

const GAP = 6; // pixels between strokes
const EVERY = 45; // milliseconds between strokes

export function createWave(canvas) {
  const ctx = canvas.getContext('2d');
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const color = getComputedStyle(document.documentElement).getPropertyValue('--orange');
  let mode = 'still'; // or "level" or "talking"
  let readLevel = null;
  let strokes = []; // loudness from 0 to 1, newest first
  let lastStroke = 0;
  let frame = 0;

  function draw(time = 0) {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const middle = Math.round(height / 2);
    ctx.clearRect(0, 0, width, height);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.beginPath();

    if (mode === 'talking' && !calm.matches) {
      for (let x = 0; x <= width; x += 4) {
        const edge = Math.sin((Math.PI * x) / width); // flat at both ends
        ctx.lineTo(x, middle + Math.sin(x / 70 - time / 420) * edge * height * 0.16);
      }
    } else {
      ctx.moveTo(0, middle);
      ctx.lineTo(width, middle);
    }

    if (mode === 'level') {
      if (time - lastStroke >= (calm.matches ? 250 : EVERY)) {
        strokes.unshift(readLevel());
        strokes.length = Math.min(strokes.length, Math.ceil(width / 2 / GAP) + 1);
        lastStroke = time;
      }
      if (calm.matches) {
        // One steady bar in the middle instead of a moving picture
        const half = (strokes[0] ?? 0) * width * 0.4;
        ctx.stroke();
        ctx.beginPath();
        ctx.lineWidth = 10;
        ctx.moveTo(width / 2 - half, middle);
        ctx.lineTo(width / 2 + half, middle);
      } else {
        strokes.forEach((level, i) => {
          const half = level * (middle - 4);
          if (half < 1) return;
          for (const x of [width / 2 - i * GAP, width / 2 + i * GAP]) {
            ctx.moveTo(x, middle - half);
            ctx.lineTo(x, middle + half);
          }
        });
      }
    }
    ctx.stroke();
    const moving = mode === 'level' || (mode === 'talking' && !calm.matches);
    frame = moving ? requestAnimationFrame(draw) : 0;
  }

  function show(next, level = null) {
    mode = next;
    readLevel = level;
    strokes = [];
    lastStroke = 0;
    cancelAnimationFrame(frame);
    draw(performance.now());
  }

  new ResizeObserver(() => {
    const sharp = window.devicePixelRatio || 1;
    canvas.width = canvas.clientWidth * sharp;
    canvas.height = canvas.clientHeight * sharp;
    ctx.scale(sharp, sharp);
    cancelAnimationFrame(frame);
    draw(performance.now());
  }).observe(canvas);

  return { show };
}
