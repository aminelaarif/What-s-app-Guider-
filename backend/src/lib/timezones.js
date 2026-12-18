// True if the string is a real IANA timezone, e.g. "Africa/Tunis".
export function isValidTimezone(tz) {
  if (typeof tz !== 'string' || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
