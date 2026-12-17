// Searches for file names below a folder, nearest folders first.
import fs from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import { HttpError, describe, resolvePath, route } from './paths.js';

const MAX_RESULTS = 500;
const MAX_MS = 15_000;
const SKIP = new Set(['/proc', '/sys', '/dev', '/run']); // no real files

const normalize = (text) => text.normalize('NFC').toLowerCase();

export const search = express.Router();

search.get(
  '/',
  route(async (req, res) => {
    const root = resolvePath(req.query.path);
    const text = normalize(String(req.query.q ?? ''));
    const showHidden = req.query.hidden === '1';
    if (!text) throw new HttpError(400, 'Suchtext fehlt');
    let cancelled = false;
    res.on('close', () => (cancelled = true));

    const deadline = Date.now() + MAX_MS;
    const found = [];
    const folders = [root];
    let complete = true;
    // the list grows while it is being worked through
    for (const folder of folders) {
      if (cancelled) return;
      complete = found.length < MAX_RESULTS && Date.now() < deadline;
      if (!complete) break;
      const entries = await fs.readdir(folder, { withFileTypes: true }).catch(() => []); // no permission
      for (const entry of entries) {
        if (entry.name.startsWith('.') && !showHidden) continue;
        const file = path.join(folder, entry.name);
        if (normalize(entry.name).includes(text)) found.push(file);
        if (entry.isDirectory() && !SKIP.has(file)) folders.push(file); // never follows links
      }
    }
    const items = await Promise.all(
      found.slice(0, MAX_RESULTS).map(async (file) => ({ ...(await describe(file)), path: file })),
    );
    res.json({ items: items.filter((item) => item.name), complete: complete && found.length <= MAX_RESULTS });
  }),
);
