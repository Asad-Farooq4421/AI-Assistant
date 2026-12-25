// Works out sums such as "(2 + 3) * 4" by reading them piece by piece.
// It never runs the text as code, so typing code here only gives "I could not read that sum".

export class SumError extends Error {}

const LONGEST = 200; // characters
const PIECE = /\s*(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d*)?|\.\d+|sqrt|[-+*/^()%])/y;

// Everyday words become symbols: "12 times 8" becomes "12 * 8"
export function toSymbols(text) {
  return text
    .replace(/\bsquare root of\b|√/g, ' sqrt ')
    .replace(/\b(?:multiplied by|times)\b|×/g, ' * ')
    .replace(/([\d)%])\s*x\s*(?=[\d(.])/g, '$1 * ')
    .replace(/\b(?:divided by|over)\b|÷/g, ' / ')
    .replace(/\bplus\b/g, ' + ')
    .replace(/\b(?:minus|negative)\b|−/g, ' - ')
    .replace(/\b(?:to the power of)\b/g, ' ^ ')
    .replace(/\bsquared\b/g, ' ^ 2 ')
    .replace(/\bcubed\b/g, ' ^ 3 ')
    .replace(/\s*\b(?:percent|per cent)(?![a-z])/g, '%')
    .replace(/%\s*of\b/g, '% * ')
    .replace(/^\s*([\d.,]+%)\s*off\s+(.+)$/, '($2) - $1')
    .trim();
}

// Is this only numbers and symbols, with something to work out?
export const looksLikeSum = (symbols) =>
  /\d/.test(symbols) && /[-+*/^%]|sqrt/.test(symbols) && /^(?:sqrt|[\d\s.,+\-*/^()%])+$/.test(symbols);

function split(text) {
  if (text.length > LONGEST) throw new SumError('That sum is too long for me. Try a shorter one.');
  const pieces = [];
  let at = 0;
  while (at < text.length) {
    PIECE.lastIndex = at;
    const found = PIECE.exec(text);
    if (!found) throw new SumError('I could not read that sum.');
    pieces.push(found[1]);
    at = PIECE.lastIndex;
  }
  return pieces;
}

// Each function below reads one level of the sum. The deepest level is worked out first,
// which is how brackets come before powers, powers before times, and times before plus.
export function workOut(text) {
  const pieces = split(text.trim());
  let at = 0;
  const take = (...wanted) => (wanted.includes(pieces[at]) ? pieces[at++] : null);

  function plusAndMinus() {
    let total = timesAndDivide().value;
    for (let sign = take('+', '-'); sign; sign = take('+', '-')) {
      const next = timesAndDivide();
      // "200 + 10%" means 10% of the 200, as on a pocket calculator
      const amount = next.percent ? total * next.value : next.value;
      total = sign === '+' ? total + amount : total - amount;
    }
    return total;
  }

  function timesAndDivide() {
    const first = signed();
    for (let sign = take('*', '/'); sign; sign = take('*', '/')) {
      const { value } = signed();
      if (sign === '/' && value === 0) throw new SumError('A number cannot be divided by zero.');
      first.value = sign === '*' ? first.value * value : first.value / value;
      first.percent = false;
    }
    return first;
  }

  function signed() {
    if (take('+')) return signed();
    if (!take('-')) return power();
    const { value, percent } = signed();
    return { value: -value, percent };
  }

  function power() {
    const base = single();
    if (!take('^')) return base;
    const { value } = signed();
    if (base.value === 0 && value < 0) throw new SumError('A number cannot be divided by zero.');
    return { value: base.value ** value, percent: false };
  }

  function single() {
    let value;
    if (take('sqrt')) {
      value = single().value;
      if (value < 0) throw new SumError('A negative number has no ordinary square root.');
      return { value: Math.sqrt(value), percent: false };
    }
    if (take('(')) {
      value = plusAndMinus();
      if (!take(')')) throw new SumError('A bracket is missing in that sum.');
    } else {
      if (!/^[\d.]/.test(pieces[at] ?? '')) throw new SumError('I could not read that sum.');
      value = Number(pieces[at++].replace(/,/g, ''));
    }
    return take('%') ? { value: value / 100, percent: true } : { value, percent: false };
  }

  const answer = plusAndMinus();
  if (at < pieces.length) throw new SumError('I could not read that sum.');
  if (Number.isNaN(answer)) throw new SumError('That sum has no ordinary answer.');
  if (!Number.isFinite(answer)) throw new SumError('That answer is too large for me.');
  return answer;
}
