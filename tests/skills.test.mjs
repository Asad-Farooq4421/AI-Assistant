// Checks the rules used by the quick version. Run:  node --test tests/skills.test.mjs

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { toDigits } from '../web/numbers.js';
import { createAssistant } from '../web/skills.js';
import { SumError, workOut } from '../web/sums.js';
import { createTimers, readDuration, sayDuration } from '../web/timers.js';

const NOON = new Date(2026, 11, 26, 12, 5); // Saturday
const ask = (text, options) => createAssistant({ now: () => new Date(NOON), ...options }).reply(text);

function talk(...lines) {
  const assistant = createAssistant();
  return lines.map((line) => assistant.reply(line)).at(-1);
}

// A clock that only moves when told to, so timers can be checked without waiting
function fakeClock() {
  let time = 0;
  let jobs = [];
  return {
    now: () => time,
    later: (job, ms) => { jobs.push({ job, at: time + ms }); return jobs.at(-1); },
    cancel: (id) => { jobs = jobs.filter((j) => j !== id); },
    move(ms) {
      time += ms;
      const due = jobs.filter((j) => j.at <= time);
      jobs = jobs.filter((j) => j.at > time);
      due.forEach((j) => j.job());
    },
  };
}

test('sums follow the usual order', () => {
  const sums = { '2 + 3 * 4': 14, '(2 + 3) * 4': 20, '2 ^ 3 ^ 2': 512, '-2 ^ 2': -4, '10 - 4 - 3': 3, '5 - -3': 8, '1,250.50 * 2': 2501, '.5 + 1': 1.5, 'sqrt 81 + 1': 10, '2 ^ -1': 0.5, '200 + 10%': 220, '50% * 80': 40 };
  for (const [sum, answer] of Object.entries(sums)) assert.equal(workOut(sum), answer, sum);
});

test('nasty text in the sum reader is refused and never run', () => {
  globalThis.hacked = false;
  const nasty = ['globalThis.hacked = true', 'alert(1)', '1; hacked=1', 'constructor', '__proto__', '1 + ', '* 3', '5 5', '1..2', '1,2', '12,3456 + 1', '()', '(1', '1)', ')(', '%', '2 ** 3', '1e5 + 1', '0x10 + 1', '', ' ', '٣ + ٤', '(('.repeat(90), '1+'.repeat(500) + '1', '['.repeat(50)];
  for (const text of nasty) assert.throws(() => workOut(text), SumError, text);
  for (const text of nasty) assert.equal(typeof ask(text), 'string', text);
  assert.equal(globalThis.hacked, false);
  assert.equal(workOut('('.repeat(90) + '7' + ')'.repeat(90)), 7);
});

test('sums without an ordinary answer say so', () => {
  for (const text of ['5 / 0', '0 / 0', '5 / (3 - 3)', '0 ^ -1', '5 divided by zero', 'what percentage of 0 is 5']) assert.match(ask(text), /divided by zero/, text);
  assert.match(ask('9 ^ 999'), /too large/);
  assert.match(ask('(-8) ^ 0.5'), /no ordinary answer/);
  assert.match(ask('square root of minus 4'), /negative|could not read/);
});

test('sums in everyday words', () => {
  assert.equal(ask("Hey, what's twelve times 8, please?"), 'Twelve times 8 is 96.');
  assert.equal(ask('What is 18% of 2,450?'), '18% of 2,450 is 441.');
  assert.equal(ask('what is 15% off 3,200'), '15% off 3,200 is 2,720.');
  assert.equal(ask('30 as a percentage of 120'), '30 is 25% of 120.');
  assert.equal(ask('what percent of 80 is 20'), '20 is 25% of 80.');
  assert.equal(ask('20 percent of 50'), '20 percent of 50 is 10.');
  assert.equal(ask('0.1 + 0.2'), '0.1 + 0.2 is 0.3.');
  assert.equal(ask('10 / 3'), '10 / 3 is about 3.333333.');
  assert.equal(ask('5x3'), '5x3 is 15.');
  assert.equal(ask('nine squared'), 'Nine squared is 81.');
});

test('number words', () => {
  assert.equal(toDigits('two hundred and five plus three'), '205 plus 3');
  assert.equal(toDigits('one thousand two hundred thirty-four'), '1234');
  assert.equal(toDigits('5 million'), '5000000');
  assert.equal(toDigits('a hundred'), '100');
  assert.equal(toDigits('one two'), '1 2');
  assert.equal(toDigits('three point five'), '3.5');
  assert.equal(toDigits('constructor tostring'), 'constructor tostring');
});

