// GET /api/v1/businesses/:businessId/stream
// Keeps the HTTP response open and pushes events as they happen (SSE).
// The browser's EventSource reconnects automatically if the connection drops.
const HEARTBEAT_MS = 25_000;

export function streamHandler(broker) {
  return (req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no', // tell nginx-style proxies not to buffer
    });
    res.write('retry: 3000\n: connected\n\n');

    const remove = broker.addClient(req.business.id, { res, role: req.membership.role });
    // A comment line every 25 s keeps proxies from closing an idle connection.
    const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);

    req.on('close', () => {
      clearInterval(heartbeat);
      remove();
    });
  };
}
