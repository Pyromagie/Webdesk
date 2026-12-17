// File API: list, read, write, upload, download, rename, delete.
import { spawn } from 'node:child_process';
import { constants, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import Busboy from 'busboy';
import express from 'express';

const HOME = process.env.HOME;
const MAX_EDITOR_BYTES = 5 * 1024 * 1024;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const STATUS_BY_CODE = { ENOENT: 404, EACCES: 403, EPERM: 403, EEXIST: 409 };

/** Wraps a route: errors become JSON like { error: 'EACCES' }, which the frontend knows. */
const route = (handler) => async (req, res) => {
  try {
    await handler(req, res);
  } catch (error) {
    if (res.headersSent) return res.destroy();
    res.status(error.status ?? STATUS_BY_CODE[error.code] ?? 500).json({ error: error.code ?? error.message });
  }
};

/** Turns a path from the browser into an absolute one; relative paths and ~ start at the home directory. */
export function resolvePath(input) {
  if (typeof input !== 'string' || !input) throw new HttpError(400, 'Pfad fehlt');
  return path.resolve(HOME, input.replace(/^~(?=$|\/)/, HOME));
}

/** Target of an uploaded file. Folder uploads keep their structure but can never leave `dir`. */
export function uploadTarget(dir, name) {
  return path.join(dir, path.join('/', name));
}

const exists = (file) =>
  fs.lstat(file).then(
    () => true,
    () => false,
  );

const json = express.json({ limit: '1mb' });
export const files = express.Router();

files.get(
  '/list',
  route(async (req, res) => {
    const dir = resolvePath(req.query.path || HOME);
    const describe = async (name) => {
      const file = path.join(dir, name);
      try {
        const info = await fs.stat(file).catch(() => fs.lstat(file)); // lstat: show broken links too
        return { name, dir: info.isDirectory(), size: info.size, mtime: info.mtimeMs };
      } catch {
        return null; // deleted in the meantime
      }
    };
    const items = await Promise.all((await fs.readdir(dir)).map(describe));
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

files.post(
  '/upload',
  route(async (req, res) => {
    const dir = resolvePath(req.query.path);
    const form = Busboy({ headers: req.headers, preservePath: true, defParamCharset: 'utf8' });
    const jobs = [];
    const save = async (stream, name) => {
      const target = uploadTarget(dir, name);
      await fs.mkdir(path.dirname(target), { recursive: true });
      const output = createWriteStream(target);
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
    if (!Array.isArray(req.body?.paths)) throw new HttpError(400, 'Pfad fehlt');
    const targets = req.body.paths.map(resolvePath);
    if (targets.some((file) => file === '/' || file === HOME)) {
      throw new HttpError(403, 'Der persönliche Ordner lässt sich nicht löschen');
    }
    for (const file of targets) await fs.rm(file, { recursive: true });
    res.json({ ok: true });
  }),
);
