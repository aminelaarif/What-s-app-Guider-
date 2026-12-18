// HTTP layer for businesses: read the request, call the service, send the response.
import * as businessesRepo from './businesses.repository.js';
import * as service from './businesses.service.js';
import { toBusinessDto, toMembershipDto } from './businesses.serializers.js';
import { errors } from '../../lib/errors.js';

export async function list(req, res) {
  const rows = await businessesRepo.listForUser(req.user.id);
  res.json({ items: rows.map(toMembershipDto) });
}

export async function create(req, res) {
  const { business, member } = await service.createBusinessWithOwner({ userId: req.user.id, input: req.body, req });
  res.status(201).json({ business: toBusinessDto(business), role: member.role });
}

export async function get(req, res) {
  res.json({ business: toBusinessDto(req.business), role: req.membership.role });
}

export async function update(req, res) {
  const next = { ...req.body };
  // The default language must always be one of the enabled languages.
  const defaultLanguage = next.defaultLanguage ?? req.business.default_language;
  const enabled = next.enabledLanguages ?? req.business.enabled_languages;
  if (!enabled.includes(defaultLanguage)) {
    throw errors.validation([
      { location: 'body', path: 'enabledLanguages', message: 'Must include the default language.' },
    ]);
  }
  const updated = await service.updateBusiness({ business: req.business, input: next, userId: req.user.id, req });
  res.json({ business: toBusinessDto(updated), role: req.membership.role });
}
