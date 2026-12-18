// Daily housekeeping in the API process: delete connection history older than
// 90 days and delivered n8n events older than 30 days (docs/02-database-schema.md).
import * as accountsRepo from '../modules/whatsapp/accounts.repository.js';
import * as eventsRepo from '../modules/automation/webhookEvents.repository.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const RETENTION_DAYS = 90;
const EVENT_RETENTION_DAYS = 30; // delivered and skipped n8n events (dead ones stay for inspection)

export async function runCleanup(logger) {
  const before = new Date(Date.now() - RETENTION_DAYS * DAY_MS);
  const deleted = await accountsRepo.deleteConnectionEventsBefore(before);
  if (deleted) logger.info({ deleted }, 'deleted old WhatsApp connection events');
  const events = await eventsRepo.deleteDeliveredBefore(new Date(Date.now() - EVENT_RETENTION_DAYS * DAY_MS));
  if (events) logger.info({ deleted: events }, 'deleted old n8n events');
}

export function startCleanupJob(logger) {
  const run = () => runCleanup(logger).catch((err) => logger.error({ err }, 'cleanup job failed'));
  const first = setTimeout(run, 60_000); // shortly after start-up
  const daily = setInterval(run, DAY_MS);
  first.unref();
  daily.unref();
  return () => {
    clearTimeout(first);
    clearInterval(daily);
  };
}
