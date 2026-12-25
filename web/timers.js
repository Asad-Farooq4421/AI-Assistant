// Countdown timers. The page decides what ringing looks and sounds like.

import { toDigits } from './numbers.js';

const MOST = 5; // timers at once
const LONGEST = 24 * 3600; // seconds

// "an hour and a half" gives 5400 seconds. Gives null when no length of time is mentioned.
export function readDuration(text) {
  const t = toDigits(text)
    .replace(/\bhalf an hour\b/g, '30 minutes')
    .replace(/\bhalf a minute\b/g, '30 seconds')
    .replace(/\bquarter of an hour\b/g, '15 minutes')
    .replace(/\ban? (?=(?:hour|minute|second)\b)/g, '1 ')
    .replace(/(\d+) and a half (hour|minute)/g, '$1.5 $2')
    .replace(/(\d+) (hour|minute)s? and a half/g, '$1.5 $2');
  if (/(?:^|\s)(?:-|minus )\s*\d/.test(t)) return 0;
  let seconds = null;
  for (const [, n, unit] of t.matchAll(/(\d+(?:\.\d+)?)[\s-]*(hours?|hrs?|minutes?|mins?|seconds?|secs?)\b/g)) {
    seconds = (seconds ?? 0) + Number(n) * { h: 3600, m: 60, s: 1 }[unit[0]];
  }
  return seconds;
}

// 5400 gives "1 hour 30 minutes"
export function sayDuration(seconds) {
  const s = Math.round(seconds);
  const parts = [[Math.floor(s / 3600), 'hour'], [Math.floor(s / 60) % 60, 'minute'], [s % 60, 'second']];
  return parts.filter(([n]) => n).map(([n, name]) => `${n} ${name}${n === 1 ? '' : 's'}`).join(' ') || '0 seconds';
}

export function createTimers({
  onRing = () => {},
  onChange = () => {},
  now = Date.now,
  later = (job, ms) => setTimeout(job, ms),
  cancel = (id) => clearTimeout(id),
} = {}) {
  let timers = [];

  function remove(which) {
    const removed = timers.filter(which);
    removed.forEach((t) => cancel(t.job));
    timers = timers.filter((t) => !removed.includes(t));
    if (removed.length) onChange();
    return removed.length;
  }

  return {
    // Gives the new timer, or a sentence saying why there is none
    start(seconds, label = '') {
      if (!(seconds >= 1)) return 'A timer needs at least one second.';
      if (seconds > LONGEST) return 'The longest timer I can keep is 24 hours.';
      if (timers.length >= MOST) return `I can keep ${MOST} timers at once. Cancel one first.`;
      const timer = { seconds, label, ends: now() + seconds * 1000, ringing: false };
      timer.job = later(() => {
        timer.ringing = true;
        onRing(timer);
        onChange();
      }, seconds * 1000);
      timers.push(timer);
      onChange();
      return timer;
    },
    list: () => timers.map((t) => ({ timer: t, label: t.label, seconds: t.seconds, ringing: t.ringing, left: Math.max(0, Math.ceil((t.ends - now()) / 1000)) })),
    remove: (timer) => remove((t) => t === timer),
    stopRinging: () => remove((t) => t.ringing),
    clear: () => remove(() => true),
  };
}
