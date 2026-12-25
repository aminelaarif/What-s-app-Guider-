// /api/v1/businesses/:businessId/customers   (every member)
//   GET    /?accountId=&filter=&tag=&q=&cursor=&limit=   the list, latest contact first
//   GET    /summary?accountId=     counts (all numbers and each number) and the tags in use
//   GET    /:customerId            details, conversations, orders, the same person on other numbers
//   PATCH  /:customerId            { displayName?, language?, tags?, notes?, isBlocked?, spam? }
import { Router } from 'express';
import { z } from 'zod';
import { LANGUAGES } from '../../lib/languages.js';
import { validate } from '../../middleware/validate.js';

const accountId = z.uuid({ error: 'Invalid account id' }).optional();
const params = z.looseObject({ customerId: z.uuid({ error: 'Invalid customer id' }) });
const listQuery = z.object({
  accountId,
  filter: z.enum(['all', 'blocked', 'spam']).default('all'),
  tag: z.string().trim().max(40).optional().transform((v) => v || undefined),
  q: z.string().trim().max(100).optional().transform((v) => v || undefined),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

// "VIP" and "vip" are one tag: the first way it was written stays.
const uniqueTags = (list) => list.filter((tag, i) => list.findIndex((x) => x.toLowerCase() === tag.toLowerCase()) === i);
const patchBody = z.object({
  // Empty = the name from WhatsApp.
  displayName: z.string().trim().max(120, 'At most 120 characters.').nullable().transform((v) => v || null),
  language: z.enum(LANGUAGES).nullable(),
  tags: z.array(z.string().trim().min(1).max(40, 'At most 40 characters.')).max(20, 'At most 20 tags.').transform(uniqueTags),
  notes: z.string().trim().max(4000, 'At most 4000 characters.'),
  isBlocked: z.boolean(),
  spam: z.boolean(),
}).partial().strict().refine((b) => Object.keys(b).length > 0, 'Nothing to change.');

export function customersRouter({ customers }) {
  const router = Router({ mergeParams: true });

  router.get('/', validate({ query: listQuery }), async (req, res) => {
    res.json(await customers.list(req.business.id, req.validatedQuery));
  });

  router.get('/summary', validate({ query: z.object({ accountId }) }), async (req, res) => {
    res.json(await customers.summary(req.business.id, req.validatedQuery));
  });

  router.get('/:customerId', validate({ params }), async (req, res) => {
    res.json(await customers.detail(req.business.id, req.params.customerId));
  });

  router.patch('/:customerId', validate({ params, body: patchBody }), async (req, res) => {
    res.json(await customers.update(req.business, req.params.customerId, req.body, { req }));
  });

  return router;
}
