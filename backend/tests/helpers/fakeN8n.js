// A tiny stand-in for n8n's webhook endpoint. Records every request (headers
// and the exact raw body, needed to check the signature) and answers with
// whatever status the test sets.
import http from 'node:http';
import { once } from 'node:events';

export async function startFakeN8n({ status = 200 } = {}) {
  const requests = [];
  const fake = {
    status, // change at any time: 200, 500, or 'hang' (never answers)
    requests,
    url: null,
    bodies: () => requests.map((r) => JSON.parse(r.rawBody)),
  };
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      requests.push({ method: req.method, url: req.url, headers: req.headers, rawBody: Buffer.concat(chunks).toString('utf8') });
      if (fake.status === 'hang') return; // let the client time out
      res.writeHead(fake.status, { 'Content-Type': 'application/json' });
      res.end('{"received":true}');
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  fake.url = `http://127.0.0.1:${server.address().port}`;
  fake.close = () => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  };
  return fake;
}
