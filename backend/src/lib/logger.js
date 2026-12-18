// Structured logger. JSON in production (easy to search and ship to a log
// service), human-readable colors in development.
import pino from 'pino';
import { env, isProduction } from '../config/env.js';

export function createLogger(service) {
  return pino({
    level: env.LOG_LEVEL,
    base: { service },
    // Never log secrets, even by accident.
    redact: {
      paths: ['*.password', '*.password_hash', '*.token', '*.secret', 'req.headers.authorization', 'req.headers.cookie'],
      censor: '[redacted]',
    },
    transport: isProduction
      ? undefined
      : { target: 'pino-pretty', options: { colorize: true, translateTime: 'HH:MM:ss', ignore: 'pid,hostname' } },
  });
}
