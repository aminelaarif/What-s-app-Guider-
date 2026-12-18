// Checks every connected client regularly and asks for a restart when one is
// stuck (alive but not responding) or using too much memory.
//
// It only decides; SessionManager does the restart.
const HEALTH_TIMEOUT_MS = 15_000;
const FAILURES_BEFORE_RESTART = 2;

export function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

export function createWatchdog({ maxMemoryMb, onHealthy, onRestartNeeded, logger, healthTimeoutMs = HEALTH_TIMEOUT_MS }) {
  const failures = new Map(); // accountId → consecutive failed checks

  return {
    async check(accountId, client) {
      let healthy = false;
      try {
        healthy = await withTimeout(client.healthCheck(), healthTimeoutMs);
      } catch {
        healthy = false;
      }

      if (!healthy) {
        const count = (failures.get(accountId) ?? 0) + 1;
        failures.set(accountId, count);
        logger.warn({ accountId, failedChecks: count }, 'watchdog: client not responding');
        if (count >= FAILURES_BEFORE_RESTART) {
          failures.delete(accountId);
          await onRestartNeeded(accountId, 'WATCHDOG_NOT_RESPONDING');
        }
        return;
      }
      failures.delete(accountId);

      const memoryMb = await client.memoryUsageMb().catch(() => null);
      logger.debug({ accountId, memoryMb }, 'watchdog: ok');
      if (memoryMb && memoryMb > maxMemoryMb) {
        logger.warn({ accountId, memoryMb, maxMemoryMb }, 'watchdog: memory limit exceeded');
        await onRestartNeeded(accountId, 'MEMORY_LIMIT');
        return;
      }
      await onHealthy(accountId, { memoryMb });
    },
    forget(accountId) {
      failures.delete(accountId);
    },
  };
}
