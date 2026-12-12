'use strict';

/**
 * /api/team — who is doing what (owner request, 12 Dec 2026).
 *
 *   GET /api/team/workload           every person who carries work
 *   GET /api/team/workload/:userId   one person's actual jobs
 *
 * Admin only, which the service itself enforces.
 */

const express = require('express');
const { sendError } = require('../errors');
const { createAuthMiddleware } = require('../middleware/authMiddleware');
const { requireCompanyContext, rejectClientSuppliedCompanyId } = require('../middleware/tenantGuard');
const service = require('../services/teamService');

function createTeamRouter(deps) {
  const router = express.Router();
  router.use(createAuthMiddleware(deps), requireCompanyContext, rejectClientSuppliedCompanyId);

  router.get('/workload', async (req, res) => {
    try {
      const out = await service.listTeamWorkload(req.auth, deps);
      return res.status(200).json(out);
    } catch (err) {
      return sendError(res, err, 'teamRoutes');
    }
  });

  router.get('/workload/:userId', async (req, res) => {
    try {
      const person = await service.getPersonWorkload(req.params.userId, req.auth, deps);
      return res.status(200).json({ person });
    } catch (err) {
      return sendError(res, err, 'teamRoutes');
    }
  });

  return router;
}

module.exports = { createTeamRouter };
