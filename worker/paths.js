// Paths, errors and the route wrapper shared by the file APIs.
import fs from 'node:fs/promises';
import path from 'node:path';

export const HOME = process.env.HOME;

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const STATUS_BY_CODE = { ENOENT: 404, EACCES: 403, EPERM: 403, EEXIST: 409 };

/** Wraps a route: errors become JSON like { error: 'EACCES' }, which the frontend knows. */
export const route = (handler) => async (req, res) => {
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

export function resolvePaths(inputs) {
  if (!Array.isArray(inputs)) throw new HttpError(400, 'Pfad fehlt');
  return inputs.map(resolvePath);
}

export const isInside = (file, dir) => file === dir || file.startsWith(dir === '/' ? '/' : dir + '/');

/** Also true for broken links. */
export const exists = (file) =>
  fs.lstat(file).then(
    () => true,
    () => false,
  );

/** What the file list shows about a file, or null if it is gone. */
export async function describe(file) {
  try {
    const info = await fs.stat(file).catch(() => fs.lstat(file)); // lstat: show broken links too
    return { name: path.basename(file), dir: info.isDirectory(), size: info.size, mtime: info.mtimeMs };
  } catch {
    return null;
  }
}

/** A path in `dir` that is not taken yet: "a.txt" becomes "a (2).txt". */
export async function freePath(dir, name) {
  const { name: stem, ext } = path.parse(name);
  let file = path.join(dir, name);
  for (let number = 2; await exists(file); number++) file = path.join(dir, `${stem} (${number})${ext}`);
  return file;
}

/** Renames, or copies and deletes if the target is on another drive. */
export async function move(from, to) {
  try {
    await fs.rename(from, to);
  } catch (error) {
    // the other two: a folder replaces a folder that is not empty, so merge them
    if (!['EXDEV', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error;
    await copy(from, to);
    await fs.rm(from, { recursive: true });
  }
}

export const copy = (from, to) =>
  fs.cp(from, to, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
