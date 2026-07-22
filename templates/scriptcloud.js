// --- Core State Variables ---
let audioContext = null;
let audioSource = null;
let processorNode = null;
let micStream = null;
let audioChunks = [];
let recordingSampleRate = 16000;
let isRecording = false;

// --- DOM Elements Hook ---
const micBtn = document.getElementById('mic-btn');
const btnLabel = document.getElementById('btn-label');
const resetBtn = document.getElementById('reset-btn');
const statusBadge = document.getElementById('status-badge');
const statusText = document.getElementById('status-text');
const userTranscript = document.getElementById('user-transcript');
const grokTranscript = document.getElementById('grok-transcript');
const audioPlayback = document.getElementById('audio-playback');

// --- Helper UI State Updates ---
function updateUIState(state, message) {
    statusText.innerText = message;
    statusBadge.className = `badge ${state}`;
    statusBadge.innerText = state;

    if (state === 'recording') {
        micBtn.classList.add('active-recording');
        btnLabel.innerText = "Tap to Stop";
    } else {
        micBtn.classList.remove('active-recording');
        btnLabel.innerText = "Tap to Speak";
    }
}

function mergeAudioBuffers(buffers) {
    const totalLength = buffers.reduce((sum, buffer) => sum + buffer.length, 0);
    const merged = new Float32Array(totalLength);
    let offset = 0;

    for (const buffer of buffers) {
        merged.set(buffer, offset);
        offset += buffer.length;
    }

    return merged;
}

function writeWavHeader(view, sampleRate, dataLength) {
    const blockAlign = 2;
    const byteRate = sampleRate * blockAlign;

    const writeString = (offset, value) => {
        for (let index = 0; index < value.length; index += 1) {
            view.setUint8(offset + index, value.charCodeAt(index));
        }
    };

    writeString(0, 'RIFF');
    view.setUint32(4, 36 + dataLength, true);
    writeString(8, 'WAVE');
    writeString(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, byteRate, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, 16, true);
    writeString(36, 'data');
    view.setUint32(40, dataLength, true);
}

function encodeWav(samples, sampleRate) {
    const buffer = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(buffer);
    writeWavHeader(view, sampleRate, samples.length * 2);

    let offset = 44;
    for (let index = 0; index < samples.length; index += 1) {
        const clipped = Math.max(-1, Math.min(1, samples[index]));
        view.setInt16(offset, clipped < 0 ? clipped * 0x8000 : clipped * 0x7FFF, true);
        offset += 2;
    }

    return new Blob([buffer], { type: 'audio/wav' });
}

async function stopRecordingStream() {
    if (processorNode) {
        processorNode.disconnect();
        processorNode.onaudioprocess = null;
        processorNode = null;
    }

    if (audioSource) {
        audioSource.disconnect();
        audioSource = null;
    }

    if (audioContext && audioContext.state !== 'closed') {
        await audioContext.close();
    }

    audioContext = null;

    if (micStream) {
        micStream.getTracks().forEach(track => track.stop());
        micStream = null;
    }
}

// --- Toggle Microphone Capture ---
micBtn.addEventListener('click', async () => {
    if (!isRecording) {
        // Start Recording Phase
        audioChunks = [];
        try {
            micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
            audioContext = new (window.AudioContext || window.webkitAudioContext)();
            recordingSampleRate = audioContext.sampleRate;
            audioSource = audioContext.createMediaStreamSource(micStream);
            processorNode = audioContext.createScriptProcessor(4096, 1, 1);

            processorNode.onaudioprocess = (event) => {
                audioChunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
            };

            audioSource.connect(processorNode);
            processorNode.connect(audioContext.destination);

            isRecording = true;
            updateUIState('recording', "Listening closely... Tap button again when done.");

        } catch (err) {
            console.error("Microphone hardware access denied:", err);
            updateUIState('idle', "Error: Could not access microphone hardware.");
        }
    } else {
        // Stop Recording Phase
        isRecording = false;
        updateUIState('processing', "Processing your voice entry...");

        const recordedSamples = mergeAudioBuffers(audioChunks);
        await stopRecordingStream();
        const audioBlob = encodeWav(recordedSamples, recordingSampleRate);
        await sendAudioToBackend(audioBlob);
    }
});

// --- Pipeline Network Layer ---
async function sendAudioToBackend(blob) {
    const formData = new FormData();
    // Append binary file mimicking form payload field matching main.py
    formData.append("file", blob, "user_voice.wav");

    try {
        const response = await fetch('/api/process-audio', {
            method: 'POST',
            body: formData
        });

        const data = await response.json();

        if (data.error) {
            updateUIState('idle', data.error);
            return;
        }

        // Render clean, dynamic response strings to the UI fields
        userTranscript.innerText = data.user_text;
        userTranscript.classList.remove('placeholder-text');

        grokTranscript.innerText = data.groq_text;
        grokTranscript.classList.remove('placeholder-text');

        // Play the response speech audio
        updateUIState('speaking', "Groq is speaking...");
        
        // Force track refresh using timestamp cache-busting token
        audioPlayback.src = `${data.audio_url}?t=${new Date().getTime()}`;
        audioPlayback.style.display = 'block';
        
        // Native programmatic play execution triggered via system event
        audioPlayback.play();

        audioPlayback.onended = () => {
            updateUIState('idle', "Ready for next conversation turn.");
        };

    } catch (err) {
        console.error("Network communication breakdown:", err);
        updateUIState('idle', "Network Error: Failed to contact pipeline host.");
    }
}

// --- Clean Reset Logic Engine ---
resetBtn.addEventListener('click', async () => {
    try {
        const response = await fetch('/api/clear-state', { method: 'POST' });
        const data = await response.json();
        
        if (data.status === 'success') {
            // Revert state variables to initial conditions
            userTranscript.innerText = "Awaiting your voice input...";
            userTranscript.classList.add('placeholder-text');
            
            grokTranscript.innerText = "Awaiting system processing...";
            grokTranscript.classList.add('placeholder-text');
            
            audioPlayback.pause();
            audioPlayback.src = "";
            audioPlayback.style.display = 'none';
            
            updateUIState('idle', "Session reset complete. Storage memory cleared.");
        }
    } catch (err) {
        console.error("Failed to clear state memory clusters:", err);
    }
});