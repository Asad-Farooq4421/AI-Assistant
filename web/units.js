// Changes one unit into another: "5 km in miles", "how many grams are in 3 kg".

import { format, isRounded } from './numbers.js';

// one, many, how big it is next to the first unit in its group, other names
const GROUPS = {
  length: [
    ['metre', 'metres', 1, 'm meter meters'],
    ['kilometre', 'kilometres', 1000, 'km kms kilometer kilometers'],
    ['centimetre', 'centimetres', 0.01, 'cm cms centimeter centimeters'],
    ['millimetre', 'millimetres', 0.001, 'mm millimeter millimeters'],
    ['mile', 'miles', 1609.344, 'mi'],
    ['yard', 'yards', 0.9144, 'yd yds'],
    ['foot', 'feet', 0.3048, 'ft'],
    ['inch', 'inches', 0.0254, 'in'],
  ],
  weight: [
    ['gram', 'grams', 1, 'g gm gms gramme grammes'],
    ['kilogram', 'kilograms', 1000, 'kg kgs kilo kilos'],
    ['milligram', 'milligrams', 0.001, 'mg'],
    ['tonne', 'tonnes', 1e6, ''],
    ['pound', 'pounds', 453.59237, 'lb lbs'],
    ['ounce', 'ounces', 28.349523125, 'oz'],
    ['stone', 'stone', 6350.29318, ''],
  ],
  volume: [
    ['litre', 'litres', 1, 'l liter liters'],
    ['millilitre', 'millilitres', 0.001, 'ml milliliter milliliters'],
    ['US gallon', 'US gallons', 3.785411784, 'gallon gallons'],
    ['UK gallon', 'UK gallons', 4.54609, 'imperial_gallon imperial_gallons'],
  ],
  time: [
    ['second', 'seconds', 1, 'sec secs'],
    ['minute', 'minutes', 60, 'min mins'],
    ['hour', 'hours', 3600, 'hr hrs'],
    ['day', 'days', 86400, ''],
    ['week', 'weeks', 604800, ''],
  ],
  speed: [
    ['kilometre per hour', 'kilometres per hour', 1, 'km/h kmh kph'],
    ['mile per hour', 'miles per hour', 1.609344, 'mph'],
    ['metre per second', 'metres per second', 3.6, 'm/s'],
  ],
  temperature: [
    ['degree Celsius', 'degrees Celsius', null, 'c celsius centigrade °c'],
    ['degree Fahrenheit', 'degrees Fahrenheit', null, 'f fahrenheit °f'],
  ],
};

const units = new Map();
for (const [group, list] of Object.entries(GROUPS)) {
  for (const [one, many, size, others] of list) {
    const unit = { one, many, size, group };
    const names = [one, many, ...others.split(' ').filter(Boolean).map((name) => name.replace('_', ' '))];
    for (const name of names) units.set(name.toLowerCase(), unit);
  }
}

const find = (name) => units.get(name.trim().replace(/^(?:degrees?|deg)\s+/, ''));
const say = (n, unit) => `${format(n)} ${n === 1 ? unit.one : unit.many}`;

function change(n, from, to) {
  if (from.group !== 'temperature') return (n * from.size) / to.size;
  if (from === to) return n;
  return to.one.endsWith('Fahrenheit') ? (n * 9) / 5 + 32 : ((n - 32) * 5) / 9;
}

// "5 feet 11 inches" is read as two amounts of the same kind and added up
function readAmounts(text) {
  const parts = [...text.matchAll(/(-?(?:\d[\d,]*(?:\.\d+)?|\.\d+))\s*([^\d\s.,-][^\d,-]*?)(?=\s*(?:and\s+)?\d|$)/g)];
  if (!parts.length || parts.map((p) => p[0]).join('').replace(/\s|and/g, '') !== text.replace(/\s|and/g, '')) return null;
  const amounts = parts.map(([, n, name]) => ({ n: Number(n.replace(/,/g, '')), unit: find(name) }));
  return amounts.every((a) => a.unit) ? amounts : null;
}

// Gives the answer as a sentence, or nothing when the text is not about units
export function convert(text) {
  let amount, target;
  const asked = text.match(/^how many (.+?) (?:(?:is |are |are there )?in|is|are|make) (.+)$/);
  if (asked) [, target, amount] = asked;
  else {
    const plain = text.match(/^(?:convert|change|turn|what is|how much is|how long is|how far is|how heavy is)?\s*(.+)\s(?:to|in|into|as)\s(.+)$/);
    if (!plain) return;
    [, amount, target] = plain;
  }
  const to = find(target);
  const from = readAmounts(amount.replace(/^(?:an?|one)\s/, '1 '));
  if (!to || !from) return;

  const { group } = from[0].unit;
  if (from.some((a) => a.unit.group !== group)) return;
  if (group !== to.group) {
    return `I cannot turn ${from[0].unit.many} into ${to.many}. One is ${group} and the other is ${to.group}.`;
  }
  if (group === 'temperature' && from.length > 1) return;
  const answer = from.reduce((sum, a) => sum + change(a.n, a.unit, to), 0);
  if (!Number.isFinite(answer)) return 'That number is too large for me.';
  const start = from.map((a) => say(a.n, a.unit)).join(' ');
  return `${start} is ${isRounded(answer) ? 'about ' : ''}${say(answer, to)}.`;
}
