// Sending a text reply: save it as "queued", then hand it to the gateway
// through the wa-outbound queue. Used by the dashboard now, and by n8n from M7.
//
// Idempotency: the caller sends a unique key per message. If the same key
// comes again (double click, network retry), the first message is returned
// and nothing is sent twice.
import { transaction } from '../../lib/db.js';
import { errors } from '../../lib/errors.js';
import { queueOutboundMessage } from '../../lib/queues.js';
import * as accountsRepo from '../whatsapp/accounts.repository.js';
import * as conversationsRepo from './conversations.repository.js';
import * as messagesRepo from './messages.repository.js';
import { publishConversation, publishMessage } from './realtime.js';
import * as handoffRepo from '../handoff/handoff.repository.js';
import { onAgentReply, toHuman } from '../handoff/handoff.service.js';

export function createOutboundService({ outboundQueue, broker }) {
  async function connectedAccount(businessId, accountId) {
    const account = await accountsRepo.findForBusiness(businessId, accountId);
    if (!account || account.status !== 'CONNECTED') {
      throw errors.conflict('WHATSAPP_NOT_CONNECTED', 'WhatsApp is not connected. Reconnect it on the WhatsApp connections page, then try again.');
    }
    return account;
  }

  return {
    // Returns { message, created }. created = false when the idempotency key was already used.
    // senderType 'automation' (n8n, M7) also needs automationSource and webhookEventId,
    // and is refused once a person has taken over the conversation.
    // claimWelcome (M8): marks the customer as welcomed in the same transaction,
    // and refuses with 409 ALREADY_WELCOMED if they already were.
    // claimAway (M9, { minutes, kind, since }): records the away message on the
    // conversation in the same transaction, and refuses with 409 AWAY_ALREADY_SENT
    // if the same one went out less than that many minutes ago (the rule is
    // awayRecentlySent in availability.service.js).
    // M12: an agent's reply switches the conversation to human handling (the
    // bot stops) in the same transaction. claimHandoff ({ reason }) is the
    // automation's handoff confirmation: sent, and the conversation goes to a
    // person, together.
    // Orders: prepare(trx, conversation) runs in the same transaction, under the
    // row lock, before the message is stored. It makes the change the message is
    // about (create, confirm...) and may return the text; if it throws, nothing
    // is changed and nothing is sent.
    // evenInHumanMode: an automatic text that a member asked for by hand
    // (confirming an order) also goes out while a person handles the chat.
    async sendText(businessId, conversationId, { body, senderType, senderMemberId = null, automationSource = null, webhookEventId = null, idempotencyKey = null, claimWelcome = false, claimAway = null, claimHandoff = null, prepare = null, evenInHumanMode = false }) {
      if (idempotencyKey) {
        const existing = await messagesRepo.findByIdempotencyKey(businessId, idempotencyKey);
        if (existing) {
          if (existing.conversation_id !== conversationId) throw errors.conflict('IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was already used for another conversation.');
          return { message: await messagesRepo.findById(businessId, existing.id), created: false };
        }
      }
      const conversation = await conversationsRepo.findWithCustomer(businessId, conversationId);
      if (!conversation) throw errors.notFound('Conversation');
      if (senderType === 'automation' && !evenInHumanMode && conversation.handling_mode === 'human') {
        throw errors.conflict('CONVERSATION_IN_HUMAN_MODE', 'Automation replies are paused for this conversation.');
      }
      await connectedAccount(businessId, conversation.whatsapp_account_id);

      const sendInTransaction = () => transaction(async (trx) => {
        // Checked again under a row lock: a person may have taken over while
        // n8n was still working on this message.
        const locked = await handoffRepo.lockConversation(trx, businessId, conversationId);
        if (senderType === 'automation' && !evenInHumanMode && locked.handling_mode === 'human') {
          throw errors.conflict('CONVERSATION_IN_HUMAN_MODE', 'Automation replies are paused for this conversation.');
        }
        if (claimWelcome) {
          const claimed = await trx.customers.updateMany({
            where: { business_id: businessId, id: conversation.customer_id, welcomed_at: null },
            data: { welcomed_at: new Date() },
          });
          if (!claimed.count) throw errors.conflict('ALREADY_WELCOMED', 'This customer has already received the welcome message.');
          // The language list (if one was sent) has been answered: stop waiting for a choice.
          await trx.$executeRaw`
            UPDATE conversations SET automation_state = '{}'::jsonb, updated_at = now()
            WHERE business_id = CAST(${businessId} AS uuid) AND id = CAST(${conversationId} AS uuid)
              AND automation_state->>'awaiting' = 'language_choice'`;
        }
        if (claimAway) {
          const { minutes, kind, since } = claimAway;
          const claimed = await trx.$executeRaw`
            UPDATE conversations SET last_away_sent_at = now(), last_away_kind = ${kind}, updated_at = now()
            WHERE business_id = CAST(${businessId} AS uuid) AND id = CAST(${conversationId} AS uuid)
              AND (last_away_sent_at IS NULL
                OR last_away_sent_at <= now() - make_interval(mins => ${minutes}::int)
                OR last_away_kind IS DISTINCT FROM COALESCE(${kind}, last_away_kind)
                OR last_away_sent_at < ${since}::timestamptz)`;
          if (!claimed) throw errors.conflict('AWAY_ALREADY_SENT', 'An away message was sent to this conversation recently.');
        }
        const text = (prepare ? await prepare(trx, locked) : null) ?? body;
        const inserted = await messagesRepo.insertOutbound(
          businessId,
          { conversationId, accountId: conversation.whatsapp_account_id, senderType, senderMemberId, automationSource, webhookEventId, body: text, idempotencyKey },
          { trx },
        );
        if (!inserted) return null; // the same key won a race a moment ago
        if (senderType === 'agent' && senderMemberId) await onAgentReply(trx, businessId, conversationId, senderMemberId);
        if (claimHandoff) {
          await toHuman(trx, businessId, locked, { reason: claimHandoff.reason, actorType: 'automation' });
        }
        await conversationsRepo.recordMessage(
          businessId,
          conversationId,
          { direction: 'outbound', at: inserted.provider_timestamp, preview: conversationsRepo.previewFor({ body: text, type: 'text' }) },
          { trx },
        );
        return inserted;
      });
      let message;
      try {
        message = await sendInTransaction();
      } catch (err) {
        // The same key may have just won the welcome: then it's a duplicate, not a conflict.
        const winner = ['ALREADY_WELCOMED', 'AWAY_ALREADY_SENT'].includes(err.code) && idempotencyKey
          ? await messagesRepo.findByIdempotencyKey(businessId, idempotencyKey)
          : null;
        if (!winner) throw err;
        message = null;
      }
      if (!message) {
        const winner = await messagesRepo.findByIdempotencyKey(businessId, idempotencyKey);
        return { message: await messagesRepo.findById(businessId, winner.id), created: false };
      }

      await queueOutboundMessage(outboundQueue, {
        accountId: conversation.whatsapp_account_id,
        messageId: message.id,
        chatId: conversation.customer_wa_id,
        body: message.body,
      });
      await publishMessage(broker, businessId, message.id);
      await publishConversation(broker, businessId, conversationId);
      return { message: await messagesRepo.findById(businessId, message.id), created: true };
    },

    // Puts a failed reply back in the queue.
    async retry(businessId, conversationId, messageId) {
      const conversation = await conversationsRepo.findWithCustomer(businessId, conversationId);
      if (!conversation) throw errors.notFound('Conversation');
      const original = await messagesRepo.findInConversation(businessId, conversationId, messageId);
      if (!original) throw errors.notFound('Message');
      if (original.status !== 'failed' || original.direction !== 'outbound' || original.provider_message_id) {
        throw errors.conflict('NOT_RETRYABLE', 'Only replies that failed to send can be retried.');
      }
      await connectedAccount(businessId, conversation.whatsapp_account_id);
      const message = await messagesRepo.resetForRetry(businessId, messageId);
      if (!message) throw errors.conflict('NOT_RETRYABLE', 'Only replies that failed to send can be retried.');
      await queueOutboundMessage(outboundQueue, {
        accountId: conversation.whatsapp_account_id,
        messageId,
        chatId: conversation.customer_wa_id,
        body: message.body,
        retry: Date.now(),
      });
      await publishMessage(broker, businessId, messageId, 'message.updated');
      return messagesRepo.findById(businessId, messageId);
    },
  };
}
