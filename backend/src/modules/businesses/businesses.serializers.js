// Database rows use snake_case; the API speaks camelCase. These functions also
// decide exactly which fields leave the server.

export function toBusinessDto(b) {
  return {
    id: b.id,
    name: b.name,
    slug: b.slug,
    industry: b.industry,
    timezone: b.timezone,
    defaultLanguage: b.default_language,
    enabledLanguages: b.enabled_languages,
    phone: b.phone,
    email: b.email,
    address: b.address,
    locationUrl: b.location_url,
    automationEnabled: b.automation_enabled,
    plan: b.plan,
    createdAt: b.created_at,
    updatedAt: b.updated_at,
  };
}

export function toMembershipDto(row) {
  return {
    role: row.member_role,
    memberId: row.member_id,
    business: { id: row.id, name: row.name, slug: row.slug, defaultLanguage: row.default_language },
  };
}
