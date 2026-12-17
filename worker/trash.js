// Trash, in the same place and format as the desktops use (freedesktop.org trash specification):
// files/<id> is the deleted file, info/<id>.trashinfo says where it was and when it was deleted.
import fs from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import {
  HOME,
  HttpError,
  describe,
  exists,
  freePath,
  isInside,
  move,
  resolvePath,
  resolvePaths,
  route,
} from './paths.js';

const TRASH = path.join(HOME ?? '/', '.local/share/Trash');
const FILES = path.join(TRASH, 'files');
const INFO = path.join(TRASH, 'info');
const infoFile = (id) => path.join(INFO, `${id}.trashinfo`);

const json = express.json({ limit: '1mb' });
export const trash = express.Router();

/** Finds a free id and takes it by creating its info file. */
async function createInfo(file) {
  let { name, ext } = path.parse(file);
  // ".trashinfo" has to fit behind it, and a file name has at most 255 bytes
  if (Buffer.byteLength(name + ext) > 230) [name, ext] = [name.slice(0, 40), ext.slice(0, 10)];
  const date = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
  const content = `[Trash Info]\nPath=${encodeURI(file).replace(/[?#]/g, encodeURIComponent)}\nDeletionDate=${date}\n`;
  for (let number = 1; ; number++) {
    const id = number === 1 ? name + ext : `${name}.${number}${ext}`;
    if (await exists(path.join(FILES, id))) continue;
    try {
      await fs.writeFile(infoFile(id), content, { flag: 'wx' });
      return id;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
}

async function readInfo(id) {
  const text = await fs.readFile(infoFile(id), 'utf8').catch(() => '');
  const value = (key) => new RegExp(`^${key}=(.+)$`, 'm').exec(text)?.[1];
  let origin = path.join(HOME, id); // if another program left no usable info
  try {
    origin = resolvePath(decodeURIComponent(value('Path')));
  } catch {
    // keep the default
  }
  return { origin, deleted: Date.parse(value('DeletionDate')) || 0 };
}

function checkIds(ids) {
  const valid = (id) => typeof id === 'string' && id && !id.includes('/') && id !== '.' && id !== '..';
  if (!Array.isArray(ids) || !ids.every(valid)) throw new HttpError(400, 'Pfad fehlt');
  return ids;
}

trash.get(
  '/',
  route(async (req, res) => {
    const ids = await fs.readdir(FILES).catch(() => []); // created when something is deleted
    const describeId = async (id) => {
      const file = path.join(FILES, id);
      const [info, item] = [await readInfo(id), await describe(file)];
      return item && { ...item, id, path: file, name: path.basename(info.origin), ...info };
    };
    res.json({ items: (await Promise.all(ids.map(describeId))).filter(Boolean) });
  }),
);

// Answers with the paths that are on another drive: moving them here could take very long, so the
// user decides whether to delete them for good instead.
trash.post(
  '/',
  json,
  route(async (req, res) => {
    const files = resolvePaths(req.body?.paths);
    if (files.some((file) => isInside(TRASH, file))) {
      throw new HttpError(403, 'Dieser Ordner lässt sich nicht löschen');
    }
    for (const dir of [FILES, INFO]) await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const otherDrive = [];
    for (const file of files) {
      const id = await createInfo(file);
      try {
        await fs.rename(file, path.join(FILES, id));
      } catch (error) {
        await fs.rm(infoFile(id));
        if (error.code !== 'EXDEV') throw error;
        otherDrive.push(file);
      }
    }
    res.json({ ok: true, otherDrive });
  }),
);

trash.post(
  '/restore',
  json,
  route(async (req, res) => {
    for (const id of checkIds(req.body?.ids)) {
      const { origin } = await readInfo(id);
      const dir = path.dirname(origin);
      await fs.mkdir(dir, { recursive: true });
      await move(path.join(FILES, id), await freePath(dir, path.basename(origin)));
      await fs.rm(infoFile(id), { force: true });
    }
    res.json({ ok: true });
  }),
);

trash.post(
  '/delete',
  json,
  route(async (req, res) => {
    for (const id of checkIds(req.body?.ids)) {
      await fs.rm(path.join(FILES, id), { recursive: true, force: true });
      await fs.rm(infoFile(id), { force: true });
    }
    res.json({ ok: true });
  }),
);
