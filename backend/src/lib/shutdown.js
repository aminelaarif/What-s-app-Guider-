// Graceful shutdown: when Docker stops a container it sends SIGTERM.
// We stop accepting requests, close connections, then exit. Later this is
// where the gateway will cleanly close its WhatsApp clients.
export function onShutdown(logger, cleanup) {
  let shuttingDown = false;
  const handler = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'shutting down');
    const force = setTimeout(() => process.exit(1), 10_000).unref();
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
