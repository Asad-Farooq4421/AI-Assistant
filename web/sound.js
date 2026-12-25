// Everything the page plays: the browser's voice, the server's recording, and the timer bell.

let context = null;

// Browsers only allow sound after a click or key press, so this is called from those
export function wakeSound() {
  context ??= new AudioContext();
  if (context.state === 'suspended') context.resume();
  return context;
}

// Gives a function that says how loud the sound passing through is right now, from 0 to 1
export function meter(source) {
  const analyser = context.createAnalyser();
  analyser.fftSize = 2048;
  source.connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  return () => {
    analyser.getFloatTimeDomainData(samples);
    let peak = 0;
    for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
    return Math.min(1, Math.sqrt(peak)); // the square root keeps quiet speech visible
  };
}

/* The browser's own voice */

export const canSpeak = 'speechSynthesis' in window;

// Symbols that a voice would skip or read oddly
const forVoice = (text) =>
  text.replace(/\s*[×*]\s*/g, ' times ').replace(/\s*[÷/]\s*/g, ' divided by ').replace(/\s*\^\s*/g, ' to the power of ').replace(/(\d)\s*-\s*(?=\d)/g, '$1 minus ');

export function speak(text, { onStart, onEnd }) {
  if (!canSpeak) return;
  speechSynthesis.cancel();
  const words = new SpeechSynthesisUtterance(forVoice(text));
  words.lang = 'en-US';
  words.onstart = onStart;
  words.onend = words.onerror = onEnd;
  speechSynthesis.speak(words);
}

/* The server's voice, sent as MP3 written in base64 */

let playing = null;

export async function play(base64, { onStart, onEnd }) {
  const bytes = Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0));
  const source = wakeSound().createBufferSource();
  source.buffer = await context.decodeAudioData(bytes.buffer);
  source.connect(context.destination);
  source.onended = () => {
    if (playing === source) playing = null;
    onEnd();
  };
  playing = source;
  source.start();
  onStart(meter(source));
}

export function stopTalking() {
  if (canSpeak) speechSynthesis.cancel();
  playing?.stop();
  playing = null;
}

/* The timer bell: two short notes, again and again until stopped */

export function startBell() {
  const audio = wakeSound();
  const note = (at, pitch) => {
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.frequency.value = pitch;
    volume.gain.setValueAtTime(0.25, at);
    volume.gain.exponentialRampToValueAtTime(0.001, at + 0.45);
    tone.connect(volume).connect(audio.destination);
    tone.start(at);
    tone.stop(at + 0.5);
  };
  const ring = () => {
    note(audio.currentTime, 880);
    note(audio.currentTime + 0.25, 1175);
  };
  ring();
  const again = setInterval(ring, 1500);
  return () => clearInterval(again);
}
