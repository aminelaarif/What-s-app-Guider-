import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeBaileysMessage, stripDevice, toBaileysJid, toNumber, unwrap,
} from '../../src/providers/baileys/baileysNormalizer.js';

// Shaped like Baileys WAMessage objects (only the fields we read).
function baileysMessage({ key = {}, message = { conversation: 'Aslema' }, ...rest } = {}) {
  return {
    key: { remoteJid: '21655123456@s.whatsapp.net', fromMe: false, id: '3EB0A1B2C3D4', ...key },
    message,
    messageTimestamp: 1766052941,
    pushName: 'Sami',
    ...rest,
  };
}

describe('baileysNormalizer', () => {
  it('normalizes a customer text into the same shape as whatsapp-web.js messages', () => {
    const { message, skip } = normalizeBaileysMessage(baileysMessage());
    assert.equal(skip, undefined);
    assert.deepEqual(message, {
      providerMessageId: '3EB0A1B2C3D4',
      direction: 'inbound',
      senderType: 'customer',
      customer: { waId: '21655123456@c.us', phone: '+21655123456', profileName: 'Sami' },
      type: 'text',
      body: 'Aslema',
      media: null,
      quotedProviderMessageId: null,
      timestamp: new Date(1766052941 * 1000).toISOString(),
    });
  });

  it('marks a message typed on the business phone as outbound, without a profile name', () => {
    const { message } = normalizeBaileysMessage(baileysMessage({ key: { fromMe: true } }));
    assert.equal(message.direction, 'outbound');
    assert.equal(message.senderType, 'phone');
    assert.equal(message.customer.profileName, null);
  });

  it('reads text replies and quotes', () => {
    const { message } = normalizeBaileysMessage(baileysMessage({
      message: { extendedTextMessage: { text: 'Yes please', contextInfo: { stanzaId: 'ABC123' } } },
    }));
    assert.equal(message.body, 'Yes please');
    assert.equal(message.quotedProviderMessageId, 'ABC123');
  });

  it('reads media with caption, mimetype, file name and size (Long sizes too)', () => {
    const long = { toNumber: () => 2048 };
    const { message } = normalizeBaileysMessage(baileysMessage({
      message: { documentMessage: { caption: 'Menu', mimetype: 'application/pdf', fileName: 'menu.pdf', fileLength: long } },
    }));
    assert.equal(message.type, 'document');
    assert.equal(message.body, 'Menu');
    assert.deepEqual(message.media, { mimetype: 'application/pdf', filename: 'menu.pdf', size: 2048 });
  });

  it('unwraps disappearing and view-once messages', () => {
    const { message } = normalizeBaileysMessage(baileysMessage({
      message: { ephemeralMessage: { message: { viewOnceMessageV2: { message: { imageMessage: { mimetype: 'image/jpeg', caption: 'hi' } } } } } },
    }));
    assert.equal(message.type, 'image');
    assert.equal(message.body, 'hi');
  });

  it('maps voice notes, locations, contacts and polls', () => {
    const type = (m) => normalizeBaileysMessage(baileysMessage({ message: m })).message;
    assert.equal(type({ audioMessage: { ptt: true, mimetype: 'audio/ogg' } }).type, 'audio');
    const loc = type({ locationMessage: { degreesLatitude: 36.8, degreesLongitude: 10.18, name: 'Club' } });
    assert.equal(loc.type, 'location');
    assert.equal(loc.body, 'Club\n36.8,10.18');
    assert.equal(type({ contactMessage: { displayName: 'Ali', vcard: 'BEGIN:VCARD' } }).body, 'BEGIN:VCARD');
    assert.equal(type({ pollCreationMessageV3: { name: 'Which day?' } }).type, 'poll');
  });

  it('ignores the extra messageContextInfo field next to the real content', () => {
    const { message } = normalizeBaileysMessage(baileysMessage({
      message: { messageContextInfo: { deviceListMetadata: {} }, conversation: 'Hello' },
    }));
    assert.equal(message.body, 'Hello');
  });

  it('stores unknown message kinds as unsupported instead of dropping them', () => {
    const { message } = normalizeBaileysMessage(baileysMessage({ message: { someFutureMessage: { x: 1 } } }));
    assert.equal(message.type, 'unsupported');
  });

  it('skips groups, status, broadcasts, channels and system messages', () => {
    const skip = (key, message) => normalizeBaileysMessage(baileysMessage({ key, message })).skip;
    assert.equal(skip({ remoteJid: '12036302@g.us' }), 'group');
    assert.equal(skip({ remoteJid: 'status@broadcast' }), 'status');
    assert.equal(skip({ remoteJid: '1234@broadcast' }), 'broadcast');
    assert.equal(skip({ remoteJid: '1203@newsletter' }), 'channel');
    assert.equal(skip({}, { protocolMessage: { type: 0 } }), 'system');
    assert.equal(skip({}, { reactionMessage: { text: '👍' } }), 'system');
    assert.equal(skip({}, null), 'system');
    assert.equal(normalizeBaileysMessage({ key: {} }).skip, 'invalid');
  });

  it('prefers the phone number over a private @lid id', () => {
    const lid = { remoteJid: '987654321@lid' };
    assert.equal(normalizeBaileysMessage(baileysMessage({ key: lid })).message.customer.waId, '987654321@lid');
    assert.equal(normalizeBaileysMessage(baileysMessage({ key: lid })).message.customer.phone, null);
    const withAlt = normalizeBaileysMessage(baileysMessage({ key: { ...lid, remoteJidAlt: '21655123456@s.whatsapp.net' } }));
    assert.equal(withAlt.message.customer.waId, '21655123456@c.us');
    const resolved = normalizeBaileysMessage(baileysMessage({ key: lid }), { resolvedWaId: '21655000111@s.whatsapp.net' });
    assert.equal(resolved.message.customer.phone, '+21655000111');
  });

  it('helpers: device suffix, jid for sending, Long numbers, unwrap', () => {
    assert.equal(stripDevice('21655123456:12@s.whatsapp.net'), '21655123456@s.whatsapp.net');
    assert.equal(toBaileysJid('21655123456@c.us'), '21655123456@s.whatsapp.net');
    assert.equal(toBaileysJid('987@lid'), '987@lid');
    assert.equal(toNumber({ toNumber: () => 5 }), 5);
    assert.equal(toNumber(undefined), null);
    assert.deepEqual(unwrap({ documentWithCaptionMessage: { message: { documentMessage: {} } } }), { documentMessage: {} });
  });
});
