// Runs in the API process. Takes connection events from the gateway
// (wa-events queue), saves them, and pushes live updates to dashboards.
//
// Trust boundary: the event carries only the account id. Which business it
// belongs to comes from OUR database, never from the event.
import { Worker } from 'bullmq';
import { QUEUES, bullConnection } from '../../lib/queues.js';
import { isUniqueViolation } from '../../lib/db.js';
import * as accountsRepo from './accounts.repository.js';
import { qrToDataUrl } from './whatsapp.service.js';
import { toAccountDto } from './whatsapp.serializers.js';
import { createMessageEventHandler } from '../messaging/messageEvents.js';

const QR_MAX_AGE_MS = 60_000;
// After these, the gateway has stopped the client; don't restart it automatically later.
const STOPPED_BY_WHATSAPP = new Set(['QR_EXPIRED', 'AUTH_FAILED', 'LOGGED_OUT']);
const ERROR_STATUSES = new Set(['FAILED', 'AUTH_FAILED']);

export function createEventHandler({ broker, commandsQueue, logger }) {
  const handleMessageEvent = createMessageEventHandler({ broker, logger });
  return async function handleEvent(event) {
    // Sending results and ticks (M6) share this queue so they stay in order with each other.
    if (event.eventType?.startsWith('message.')) return handleMessageEvent(event);
    if (event.eventType !== 'connection.updated' && event.eventType !== 'heartbeat') return;
    const account = await accountsRepo.findByIdForGateway(event.accountId);
    if (!account) {
      logger.warn({ accountId: event.accountId }, 'event for unknown or deleted account, ignored');
      return;
    }
    const businessId = account.business_id;

    // Watchdog heartbeat: only "last active" changes. No history row, so the
    // history isn't flooded with one entry per minute.
    if (event.eventType === 'heartbeat') {
      if (account.status !== 'CONNECTED') return;
      await accountsRepo.updateSession(businessId, account.id, { last_seen_at: new Date(event.occurredAt) });
      const updated = await accountsRepo.findForBusiness(businessId, account.id);
      await broker.publish({ businessId, event: 'whatsapp.status', data: toAccountDto(updated) });
      return;
    }
    const now = new Date();
    let { status } = event;
    let reason = event.reason;
    let errorMessage = event.details?.error ?? null;

    const session = { status, worker_id: event.workerId };
    if (status === 'QR_PENDING') session.last_qr_at = now;
    if (status === 'AUTHENTICATING') session.last_authenticated_at = now;
    if (status === 'RECONNECTING') {
      session.reconnect_attempts = event.details?.attempt ?? account.reconnect_attempts ?? 0;
      if (account.status === 'CONNECTED') session.last_disconnected_at = now;
    }
    if (status === 'FAILED' && reason === 'RECONNECT_FAILED') {
      errorMessage = `Could not reconnect after ${event.details?.attempts ?? 'several'} attempts. Retrying every 15 minutes.`;
    }

    if (status === 'CONNECTED') {
      const d = event.details ?? {};
      try {
        await accountsRepo.updateAccount(businessId, account.id, {
          wa_id: d.waId,
          phone_number: d.phoneNumber,
          display_name: d.displayName,
        });
        Object.assign(session, {
          last_connected_at: now,
          last_seen_at: now,
          reconnect_attempts: 0,
          last_error_code: null,
          last_error_message: null,
          wwebjs_version: d.wwebjsVersion ?? null,
          wa_web_version: d.waWebVersion ?? null,
        });
        // The user clicked Disconnect while we were connecting: honour it.
        if (account.desired_state === 'disconnected') {
          await commandsQueue.add('logout', { type: 'logout', accountId: account.id });
        }
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        // This phone number is already connected on the platform (in another
        // business, or as another number of this same business).
        await commandsQueue.add('logout', { type: 'logout', accountId: account.id });
        status = 'FAILED';
        reason = 'PHONE_IN_USE';
        errorMessage = 'This WhatsApp number is already connected on the platform (in this business or another one).';
        Object.assign(session, { status });
      }
    }

    if (['DISCONNECTED', 'LOGGED_OUT', 'QR_EXPIRED', 'AUTH_FAILED', 'FAILED'].includes(status)) {
      session.last_disconnected_at = now;
    }
    if (ERROR_STATUSES.has(status)) {
      session.last_error_code = reason ?? status;
      session.last_error_message = errorMessage;
    }
    if (STOPPED_BY_WHATSAPP.has(status) || reason === 'PHONE_IN_USE') {
      await accountsRepo.updateAccount(businessId, account.id, { desired_state: 'disconnected' });
    }

    await accountsRepo.updateSession(businessId, account.id, session);
    await accountsRepo.insertConnectionEvent(businessId, account.id, {
      event: status === 'QR_PENDING' ? 'qr' : 'status_change',
      from_status: account.status,
      to_status: status,
      reason,
      meta: event.details ? { ...event.details, error: undefined } : null, // never the QR itself
    });

    const updated = await accountsRepo.findForBusiness(businessId, account.id);
    await broker.publish({ businessId, event: 'whatsapp.status', data: toAccountDto(updated) });

    // QR images go only to owners and admins, and only while still fresh.
    if (event.qr && Date.now() - new Date(event.occurredAt).getTime() < QR_MAX_AGE_MS) {
      await broker.publish({
        businessId,
        audience: 'managers',
        event: 'whatsapp.qr',
        data: {
          accountId: account.id,
          qrDataUrl: await qrToDataUrl(event.qr),
          refreshCount: event.details?.refreshCount ?? null,
          maxRefreshes: event.details?.maxRefreshes ?? null,
          isTestMode: event.qr.startsWith('FAKE-QR-'),
          receivedAt: event.occurredAt,
        },
      });
    }
  };
}

export function startEventsConsumer({ broker, commandsQueue, logger }) {
  const handle = createEventHandler({ broker, commandsQueue, logger });
  // Concurrency 1 keeps events in the order the gateway sent them.
  const worker = new Worker(QUEUES.events, (job) => handle(job.data), { connection: bullConnection(), concurrency: 1 });
  worker.on('failed', (job, err) => logger.error({ err, event: job?.data?.eventType }, 'failed to process gateway event'));
  return worker;
}
