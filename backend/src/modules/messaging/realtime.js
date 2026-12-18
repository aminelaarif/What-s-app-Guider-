// Live updates for the inbox. Rows are read back from the database after the
// change is committed, so the dashboard receives exactly what the API returns.
import * as conversationsRepo from './conversations.repository.js';
import * as messagesRepo from './messages.repository.js';
import { toConversationDto, toMessageDto } from './messaging.serializers.js';

export async function publishConversation(broker, businessId, conversationId) {
  const row = await conversationsRepo.findWithCustomer(businessId, conversationId);
  if (row) await broker.publish({ businessId, event: 'conversation.updated', data: toConversationDto(row) });
}

// event: message.created (new) or message.updated (status / ticks changed)
export async function publishMessage(broker, businessId, messageId, event = 'message.created') {
  const row = await messagesRepo.findById(businessId, messageId);
  if (row) await broker.publish({ businessId, event, data: toMessageDto(row) });
}
