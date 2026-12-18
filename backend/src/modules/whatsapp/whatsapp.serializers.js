export function toAccountDto(a) {
  return {
    id: a.id,
    label: a.label,
    provider: a.provider,
    phoneNumber: a.phone_number,
    displayName: a.display_name,
    desiredState: a.desired_state,
    status: a.status ?? 'DISCONNECTED',
    lastQrAt: a.last_qr_at,
    lastConnectedAt: a.last_connected_at,
    lastDisconnectedAt: a.last_disconnected_at,
    lastSeenAt: a.last_seen_at,
    reconnectAttempts: a.reconnect_attempts ?? 0,
    lastError: a.last_error_code ? { code: a.last_error_code, message: a.last_error_message } : null,
    // Connected through the fake provider (WA_PROVIDER=fake): the dashboard shows test helpers.
    isTestMode: a.wwebjs_version === 'fake',
    createdAt: a.created_at,
  };
}

export function toConnectionEventDto(e) {
  const meta = e.meta ?? {};
  return {
    id: String(e.id),
    event: e.event,
    fromStatus: e.from_status,
    toStatus: e.to_status,
    reason: e.reason,
    attempt: meta.attempt ?? null,
    maxAttempts: meta.maxAttempts ?? null,
    qrNumber: meta.refreshCount ?? null,
    createdAt: e.created_at,
  };
}
