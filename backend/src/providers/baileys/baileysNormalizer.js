// Turns a Baileys message into our own small, stable shape: the SAME shape
// messageNormalizer.js produces for whatsapp-web.js, so the API, the
// dashboard and n8n can't tell which library received the message.
//
//   {
//     providerMessageId, direction: 'inbound' | 'outbound',
//     senderType: 'customer' | 'phone',
//     customer: { waId, phone, profileName },
//     type, body, media: { mimetype, filename, size } | null,
//     quotedProviderMessageId, timestamp (ISO string)
//   }
//
// Returns { message } or { skip: '<reason>' }, like the other normalizer.
//
// How a Baileys message looks (simplified):
//   {
//     key: { remoteJid: '21698765432@s.whatsapp.net', fromMe: false, id: '3EB0C7...',
//            remoteJidAlt: '...' },          // the other id (phone ↔ private @lid), when known
//     message: { conversation: 'Aslema' },     // or { imageMessage: {...} }, { extendedTextMessage: {...} }...
//     messageTimestamp: 1766160000,            // seconds (sometimes a Long object)
//     pushName: 'Sami',                        // the sender's WhatsApp name
//   }
//
// This file doesn't import Baileys on purpose, so it is quick to unit-test.
import { MAX_BODY_LENGTH, canonicalWaId, phoneFromWaId } from '../messageNormalizer.js';

// The field inside `message` tells the type. Field → our type.
const TYPE_MAP = {
  conversation: 'text',
  extendedTextMessage: 'text',
  imageMessage: 'image',
  videoMessage: 'video',
  ptvMessage: 'video', // round video notes
  audioMessage: 'audio', // also voice notes (ptt: true)
  documentMessage: 'document',
  stickerMessage: 'sticker',
  locationMessage: 'location',
  liveLocationMessage: 'location',
  contactMessage: 'contact',
  contactsArrayMessage: 'contact',
  pollCreationMessage: 'poll',
  pollCreationMessageV2: 'poll',
  pollCreationMessageV3: 'poll',
  buttonsResponseMessage: 'text',
  listResponseMessage: 'text',
  templateButtonReplyMessage: 'text',
  interactiveResponseMessage: 'text',
};

// Wrappers: the real message is inside them (disappearing, view-once, edited...).
const WRAPPERS = [
  'ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension',
  'documentWithCaptionMessage', 'deviceSentMessage',
];

// Not something a person wrote: protocol notices, reactions, poll votes,
// encryption key exchanges, edits/deletes of earlier messages...
const IGNORED_FIELDS = new Set([
  'protocolMessage', 'reactionMessage', 'encReactionMessage', 'senderKeyDistributionMessage',
  'pollUpdateMessage', 'keepInChatMessage', 'pinInChatMessage', 'editedMessage', 'callLogMesssage',
  'messageContextInfo', 'botInvokeMessage', 'secretEncryptedMessage',
]);

const MEDIA_TYPES = new Set(['image', 'audio', 'video', 'document', 'sticker']);

// "21698765432:12@s.whatsapp.net" → "21698765432@s.whatsapp.net" (drops the device number).
export function stripDevice(jid) {
  return typeof jid === 'string' ? jid.replace(/:\d+@/, '@') : jid;
}

// Our stored ids use @c.us (whatsapp-web.js style); Baileys wants @s.whatsapp.net to send.
export function toBaileysJid(waId) {
  return typeof waId === 'string' && waId.endsWith('@c.us') ? waId.replace('@c.us', '@s.whatsapp.net') : waId;
}

// Messages can arrive wrapped several times; unwrap until we reach the content.
export function unwrap(message) {
  let content = message;
  for (let i = 0; i < 5 && content; i += 1) {
    const wrapper = WRAPPERS.find((w) => content[w]?.message);
    if (!wrapper) break;
    content = content[wrapper].message;
  }
  return content ?? null;
}

// The first field that is real content (skipping messageContextInfo and friends).
function contentField(content) {
  const fields = Object.keys(content).filter((k) => content[k] != null);
  return fields.find((k) => TYPE_MAP[k]) ?? fields.find((k) => !IGNORED_FIELDS.has(k)) ?? fields[0] ?? null;
}

