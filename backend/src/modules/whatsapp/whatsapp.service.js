// Business rules for WhatsApp accounts. The API never touches a WhatsApp client:
// it records what the user wants (desired_state) and sends commands to the gateway.
import QRCode from 'qrcode';
import { errors } from '../../lib/errors.js';
import { qrKey } from '../../lib/queues.js';
import { storageRef } from '../../providers/authStore.js';
import * as accountsRepo from './accounts.repository.js';
import * as audit from '../audit/audit.service.js';

const MAX_ACCOUNTS_PER_BUSINESS = 1; // v1 decision D9 (the schema already allows more)

export function createWhatsAppService({ commandsQueue, redis }) {
  const send = (type, accountId, extra = {}) =>
    commandsQueue.add(type, { type, accountId, ...extra }, { attempts: 3, backoff: { type: 'exponential', delay: 1000 } });

  async function getAccount(businessId, accountId) {
    const account = await accountsRepo.findForBusiness(businessId, accountId);
    if (!account) throw errors.notFound('WhatsApp account');
    return account;
  }

  return {
    list: (businessId) => accountsRepo.listForBusiness(businessId),

    async create(businessId, { label }, req) {
      if ((await accountsRepo.countForBusiness(businessId)) >= MAX_ACCOUNTS_PER_BUSINESS) {
        throw errors.conflict('ACCOUNT_LIMIT_REACHED', 'This plan allows one WhatsApp number per business.');
      }
      const account = await accountsRepo.create(businessId, { label, authStorageRef: storageRef });
      await audit.record({ businessId, actorUserId: req.user.id, action: 'whatsapp.account_create', targetType: 'whatsapp_account', targetId: account.id, req });
      return accountsRepo.findForBusiness(businessId, account.id);
    },

    // Safe to call repeatedly: the gateway ignores a start for a client that is already running.
    async connect(businessId, accountId, req) {
      const account = await getAccount(businessId, accountId);
      if (account.status === 'CONNECTED') return account;
      await accountsRepo.updateAccount(businessId, accountId, { desired_state: 'connected' });
      await accountsRepo.updateSession(businessId, accountId, { last_error_code: null, last_error_message: null });
      await send('start', accountId);
      await audit.record({ businessId, actorUserId: req.user.id, action: 'whatsapp.connect', targetType: 'whatsapp_account', targetId: accountId, req });
      return getAccount(businessId, accountId);
    },

    async logout(businessId, accountId, req) {
      await getAccount(businessId, accountId);
      await accountsRepo.updateAccount(businessId, accountId, { desired_state: 'disconnected' });
      await send('logout', accountId);
      await audit.record({ businessId, actorUserId: req.user.id, action: 'whatsapp.logout', targetType: 'whatsapp_account', targetId: accountId, req });
      return getAccount(businessId, accountId);
    },

    async getQr(businessId, accountId) {
      await getAccount(businessId, accountId);
      const qr = await redis.get(qrKey(accountId));
      if (!qr) throw errors.notFound('QR code');
      return { qrDataUrl: await qrToDataUrl(qr) };
    },

    async history(businessId, accountId, { cursor, limit }) {
      await getAccount(businessId, accountId);
      return accountsRepo.listConnectionEvents(businessId, accountId, { cursor, limit });
    },

    // Development only: pretend the QR was scanned (works with WA_PROVIDER=fake).
    async simulateScan(businessId, accountId) {
      await getAccount(businessId, accountId);
      await send('simulate_scan', accountId);
    },

    async simulateMessage(businessId, accountId, { from, body, profileName, type }) {
      await getAccount(businessId, accountId);
      await send('simulate_message', accountId, { message: { from: from.replace(/^\+/, ''), body, profileName, type } });
    },
  };
}

export function qrToDataUrl(qr) {
  return QRCode.toDataURL(qr, { errorCorrectionLevel: 'M', margin: 1, width: 320 });
}
