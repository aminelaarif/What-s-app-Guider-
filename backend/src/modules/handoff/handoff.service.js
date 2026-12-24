// Human handoff (M12): who answers a conversation, the bot or a person.
//
//   handling_mode = 'bot'    n8n answers (welcome, FAQs, rules, away...)
//   handling_mode = 'human'  the bot stays quiet: the backend refuses its sends
//                            with 409 CONVERSATION_IN_HUMAN_MODE and doesn't
//                            even forward new messages to n8n
//
// A conversation goes to a person when a member presses "Take over", when a
// member replies, or when the automation hands over (a keyword rule, later a
// menu option). It goes back with "Hand back to the bot", or by itself after
// the number's auto-resume time without a reply from the team. A resolved
// conversation stays as it is: the customer's next message opens a new one,
// answered by the bot.
//
// Every change writes a line in conversation_assignments (the history shown
// in the dashboard) and is published on the live stream.
import { transaction } from '../../lib/db.js';
import { errors } from '../../lib/errors.js';
import { LANGUAGES } from '../../lib/languages.js';
import * as audit from '../audit/audit.service.js';
import * as membersRepo from '../businesses/members.repository.js';
import { fillTemplate } from '../../lib/template.js';
import { botText } from '../automation/botTexts.js';
import { publishConversation } from '../messaging/realtime.js';
import * as conversationsRepo from '../messaging/conversations.repository.js';
import * as repo from './handoff.repository.js';

export const DEFAULT_SETTINGS = Object.freeze({ sendMessage: true, messages: {}, autoResumeHours: null });

export function toSettingsDto(row) {
  if (!row) return { ...DEFAULT_SETTINGS, messages: {} };
  const messages = {};
  for (const language of LANGUAGES) {
    const text = row.messages?.[language];
    if (typeof text === 'string' && text.trim()) messages[language] = text;
  }
  return { sendMessage: row.send_message, messages, autoResumeHours: row.auto_resume_hours ?? null };
}

// The settings that apply on a number: its own, else the shared ones, else the defaults.
// accountId null = the shared settings themselves.
export async function settingsFor(businessId, accountId, { trx } = {}) {
  const { shared, own } = await repo.findSettingsRows(businessId, accountId, { trx });
  return {
    usesShared: !own,
    hasOwn: Boolean(own),
    settings: toSettingsDto(own ?? shared),
  };
}

// The confirmation the customer gets, in their language when the business
// wrote one, else in the default language, else the platform's own text.
// away: the number is closed or away; backAt = when it is back ("tomorrow at
// 09:00") if known. The platform's text then doesn't promise a quick answer.
// Returns { language, text, custom } or null when the number doesn't send one.
export function handoffText(settings, { language, defaultLanguage, away = false, backAt = null }) {
  if (!settings.sendMessage) return null;
  const own = settings.messages[language] ?? settings.messages[defaultLanguage];
  if (own) return { language: settings.messages[language] ? language : defaultLanguage, text: own, custom: true };
  const text = !away
    ? botText('handoffConfirm', language)
    : backAt ? fillTemplate(botText('handoffAwayUntil', language), { back_at: backAt }) : botText('handoffAway', language);
  return { language, text, custom: false };
}

// ----------------------------------------------------- inside a transaction

// bot → human, with its history lines. Used by the dashboard, by agent
// replies and by the automation. Returns the updated row, or null if a
// person already had the conversation (then nothing changes).
export async function toHuman(trx, businessId, conversation, { reason, actorType, actorMemberId = null, assignTo = null }) {
  const { settings } = await settingsFor(businessId, conversation.whatsapp_account_id, { trx });
  const row = await repo.setHuman(trx, businessId, conversation.id, { reason, assignTo, resumeHours: settings.autoResumeHours });
  if (!row) return null;
  await repo.addHistory(trx, businessId, conversation.id, { action: 'handoff_to_human', from: 'bot', to: 'human', actorType, actorMemberId, note: reason });
  if (row.assigned_member_id && row.assigned_member_id !== conversation.assigned_member_id) {
    await repo.addHistory(trx, businessId, conversation.id, {
      action: 'assigned', memberId: row.assigned_member_id, from: conversation.assigned_member_id, to: row.assigned_member_id, actorType, actorMemberId,
    });
  }
  return row;
}

// A member replied in the dashboard: the bot stops (if it was answering),
// the reply's author takes the conversation if nobody had it, and the
// auto-resume clock starts again.
export async function onAgentReply(trx, businessId, conversationId, memberId) {
  const conversation = await repo.lockConversation(trx, businessId, conversationId);
  if (!conversation) return;
  if (conversation.handling_mode === 'bot') {
    await toHuman(trx, businessId, conversation, { reason: 'agent_replied', actorType: 'member', actorMemberId: memberId, assignTo: memberId });
    return;
  }
  const { settings } = await settingsFor(businessId, conversation.whatsapp_account_id, { trx });
  await repo.touchResume(trx, businessId, conversationId, settings.autoResumeHours);
  if (!conversation.assigned_member_id) {
    await repo.setAssignee(trx, businessId, conversationId, memberId);
    await repo.addHistory(trx, businessId, conversationId, { action: 'assigned', memberId, to: memberId, actorType: 'member', actorMemberId: memberId });
  }
}

