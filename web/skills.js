// The assistant's rules. This is not an AI language model: each skill looks for certain words
// and works out its answer in plain code. A skill that does not recognise the text returns
// nothing, and the next one is tried.

import { format, isRounded, toDigits } from './numbers.js';
import { SumError, looksLikeSum, toSymbols, workOut } from './sums.js';
import { createTimers, readDuration, sayDuration } from './timers.js';
import { convert } from './units.js';

const ABILITIES =
  'the time and date, sums and percentages, unit conversions, timers, coins and dice, and remembering things you tell me';
const UNKNOWN = `I don't know how to answer that. I follow a small set of rules, so I can only help with ${ABILITIES}.`;

const MOST_FACTS = 20;
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

// Removes polite words and end punctuation, so "Hey, what's 2 + 2, please?" becomes "what is 2 + 2"
function tidy(text) {
  return text
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/[\s?!.,]+$/, '')
    .replace(/^\s*(?:(?:hey|ok|okay|so|please|can you|could you|will you|would you|tell me|do you know)\b[\s,]*(?=\S))+/i, '')
    .replace(/,?\s*please$/i, '')
    .replace(/\b(what|when|where|who|how)'s\b/gi, '$1 is')
    .trim();
}

/* Time and date */

const SAME_CLOCK = { islamabad: 'Asia/Karachi', lahore: 'Asia/Karachi', delhi: 'Asia/Kolkata', mumbai: 'Asia/Kolkata', beijing: 'Asia/Shanghai', washington: 'America/New_York', boston: 'America/New_York', 'san francisco': 'America/Los_Angeles', mecca: 'Asia/Riyadh', 'abu dhabi': 'Asia/Dubai' };

function findZone(place) {
  if (Object.hasOwn(SAME_CLOCK, place)) return SAME_CLOCK[place];
  const ending = `/${place.replace(/ /g, '_')}`;
  return Intl.supportedValuesOf('timeZone').find((zone) => zone.toLowerCase().endsWith(ending));
}

const clock = (date, timeZone) => date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone });
const day = (date) => date.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

