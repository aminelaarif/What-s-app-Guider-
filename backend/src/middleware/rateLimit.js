// Rate limits, stored in Redis so they hold across restarts and (later) across
// several API instances. Too many requests → 429 with a Retry-After header.
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';

export function createRateLimiters(redis) {
  const store = (prefix) =>
    new RedisStore({
      prefix: `rl:${prefix}:`,
      sendCommand: (command, ...args) => redis.call(command, ...args),
    });

  const base = {
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res, _next, options) => {
      res.status(options.statusCode).json({
        error: { code: 'RATE_LIMITED', message: 'Too many attempts. Please wait and try again.' },
      });
    },
  };

  const byIp = (req) => ipKeyGenerator(req.ip);
  const byEmail = (req) => `email:${String(req.body?.email ?? '').trim().toLowerCase()}`;

  return {
    // 5 login attempts per minute from one IP address.
    loginByIp: rateLimit({ ...base, windowMs: 60_000, limit: 5, keyGenerator: byIp, store: store('login-ip') }),
    // 10 attempts per hour against one email, from anywhere (stops slow password guessing).
    loginByEmail: rateLimit({
      ...base,
      windowMs: 60 * 60_000,
      limit: 10,
      keyGenerator: byEmail,
      store: store('login-email'),
    }),
    // 5 new accounts per hour from one IP address.
    register: rateLimit({ ...base, windowMs: 60 * 60_000, limit: 5, keyGenerator: byIp, store: store('register') }),
    // Replies from the dashboard: 30 a minute per user (on top of the gateway's per-number pacing).
    sendMessage: rateLimit({
      ...base,
      windowMs: 60_000,
      limit: 30,
      keyGenerator: (req) => `user:${req.user.id}`,
      store: store('send-message'),
    }),
    // Automatic replies from n8n (keys come from the verified context token):
    // a looping workflow can't spam a customer or get the number banned.
    // Per conversation the limit follows the number's spam protection setting
    // (req.ctx.repliesPerMinute, set by the route): a customer who is allowed
    // 10 messages a minute must be able to get 10 answers.
    automationPerConversation: rateLimit({
      ...base,
      windowMs: 60_000,
      limit: (req) => req.ctx.repliesPerMinute,
      keyGenerator: (req) => `conv:${req.ctx.conversationId}`,
      store: store('auto-conv'),
    }),
    // Per WhatsApp number, so a busy number never blocks the others.
    // req.ctx.accountId is set by the route (internal.routes.js).
    automationPerNumber: rateLimit({
      ...base,
      windowMs: 60_000,
      limit: 60,
      keyGenerator: (req) => `num:${req.ctx.accountId}`,
      store: store('auto-num'),
    }),
    // General ceiling for logged-in API use.
    api: rateLimit({
      ...base,
      windowMs: 60_000,
      limit: 300,
      keyGenerator: (req) => (req.user ? `user:${req.user.id}` : byIp(req)),
      store: store('api'),
    }),
  };
}
