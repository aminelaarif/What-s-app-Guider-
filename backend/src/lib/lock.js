// A simple Redis lock with an owner and an expiry.
//
// Used so that exactly one gateway process runs the WhatsApp client for an
// account. If that process dies, the lock expires and another can take over.
// Only the owner can renew or release it (checked atomically in Lua).

const RENEW = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('PEXPIRE', KEYS[1], ARGV[2])
end
return 0`;

const RELEASE = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0`;

export async function acquireLock(redis, key, owner, ttlMs) {
  const result = await redis.set(key, owner, 'PX', ttlMs, 'NX');
  if (result === 'OK') return true;
  // Re-acquiring a lock we already hold counts as success.
  return (await redis.get(key)) === owner;
}

export async function renewLock(redis, key, owner, ttlMs) {
  return (await redis.eval(RENEW, 1, key, owner, String(ttlMs))) === 1;
}

export async function releaseLock(redis, key, owner) {
  return (await redis.eval(RELEASE, 1, key, owner)) === 1;
}
