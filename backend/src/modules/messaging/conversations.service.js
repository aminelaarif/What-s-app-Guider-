// The inbox: list, read, mark as read, change status, media files.
import fs from 'node:fs/promises';
import { env } from '../../config/env.js';
import { errors, AppError } from '../../lib/errors.js';
import { isUniqueViolation, transaction } from '../../lib/db.js';
import * as handoffRepo from '../handoff/handoff.repository.js';
import { decodeCursor, encodeCursor } from '../../lib/cursor.js';
import { mediaPath } from '../../providers/mediaStore.js';
import * as conversationsRepo from './conversations.repository.js';
import * as messagesRepo from './messages.repository.js';
import { publishConversation } from './realtime.js';

// Shown in the browser. Anything else is download-only, so a file a customer
// sends (an .html or .svg, for example) can never run inside the dashboard.
const INLINE_TYPES = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'image/gif',
  'audio/ogg', 'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/wav', 'audio/webm',
  'video/mp4', 'video/3gpp', 'video/webm',
]);

function page(rows, limit) {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return { items, nextCursor: rows.length > limit && last ? encodeCursor(last.sort_key, last.id) : null };
}

function cursorFrom(query) {
  if (!query.cursor) return null;
  const before = decodeCursor(query.cursor);
  if (!before) throw errors.badRequest('Invalid cursor.');
  return before;
}

// Keeps a file name safe for a Content-Disposition header.
function safeFilename(name, fallback) {
  const cleaned = String(name ?? '').replace(/[\\/\r\n"]/g, '_').trim().slice(0, 150);
  return cleaned || fallback;
}

export function createConversationsService({ broker }) {
  async function getOrThrow(businessId, conversationId) {
    const row = await conversationsRepo.findWithCustomer(businessId, conversationId);
    if (!row) throw errors.notFound('Conversation');
    return row;
  }

  return {
    // memberId: the member asking (for assigned=me and the "mine" count).
    async list(businessId, query, { memberId } = {}) {
      const rows = await conversationsRepo.listInbox(businessId, { ...query, memberId, before: cursorFrom(query) });
      const result = page(rows, query.limit);
      const [unreadTotal, counts] = await Promise.all([
        conversationsRepo.unreadTotal(businessId),
        conversationsRepo.handoffCounts(businessId, { accountId: query.accountId, memberId }),
      ]);
      return { ...result, unreadTotal, counts };
    },

    get: getOrThrow,

    async thread(businessId, conversationId, query) {
      await getOrThrow(businessId, conversationId);
      const rows = await messagesRepo.listThread(businessId, conversationId, { before: cursorFrom(query), limit: query.limit });
      return page(rows, query.limit);
    },

    async markRead(businessId, conversationId) {
      const current = await getOrThrow(businessId, conversationId);
      if (current.unread_count === 0) return current;
      await conversationsRepo.markRead(businessId, conversationId);
      await publishConversation(broker, businessId, conversationId);
      return getOrThrow(businessId, conversationId);
    },

    // memberId (M12): who changed it, for the conversation's history.
    async setStatus(businessId, conversationId, status, { memberId = null } = {}) {
      const current = await getOrThrow(businessId, conversationId);
      try {
        await transaction(async (trx) => {
          await conversationsRepo.setStatus(businessId, conversationId, status, { trx });
          if (current.status !== status) {
            await handoffRepo.addHistory(trx, businessId, conversationId, {
              action: 'status_changed', from: current.status, to: status, actorType: 'member', actorMemberId: memberId,
            });
          }
        });
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        throw errors.conflict('ALREADY_OPEN', 'This customer already has another open conversation. Continue there instead.');
      }
      await publishConversation(broker, businessId, conversationId);
      return getOrThrow(businessId, conversationId);
    },

    // Where a message's downloaded file is, and how to send it to the browser.
    async mediaFile(businessId, conversationId, messageId) {
      const message = await messagesRepo.findInConversation(businessId, conversationId, messageId);
      if (!message) throw errors.notFound('Message');
      const storageKey = message.media?.storageKey;
      if (!storageKey) throw new AppError(404, 'MEDIA_NOT_AVAILABLE', 'This file was not downloaded.');
      const file = mediaPath(env.MEDIA_DIR, storageKey);
      try {
        await fs.access(file);
      } catch {
        throw new AppError(404, 'MEDIA_GONE', 'This file is no longer available.');
      }
      const mimetype = String(message.media.mimetype ?? '').split(';')[0].trim().toLowerCase();
      const inline = INLINE_TYPES.has(mimetype);
      const filename = safeFilename(message.media.filename, `${message.type}-${message.id.slice(0, 8)}`);
      return {
        path: file,
        headers: {
          'Content-Type': inline ? mimetype : 'application/octet-stream',
          'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(filename)}`,
          'Cache-Control': 'private, max-age=86400',
          // Even if a browser tried to render it, nothing in it could run.
          'Content-Security-Policy': "default-src 'none'; img-src 'self'; media-src 'self'; sandbox",
          'X-Content-Type-Options': 'nosniff',
        },
      };
    },
  };
}