// ----------------------------------------------------- dashboard actions

export function createHandoffService({ broker }) {
  async function load(businessId, conversationId) {
    const row = await conversationsRepo.findWithCustomer(businessId, conversationId);
    if (!row) throw errors.notFound('Conversation');
    return row;
  }

  async function activeMember(businessId, memberId) {
    const member = await membersRepo.findActiveById(businessId, memberId);
    if (!member) throw errors.validation([{ location: 'body', path: 'memberId', message: 'This team member does not exist or was removed.' }]);
    return member;
  }

  async function done(businessId, conversationId) {
    await publishConversation(broker, businessId, conversationId);
    return load(businessId, conversationId);
  }

  return {
    // "Take over": the bot stops answering. assignToMe: the member takes it
    // too (only if nobody has it yet). Taking over twice is fine (no change).
    async takeOver(businessId, conversationId, { membership, reason = null, assignToMe = true, req }) {
      await load(businessId, conversationId);
      await transaction(async (trx) => {
        const conversation = await repo.lockConversation(trx, businessId, conversationId);
        if (conversation.status === 'resolved') throw errors.conflict('CONVERSATION_RESOLVED', 'This conversation is resolved. Reopen it first.');
        const row = await toHuman(trx, businessId, conversation, {
          reason: reason || 'taken_over', actorType: 'member', actorMemberId: membership.id, assignTo: assignToMe ? membership.id : null,
        });
        if (!row && assignToMe && !conversation.assigned_member_id) {
          await repo.setAssignee(trx, businessId, conversationId, membership.id);
          await repo.addHistory(trx, businessId, conversationId, { action: 'assigned', memberId: membership.id, to: membership.id, actorType: 'member', actorMemberId: membership.id });
        }
        if (row) {
          await audit.record({
            businessId, actorUserId: req.user.id, action: 'conversation.handoff', targetType: 'conversation', targetId: conversationId,
            changes: { reason: reason || 'taken_over' }, req,
          }, { trx });
        }
      });
      return done(businessId, conversationId);
    },

    // "Hand back to the bot": automation answers the next message again.
    // The assignee stays, so the history still says who handled it.
    async resumeAutomation(businessId, conversationId, { membership, req }) {
      await load(businessId, conversationId);
      await transaction(async (trx) => {
        await repo.lockConversation(trx, businessId, conversationId);
        const row = await repo.setBot(trx, businessId, conversationId);
        if (!row) return;
        await repo.addHistory(trx, businessId, conversationId, { action: 'returned_to_bot', from: 'human', to: 'bot', actorType: 'member', actorMemberId: membership.id });
        await audit.record({
          businessId, actorUserId: req.user.id, action: 'conversation.resume_automation', targetType: 'conversation', targetId: conversationId, req,
        }, { trx });
      });
      return done(businessId, conversationId);
    },

    // memberId null = nobody. Agents can only take a conversation for
    // themselves or let go of their own; owners and admins can assign anyone.
    async assign(businessId, conversationId, { membership, memberId, req }) {
      const current = await load(businessId, conversationId);
      const isManager = membership.role === 'owner' || membership.role === 'admin';
      if (!isManager) {
        const allowed = memberId === membership.id || (memberId === null && current.assigned_member_id === membership.id);
        if (!allowed) throw errors.forbidden('Agents can only assign conversations to themselves.');
      }
      if (memberId) await activeMember(businessId, memberId);
      await transaction(async (trx) => {
        const conversation = await repo.lockConversation(trx, businessId, conversationId);
        if (conversation.assigned_member_id === memberId) return;
        await repo.setAssignee(trx, businessId, conversationId, memberId);
        await repo.addHistory(trx, businessId, conversationId, {
          action: memberId ? 'assigned' : 'unassigned',
          memberId,
          from: conversation.assigned_member_id,
          to: memberId,
          actorType: 'member',
          actorMemberId: membership.id,
        });
        await audit.record({
          businessId, actorUserId: req.user.id, action: 'conversation.assign', targetType: 'conversation', targetId: conversationId,
          changes: { from: conversation.assigned_member_id, to: memberId }, req,
        }, { trx });
      });
      return done(businessId, conversationId);
    },

    async history(businessId, conversationId) {
      await load(businessId, conversationId);
      return repo.listHistory(businessId, conversationId);
    },
  };
}

// The auto-resume job: conversations nobody answered within the number's
// auto-resume time go back to the bot. Returns how many.
export async function resumeDueConversations(broker, { limit = 100 } = {}) {
  const resumed = await transaction(async (trx) => {
    const due = await repo.claimDueResumes(trx, limit);
    const out = [];
    for (const c of due) {
      const row = await repo.setBot(trx, c.business_id, c.id);
      if (!row) continue;
      await repo.addHistory(trx, c.business_id, c.id, { action: 'returned_to_bot', from: 'human', to: 'bot', actorType: 'system', note: 'auto_resume' });
      out.push(c);
    }
    return out;
  });
  for (const c of resumed) await publishConversation(broker, c.business_id, c.id);
  return resumed.length;
}
