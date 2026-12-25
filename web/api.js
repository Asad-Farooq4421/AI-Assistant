// Talks to server.py. Addresses have no leading slash, so the page works in any folder.

// True only when this page is served by server.py with a Groq key and every package it needs
export async function serverIsReady() {
  try {
    const response = await fetch('api/status', { cache: 'no-store' });
    return response.ok && (await response.json()).ready === true;
  } catch {
    return false; // no server, or a page that is not JSON
  }
}

async function post(address, body) {
  let response;
  try {
    response = await fetch(address, { method: 'POST', body, headers: { 'Content-Type': body.type || 'application/json' } });
  } catch {
    throw new Error('The server did not answer. Check that it is still running, then try again.');
  }
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof answer.detail === 'string' ? answer.detail : 'Something went wrong. Try again.');
  return answer;
}

let conversation = ''; // the server gives this id with its first reply

export const hear = async (recording) => (await post('api/hear', recording)).text;

export async function askServer(text, voice) {
  const answer = await post('api/reply', JSON.stringify({ text, voice, conversation }));
  conversation = answer.conversation;
  return answer;
}

export function forget() {
  if (conversation) post('api/forget', JSON.stringify({ conversation })).catch(() => {});
  conversation = '';
}
