// The contract every WhatsApp provider follows.
//
// The rest of the platform only talks to this shape, never to whatsapp-web.js
// directly. That is what makes a later switch to the official WhatsApp Cloud
// API possible without rewriting automation or business logic
// (docs/04-roadmap-risks-migration.md, section 14).
//
// A provider creates one "client" per WhatsApp account:
//
//   const client = provider.createClient(accountId, { onEvent })
//   await client.start()      connect (shows a QR if there's no saved session)
//   await client.stop()       close the connection, KEEP the saved session
//   await client.logout()     unlink the device and DELETE the saved session
//   client.status             current status (see STATUSES)
//
// Clients report everything through onEvent({ status, reason, qr, details }).

export const STATUSES = Object.freeze({
  DISCONNECTED: 'DISCONNECTED',
  INITIALIZING: 'INITIALIZING',
  QR_PENDING: 'QR_PENDING',
  QR_EXPIRED: 'QR_EXPIRED',
  AUTHENTICATING: 'AUTHENTICATING',
  CONNECTED: 'CONNECTED',
  RECONNECTING: 'RECONNECTING',
  AUTH_FAILED: 'AUTH_FAILED',
  LOGGED_OUT: 'LOGGED_OUT',
  FAILED: 'FAILED',
});

// What each provider can do. The UI and automation adapt to these flags.
export const WWEBJS_CAPABILITIES = Object.freeze({
  qrAuth: true,
  interactiveButtons: false, // deprecated by WhatsApp for unofficial clients
  lists: false,
  templates: false,
  polls: true,
  serviceWindowHours: null, // no 24-hour rule (Cloud API has one)
});
