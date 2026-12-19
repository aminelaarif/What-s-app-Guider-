// Queries for welcome_messages. Tenant rule: businessId always comes first.
import { prisma } from '../../lib/db.js';

export function listForBusiness(businessId, { trx } = {}) {
  return (trx ?? prisma).welcome_messages.findMany({ where: { business_id: businessId }, orderBy: { language: 'asc' } });
}

// Is at least one welcome text switched on? (→ flags.needs_welcome)
export async function hasEnabled(businessId, { trx } = {}) {
  const count = await (trx ?? prisma).welcome_messages.count({ where: { business_id: businessId, is_enabled: true } });
  return count > 0;
}

// The dashboard saves all languages at once: languages left out are deleted,
// the others are created or updated. Runs inside the caller's transaction.
export async function replaceAll(businessId, items, { trx }) {
  const languages = items.map((i) => i.language);
  await trx.welcome_messages.deleteMany({ where: { business_id: businessId, language: { notIn: languages } } });
  for (const item of items) {
    const data = { body: item.body, is_enabled: item.isEnabled };
    await trx.welcome_messages.upsert({
      where: { business_id_language: { business_id: businessId, language: item.language } },
      create: { business_id: businessId, language: item.language, ...data },
      update: { ...data, updated_at: new Date() },
    });
  }
  return listForBusiness(businessId, { trx });
}
