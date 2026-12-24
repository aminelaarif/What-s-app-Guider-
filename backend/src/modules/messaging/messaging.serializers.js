// What the dashboard receives. Internal columns (storage keys, worker ids,
// idempotency keys) never leave the API.

function toMediaDto(media) {
  if (!media) return null;
  return {
    mimetype: media.mimetype ?? null,
    filename: media.filename ?? null,
    size: media.size ?? null,
    // stored: the file can be loaded from the media endpoint; too_large / failed: details only.
    downloadStatus: media.downloadStatus ?? (media.storageKey ? 'stored' : 'failed'),
  };
}

export function toMessageDto(m) {
  return {
    id: m.id,
    conversationId: m.conversation_id,
    whatsappAccountId: m.whatsapp_account_id,
    direction: m.direction,
    senderType: m.sender_type,
    senderName: m.sender_name ?? null,
    automationSource: m.automation_source ?? null,
    type: m.type,
    body: m.body,
    media: toMediaDto(m.media),
    status: m.status,
    error: m.error_code ? { code: m.error_code, message: m.error_message } : null,
    quotedProviderMessageId: m.quoted_provider_message_id,
    timestamp: m.provider_timestamp,
    createdAt: m.created_at,
  };
}

export function toCustomerSummaryDto(c) {
  return {
    id: c.id,
    name: c.display_name || c.profile_name || null,
    phoneNumber: c.phone_number,
    isBlocked: c.is_blocked,
  };
}

export function toConversationSummaryDto(conv, customer) {
  return {
    id: conv.id,
    whatsappAccountId: conv.whatsapp_account_id,
    status: conv.status,
    handlingMode: conv.handling_mode,
    assignedMemberId: conv.assigned_member_id,
    unreadCount: conv.unread_count,
    lastMessageAt: conv.last_message_at,
    lastMessagePreview: conv.last_message_preview,
    customer: customer ? toCustomerSummaryDto(customer) : undefined,
  };
}

// A row from conversations.repository withCustomer().
export function toConversationDto(row) {
  return {
    id: row.id,
    whatsappAccountId: row.whatsapp_account_id,
    status: row.status,
    handlingMode: row.handling_mode,
    assignedMemberId: row.assigned_member_id,
    unreadCount: row.unread_count,
    lastMessageAt: row.last_message_at,
    lastMessagePreview: row.last_message_preview,
    resolvedAt: row.resolved_at,
    createdAt: row.created_at,
    // M12: who answers (handlingMode above) and since when.
    assigneeName: row.assignee_name ?? null,
    handoffAt: row.handoff_at ?? null,
    handoffReason: row.handoff_reason ?? null,
    botResumeAt: row.handling_mode === 'human' ? row.bot_resume_at ?? null : null,
    // Spam protection: the bot is quiet in this chat until then (null = not paused).
    botPausedUntil: row.handling_mode === 'bot' && row.bot_paused_until > new Date() ? row.bot_paused_until : null,
    // What n8n understood from the latest customer message (null = not analysed yet).
    ai: row.ai_intent ? { intent: row.ai_intent, urgent: Boolean(row.ai_urgent) } : null,
    customer: {
      id: row.customer_id,
      name: row.customer_display_name || row.customer_profile_name || null,
      phoneNumber: row.customer_phone_number,
      isBlocked: row.customer_is_blocked,
      // Marked as a spammer: by the flood limit (auto) or by the team (member). null = not marked.
      spam: row.customer_spam_at
        ? { since: row.customer_spam_at, source: row.customer_spam_source, floodCount: row.customer_flood_count, lastFloodAt: row.customer_last_flood_at }
        : null,
      firstContactAt: row.customer_first_contact_at,
      // M8: the language automatic replies use, and when the welcome was sent.
      language: row.customer_language ?? null,
      welcomedAt: row.customer_welcomed_at ?? null,
    },
  };
}

// M12: one line of a conversation's handling history.
export function toHistoryDto(h) {
  return {
    id: h.id,
    action: h.action,
    from: h.from_value,
    to: h.to_value,
    memberId: h.member_id,
    memberName: h.member_name ?? null,
    actorType: h.actor_type,
    actorMemberId: h.actor_member_id,
    actorName: h.actor_name ?? null,
    note: h.note,
    createdAt: h.created_at,
  };
}