// Protobuf numbers (file sizes, timestamps) can be a Long object instead of a number.
export function toNumber(value) {
  if (value == null) return null;
  if (typeof value === 'object' && typeof value.toNumber === 'function') return value.toNumber();
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function textOf(field, inner) {
  switch (field) {
    case 'conversation':
      return typeof inner === 'string' ? inner : '';
    case 'extendedTextMessage':
      return inner.text ?? '';
    case 'imageMessage':
    case 'videoMessage':
    case 'ptvMessage':
    case 'documentMessage':
      return inner.caption ?? '';
    case 'locationMessage':
    case 'liveLocationMessage': {
      const where = [inner.name, inner.address].filter(Boolean).join(', ');
      const coords = inner.degreesLatitude != null ? `${inner.degreesLatitude},${inner.degreesLongitude}` : null;
      return [where, coords].filter(Boolean).join('\n');
    }
    case 'contactMessage':
      return inner.vcard ?? inner.displayName ?? '';
    case 'contactsArrayMessage':
      return (inner.contacts ?? []).map((c) => c.vcard ?? c.displayName).filter(Boolean).join('\n');
    case 'pollCreationMessage':
    case 'pollCreationMessageV2':
    case 'pollCreationMessageV3':
      return inner.name ?? '';
    case 'buttonsResponseMessage':
    case 'templateButtonReplyMessage':
      return inner.selectedDisplayText ?? '';
    case 'listResponseMessage':
      return inner.title ?? '';
    case 'interactiveResponseMessage':
      return inner.body?.text ?? '';
    default:
      return '';
  }
}

// resolvedWaId: the customer's phone id when WhatsApp only gave a private @lid
// id and the provider could look the phone up.
export function normalizeBaileysMessage(msg, { resolvedWaId = null } = {}) {
  const key = msg?.key;
  if (!key?.id || !key.remoteJid) return { skip: 'invalid' };
  const chatId = stripDevice(key.remoteJid);
  const fromMe = Boolean(key.fromMe);

  if (chatId === 'status@broadcast') return { skip: 'status' };
  if (msg.broadcast || chatId.endsWith('@broadcast')) return { skip: 'broadcast' };
  if (chatId.endsWith('@g.us')) return { skip: 'group' };
  if (chatId.endsWith('@newsletter')) return { skip: 'channel' };
  if (!/@(s\.whatsapp\.net|c\.us|lid)$/.test(chatId)) return { skip: 'not_personal_chat' };

  // No content at all: a system notice (someone changed number, a message we
  // couldn't decrypt...).
  const content = unwrap(msg.message);
  if (!content) return { skip: 'system', kind: msg.messageStubType != null ? `stub:${msg.messageStubType}` : 'empty' };
  const field = contentField(content);
  if (!field || IGNORED_FIELDS.has(field)) {
    const protocolType = content.protocolMessage?.type;
    return { skip: 'system', kind: protocolType != null ? `protocolMessage:${protocolType}` : (field ?? 'empty') };
  }

  const type = TYPE_MAP[field] ?? 'unsupported';
  const inner = content[field] ?? {};

  // Prefer the phone number over a private @lid id, so the same person always
  // has the same record: our resolved value, or the alternative id Baileys gave.
  const alt = stripDevice(key.remoteJidAlt);
  const phoneJid = resolvedWaId || (chatId.endsWith('@lid') && alt && !alt.endsWith('@lid') ? alt : null);
  const waId = canonicalWaId(phoneJid ?? chatId);

  let body = textOf(field, inner);
  if (body.length > MAX_BODY_LENGTH) body = body.slice(0, MAX_BODY_LENGTH);

  const media = MEDIA_TYPES.has(type)
    ? { mimetype: inner.mimetype ?? null, filename: inner.fileName ?? null, size: toNumber(inner.fileLength) }
    : null;

  const seconds = toNumber(msg.messageTimestamp);
  const timestamp = seconds && seconds > 0 ? new Date(seconds * 1000).toISOString() : new Date().toISOString();

  return {
    message: {
      // Baileys' id is WhatsApp's own message id. Quotes point at it too.
      providerMessageId: key.id,
      direction: fromMe ? 'outbound' : 'inbound',
      senderType: fromMe ? 'phone' : 'customer',
      customer: {
        waId,
        phone: phoneFromWaId(waId),
        profileName: fromMe ? null : (msg.pushName || null),
      },
      type,
      body: body || null,
      media,
      quotedProviderMessageId: inner?.contextInfo?.stanzaId || null,
      timestamp,
    },
  };
}
