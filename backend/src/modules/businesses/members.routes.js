// /api/v1/businesses/:businessId/members: the team (M12).
//
//   GET    /            everyone in the business (every member: needed to assign)
//   POST   /            add a member                         (owner, admin)
//   PATCH  /:memberId   change the role, remove or bring back (owner, admin)
//
// Roles: owner (one per business, can't be changed here), admin (settings and
// WhatsApp numbers), agent (conversations only). An admin can add and manage
// agents; the owner can manage admins too. Nobody can change their own role
// or remove themselves.
//
// Adding someone: if they already have an account (same email), they join
// with it and the password field is ignored. Otherwise an account is created
// with the password the owner or admin typed, to hand over in person; the new
// member can change it in Settings after logging in. (Email invitations come
// with the email service, later.)
import { Router } from 'express';
import { z } from 'zod';
import { transaction, isUniqueViolation } from '../../lib/db.js';
import { errors } from '../../lib/errors.js';
import { requireRole } from '../../middleware/requireRole.js';
import { validate } from '../../middleware/validate.js';
import * as audit from '../audit/audit.service.js';
import * as usersRepo from '../auth/users.repository.js';
import { hashPassword } from '../auth/password.js';
import { checkPassword } from '../auth/passwordPolicy.js';
import * as handoffRepo from '../handoff/handoff.repository.js';
import { publishConversation } from '../messaging/realtime.js';
import * as repo from './members.repository.js';

const memberParams = z.looseObject({ memberId: z.uuid({ error: 'Invalid member id' }) });

const addBody = z.object({
  email: z.email('Enter a valid email address.').trim().toLowerCase().max(254),
  fullName: z.string().trim().min(2, 'Write their name.').max(120).optional(),
  role: z.enum(['admin', 'agent']),
  password: z.string().max(128).optional(),
}).strict();

const patchBody = z.object({
  role: z.enum(['admin', 'agent']).optional(),
  isActive: z.boolean().optional(),
}).strict().refine((b) => b.role !== undefined || b.isActive !== undefined, 'Nothing to change.');

export function toMemberDto(row, { me, openCounts = {} } = {}) {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.display_name || row.user?.full_name || '',
    email: row.user?.email ?? null,
    role: row.role,
    isActive: row.is_active,
    isYou: row.id === me,
    lastLoginAt: row.user?.last_login_at ?? null,
    openConversations: openCounts[row.id] ?? 0,
    createdAt: row.created_at,
  };
}

// Can `actor` manage someone with role `targetRole` (and give them `newRole`)?
function canManage(actor, targetRole, newRole = targetRole) {
  if (targetRole === 'owner' || newRole === 'owner') return false;
  if (actor.role === 'owner') return true;
  return actor.role === 'admin' && targetRole === 'agent' && newRole === 'agent';
}

export function membersRouter({ broker }) {
  const router = Router({ mergeParams: true });
  const manage = requireRole('owner', 'admin');

  async function listDto(req) {
    const [rows, openCounts] = await Promise.all([repo.listForBusiness(req.business.id), repo.openAssignedCounts(req.business.id)]);
    return rows.map((r) => toMemberDto(r, { me: req.membership.id, openCounts }));
  }

  router.get('/', async (req, res) => {
    res.json({ items: await listDto(req) });
  });

  router.post('/', manage, validate({ body: addBody }), async (req, res) => {
    const { email, fullName, role, password } = req.body;
    if (!canManage(req.membership, role)) throw errors.forbidden('Only the owner can add admins.');
    const businessId = req.business.id;

    const existingUser = await usersRepo.findByEmail(email);
    let passwordHash = null;
    if (!existingUser) {
      const problems = [];
      if (!fullName) problems.push({ location: 'body', path: 'fullName', message: 'Write their name.' });
      const weak = checkPassword(password, { email });
      if (weak) problems.push({ location: 'body', path: 'password', message: weak });
      if (problems.length) throw errors.validation(problems);
      passwordHash = await hashPassword(password);
    }

    let member;
    try {
      member = await transaction(async (trx) => {
        const user = existingUser ?? await usersRepo.create({ email, passwordHash, fullName, preferredLanguage: req.user.preferred_language ?? 'en' }, { trx });
        const current = await repo.findByUser(businessId, user.id, { trx });
        let row;
        if (current?.is_active) throw errors.conflict('ALREADY_MEMBER', 'This person is already in the team.');
        if (current) {
          // Removed before: bring them back with the new role.
          if (!canManage(req.membership, current.role, role)) throw errors.forbidden();
          await repo.update(businessId, current.id, { is_active: true, role }, { trx });
          row = current;
        } else {
          row = await repo.create(businessId, { userId: user.id, role, invitedBy: req.user.id }, { trx });
        }
        await audit.record({
          businessId, actorUserId: req.user.id, action: 'member.added', targetType: 'member', targetId: row.id,
          changes: { email, role, newAccount: !existingUser }, req,
        }, { trx });
        return row;
      });
    } catch (err) {
      if (isUniqueViolation(err, 'email')) throw errors.conflict('EMAIL_TAKEN', 'An account with this email was just created. Try again.');
      throw err;
    }
    const full = await repo.findById(businessId, member.id);
    res.status(201).json({ member: toMemberDto(full, { me: req.membership.id }), newAccount: !existingUser });
  });

  router.patch('/:memberId', manage, validate({ params: memberParams, body: patchBody }), async (req, res) => {
    const businessId = req.business.id;
    const target = await repo.findById(businessId, req.params.memberId);
    if (!target) throw errors.notFound('Member');
    if (target.id === req.membership.id) throw errors.forbidden('You cannot change your own role or remove yourself.');
    const newRole = req.body.role ?? target.role;
    if (!canManage(req.membership, target.role, newRole)) {
      throw errors.forbidden(target.role === 'owner' ? 'The owner cannot be changed.' : 'Only the owner can manage admins.');
    }

    const unassigned = await transaction(async (trx) => {
      const patch = {};
      if (req.body.role !== undefined) patch.role = req.body.role;
      if (req.body.isActive !== undefined) patch.is_active = req.body.isActive;
      await repo.update(businessId, target.id, patch, { trx });
      let freed = [];
      // A removed member's open conversations go back to "unassigned", so they don't get forgotten.
      if (req.body.isActive === false && target.is_active) {
        freed = await handoffRepo.unassignMember(trx, businessId, target.id);
        for (const c of freed) {
          await handoffRepo.addHistory(trx, businessId, c.id, {
            action: 'unassigned', from: target.id, actorType: 'member', actorMemberId: req.membership.id, note: 'member_removed',
          });
        }
      }
      await audit.record({
        businessId, actorUserId: req.user.id,
        action: req.body.isActive === false ? 'member.removed' : req.body.isActive === true ? 'member.restored' : 'member.role_change',
        targetType: 'member', targetId: target.id,
        changes: { from: { role: target.role, isActive: target.is_active }, to: patch }, req,
      }, { trx });
      return freed;
    });
    for (const c of unassigned) await publishConversation(broker, businessId, c.id);

    const full = await repo.findById(businessId, target.id);
    res.json({ member: toMemberDto(full, { me: req.membership.id }) });
  });

  return router;
}
