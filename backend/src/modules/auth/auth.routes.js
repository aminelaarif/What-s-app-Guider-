// /api/v1/auth
import { Router } from 'express';
import { requireAuth } from '../../middleware/requireAuth.js';
import { requireCsrf } from '../../middleware/csrf.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './auth.controller.js';
import { registerBody, loginBody, changePasswordBody, updateMeBody } from './auth.schemas.js';

export function authRouter({ limiters }) {
  const router = Router();

  // Public routes (no session yet). Protected by rate limits and requireJson.
  router.post('/register', limiters.register, validate({ body: registerBody }), controller.register);
  router.post('/login', limiters.loginByIp, validate({ body: loginBody }), limiters.loginByEmail, controller.login);

  // Logged-in routes.
  router.get('/me', requireAuth, controller.me);
  router.patch('/me', requireAuth, requireCsrf, validate({ body: updateMeBody }), controller.updateMe);
  router.post('/logout', requireAuth, requireCsrf, controller.logout);
  router.post('/password', requireAuth, requireCsrf, validate({ body: changePasswordBody }), controller.changePassword);

  return router;
}
