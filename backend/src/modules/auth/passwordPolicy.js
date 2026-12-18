// Password rules. Length matters far more than symbols, so we ask for at
// least 10 characters and reject passwords that are known to be very common.

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128; // argon2 can hash more, but this caps CPU use per request

// A short list of the most common passwords that pass the length rule.
// (A larger list, or a breached-password check, can replace this later.)
const COMMON = new Set([
  '1234567890', '0123456789', '12345678910', 'qwertyuiop', 'password1', 'password12', 'password123',
  'passw0rd123', '1q2w3e4r5t', 'qwerty1234', 'qwerty12345', 'azertyuiop', 'iloveyou12', '1111111111',
  '0000000000', 'abcdefghij', 'abcd123456', 'motdepasse', 'motdepasse1', 'welcome123', 'football123',
  'admin12345', 'administrator', 'aaaaaaaaaa', 'whatsapp123', 'tunisie123', 'tunisia123', 'azerty1234',
]);

// Returns null if the password is acceptable, otherwise a message explaining why not.
export function checkPassword(password, { email } = {}) {
  if (typeof password !== 'string') return 'Password is required.';
  if (password.length < PASSWORD_MIN) return `Password must be at least ${PASSWORD_MIN} characters.`;
  if (password.length > PASSWORD_MAX) return `Password must be at most ${PASSWORD_MAX} characters.`;
  const lower = password.toLowerCase();
  if (COMMON.has(lower)) return 'This password is too common. Please choose another one.';
  if (new Set(lower).size < 4) return 'Password is too repetitive.';
  if (email && lower.includes(String(email).split('@')[0].toLowerCase()) && String(email).split('@')[0].length >= 4) {
    return 'Password must not contain your email name.';
  }
  return null;
}
