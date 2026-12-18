// Validates req.body / req.query / req.params with zod schemas.
// On success the parsed (cleaned, typed) values replace the originals, and
// unknown fields are dropped, so controllers only ever see validated data.
import { errors } from '../lib/errors.js';

export function validate({ body, query, params } = {}) {
  return (req, _res, next) => {
    const issues = [];
    const run = (schema, value, location) => {
      if (!schema) return value;
      const result = schema.safeParse(value ?? {});
      if (!result.success) {
        for (const issue of result.error.issues) {
          issues.push({ location, path: issue.path.join('.'), message: issue.message });
        }
        return value;
      }
      return result.data;
    };
    const parsedBody = run(body, req.body, 'body');
    const parsedQuery = run(query, req.query, 'query');
    const parsedParams = run(params, req.params, 'params');
    if (issues.length) return next(errors.validation(issues));
    if (body) req.body = parsedBody;
    // In Express 5 req.query is a read-only getter, so validated values go here instead.
    if (query) req.validatedQuery = parsedQuery;
    if (params) req.params = parsedParams;
    next();
  };
}
