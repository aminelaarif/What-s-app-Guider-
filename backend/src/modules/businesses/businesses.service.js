// Business rules for businesses.
import { randomBytes } from 'node:crypto';
import { transaction } from '../../lib/db.js';
import * as businessesRepo from './businesses.repository.js';
import * as membersRepo from './members.repository.js';
import * as audit from '../audit/audit.service.js';

// "Padel Club Lac 2" → "padel-club-lac-2-k3f9q1". The random suffix keeps slugs
// unique and also covers names with no Latin letters (e.g. Arabic names).
export function makeSlug(name) {
  const base = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const suffix = randomBytes(4).toString('hex').slice(0, 6);
  return base ? `${base}-${suffix}` : `business-${suffix}`;
}

// Creates a business and makes the user its owner. Pass trx to run it inside
// a larger transaction (registration does this).
export async function createBusinessWithOwner({ userId, input, req }, { trx } = {}) {
  const run = async (t) => {
    const defaultLanguage = input.defaultLanguage ?? 'ar-TN';
    const enabledLanguages = input.enabledLanguages ?? [defaultLanguage];
    const business = await businessesRepo.create(
      {
        name: input.name,
        slug: makeSlug(input.name),
        industry: input.industry ?? null,
        timezone: input.timezone ?? 'Africa/Tunis',
        default_language: defaultLanguage,
        enabled_languages: enabledLanguages.includes(defaultLanguage) ? enabledLanguages : [defaultLanguage, ...enabledLanguages],
      },
      { trx: t },
    );
    const member = await membersRepo.create(business.id, { userId, role: 'owner' }, { trx: t });
    await audit.record(
      { businessId: business.id, actorUserId: userId, action: 'business.create', targetType: 'business', targetId: business.id, req },
      { trx: t },
    );
    return { business, member };
  };
  return trx ? run(trx) : transaction(run);
}

const FIELD_MAP = {
  name: 'name',
  industry: 'industry',
  timezone: 'timezone',
  defaultLanguage: 'default_language',
  enabledLanguages: 'enabled_languages',
  phone: 'phone',
  email: 'email',
  address: 'address',
  locationUrl: 'location_url',
  automationEnabled: 'automation_enabled',
};

export async function updateBusiness({ business, input, userId, req }) {
  const patch = {};
  const before = {};
  for (const [key, column] of Object.entries(FIELD_MAP)) {
    if (input[key] !== undefined) {
      patch[column] = input[key];
      before[key] = business[column];
    }
  }
  if (Object.keys(patch).length === 0) return business;

  return transaction(async (trx) => {
    const updated = await businessesRepo.update(business.id, patch, { trx });
    await audit.record(
      {
        businessId: business.id,
        actorUserId: userId,
        action: 'business.update',
        targetType: 'business',
        targetId: business.id,
        changes: { before, after: Object.fromEntries(Object.keys(before).map((k) => [k, input[k]])) },
        req,
      },
      { trx },
    );
    return updated;
  });
}
