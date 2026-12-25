// Connects the page: takes what you say or type, gets an answer, shows it and reads it aloud.

import { askServer, forget, hear, serverIsReady } from './api.js';
import { LONGEST, canRecognise, canRecord, recognise, record } from './listen.js';
import { createAssistant } from './skills.js';
import { canSpeak, play, speak, startBell, stopTalking, wakeSound } from './sound.js';
import { createTimers } from './timers.js';
import { createWave } from './wave.js';

const $ = (id) => document.getElementById(id);
const IDEAS = ['Set a timer for 10 seconds', "What's 15% off 3,200?", 'Roll two dice', 'Time in Tokyo', '5 km in miles', 'Remember my keys are in the blue bag'];
const FULL_IDEAS = ['Explain how rainbows form', 'Set a timer for 10 seconds', 'Give me a tip for a job interview', 'Time in Tokyo'];
const EXAMPLE = ['Remember my exam is on Monday', 'What is 18% of 2,450?', 'When is my exam?'];
const RING_FOR = 60_000; // milliseconds

const wave = createWave($('wave'));
const timers = createTimers({ onRing: ring, onChange: showTimers });
let assistant = createAssistant({ timers });
let full = false; // true when server.py answers
let muted = false;
let listening = null; // what listen.js gave us, while the microphone is on
let busy = false; // waiting for the microphone, the words or a reply
let visit = 0; // goes up with "Start again", so a late reply to an old question is ignored
let readyText = '';

/* Showing things. Text goes in as text, never as HTML, so nothing you say can run here. */

function bubble(className, text) {
  return Object.assign(document.createElement('p'), { className, textContent: text });
}

function add(className, text) {
  $('start').hidden = true;
  $('clear').hidden = false;
  const el = bubble(className, text);
  $('talk').append(el);
  $('scroll').scrollTop = $('scroll').scrollHeight;
  return el;
}

// "quiet" shows the text without a screen reader announcing it
function say(text, quiet = false) {
  $('state').setAttribute('aria-live', quiet ? 'off' : 'polite');
  $('state').textContent = text;
}

function rest() {
  wave.show('still');
  say(readyText);
}

function setBusy(on) {
  busy = on;
  $('send').disabled = $('speak').disabled = on;
}

/* Answering */

function readAloud(text, sound) {
  if (muted) return;
  const done = { onEnd: () => !listening && !busy && rest() };
  const browserVoice = () => speak(text, { ...done, onStart: () => { wave.show('talking'); say('Speaking'); } });
  if (!sound) return browserVoice();
  play(sound, { ...done, onStart: (level) => { wave.show('level', level); say('Speaking'); } }).catch(browserVoice);
}

async function answer(text) {
  stopTalking();
  rest();
  add('you', text);
  const here = full ? assistant.clockReply(text) : assistant.reply(text);
  if (here) {
    add('reply', here);
    return readAloud(here);
  }

  const mine = visit;
  const waiting = bubble('reply waiting', 'Thinking');
  waiting.setAttribute('aria-hidden', 'true'); // the line under the wave already says it
  $('talk').append(waiting);
  $('scroll').scrollTop = $('scroll').scrollHeight;
  setBusy(true);
  say('Thinking');
  try {
    const { reply, audio } = await askServer(text, !muted);
    if (mine !== visit) return;
    add('reply', reply);
    setBusy(false);
    rest();
    readAloud(reply, audio);
  } catch (problem) {
    if (mine === visit) add('reply problem', problem.message);
  } finally {
    waiting.remove();
    if (mine === visit && busy) {
      setBusy(false);
      rest();
    }
  }
}

$('form').onsubmit = (event) => {
  event.preventDefault();
  const text = $('message').value.trim();
  if (!text || busy) return;
  wakeSound();
  listening?.cancel();
  $('message').value = '';
  answer(text);
};

/* Listening */

function micButton(on) {
  $('speak').setAttribute('aria-pressed', on);
  $('speak-label').textContent = on ? 'Stop' : 'Speak';
}

$('speak').onclick = async () => {
  if (listening) return listening.stop();
  if (busy) return;
  const mine = visit;
  wakeSound();
  stopTalking();
  setBusy(true);
  say('Waiting for the microphone');
  let current;
  try {
    current = full
      ? await record((recording) => { setBusy(true); micButton(false); wave.show('still'); say('Turning your words into text'); return hear(recording); })
      : await recognise((soFar) => current === listening && say(soFar, true));
  } catch (problem) {
    setBusy(false);
    if (mine === visit) stopListening(problem.message);
    return;
  }
  if (mine !== visit) {
    current.cancel();
    current.text.catch(() => {});
    return;
  }

  setBusy(false);
  listening = current;
  micButton(true);
  $('speak').focus();
  wave.show(current.level ? 'level' : 'still', current.level);
  say(full ? `Listening. Press Stop when you have finished, up to ${LONGEST} seconds.` : 'Listening. Speak now.');
  let text = '';
  let problemText = '';
  try {
    text = await current.text;
  } catch (problem) {
    problemText = problem.message;
  }
  if (listening !== current) return; // you typed or started again instead
  setBusy(false);
  stopListening(problemText);
  if (text) answer(text.slice(0, 500));
};

