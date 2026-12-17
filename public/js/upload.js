// Uploads from the file picker or by drag and drop, including whole folders.
import { api, reasonFor, sessionLost } from './api.js';
import { conflictDialog } from './dialog.js';
import { toast } from './dom.js';

/** Collects [{ file, name }] from a drop; name contains the path inside dropped folders. */
export async function filesFromDrop(dataTransfer) {
  // Read all entries first: the browser empties the list as soon as this function waits.
  const entries = [...dataTransfer.items].map((item) => item.webkitGetAsEntry?.()).filter(Boolean);
  const found = [];
  for (const entry of entries) await collect(entry, '', found);
  return found;
}

async function collect(entry, prefix, found) {
  if (entry.isFile) {
    const file = await new Promise((resolve) => entry.file(resolve, () => resolve(null)));
    if (file) found.push({ file, name: prefix + file.name });
    return;
  }
  const reader = entry.createReader();
  for (;;) {
    const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) return;
    for (const child of batch) await collect(child, `${prefix}${entry.name}/`, found);
  }
}

/** Uploads [{ file, name }] into a folder and shows the progress. Resolves when finished or failed. */
export async function upload(folder, list) {
  if (!list.length) return;
  let conflict = '';
  try {
    const { taken } = await api('/api/upload/check', { path: folder, names: list.map(({ name }) => name) });
    if (taken.length) conflict = await conflictDialog(taken);
  } catch (error) {
    return toast('Hochladen fehlgeschlagen: ' + reasonFor(error), 5000, 'err');
  }
  if (conflict !== null) await send(folder, list, conflict);
}

function send(folder, list, conflict) {
  const form = new FormData();
  for (const { file, name } of list) form.append('f', file, name);

  const request = new XMLHttpRequest(); // fetch() cannot report upload progress
  request.open('POST', `/api/upload?path=${encodeURIComponent(folder)}&conflict=${conflict}`);
  request.upload.onprogress = ({ loaded, total }) => {
    const percent = Math.round((100 * loaded) / total);
    toast(`Lade hoch… ${percent}% (${list.length} ${list.length === 1 ? 'Datei' : 'Dateien'})`, 0);
  };
  return new Promise((resolve) => {
    request.onload = () => {
      if (request.status === 401) sessionLost();
      if (request.status < 300) toast('Hochgeladen', 2500, 'ok');
      else toast(`Hochladen fehlgeschlagen (Fehler ${request.status})`, 5000, 'err');
      resolve();
    };
    request.onerror = () => {
      toast('Hochladen fehlgeschlagen. Verbindung prüfen und erneut versuchen.', 5000, 'err');
      resolve();
    };
    request.send(form);
  });
}
