// Forwards requests to a user's worker. The session cookie stays in the gateway.
import http from 'node:http';

const headersFor = (req) => {
  const { cookie, ...headers } = req.headers;
  return headers;
};

export function forwardRequest(req, res, socketPath) {
  const upstream = http.request({
    socketPath,
    path: req.originalUrl,
    method: req.method,
    headers: headersFor(req),
  });
  upstream.on('response', (answer) => {
    res.writeHead(answer.statusCode, answer.headers);
    answer.on('error', () => res.destroy());
    answer.pipe(res);
  });
  upstream.on('error', () => {
    if (res.headersSent) res.destroy();
    else res.status(502).json({ error: 'Worker-Fehler' });
  });
  res.on('close', () => upstream.destroy());
  req.pipe(upstream);
}

export function forwardUpgrade(req, client, head, socketPath) {
  const upstream = http.request({ socketPath, path: req.url, headers: headersFor(req) });
  upstream.on('upgrade', (answer, worker, workerHead) => {
    const lines = ['HTTP/1.1 101 Switching Protocols'];
    for (let i = 0; i < answer.rawHeaders.length; i += 2) {
      lines.push(`${answer.rawHeaders[i]}: ${answer.rawHeaders[i + 1]}`);
    }
    client.write(lines.join('\r\n') + '\r\n\r\n');
    client.write(workerHead);
    worker.write(head);

    worker.on('error', () => worker.destroy());
    worker.on('close', () => client.destroy());
    client.on('close', () => worker.destroy());
    client.pipe(worker).pipe(client);
  });
  upstream.on('response', () => client.destroy());
  upstream.on('error', () => client.destroy());
  upstream.end();
}
