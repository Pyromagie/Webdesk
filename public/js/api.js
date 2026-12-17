// Talks to the server. Dispatches 'wd-session-lost' on window when the login has expired.
export const sessionLost = () => dispatchEvent(new Event('wd-session-lost'));

export async function api(url, body) {
  const options = body && {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
  const response = await fetch(url, options);
  const answer = await response.json().catch(() => ({}));
  if (response.ok) return answer;
  if (response.status === 401 && url !== '/api/login') sessionLost();
  throw new Error(answer.error || `Fehler ${response.status}`);
}

/** Lets the browser download a file; folders arrive as .tar.gz. */
export function download(path) {
  const link = document.createElement('a');
  link.href = '/api/download?path=' + encodeURIComponent(path);
  link.download = '';
  document.body.append(link);
  link.click();
  link.remove();
}
