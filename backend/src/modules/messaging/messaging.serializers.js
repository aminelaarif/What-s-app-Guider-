// What the dashboard receives. Internal columns (worker ids, raw provider
// data) never leave the API.

export function toMessageDto(m) {
  return {
    id: m.id,
    conversationId: m.conversation_id,
    whatsappAccountId: m.whatsapp_account_id,
    direction: m.direction,
    senderType: m.sender_type,
    type: m.type,
    body: m.body,
    media: m.media ?? null,
    status: m.status,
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
