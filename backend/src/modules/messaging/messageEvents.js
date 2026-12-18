// Results of sending, from the gateway (wa-events queue):
//   message.sent    { accountId, messageId, providerMessageId, ack }
//   message.failed  { accountId, messageId, errorCode, errorMessage }
//   message.ack     { accountId, providerMessageId, ack }
//
// Trust boundary, as for every gateway event: the event names an account and
// a message; the business is read from the database row that gets updated.
import * as messagesRepo from './messages.repository.js';
import { publishMessage } from './realtime.js';

// whatsapp-web.js ack levels → our statuses.
export function ackToStatus(ack) {
  switch (Number(ack)) {
    case -1: return 'failed';
    case 0: return 'sending';
    case 1: return 'sent';
    case 2: return 'delivered';
    case 3: return 'read';
    case 4: return 'played';
    default: return null;
  }
}

export function createMessageEventHandler({ broker, logger }) {
  return async function handleMessageEvent(event) {
    let updated = null;
    if (event.eventType === 'message.sent') {
      const status = ackToStatus(event.ack) ?? 'sent';
      updated = await messagesRepo.markSent(event.accountId, event.messageId, {
        providerMessageId: event.providerMessageId,
        status: status === 'sending' || status === 'failed' ? 'sent' : status,
      });
      if (updated?.removedId) {
        // WhatsApp's echo of our own send had been stored as a phone reply: tell dashboards to drop it.
        await broker.publish({ businessId: updated.business_id, event: 'message.removed', data: { id: updated.removedId } });
      }
    } else if (event.eventType === 'message.failed') {
      updated = await messagesRepo.markFailed(event.accountId, event.messageId, {
        errorCode: event.errorCode ?? 'SEND_FAILED',
        errorMessage: event.errorMessage ?? null,
      });
      if (updated) logger.warn({ messageId: updated.id, errorCode: event.errorCode }, 'reply could not be sent');
    } else if (event.eventType === 'message.ack') {
      const status = ackToStatus(event.ack);
      if (!status || status === 'sending' || !event.providerMessageId) return;
      updated = await messagesRepo.applyAck(event.accountId, event.providerMessageId, status);
    }
    if (!updated) return; // unknown message, or nothing changed (e.g. an older ack)
    await publishMessage(broker, updated.business_id, updated.id, 'message.updated');
  };
}
