// Live updates for open dashboards (Server-Sent Events).
//
// Anything in the API can call broker.publish({ businessId, event, data }).
// The message goes through Redis pub/sub, so every API process receives it,
// and each process forwards it to its own open browser connections for that
// business. audience: 'managers' limits it to owners and admins (used for QR codes).
import { once } from 'node:events';
import { CHANNELS } from '../../lib/queues.js';

const MANAGER_ROLES = new Set(['owner', 'admin']);

export async function createBroker({ redis, logger }) {
  const subscriber = redis.duplicate();
  await once(subscriber, 'ready');
  await subscriber.subscribe(CHANNELS.realtime);

  const clients = new Map(); // businessId → Set<{ res, role }>

  subscriber.on('message', (_channel, raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    const targets = clients.get(msg.businessId);
    if (!targets) return;
    const payload = `event: ${msg.event}\ndata: ${JSON.stringify(msg.data)}\n\n`;
    for (const client of targets) {
      if (msg.audience === 'managers' && !MANAGER_ROLES.has(client.role)) continue;
      client.res.write(payload);
    }
  });

  return {
    async publish({ businessId, event, data, audience = 'all' }) {
      await redis.publish(CHANNELS.realtime, JSON.stringify({ businessId, event, data, audience }));
    },

    // Registers an open SSE response. Returns a function that unregisters it.
    addClient(businessId, client) {
      if (!clients.has(businessId)) clients.set(businessId, new Set());
      clients.get(businessId).add(client);
      return () => {
        const set = clients.get(businessId);
        set?.delete(client);
        if (set?.size === 0) clients.delete(businessId);
      };
    },

    connectionCount() {
      let n = 0;
      for (const set of clients.values()) n += set.size;
      return n;
    },

    async close() {
      for (const set of clients.values()) for (const c of set) c.res.end();
      clients.clear();
      await subscriber.quit().catch(() => {});
      logger.debug('realtime broker closed');
    },
  };
}
