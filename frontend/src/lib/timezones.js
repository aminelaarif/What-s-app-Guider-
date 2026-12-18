// All IANA timezones the browser knows, with the most useful ones first.
const PREFERRED = ['Africa/Tunis', 'Africa/Algiers', 'Africa/Casablanca', 'Africa/Tripoli', 'Africa/Cairo', 'Europe/Paris', 'Europe/London', 'Asia/Dubai', 'UTC'];

export function timezoneOptions() {
  const all = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : PREFERRED;
  return [...new Set([...PREFERRED, ...all])];
}

export function browserTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Africa/Tunis';
  } catch {
    return 'Africa/Tunis';
  }
}
