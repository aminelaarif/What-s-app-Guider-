// Stores one message from the gateway: customer → conversation → message,
// in a single transaction. See docs/milestones/M5-inbound-messages.md.
//
// Trust boundary: the message carries only the account id. Which business it
// belongs to comes from OUR database, never from the message.
import { db } from '../../lib/db.js';
import * as accountsRepo from '../whatsapp/accounts.repository.js';
import * as customersRepo from './customers.repository.js';
import * as conversationsRepo from './conversations.repository.js';
import * as messagesRepo from './messages.repository.js';
import { inboundMessage } from './inbound.schemas.js';
import { toConversationSummaryDto, toMessageDto } from './messaging.serializers.js';

// Thrown inside the transaction to roll it back: a duplicate leaves no trace.
class Duplicate extends Error {}

export function createInboundService({ broker, logger }) {
  return {
    // Returns { status: 'stored' | 'duplicate' | 'unknown_account' | 'invalid' | 'self_chat', ... }
    async storeIncoming(input) {
      const parsed = inboundMessage.safeParse(input);
      if (!parsed.success) {
        logger.warn({ accountId: input?.accountId, issues: parsed.error.issues.map((i) => i.path.join('.')) }, 'invalid message from gateway, dropped');
        return { status: 'invalid' };
      }
      const m = parsed.data;

      const account = await accountsRepo.findByIdForGateway(m.accountId);
      if (!account) {
        logger.warn({ accountId: m.accountId }, 'message for unknown or deleted account, dropped');
        return { status: 'unknown_account' };
      }
      const businessId = account.business_id;
      // "Message yourself" on the business phone: not a customer.
      if (account.wa_id && m.customer.waId === account.wa_id) return { status: 'self_chat' };

      const inbound = m.direction === 'inbound';
      let result;
      try {
        result = await db.transaction(async (trx) => {
          const customer = await customersRepo.upsertFromMessage(
            businessId,
            { ...m.customer, at: m.timestamp, inbound },
            { trx },
          );
          const { conversation, opened } = await conversationsRepo.findOrOpen(
            businessId,
            { customerId: customer.id, accountId: account.id },
            { trx },
          );
          const message = await messagesRepo.insertIfNew(
            businessId,
            {
              conversationId: conversation.id,
              accountId: account.id,
              direction: m.direction,
              senderType: m.senderType,
              type: m.type,
              body: m.body,
              media: m.media,
              providerMessageId: m.providerMessageId,
              quotedProviderMessageId: m.quotedProviderMessageId,
              status: inbound ? 'received' : 'sent',
              providerTimestamp: m.timestamp,
            },
            { trx },
          );
          if (!message) throw new Duplicate();
          const updated = await conversationsRepo.recordMessage(
            businessId,
            conversation.id,
            { direction: m.direction, at: m.timestamp, preview: conversationsRepo.previewFor(m) },
            { trx },
          );
          return { customer, conversation: updated, message, openedConversation: opened };
        });
      } catch (err) {
        if (err instanceof Duplicate) {
          logger.debug({ accountId: account.id, providerMessageId: m.providerMessageId }, 'duplicate message skipped');
          return { status: 'duplicate' };
        }
        throw err;
      }

      // Never log message text: only ids and types.
      logger.info(
        { businessId, conversationId: result.conversation.id, messageId: result.message.id, direction: m.direction, type: m.type },
        'message stored',
      );

      // Live updates for open dashboards (after commit, so they can be read back).
      await broker.publish({ businessId, event: 'message.created', data: toMessageDto(result.message) });
      await broker.publish({
        businessId,
        event: 'conversation.updated',
        data: toConversationSummaryDto(result.conversation, result.customer),
      });

      return {
        status: 'stored',
        businessId,
        isNewCustomer: result.customer.is_new,
        openedConversation: result.openedConversation,
        customer: result.customer,
        conversation: result.conversation,
        message: result.message,
      };
    },
  };
}
