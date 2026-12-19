// Graceful shutdown: when Docker stops a container it sends SIGTERM.
// We stop accepting requests, close connections, then exit. Later this is
// where the gateway will cleanly close its WhatsApp clients.
//
// timeoutMs must stay below the container's stop_grace_period, or Docker kills
// the process first (the gateway needs time to close every Chromium).
export function onShutdown(logger, cleanup, { timeoutMs = 10_000 } = {}) {
  let shuttingDown = false;
  const handler = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'shutting down');
    const force = setTimeout(() => process.exit(1), timeoutMs).unref();
    try {
      await cleanup();
      clearTimeout(force);
      process.exit(0);
    } catch (err) {
      logger.error({ err }, 'error during shutdown');
      process.exit(1);
    }
  };
  process.on('SIGTERM', handler);
  process.on('SIGINT', handler);
}
