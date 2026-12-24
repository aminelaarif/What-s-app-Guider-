// /api/v1/businesses/:businessId/conversations
// Mounted after requireAuth + requireCsrf + requireMembership. Every member
// (owner, admin, agent) can read and reply.
import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { errors } from '../../lib/errors.js';
import { toConversationDto, toHistoryDto, toMessageDto } from './messaging.serializers.js';
import {
  assignBody, conversationParams, handoffBody, idempotencyKey, listQuery, messageParams, sendMessageBody, spamBody, threadQuery, updateConversationBody,
} from './conversations.schemas.js';

export function conversationsRouter({ conversations, outbound, handoff, flood, limiters }) {
  const router = Router({ mergeParams: true });
  const params = validate({ params: conversationParams });

  router.get('/', validate({ query: listQuery }), async (req, res) => {
    const page = await conversations.list(req.business.id, req.validatedQuery, { memberId: req.membership.id });
    res.json({ items: page.items.map(toConversationDto), nextCursor: page.nextCursor, unreadTotal: page.unreadTotal, counts: page.counts });
  });

  router.get('/:conversationId', params, async (req, res) => {
    res.json({ conversation: toConversationDto(await conversations.get(req.business.id, req.params.conversationId)) });
  });

  router.patch('/:conversationId', validate({ params: conversationParams, body: updateConversationBody }), async (req, res) => {
    const row = await conversations.setStatus(req.business.id, req.params.conversationId, req.body.status, { memberId: req.membership.id });
    res.json({ conversation: toConversationDto(row) });
  });

  // M12: human handoff. Every member can take over, hand back and take a
  // conversation for themselves; assigning someone else is for owners and admins.
  router.post('/:conversationId/handoff', validate({ params: conversationParams, body: handoffBody }), async (req, res) => {
    const row = await handoff.takeOver(req.business.id, req.params.conversationId, {
      membership: req.membership, reason: req.body.reason, assignToMe: req.body.assignToMe, req,
    });
    res.json({ conversation: toConversationDto(row) });
  });

  router.post('/:conversationId/resume-automation', params, async (req, res) => {
    const row = await handoff.resumeAutomation(req.business.id, req.params.conversationId, { membership: req.membership, req });
    res.json({ conversation: toConversationDto(row) });
  });

  // Spam protection: let the bot answer again before the pause ends.
  router.post('/:conversationId/unpause-bot', params, async (req, res) => {
    const row = await flood.unpause(req.business.id, req.params.conversationId, { membership: req.membership, req });
    res.json({ conversation: toConversationDto(row) });
  });

  // Mark or unmark the customer as a spammer (a label, the bot still answers).
  router.post('/:conversationId/spam', validate({ params: conversationParams, body: spamBody }), async (req, res) => {
    const row = await flood.setSpam(req.business.id, req.params.conversationId, req.body.spam, { membership: req.membership, req });
    res.json({ conversation: toConversationDto(row) });
  });

  router.post('/:conversationId/assign', validate({ params: conversationParams, body: assignBody }), async (req, res) => {
    const row = await handoff.assign(req.business.id, req.params.conversationId, { membership: req.membership, memberId: req.body.memberId, req });
    res.json({ conversation: toConversationDto(row) });
  });

  router.get('/:conversationId/history', params, async (req, res) => {
    const rows = await handoff.history(req.business.id, req.params.conversationId);
    res.json({ items: rows.map(toHistoryDto) });
  });

  router.post('/:conversationId/read', params, async (req, res) => {
    const row = await conversations.markRead(req.business.id, req.params.conversationId);
    res.json({ conversation: toConversationDto(row) });
  });

  router.get('/:conversationId/messages', validate({ params: conversationParams, query: threadQuery }), async (req, res) => {
    const page = await conversations.thread(req.business.id, req.params.conversationId, req.validatedQuery);
    res.json({ items: page.items.map(toMessageDto), nextCursor: page.nextCursor });
  });

  // Reply. Header Idempotency-Key: the same key twice → the first message, sent once.
  router.post(
    '/:conversationId/messages',
    limiters.sendMessage,
    validate({ params: conversationParams, body: sendMessageBody }),
    async (req, res) => {
      const rawKey = req.get('Idempotency-Key');
      let key = null;
      if (rawKey !== undefined) {
        const parsed = idempotencyKey.safeParse(rawKey);
        if (!parsed.success) throw errors.badRequest('Invalid Idempotency-Key header.');
        key = parsed.data;
      }
      const { message, created } = await outbound.sendText(req.business.id, req.params.conversationId, {
        body: req.body.body,
        senderType: 'agent',
        senderMemberId: req.membership.id,
        idempotencyKey: key,
      });
      res.status(created ? 201 : 200).json({ message: toMessageDto(message) });
    },
  );

  router.post('/:conversationId/messages/:messageId/retry', validate({ params: messageParams }), async (req, res) => {
    const message = await outbound.retry(req.business.id, req.params.conversationId, req.params.messageId);
    res.json({ message: toMessageDto(message) });
  });

  router.get('/:conversationId/messages/:messageId/media', validate({ params: messageParams }), async (req, res, next) => {
    const file = await conversations.mediaFile(req.business.id, req.params.conversationId, req.params.messageId);
    res.sendFile(file.path, { headers: file.headers, dotfiles: 'deny' }, (err) => {
      if (err && !res.headersSent) next(errors.notFound('File'));
    });
  });

  return router;
}
