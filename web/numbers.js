// Turns number words into digits, and writes numbers the way people read them.

const SMALL = {};
'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'
  .split(' ').forEach((word, n) => (SMALL[word] = n));
'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ').forEach((word, n) => (SMALL[word] = 20 + n * 10));
const SCALE = { hundred: 100, thousand: 1000, million: 1e6, billion: 1e9 };

const has = (list, word) => Object.hasOwn(list, word);

// "two hundred and five times three" becomes "205 times 3"
export function toDigits(text) {
  const words = text.replace(/\b([a-z]+ty)-(?=[a-z])/g, '$1 ').split(/\s+/);
  const out = [];
  let total = 0; // finished thousands and millions
  let group = null; // the number being built, null when there is none

  const finish = () => {
    if (group !== null) out.push(String(total + group));
    total = 0;
    group = null;
  };

  words.forEach((word, i) => {
    const next = words[i + 1];
    if (has(SMALL, word)) {
      const n = SMALL[word];
      const fits = group !== null && (group % 100 === 0 || (n > 0 && n < 10 && group % 100 >= 20 && group % 10 === 0));
      if (group !== null && !fits) finish();
      group = (group ?? 0) + n;
    } else if (has(SCALE, word) && group !== null) {
      if (word === 'hundred') group *= 100;
      else {
        total += group * SCALE[word];
        group = 0;
      }
    } else if (has(SCALE, next ?? '') && (word === 'a' || /^\d+(\.\d+)?$/.test(word))) {
      finish();
      group = word === 'a' ? 1 : Number(word);
    } else if (word === 'and' && group !== null && total + group >= 100 && has(SMALL, next ?? '')) {
      // the "and" in "two hundred and five"
    } else {
      finish();
      out.push(word);
    }
  });
  finish();
  return out.join(' ').replace(/(\d+) point (\d+)/g, '$1.$2');
}

// Up to 6 decimals, with commas. Very large and very small numbers use a power of ten.
export function format(n) {
  if (n === 0) return '0';
  const size = Math.abs(n);
  if (size >= 1e15 || size < 1e-6) {
    const [digits, power] = n.toExponential(5).split('e');
    return `${Number(digits)} × 10^${Number(power)}`;
  }
  return n.toLocaleString('en-US', size < 0.01 ? { maximumSignificantDigits: 6 } : { maximumFractionDigits: 6 });
}

// True when format() had to leave some of the number out
export const isRounded = (n) =>
  Math.abs(n) >= 1e15 || Math.abs(Number(format(n).replace(/,/g, '')) - n) > Math.abs(n) * 1e-12;