function stopListening(message) {
  listening = null;
  micButton(false);
  rest();
  if (message) say(message);
}

/* Timers */

let stopBell = null;
let ticking = 0;

function ring(timer) {
  stopBell ??= startBell();
  add('reply', timer.label ? `Time to ${timer.label}.` : 'Time is up.');
  setTimeout(() => timers.remove(timer), RING_FOR);
}

const clockFace = (s) =>
  (s >= 3600 ? [s / 3600, (s / 60) % 60, s % 60] : [s / 60, s % 60]).map((n, i) => String(Math.floor(n)).padStart(i ? 2 : 1, '0')).join(':');

function showTimers() {
  const list = timers.list();
  $('timers').hidden = !list.length;
  $('timers').replaceChildren(...list.map(({ timer, label, left, ringing }) => {
    const item = document.createElement('li');
    item.className = ringing ? 'ringing' : '';
    const text = document.createElement('span');
    const time = Object.assign(document.createElement('b'), { textContent: ringing ? 'Time is up' : clockFace(left) });
    text.append(time, label ? `, ${label}` : '');
    const button = Object.assign(document.createElement('button'), { textContent: ringing ? 'Stop' : 'Cancel', onclick: () => { timers.remove(timer); $('message').focus(); } });
    button.setAttribute('aria-label', ringing ? 'Stop ringing' : 'Cancel this timer');
    item.append(text, button);
    timer.show = () => (time.textContent = clockFace(timers.list().find((t) => t.timer === timer)?.left ?? 0));
    return item;
  }));

  const ringing = list.some((t) => t.ringing);
  if (!ringing) {
    stopBell?.();
    stopBell = null;
  }
  document.title = ringing ? 'Time is up' : 'Voice assistant';
  clearInterval(ticking);
  if (list.some((t) => !t.ringing)) ticking = setInterval(() => timers.list().forEach((t) => !t.ringing && t.timer.show()), 250);
}

/* The buttons at the top */

$('mute').onclick = () => {
  muted = !muted;
  if (muted) stopTalking();
  $('mute').textContent = muted ? 'Unmute' : 'Mute';
};

$('clear').onclick = () => {
  visit += 1;
  const old = listening;
  listening = null;
  old?.cancel();
  stopTalking();
  timers.clear();
  forget();
  assistant = createAssistant({ timers });
  $('talk').replaceChildren();
  $('start').hidden = false;
  $('clear').hidden = true;
  setBusy(false);
  micButton(false);
  rest();
  $('message').focus();
};

$('about').onclick = () => $('panel').showModal();

/* Starting */

function showIdeas(ideas) {
  $('ideas').replaceChildren(...ideas.map((text) => Object.assign(document.createElement('button'), {
    textContent: text,
    onclick: () => { if (!busy) { wakeSound(); $('message').focus({ preventScroll: true }); answer(text); } },
  })));
}

function showExample() {
  // These answers are worked out by the real rules, so the example cannot promise too much
  const sample = createAssistant();
  $('example-turns').append(...EXAMPLE.flatMap((text) => [bubble('you', text), bubble('reply', sample.reply(text))]));
}

function setUp() {
  const canListen = full ? canRecord : canRecognise;
  $('speak').hidden = !canListen;
  $('mute').hidden = !canSpeak && !full;
  if (canListen) readyText = 'Press Speak, or type below';
  else readyText = full ? 'This browser cannot record sound here. Type below instead.' : 'This browser cannot turn speech into text. Type below, or open this page in Chrome or Edge.';
  if (full) {
    $('promise').textContent = 'Ask anything in your own words and hear a short answer. A language model writes the replies, so check anything important.';
    $('note').textContent = 'Your messages go to Groq, and the replies are read aloud by Google. Do not share private details.';
    $('memory-note').textContent = 'The server remembers this conversation so replies make sense. "Start again" deletes it.';
    $('example').hidden = $('about-simple').hidden = true;
    $('steps').hidden = $('about-full').hidden = false;
  } else if (canListen) {
    $('note').textContent = 'Answers come from simple rules, not an AI model. In Chrome, speaking may send your voice to Google.';
  }
  showIdeas(full ? FULL_IDEAS : IDEAS);
  rest();
}

showExample();
setUp();
serverIsReady().then((ready) => {
  if (!ready) return;
  full = true;
  setUp();
});
