// Talks to the server. Dispatches 'wd-session-lost' on window when the login has expired.
export const sessionLost = () => dispatchEvent(new Event('wd-session-lost'));

/** POSTs `body` as JSON, or GETs without one. Errors carry the server's whole answer in `answer`. */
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
  throw Object.assign(new Error(answer.error || `Fehler ${response.status}`), { answer });
}

const REASONS = {
  EACCES: 'keine Berechtigung',
  EPERM: 'keine Berechtigung',
  EEXIST: 'den Namen gibt es hier schon',
  ENOENT: 'nicht mehr vorhanden',
  ENOSPC: 'kein Speicherplatz mehr',
  EDQUOT: 'kein Speicherplatz mehr',
  EROFS: 'das Laufwerk ist schreibgeschützt',
  ENAMETOOLONG: 'der Name ist zu lang',
};

/** Text for an error from api(), for the end of a sentence. */
export const reasonFor = (error) => REASONS[error.message] ?? error.message;

/** Lets the browser download a file; folders arrive as .tar.gz. */
export function download(path) {
  const link = document.createElement('a');
  link.href = '/api/download?path=' + encodeURIComponent(path);
  link.download = '';
  document.body.append(link);
  link.click();
  link.remove();
}
