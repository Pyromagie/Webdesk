// Terminals: shells keep running when the browser disconnects and can be picked up again by id.
import { existsSync } from 'node:fs';
import express from 'express';
import pty from 'node-pty';
import { WebSocketServer } from 'ws';

const SCROLLBACK_CHARS = 200_000;
const MAX_MESSAGE_BYTES = 16 * 1024 * 1024; // pasted text arrives as one message

const open = new Map(); // id -> { shell, scrollback, clients }

/** /bin/sh is usually just the default for new accounts, so prefer bash if it is there. */
function shellPath() {
  const { SHELL } = process.env;
  if (SHELL && SHELL !== '/bin/sh') return SHELL;
  return existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh';
}

function startTerminal(id) {
  const shell = pty.spawn(shellPath(), ['-l'], {
    name: 'xterm-256color',
    cols: 80,
    rows: 24,
    cwd: process.env.HOME,
    env: { ...process.env, TERM: 'xterm-256color' },
  });
  const terminal = { shell, scrollback: '', clients: new Set() };
  const broadcast = (message) => terminal.clients.forEach((client) => client.send(JSON.stringify(message)));
  shell.onData((d) => {
    terminal.scrollback = (terminal.scrollback + d).slice(-SCROLLBACK_CHARS);
    broadcast({ t: 'o', d });
  });
  shell.onExit(() => {
    broadcast({ t: 'x' });
    open.delete(id);
  });
  open.set(id, terminal);
  return terminal;
}

// Messages: { t: 'i', d } input, { t: 'r', c, r } resize, { t: 'o', d } output, { t: 'x' } shell ended
function attach(client, id) {
  const terminal = open.get(id) ?? startTerminal(id);
  terminal.clients.add(client);
  if (terminal.scrollback) client.send(JSON.stringify({ t: 'o', d: terminal.scrollback }));
  client.on('message', (data) => {
    try {
      const message = JSON.parse(data);
      if (message.t === 'i') terminal.shell.write(String(message.d));
      if (message.t === 'r') terminal.shell.resize(Math.max(2, message.c | 0), Math.max(2, message.r | 0));
    } catch {
      // broken message, or the shell has just ended
    }
  });
  client.on('close', () => terminal.clients.delete(client));
}

const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });

export function handleUpgrade(req, socket, head) {
  const url = new URL(req.url, 'http://worker');
  const id = url.searchParams.get('id') ?? '';
  if (url.pathname !== '/ws/term' || !/^[\w-]{1,40}$/.test(id)) return socket.destroy();
  sockets.handleUpgrade(req, socket, head, (client) => {
    client.on('error', () => client.terminate());
    try {
      attach(client, id);
    } catch (error) {
      console.error('Terminal:', error.message);
      client.close();
    }
  });
}

export const terminals = express.Router();

terminals.get('/list', (req, res) => res.json({ ids: [...open.keys()] }));

terminals.post('/close', express.json(), (req, res) => {
  open.get(req.body?.id)?.shell.kill();
  res.json({ ok: true });
});
