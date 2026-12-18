// Turns a whatsapp-web.js message into our own small, stable shape.
//
// Only this file (and the wwebjs provider) knows what a whatsapp-web.js
// message looks like. Everything after the gateway works with the shape below,
// so switching to the official Cloud API later means writing another
// normalizer, not changing the API.
//
//   {
//     providerMessageId, direction: 'inbound' | 'outbound',
//     senderType: 'customer' | 'phone',
//     customer: { waId, phone, profileName },
//     type, body, media: { mimetype, filename, size } | null,
//     quotedProviderMessageId, timestamp (ISO string)
//   }
//
// Returns { message } or { skip: '<reason>' }. Skipping is normal (groups,
// status updates, system notices...), never an error.

export const MAX_BODY_LENGTH = 65_536;

// whatsapp-web.js type → our type. Anything not listed (and not ignored) is
// stored as 'unsupported', so nothing a customer sends silently disappears.
const TYPE_MAP = {
  chat: 'text',
  image: 'image',
  album: 'image',
  audio: 'audio',
  ptt: 'audio',
  video: 'video',
  document: 'document',
  sticker: 'sticker',
  location: 'location',
  vcard: 'contact',
  multi_vcard: 'contact',
  poll_creation: 'poll',
  list_response: 'text',
  buttons_response: 'text',
  template_button_reply: 'text',
};

// System messages, not things a person wrote.
const IGNORED_TYPES = new Set([
  'e2e_notification', 'notification', 'notification_template', 'gp2', 'group_notification',
  'call_log', 'protocol', 'revoked', 'ciphertext', 'debug', 'broadcast_notification', 'reaction',
]);

const PERSONAL_CHAT = /@(c\.us|s\.whatsapp\.net|lid)$/;

const serialized = (id) => (typeof id === 'object' && id !== null ? id._serialized || id.$1 : id) || null;

// "21698765432@c.us" → "+21698765432". Private ids (@lid) have no phone number.
export function phoneFromWaId(waId) {
  const match = /^(\d{6,15})@(c\.us|s\.whatsapp\.net)$/.exec(waId ?? '');
  return match ? `+${match[1]}` : null;
}

// Normalizes any of WhatsApp's personal-chat suffixes to the classic @c.us,
// so the same person always has the same wa_id.
export function canonicalWaId(waId) {
  return waId?.endsWith('@s.whatsapp.net') ? waId.replace('@s.whatsapp.net', '@c.us') : waId;
}

export function normalizeMessage(msg, { resolvedWaId = null } = {}) {
  if (!msg?.id) return { skip: 'invalid' };
  const providerMessageId = serialized(msg.id);
  const fromMe = Boolean(msg.fromMe ?? msg.id.fromMe);
  const chatId = serialized(fromMe ? msg.to : msg.from);

  if (!providerMessageId || !chatId) return { skip: 'invalid' };
  if (msg.isStatus || chatId === 'status@broadcast') return { skip: 'status' };
  if (msg.broadcast || chatId.endsWith('@broadcast')) return { skip: 'broadcast' };
  if (chatId.endsWith('@g.us')) return { skip: 'group' };
  if (chatId.endsWith('@newsletter')) return { skip: 'channel' };
  if (!PERSONAL_CHAT.test(chatId)) return { skip: 'not_personal_chat' };
  if (IGNORED_TYPES.has(msg.type)) return { skip: 'system' };

  const type = TYPE_MAP[msg.type] ?? 'unsupported';
  const data = msg._data ?? {};
  const waId = canonicalWaId(resolvedWaId ?? chatId);

  let body = typeof msg.body === 'string' ? msg.body : '';
  if (type === 'location' && !body && msg.location) {
    const { latitude, longitude, description } = msg.location;
    body = [description, `${latitude},${longitude}`].filter(Boolean).join('\n');
  }
  if (body.length > MAX_BODY_LENGTH) body = body.slice(0, MAX_BODY_LENGTH);

  const hasMedia = Boolean(msg.hasMedia) || ['image', 'audio', 'video', 'document', 'sticker'].includes(type);
  const media = hasMedia
    ? {
        mimetype: data.mimetype ?? null,
        filename: data.filename ?? null,
        size: Number.isFinite(data.size) ? data.size : null,
      }
    : null;

  const timestampSeconds = Number(msg.timestamp ?? data.t);
  const timestamp = Number.isFinite(timestampSeconds) && timestampSeconds > 0
    ? new Date(timestampSeconds * 1000).toISOString()
    : new Date().toISOString();

  return {
    message: {
      providerMessageId,
      direction: fromMe ? 'outbound' : 'inbound',
      senderType: fromMe ? 'phone' : 'customer',
      customer: {
        waId,
        phone: phoneFromWaId(waId),
        // notifyName is the sender's WhatsApp name: only meaningful when the customer wrote.
        profileName: fromMe ? null : (data.notifyName || null),
      },
      type,
      body: body || null,
      media,
      // WhatsApp gives only the short id of a quoted message (the part after the last "_").
      quotedProviderMessageId: data.quotedStanzaID || null,
      timestamp,
    },
  };
}
