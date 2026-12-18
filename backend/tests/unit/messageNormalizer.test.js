import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeMessage, phoneFromWaId, canonicalWaId } from '../../src/providers/messageNormalizer.js';

// Shaped like whatsapp-web.js Message objects (only the fields we read).
function wwebjsMessage(overrides = {}) {
  const fromMe = overrides.fromMe ?? false;
  const customer = overrides.customer ?? '21655123456@c.us';
  const own = '21671000000@c.us';
  return {
    id: { fromMe, remote: customer, id: '3EB0A1B2C3', _serialized: `${fromMe}_${customer}_3EB0A1B2C3` },
    fromMe,
    from: fromMe ? own : customer,
    to: fromMe ? customer : own,
    type: 'chat',
    body: 'Aslema',
    timestamp: 1766052941,
    hasMedia: false,
    isStatus: false,
    broadcast: false,
    _data: { notifyName: 'Sami' },
    ...overrides,
  };
}

describe('normalizeMessage', () => {
  it('turns a customer text message into our shape', () => {
    const { message, skip } = normalizeMessage(wwebjsMessage());
    assert.equal(skip, undefined);
    assert.deepEqual(message, {
      providerMessageId: 'false_21655123456@c.us_3EB0A1B2C3',
      direction: 'inbound',
      senderType: 'customer',
      customer: { waId: '21655123456@c.us', phone: '+21655123456', profileName: 'Sami' },
      type: 'text',
      body: 'Aslema',
      media: null,
      quotedProviderMessageId: null,
      timestamp: '2025-12-18T10:15:41.000Z',
    });
  });

  it('treats a message typed on the business phone as outbound, customer = recipient', () => {
    const { message } = normalizeMessage(wwebjsMessage({ fromMe: true }));
    assert.equal(message.direction, 'outbound');
    assert.equal(message.senderType, 'phone');
    assert.equal(message.customer.waId, '21655123456@c.us');
    assert.equal(message.customer.profileName, null, 'the business name is not the customer name');
  });

  it('keeps media details and the caption, never the file', () => {
    const { message } = normalizeMessage(wwebjsMessage({
      type: 'image', body: 'Look', hasMedia: true,
      _data: { notifyName: 'Sami', mimetype: 'image/jpeg', filename: null, size: 48213 },
    }));
    assert.equal(message.type, 'image');
    assert.equal(message.body, 'Look');
    assert.deepEqual(message.media, { mimetype: 'image/jpeg', filename: null, size: 48213 });
  });

  it('maps whatsapp-web.js types to ours', () => {
    const typeOf = (type) => normalizeMessage(wwebjsMessage({ type, body: '' })).message.type;
    assert.equal(typeOf('ptt'), 'audio');
    assert.equal(typeOf('vcard'), 'contact');
    assert.equal(typeOf('poll_creation'), 'poll');
    assert.equal(typeOf('something_new'), 'unsupported');
  });

  it('writes a location as text', () => {
    const { message } = normalizeMessage(wwebjsMessage({
      type: 'location', body: '', location: { latitude: 36.84, longitude: 10.27, description: 'Lac 2' },
    }));
    assert.equal(message.body, 'Lac 2\n36.84,10.27');
  });

  it('skips groups, status updates, broadcasts, channels and system notices', () => {
    assert.equal(normalizeMessage(wwebjsMessage({ customer: '1203630@g.us' })).skip, 'group');
    assert.equal(normalizeMessage(wwebjsMessage({ customer: 'status@broadcast', isStatus: true })).skip, 'status');
    assert.equal(normalizeMessage(wwebjsMessage({ customer: '1203@newsletter' })).skip, 'channel');
    assert.equal(normalizeMessage(wwebjsMessage({ broadcast: true })).skip, 'broadcast');
    assert.equal(normalizeMessage(wwebjsMessage({ type: 'e2e_notification' })).skip, 'system');
    assert.equal(normalizeMessage(wwebjsMessage({ type: 'revoked' })).skip, 'system');
    assert.equal(normalizeMessage({}).skip, 'invalid');
  });

  it('uses the resolved phone number when WhatsApp hides it behind a private id', () => {
    const hidden = wwebjsMessage({ customer: '123456789012345@lid' });
    assert.equal(normalizeMessage(hidden).message.customer.phone, null);
    const resolved = normalizeMessage(hidden, { resolvedWaId: '21655123456@c.us' }).message;
    assert.equal(resolved.customer.waId, '21655123456@c.us');
    assert.equal(resolved.customer.phone, '+21655123456');
  });

  it('cuts very long text', () => {
    const { message } = normalizeMessage(wwebjsMessage({ body: 'a'.repeat(70_000) }));
    assert.equal(message.body.length, 65_536);
  });
});

describe('WhatsApp ids', () => {
  it('extracts phone numbers only from phone-based ids', () => {
    assert.equal(phoneFromWaId('21655123456@c.us'), '+21655123456');
    assert.equal(phoneFromWaId('123@lid'), null);
    assert.equal(phoneFromWaId(null), null);
  });
  it('uses one spelling for personal chats', () => {
    assert.equal(canonicalWaId('21655123456@s.whatsapp.net'), '21655123456@c.us');
  });
});
