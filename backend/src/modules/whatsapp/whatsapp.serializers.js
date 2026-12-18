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
    lastError: a.last_error_code ? { code: a.last_error_code, message: a.last_error_message } : null,
    createdAt: a.created_at,
  };
}