test('units', () => {
  assert.equal(ask('convert 5 km to miles'), '5 kilometres is about 3.106856 miles.');
  assert.equal(ask('how many grams are in 3 kg'), '3 kilograms is 3,000 grams.');
  assert.equal(ask('How many miles is 5 km?'), '5 kilometres is about 3.106856 miles.');
  assert.equal(ask('100 degrees fahrenheit to celsius'), '100 degrees Fahrenheit is about 37.777778 degrees Celsius.');
  assert.equal(ask('-40 c in f'), '-40 degrees Celsius is -40 degrees Fahrenheit.');
  assert.equal(ask('5 feet 11 inches in cm'), '5 feet 11 inches is 180.34 centimetres.');
  assert.equal(ask('10 cm in in'), '10 centimetres is about 3.937008 inches.');
  assert.equal(ask('how many minutes are there in an hour'), '1 hour is 60 minutes.');
  assert.match(ask('5 kg in km'), /cannot turn/);
  assert.match(ask('5 bananas in km'), /don't know/);
});

test('time and date', () => {
  assert.equal(ask('What time is it?'), 'It is 12:05 PM.');
  assert.equal(ask("what's the time"), 'It is 12:05 PM.');
  assert.equal(ask('tell me the time'), 'It is 12:05 PM.');
  assert.match(ask('what is the date today'), /^Today is Saturday,? 26 December 2026\.$/);
  assert.match(ask('what day is it tomorrow'), /^Tomorrow is Sunday/);
  assert.match(ask('what day was yesterday'), /^Yesterday was Friday/);
  const summer = { now: () => new Date('2026-07-01T00:00:00Z') };
  assert.equal(ask('what time is it in Tokyo', summer), 'It is 9:00 AM in Tokyo.');
  assert.equal(ask('time in new york', summer), 'It is 8:00 PM in New York.');
  assert.equal(ask('what is the time in Islamabad', summer), 'It is 5:00 AM in Islamabad.');
  assert.match(ask('what time is it in Narnia'), /don't know the time in Narnia/);
});

test('lengths of time', () => {
  const lengths = { '5 minutes': 300, 'an hour and a half': 5400, 'one and a half hours': 5400, 'half an hour': 1800, '1 hour 30 minutes': 5400, '25-minute': 1500, '1.5 hours': 5400, 'ninety seconds': 90, '-5 minutes': 0, 'soon': null };
  for (const [text, seconds] of Object.entries(lengths)) assert.equal(readDuration(text), seconds, text);
  assert.equal(sayDuration(3661), '1 hour 1 minute 1 second');
});

test('a timer rings once, at the right moment', () => {
  const clock = fakeClock();
  const rung = [];
  const timers = createTimers({ ...clock, onRing: (t) => rung.push(t.label) });
  const assistant = createAssistant({ timers });
  assert.match(assistant.reply('Remind me to call my friend in 10 minutes'), /Timer set for 10 minutes, to call your friend\./);
  clock.move(599_000);
  assert.deepEqual(rung, []);
  assert.match(assistant.reply('how long is left'), /^1 second left to call your friend/);
  clock.move(1000);
  assert.deepEqual(rung, ['call your friend']);
  assert.equal(assistant.reply('stop'), 'Stopped.');
  assert.equal(timers.list().length, 0);
  clock.move(1e9);
  assert.equal(rung.length, 1);
});

test('timers can be cancelled and have limits', () => {
  const clock = fakeClock();
  const rung = [];
  const timers = createTimers({ ...clock, onRing: (t) => rung.push(t) });
  const assistant = createAssistant({ timers });
  assert.match(assistant.reply('set a timer for 0 seconds'), /at least one second/);
  assert.match(assistant.reply('set a timer for 30 hours'), /24 hours/);
  assert.match(assistant.reply('set a timer for 9999999999999999999999 hours'), /24 hours/);
  assert.match(assistant.reply('set an alarm for 7 am'), /time of day/);
  for (let n = 0; n < 5; n++) assistant.reply('set a 5 minute timer');
  assert.match(assistant.reply('set a timer for 1 minute'), /5 timers at once/);
  assert.equal(assistant.reply('cancel all timers'), 'All 5 timers are cancelled.');
  clock.move(1e9);
  assert.equal(rung.length, 0);
});

test('remembering, recalling and forgetting', () => {
  assert.equal(talk('Remember my exam is on Monday', 'What did I ask you to remember?'), 'You asked me to remember this: your exam is on Monday.');
  assert.equal(talk('remember that I am allergic to nuts', 'what do you remember'), 'You asked me to remember this: you are allergic to nuts.');
  assert.equal(talk('Remember my exam is on Monday', 'remember my keys are in the blue bag', 'When is my exam?'), 'You told me this: your exam is on Monday.');
  assert.match(talk('Remember my exam is on Monday', 'where is my car'), /not told me/);
  assert.match(talk('remember x y z', 'forget everything', 'what do you remember'), /Nothing yet/);
  assert.match(talk('what do you remember'), /Nothing yet/);
});

test('looking back', () => {
  assert.equal(talk('flip a coin', 'What did I say before?'), 'You said: "flip a coin"');
  assert.match(talk('What did I say before?'), /first thing/);
  assert.equal(talk('5 + 5', 'repeat that'), '5 + 5 is 10.');
});

test('two assistants do not share memory', () => {
  const [a, b] = [createAssistant(), createAssistant()];
  a.reply('remember my exam is on Monday');
  assert.match(b.reply('what do you remember'), /Nothing yet/);
});

test('coins and dice', () => {
  assert.equal(ask('flip a coin', { random: () => 0.1 }), 'Heads.');
  assert.equal(ask('heads or tails', { random: () => 0.9 }), 'Tails.');
  assert.equal(ask('roll a dice', { random: () => 0.999 }), 'You rolled 6.');
  assert.equal(ask('roll two dice', { random: () => 0 }), 'You rolled 1 and 1. That adds up to 2.');
  assert.equal(ask('roll a 20-sided die', { random: () => 0.999 }), 'You rolled 20.');
  assert.match(ask('roll 5000 dice'), /between 1 and 10/);
});

test('unknown questions get an honest answer', () => {
  for (const text of ['who won the match', 'write me a poem', '<img src=x onerror=alert(1)>', '?', 'tell me']) assert.match(ask(text), /don't know how to answer/, text);
  assert.match(ask('are you an AI?'), /not a person or an AI/);
  assert.match(ask('help'), /I can help with/);
});

test('the full version keeps only the clock and timers here', () => {
  const assistant = createAssistant({ now: () => NOON });
  assert.equal(assistant.clockReply('what time is it'), 'It is 12:05 PM.');
  assert.equal(assistant.clockReply('what is 2 + 2'), undefined);
  assert.equal(assistant.clockReply('remember my exam is on Monday'), undefined);
});
