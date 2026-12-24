// Runs in the API process. Takes messages from the gateway (wa-inbound queue)
// and stores them. A failed job is retried by BullMQ (5 tries with growing
// delays): a database hiccup doesn't lose messages.
import { Worker } from 'bullmq';
import { QUEUES, bullConnection } from '../../lib/queues.js';
import { createInboundService } from './inbound.service.js';

export function startInboundConsumer({ broker, logger, deliveryQueue = null, outbound = null }) {
  const service = createInboundService({ broker, logger, deliveryQueue, outbound });
  // Several at once is safe: the transaction and unique indexes handle races,
  // and the dashboard orders messages by WhatsApp's timestamp, not arrival.
  const worker = new Worker(QUEUES.inbound, (job) => service.storeIncoming(job.data), {
    connection: bullConnection(),
    concurrency: 4,
  });
  worker.on('failed', (job, err) =>
    logger.error(
      { err, accountId: job?.data?.accountId, providerMessageId: job?.data?.providerMessageId, attempt: job?.attemptsMade },
      'failed to store message',
    ),
  );
  return worker;
}
