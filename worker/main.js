// WebDesk worker. Started by the gateway as the logged-in user, so the kernel enforces all file
// permissions. Listens on a Unix socket that only this user (and the gateway) can reach.
import { chmodSync, closeSync, writeSync } from 'node:fs';
import http from 'node:http';
import express from 'express';
import { files } from './files.js';
import { preview } from './preview.js';
import { search } from './search.js';
import { handleUpgrade, terminals } from './terminals.js';
import { transfer } from './transfer.js';
import { trash } from './trash.js';

const READY_FD = 3;
const [, , socketPath] = process.argv;

if (process.getuid() === 0) {
  console.error('Der Worker darf nicht als root laufen.');
  process.exit(1);
}
process.chdir(process.env.HOME);
process.umask(0o022);

const app = express();
app.disable('x-powered-by');
app.use('/api', files, transfer);
app.use('/api/trash', trash);
app.use('/api/search', search);
app.use('/api/preview', preview);
app.use('/api/term', terminals);
app.use((error, req, res, _next) => {
  if (!error.status) console.error(error);
  res.status(error.status ?? 500).json({ error: 'Ungültige Anfrage' });
});

const server = http.createServer(app);
server.requestTimeout = 0; // large uploads take longer than the default of 5 minutes
server.on('upgrade', handleUpgrade);
server.listen(socketPath, () => {
  chmodSync(socketPath, 0o600);
  writeSync(READY_FD, 'ready');
  closeSync(READY_FD);
});
