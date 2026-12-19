// Small display helpers for the inbox.

// "14:05" today, "Mon" this week, "12/03/2026" before.
export function shortTime(value, lng) {
  if (!value) return '';
  const date = new Date(value);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (date >= startOfToday) return new Intl.DateTimeFormat(lng, { hour: '2-digit', minute: '2-digit' }).format(date);
  if (now - date < 6 * 24 * 3600_000) return new Intl.DateTimeFormat(lng, { weekday: 'short' }).format(date);
  return new Intl.DateTimeFormat(lng, { dateStyle: 'short' }).format(date);
}

export function timeOfDay(value, lng) {
  return new Intl.DateTimeFormat(lng, { hour: '2-digit', minute: '2-digit' }).format(new Date(value));
}

export function dayLabel(value, lng, t) {
  const date = new Date(value);
  const now = new Date();
  const sameDay = (a, b) => a.toDateString() === b.toDateString();
  if (sameDay(date, now)) return t('inbox.today');
  if (sameDay(date, new Date(now.getTime() - 24 * 3600_000))) return t('inbox.yesterday');
  return new Intl.DateTimeFormat(lng, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(date);
}

export function customerName(customer, t) {
  return customer?.name || customer?.phoneNumber || t('inbox.unknownCustomer');
}

export function initials(name) {
  const parts = String(name ?? '').replace(/[^\p{L}\p{N}\s]/gu, '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '#';
  return (parts[0][0] + (parts[1]?.[0] ?? '')).toUpperCase();
}

export function fileSize(bytes, lng) {
  if (!bytes) return '';
  const units = ['byte', 'kilobyte', 'megabyte'];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) { value /= 1024; i += 1; }
  return new Intl.NumberFormat(lng, { style: 'unit', unit: units[i], unitDisplay: 'short', maximumFractionDigits: 1 }).format(value);
}

// "[image]" previews (media without a caption) become a readable label.
export function previewText(preview, t) {
  const match = /^\[(\w+)\]$/.exec(preview ?? '');
  return match ? t(`inbox.types.${match[1]}`, { defaultValue: preview }) : preview ?? '';
}

// Which of the business's WhatsApp numbers a conversation came in on. Only
// worth showing when there is more than one number (or the number was removed).
export function numberLabel(accounts, accountId, t) {
  if (!accounts || !accountId) return null;
  const account = accounts.find((a) => a.id === accountId);
  if (!account) return t('inbox.removedNumber');
  return accounts.length > 1 ? account.label : null;
}