function timeAndDate({ plain }, { now }) {
  const place = plain.match(/^(?:what is |what )?(?:the )?(?:current )?time (?:is it |is )?(?:now )?in (.+?)(?: now| right now)?$/);
  if (place) {
    const zone = findZone(place[1]);
    if (!zone) return `I don't know the time in ${capital(place[1])}. Try a large city, such as Tokyo or London.`;
    const name = place[1].replace(/(^|\s)[a-z]/g, (letter) => letter.toUpperCase());
    return `It is ${clock(now(), zone)} in ${name}.`;
  }
  if (/^(?:what is |what )?(?:the )?(?:current )?time(?: is it| is it now)?(?: now| right now)?$/.test(plain)) return `It is ${clock(now())}.`;

  const date = plain.match(/^(?:what is |what )?(?:the )?(today|tomorrow|yesterday)?(?:'s )?(?:the )?(?:day|date)?(?: (?:is|was|will))?(?: it| it be)?(?: (today|tomorrow|yesterday))?(?: now)?$/);
  if (date && /\b(?:day|date|today|tomorrow|yesterday)\b/.test(plain)) {
    const which = date[1] || date[2] || 'today';
    const when = now();
    when.setDate(when.getDate() + { yesterday: -1, today: 0, tomorrow: 1 }[which]);
    return `${capital(which)} ${which === 'yesterday' ? 'was' : 'is'} ${day(when)}.`;
  }
}

/* Timers */

function timerSkill({ said, plain }, { timers }) {
  const list = timers.list();
  if (/^(?:stop|stop it|stop ringing|quiet)$/.test(plain)) {
    return timers.stopRinging() ? 'Stopped.' : list.length ? 'Nothing is ringing. Say "cancel the timer" to stop the countdown.' : 'Nothing is ringing.';
  }
  if (/^(?:stop|cancel|clear|delete|remove|turn off)\b.*\b(?:timers?|alarms?|reminders?)$/.test(plain)) {
    const count = timers.clear();
    return count ? `${count === 1 ? 'The timer is' : `All ${count} timers are`} cancelled.` : 'There is no timer to cancel.';
  }
  if (/^how (?:long|much time|much longer)\b.*\b(?:left|remaining|remains|timer)\b/.test(plain)) {
    if (!list.length) return 'There is no timer running.';
    return list.map((t) => `${capital(sayDuration(t.left))} left${t.label ? ` to ${t.label}` : ''}.`).join(' ');
  }
  const reminder = /^(?:remind|wake) me\b/.test(plain);
  if (!reminder && !/\b(?:timer|alarm)\b/.test(plain)) return;

  const seconds = readDuration(plain);
  if (seconds === null) return 'I can count down, but I cannot ring at a time of day. Try "set a timer for 10 minutes".';
  // "remind me to call Ali in 10 minutes" and "remind me in 10 minutes to call Ali"
  const label = reminder ? said.replace(/\s+in\s+(?:\d|an?\b|half|one|two|three|five|ten|fifteen|twenty|thirty)[^]*?(?:hours?|hrs?|minutes?|mins?|seconds?|secs?)(?:\s+and a half)?/i, '').match(/^remind me (?:to|about) (.{1,80})/i) : null;
  const task = label ? turnAround(label[1]) : '';
  const timer = timers.start(seconds, task);
  if (typeof timer === 'string') return timer;
  return `Timer set for ${sayDuration(seconds)}${task ? `, to ${task}` : ''}. Keep this page open and it will ring.`;
}

/* Sums and units */

const NUMBER = '(-?\\d[\\d,]*(?:\\.\\d+)?)';
const SHARE = [
  [new RegExp(`^(?:what is )?${NUMBER} (?:as a )?percent(?:age)? of ${NUMBER}$`), 1, 2, /as a percent/],
  [new RegExp(`^${NUMBER} is what percent(?:age)? of ${NUMBER}$`), 1, 2],
  [new RegExp(`^what percent(?:age)? of ${NUMBER} is ${NUMBER}$`), 2, 1],
];

function percentageOf(text) {
  for (const [pattern, part, whole, needs] of SHARE) {
    const found = text.match(pattern);
    if (!found || (needs && !needs.test(text))) continue;
    const [a, b] = [found[part], found[whole]].map((n) => Number(n.replace(/,/g, '')));
    if (b === 0) return 'A number cannot be divided by zero.';
    const share = (a / b) * 100;
    return `${format(a)} is ${isRounded(share) ? 'about ' : ''}${format(share)}% of ${format(b)}.`;
  }
}

function sums({ plain }) {
  const digits = toDigits(plain);
  const share = percentageOf(digits.replace(/ per cent/g, ' percent').replace(/%/g, ' percent').replace(/ +/g, ' '));
  if (share) return share;

  const question = plain.replace(/^(?:what is|how much is|calculate|work out|solve|what does)\s+/, '').replace(/\s*(?:=|equals?)$/, '');
  const symbols = toSymbols(toDigits(question));
  if (!looksLikeSum(symbols)) return;
  try {
    const answer = workOut(symbols);
    return `${capital(question)} is ${isRounded(answer) ? 'about ' : ''}${format(answer)}.`;
  } catch (problem) {
    if (problem instanceof SumError) return problem.message;
    throw problem;
  }
}

const unitConversions = ({ plain }) => convert(toDigits(plain));

/* Coins and dice */

function chance({ plain }, { random }) {
  if (/^(?:flip|toss|throw) (?:a |the )?coin$|^heads or tails$/.test(plain)) return random() < 0.5 ? 'Heads.' : 'Tails.';
  const dice = toDigits(plain).match(/^(?:roll|throw) (?:(?:an?|the|some) )?(?:(\d+) )?(?:(\d+)[ -]sided )?(?:dice|die|d(\d+))$/);
  if (!dice) return;
  const count = Number(dice[1] ?? 1);
  const sides = Number(dice[2] ?? dice[3] ?? 6);
  if (count < 1 || count > 10) return 'I can roll between 1 and 10 dice.';
  if (sides < 2 || sides > 1000) return 'A die needs between 2 and 1,000 sides.';
  const rolls = Array.from({ length: count }, () => 1 + Math.floor(random() * sides));
  if (count === 1) return `You rolled ${rolls[0]}.`;
  return `You rolled ${rolls.slice(0, -1).join(', ')} and ${rolls.at(-1)}. That adds up to ${rolls.reduce((a, b) => a + b)}.`;
}

/* Remembering */

// "my exam" said by you becomes "your exam" said by the assistant
const SWAP = { my: 'your', mine: 'yours', me: 'you', myself: 'yourself', i: 'you', am: 'are', "i'm": "you're", "i've": "you've", "i'll": "you'll" };
const turnAround = (fact) =>
  fact.replace(/\bI was\b/gi, 'you were').replace(/[a-z]+(?:'[a-z]+)?/gi, (word) => (Object.hasOwn(SWAP, word.toLowerCase()) ? SWAP[word.toLowerCase()] : word));

const COMMON = new Set('what when where who which how is are was were the that you your and for did does have has about know tell remember will'.split(' '));
const keywords = (text) =>
  text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 2 && !COMMON.has(word)).map((word) => word.replace(/s$/, ''));

function remembering({ said, plain }, memory) {
  if (/^(?:what|which things?) (?:did i (?:ask|tell) you to|do you|did you|should you) remember$|^what (?:have i told you|did i tell you)$/.test(plain)) {
    const { facts } = memory;
    if (!facts.length) return 'Nothing yet. Say "remember", then the thing to keep.';
    if (facts.length === 1) return `You asked me to remember this: ${facts[0]}.`;
    return `You asked me to remember ${facts.length} things: ${facts.join('; ')}.`;
  }
  if (/^forget (?:everything|it all|all of it|all)$/.test(plain)) {
    memory.facts = [];
    return 'Done. I have forgotten everything you asked me to remember.';
  }
  const fact = said.match(/^(?:remember|don't forget|do not forget)(?: that)?[\s,:]+(.+)$/i);
  if (fact) {
    if (/^(?:me|this|it|that)$/i.test(fact[1])) return 'Tell me what to remember, such as "remember my exam is on Monday".';
    if (memory.facts.length >= MOST_FACTS) return `I can keep ${MOST_FACTS} things. Say "forget everything" to start again.`;
    memory.facts.push(turnAround(fact[1].slice(0, 200)));
    return `I will remember this until you close the page: ${memory.facts.at(-1)}.`;
  }
  // "when is my exam?" looks for a saved fact with the same words
  if (/^(?:what|when|where|who|which|how|is|are|do|did)\b/.test(plain) && /\b(?:my|i|me)\b/.test(plain)) {
    const wanted = keywords(plain);
    const score = (saved) => keywords(saved).filter((word) => wanted.includes(word)).length;
    const best = memory.facts.reduce((top, saved) => (score(saved) >= Math.max(1, score(top)) ? saved : top), '');
    if (best) return `You told me this: ${best}.`;
    if (/\bmy\b/.test(plain)) return 'You have not told me that. Say "remember", then the thing to keep.';
  }
}

/* The conversation itself */

function lookBack({ plain }, memory) {
  if (/^what (?:did i|was i|have i) (?:just )?(?:say|said|saying|ask|asked)(?: you)?(?: before| last| earlier| just now)?$|^what was my last (?:question|message)$/.test(plain)) {
    return memory.lastSaid ? `You said: "${memory.lastSaid}"` : 'That was the first thing you said.';
  }
  if (/^(?:repeat|repeat that|repeat it|say that again|say it again|again|pardon|what did you (?:just )?say)$/.test(plain)) {
    return memory.lastReply || 'I have not said anything yet.';
  }
}

function smallTalk({ plain }) {
  if (/^(?:help|what can you do|what do you do|how do you work|what can i (?:say|ask)(?: you)?)$/.test(plain)) {
    return `I can help with ${ABILITIES}. For example, say "set a timer for 5 minutes" or "what is 15% of 80".`;
  }
  if (/^(?:who|what) are you$|^are you (?:an? )?(?:ai|robot|real|human|chatgpt|person|language model|bot)\b/.test(plain)) {
    return 'I am a small program that follows rules. I am not a person or an AI language model.';
  }
  if (/^(?:hello|hi|hey|good (?:morning|afternoon|evening)|salam|assalam o alaikum)(?: there)?$/.test(plain)) return 'Hello. Ask me something, or say "help" to hear what I can do.';
  if (/^(?:thanks|thank you)(?: very much| so much)?$/.test(plain)) return 'You are welcome.';
}

const CLOCK_SKILLS = [timerSkill, timeAndDate];
const ALL_SKILLS = [...CLOCK_SKILLS, lookBack, remembering, chance, unitConversions, sums, smallTalk];

export function createAssistant({ now = () => new Date(), random = Math.random, timers = createTimers() } = {}) {
  const memory = { facts: [], lastSaid: '', lastReply: '', now, random, timers };

  function answer(text, skills) {
    const said = tidy(text);
    const words = { said, plain: said.toLowerCase() };
    for (const skill of skills) {
      const reply = skill(words, memory);
      if (reply) return reply;
    }
  }

  return {
    reply(text) {
      const reply = answer(text.slice(0, 500), ALL_SKILLS) ?? UNKNOWN;
      memory.lastSaid = text.trim();
      memory.lastReply = reply;
      return reply;
    },
    // In the full version a language model answers, but it has no clock, so these stay here
    clockReply: (text) => answer(text.slice(0, 500), CLOCK_SKILLS),
  };
}
