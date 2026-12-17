// File API: list, read, write, upload, download, rename, delete for good.
import { spawn } from 'node:child_process';
import { constants, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import Busboy from 'busboy';
import express from 'express';
import { HOME, HttpError, describe, exists, freePath, resolvePath, resolvePaths, route } from './paths.js';

const MAX_EDITOR_BYTES = 5 * 1024 * 1024;

/** Target of an uploaded file. Folder uploads keep their structure but can never leave `dir`. */
export function uploadTarget(dir, name) {
  return path.join(dir, path.join('/', name));
}

const json = express.json({ limit: '1mb' });
export const files = express.Router();

files.get(
  '/list',
  route(async (req, res) => {
    const dir = resolvePath(req.query.path || HOME);
    const items = await Promise.all((await fs.readdir(dir)).map((name) => describe(path.join(dir, name))));
    res.json({ path: dir, home: HOME, items: items.filter(Boolean) });
  }),
);

files.get(
  '/download',
  route(async (req, res) => {
    const file = resolvePath(req.query.path);
    const info = await fs.stat(file);
    if (info.isFile()) return res.download(file, { dotfiles: 'allow' });
    if (!info.isDirectory()) throw new HttpError(400, 'Keine Datei');

    res.attachment(`${path.basename(file) || 'root'}.tar.gz`);
    const args = ['-czf', '-', '-C', path.dirname(file), '--', path.basename(file) || '.'];
    const tar = spawn('tar', args, { stdio: ['ignore', 'pipe', 'ignore'] });
    tar.on('error', () => res.destroy());
    res.on('close', () => tar.kill());
    tar.stdout.pipe(res);
  }),
);

/** Which of these uploads would replace something? */
files.post(
  '/upload/check',
  express.json({ limit: '16mb' }),
  route(async (req, res) => {
    const dir = resolvePath(req.body?.path);
    if (!Array.isArray(req.body.names)) throw new HttpError(400, 'Name fehlt');
    const names = req.body.names.map(String);
    const isTaken = await Promise.all(names.map((name) => exists(uploadTarget(dir, name))));
    res.json({ taken: names.filter((_, index) => isTaken[index]) });
  }),
);

// conflict=overwrite replaces files, conflict=rename keeps both; otherwise a taken name is an error
files.post(
  '/upload',
  route(async (req, res) => {
    const dir = resolvePath(req.query.path);
    const { conflict } = req.query;
    const form = Busboy({ headers: req.headers, preservePath: true, defParamCharset: 'utf8' });
    const jobs = [];
    const save = async (stream, name) => {
      let target = uploadTarget(dir, name);
      await fs.mkdir(path.dirname(target), { recursive: true });
      if (conflict === 'rename') target = await freePath(path.dirname(target), path.basename(target));
      const output = createWriteStream(target, { flags: conflict === 'overwrite' ? 'w' : 'wx' });
      let opened = false;
      output.once('open', () => (opened = true));
      try {
        // Not pipeline(): that would destroy the stream on errors, and Busboy would wait forever.
        await new Promise((resolve, reject) => {
          stream.on('error', reject);
          output.on('error', reject).on('finish', resolve);
          stream.pipe(output);
        });
      } catch (error) {
        output.destroy();
        if (opened) await fs.rm(target, { force: true }); // do not leave half a file behind
        throw error;
      }
    };
    form.on('file', (_field, stream, { filename }) => {
      const job = save(stream, filename).catch((error) => {
        stream.resume(); // keep reading, so the remaining files still arrive
        return error;
      });
      jobs.push(job);
    });
    await pipeline(req, form);
    const error = (await Promise.all(jobs)).find(Boolean);
    if (error) throw error;
    res.json({ ok: true, files: jobs.length });
  }),
);

files.get(
  '/read',
  route(async (req, res) => {
    const file = resolvePath(req.query.path);
    const info = await fs.stat(file);
    if (!info.isFile()) throw new HttpError(400, 'Keine Datei');
    if (info.size > MAX_EDITOR_BYTES) throw new HttpError(413, 'Datei ist größer als 5 MB');

    const data = await fs.readFile(file);
    if (data.subarray(0, 8192).includes(0)) throw new HttpError(415, 'Binärdatei');
    let content;
    try {
      content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data);
    } catch {
      throw new HttpError(415, 'Keine UTF-8-Textdatei');
    }
    const writable = await fs.access(file, constants.W_OK).then(
      () => true,
      () => false,
    );
    res.json({ content, mtime: info.mtimeMs, writable });
  }),
);

files.post(
  '/write',
  express.json({ limit: '32mb' }),
  route(async (req, res) => {
    const { path: input, content, mtime, force } = req.body ?? {};
    const file = resolvePath(input);
    if (typeof content !== 'string') throw new HttpError(400, 'Inhalt fehlt');
    if (!force && (await exists(file))) {
      const changed = Math.abs((await fs.stat(file)).mtimeMs - mtime) > 1;
      if (changed) throw new HttpError(409, 'CHANGED');
    }
    await fs.writeFile(file, content);
    res.json({ ok: true, mtime: (await fs.stat(file)).mtimeMs });
  }),
);

files.post(
  '/mkdir',
  json,
  route(async (req, res) => {
    await fs.mkdir(resolvePath(req.body?.path));
    res.json({ ok: true });
  }),
);

files.post(
  '/newfile',
  json,
  route(async (req, res) => {
    await fs.writeFile(resolvePath(req.body?.path), '', { flag: 'wx' });
    res.json({ ok: true });
  }),
);

files.post(
  '/rename',
  json,
  route(async (req, res) => {
    const from = resolvePath(req.body?.from);
    const to = resolvePath(req.body?.to);
    if (await exists(to)) throw new HttpError(409, 'EEXIST');
    await fs.rename(from, to);
    res.json({ ok: true });
  }),
);

files.post(
  '/delete',
  json,
  route(async (req, res) => {
    const targets = resolvePaths(req.body?.paths);
    if (targets.some((file) => file === '/' || file === HOME)) {
      throw new HttpError(403, 'Der persönliche Ordner lässt sich nicht löschen');
    }
    for (const file of targets) await fs.rm(file, { recursive: true });
    res.json({ ok: true });
  }),
);
