// Listening. The quick version uses the browser's own speech recognition.
// The full version records the microphone and sends the recording to the server.

import { meter, wakeSound } from './sound.js';

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
export const canRecognise = Boolean(Recognition);
export const canRecord = Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

export const LONGEST = 60; // seconds of recording
const RATE = 16000; // what Whisper needs

const BLOCKED = 'The microphone is blocked. Allow it in your browser settings for this page, or type instead.';
const NO_MIC = 'No microphone was found. Connect one, or type instead.';
const NOTHING_HEARD = 'I did not hear anything. Try again, or type instead.';

// Phones let only one thing use the microphone, so there speech recognition gets it and
// the page draws no loudness
const isPhone = matchMedia('(pointer: coarse)').matches;

async function openMicrophone() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const source = wakeSound().createMediaStreamSource(stream);
    const level = meter(source);
    const close = () => {
      source.disconnect();
      stream.getTracks().forEach((track) => track.stop());
    };
    return { stream, level, close };
  } catch (problem) {
    throw new Error(problem.name === 'NotAllowedError' ? BLOCKED : NO_MIC);
  }
}

// Both functions below give { level, stop, cancel, text }. "text" is a promise for the words.

export async function recognise(onPartial) {
  const microphone = isPhone || !navigator.mediaDevices ? null : await openMicrophone();
  const recognition = new Recognition();
  recognition.lang = 'en-US';
  recognition.interimResults = true;

  const text = new Promise((resolve, reject) => {
    let heard = '';
    let problem = '';
    recognition.onresult = ({ results }) => {
      heard = Array.from(results, (result) => result[0].transcript).join('').trim();
      onPartial(heard);
    };
    recognition.onerror = ({ error }) => {
      if (error === 'not-allowed') problem = BLOCKED;
      else if (error === 'audio-capture') problem = NO_MIC;
      else if (error !== 'no-speech' && error !== 'aborted') problem = "Your browser's speech service did not answer. Type instead.";
    };
    recognition.onend = () => {
      microphone?.close();
      if (heard) resolve(heard);
      else reject(new Error(problem || NOTHING_HEARD));
    };
  });

  try {
    recognition.start();
  } catch {
    microphone?.close();
    throw new Error("Your browser's speech service did not start. Type instead.");
  }
  return { level: microphone?.level ?? null, stop: () => recognition.stop(), cancel: () => recognition.abort(), text };
}

export async function record(sendRecording) {
  const microphone = await openMicrophone();
  const recorder = new MediaRecorder(microphone.stream);
  const pieces = [];
  let cancelled = false;

  const text = new Promise((resolve, reject) => {
    recorder.ondataavailable = ({ data }) => pieces.push(data);
    recorder.onstop = () => {
      clearTimeout(limit);
      microphone.close();
      if (cancelled) reject(new Error('Cancelled'));
      else toWav(new Blob(pieces)).then(sendRecording).then(resolve, reject);
    };
  });

  recorder.start();
  const stop = () => recorder.state !== 'inactive' && recorder.stop();
  const limit = setTimeout(stop, LONGEST * 1000);
  const cancel = () => {
    cancelled = true;
    stop();
  };
  return { level: microphone.level, stop, cancel, text };
}

// Changes a recording into the simple WAV format that the server reads: one channel, 16-bit
async function toWav(blob) {
  const context = new OfflineAudioContext(1, 1, RATE);
  let audio;
  try {
    audio = await context.decodeAudioData(await blob.arrayBuffer()); // also changes the rate to 16,000
  } catch {
    throw new Error('That recording was too short. Speak, then press Stop.');
  }
  const samples = audio.getChannelData(0).subarray(0, RATE * LONGEST);
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const write = (at, letters) => [...letters].forEach((letter, i) => view.setUint8(at + i, letter.charCodeAt(0)));
  write(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  write(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); // length of this part
  view.setUint16(20, 1, true); // plain samples, not compressed
  view.setUint16(22, 1, true); // one channel
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * 2, true); // bytes a second
  view.setUint16(32, 2, true); // bytes for each sample
  view.setUint16(34, 16, true); // bits for each sample
  write(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((sample, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sample)) * 32767, true));
  return new Blob([view], { type: 'audio/wav' });
}
