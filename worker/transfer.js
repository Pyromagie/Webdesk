// Copy and move. If names are taken in the target folder, nothing happens until the user has decided.
import fs from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import { HttpError, copy, exists, freePath, isInside, move, resolvePath, resolvePaths, route } from './paths.js';

const json = express.json({ limit: '1mb' });
export const transfer = express.Router();

// Body: { paths, to, conflict: undefined | 'overwrite' | 'rename' }
const transferRoute = (action) =>
  route(async (req, res) => {
    const { conflict } = req.body ?? {};
    const to = resolvePath(req.body?.to);
    if (!(await fs.stat(to)).isDirectory()) throw new HttpError(400, 'Das Ziel ist kein Ordner');
    const jobs = new Map(); // name in the target folder -> job
    const taken = [];
    for (const from of resolvePaths(req.body?.paths)) {
      const name = path.basename(from);
      const target = path.join(to, name);
      if (isInside(to, from)) throw new HttpError(400, 'Ein Ordner kann nicht in sich selbst');
      const sameFolder = target === from;
      if (sameFolder && action === move) continue; // it is already there
      // search results can contain the same name twice; the second must not replace the first
      const rename = sameFolder || conflict === 'rename' || jobs.has(name);
      if (!rename && (await exists(target))) {
        if (isInside(from, target)) throw new HttpError(400, 'Das würde den Ordner ersetzen, in dem es liegt');
        if (!conflict) taken.push(name);
      }
      jobs.set(jobs.has(name) ? from : name, { from, name, rename });
    }
    if (taken.length) return res.status(409).json({ error: 'EEXIST', taken });
    for (const { from, name, rename } of jobs.values()) {
      await action(from, rename ? await freePath(to, name) : path.join(to, name));
    }
    res.json({ ok: true });
  });

transfer.post('/copy', json, transferRoute(copy));
transfer.post('/move', json, transferRoute(move));
