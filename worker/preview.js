// Sends a file so that the browser can show it. Only types that are harmless to open from our own
// address; everything else (above all HTML) could act as the logged-in user.
import fs from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import { HttpError, resolvePath, route } from './paths.js';

const TYPES = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/mp4', // usually the same content, and browsers refuse video/quicktime
  webm: 'video/webm',
  mkv: 'video/webm', // likewise
  ogv: 'video/ogg',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  wav: 'audio/wav',
  flac: 'audio/flac',
  pdf: 'application/pdf',
};

export const preview = express.Router();

preview.get(
  '/',
  route(async (req, res) => {
    const file = resolvePath(req.query.path);
    const type = TYPES[path.extname(file).slice(1).toLowerCase()];
    if (!type) throw new HttpError(415, 'Keine Vorschau für diesen Dateityp');
    if (!(await fs.stat(file)).isFile()) throw new HttpError(400, 'Keine Datei');
    // Replaces the gateway's headers: our own page may show it in a frame, and an SVG runs no scripts.
    const isPdf = type === 'application/pdf';
    res.set({
      'Content-Type': type,
      'Content-Security-Policy': isPdf
        ? "frame-ancestors 'self'"
        : "default-src 'none'; style-src 'unsafe-inline'; sandbox; frame-ancestors 'self'",
      'X-Frame-Options': 'SAMEORIGIN',
    });
    res.sendFile(file, { dotfiles: 'allow', cacheControl: false });
  }),
);
