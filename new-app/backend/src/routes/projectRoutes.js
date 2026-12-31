'use strict';

const express = require('express');
const { reportFilename } = require('../services/reportHeader');
const service = require('../services/projectService');
const { ServiceError, mapPersistenceError } = require('../errors');
const { createAuthMiddleware } = require('../middleware/authMiddleware');
const { requireCompanyContext, rejectClientSuppliedCompanyId } = require('../middleware/tenantGuard');

/**
 * Project Execution business API.
 *
 * No standalone Project creation route -- PWA FACT (audit §4): a Project is
 * created ONLY as a side effect of SalesOrder creation (the already-mounted
 * `POST /api/sales-orders` and `POST /api/enquiries/:id/convert` routes).
 *
 *   GET    /api/projects                                   list/search
 *   GET    /api/projects/export.csv                         list/dashboard CSV
 *   GET    /api/projects/:id                                 detail (no division restriction -- see projectService.getProject)
 *   GET    /api/projects/:id/quotation-pdf-link              public PDF link for the quotation the project was won on
 *   POST   /api/projects/:id/stage                            stage edit + completion gate
 *   PATCH  /api/projects/:id/vendor                           vendor edit
 *   POST   /api/projects/:id/engineers                        engineer assignment (full replace)
 *   GET    /api/projects/managers?division=                    Managers a project can go to
 *   PATCH  /api/projects/:id/manager                           hand it to one (sales/admin)
 *   POST   /api/projects/:id/timeline                         set/edit timeline
 *   PATCH  /api/projects/:id/checklist/:i/target-date          single-point target date edit
 *   POST   /api/projects/:id/checklist                        add a checklist point
 *   PATCH  /api/projects/:id/checklist/:i                       edit a checklist point (text/sign responsibility)
 *   DELETE /api/projects/:id/checklist/:i                       remove a checklist point
 *   POST   /api/projects/:id/checklist/apply                   apply a template (replace/append)
 *   POST   /api/projects/:id/checklist/:i/tick                  tick/untick
 *   PATCH  /api/projects/:id/checklist/:i/remark                 remark edit
 *   POST   /api/projects/:id/checklist/:i/photos                 add a photo
 *   POST   /api/projects/:id/checklist/:i/approve                 approve/sign
 *   POST   /api/projects/:id/checklist/:i/pm-sign                  PM counter-sign
 *   PATCH  /api/projects/:id/checklist/:i/milestone-link       tie a point to the payment milestone it releases
 *   POST   /api/projects/:id/updates                            append an execution update
 *   GET    /api/projects/delivery-challans/all                    every challan, as a register
 *   POST   /api/projects/:id/delivery-challans                   create/append to a DC
 *   PATCH  /api/projects/:id/delivery-challans/:i                 edit one DC item
 *   DELETE /api/projects/:id/delivery-challans/:i                 delete one DC item
 *   POST   /api/projects/:id/delivery-challans/:i/return           record a material return
 *   GET    /api/projects/:id/delivery-challans/export.csv           DC CSV export
 *   GET    /api/projects/:id/delivery-challans/:no/pdf            one challan as a PDF
 *   GET    /api/projects/:id/delivery-challans/:no/share-link     the client's link to it
 *   GET    /api/projects/:id/report                                detailed report (JSON)
 *   GET    /api/projects/:id/report/export.csv                       detailed report (CSV)
 *   POST   /api/projects/:id/delay-check                            manual delay-check trigger (no scheduler wired up in this task)
 *   POST   /api/projects/:id/service-conversion/prepare              deferred Contract/ServiceCall integration point (see projectService.prepareServiceConversion)
 *
 * Raising a payment milestone to Finance from a Project stays on the
 * SalesOrder router (`POST /api/sales-orders/:id/milestones/:mi/raise`,
 * already implemented) -- Project never reimplements that logic, per
 * instruction; a client resolves `project.salesOrderId` first.
 *
 * Role/tenant enforcement happens in the service layer, matching the
 * pattern in salesOrderRoutes.js/paymentRoutes.js.
 */
function createProjectRouter(deps) {
  const router = express.Router();
  const authMiddleware = createAuthMiddleware(deps);
  router.use(authMiddleware, requireCompanyContext, rejectClientSuppliedCompanyId);

  function handle(fn) {
    return async (req, res) => {
      try {
        return await fn(req, res);
      } catch (err) {
        if (err instanceof ServiceError) {
          return res.status(err.status).json({ error: err.message, code: err.code });
        }
        const mapped = mapPersistenceError(err);
        if (mapped) return res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
        // eslint-disable-next-line no-console
        console.error('[projectRoutes]', err);
        return res.status(500).json({ error: 'Internal error.' });
      }
    };
  }

  router.get(
    '/export.csv',
    handle(async (req, res) => {
      const csv = await service.exportProjectsCsv(req.auth, { filters: parseFilters(req.query) }, deps);
      res.setHeader('Content-Type', 'text/csv');
      // PWA FACT (dlProjects, index.html:3433): `projects-<division|all>-<today>.csv`.
      const pmDivision = { hvac_pm: 'HVAC', solar_pm: 'Solar', mep_pm: 'MEP' }[req.auth.role] || 'all';
      res.setHeader('Content-Disposition', `attachment; filename="${reportFilename(`projects-${pmDivision}`)}"`);
      return res.status(200).send(csv);
    })
  );

  /*
   * The Delivery Challan register (owner, 26 Nov 2026) -- every challan
   * the reader is entitled to, newest first, each one naming its project.
   * Declared before '/:id' so "delivery-challans" is never read as an id.
   */
  router.get(
    '/delivery-challans/all',
    handle(async (req, res) => {
      const challans = await service.listDeliveryChallans(req.auth, deps);
      return res.status(200).json({ challans });
    })
  );

  router.get(
    '/',
    handle(async (req, res) => {
      // `?view=full` asks for the Projects screen's derived columns
      // (PWA `vProjects`, index.html:2095-2106). Plain callers — the
      // engineer dashboard, the team report — keep the lean payload.
      const projects = await service.listProjects(
        req.auth,
        { filters: parseFilters(req.query), enrich: req.query.view === 'full' },
        deps
      );
      return res.status(200).json({ projects });
    })
  );


  router.get(
    '/engineer-candidates',
    handle(async (req, res) => {
      const candidates = await service.listEngineerCandidates(req.auth, deps);
      return res.status(200).json({ candidates });
    })
  );

  /*
   * Owner request (19 Nov 2026): "only sales person and admin can assign
   * the project to which Project manager." Both of these refuse everyone
   * else in the service, including the Managers themselves.
   *
   * Declared before '/:id' routes that could swallow "managers" as an id.
   */
  router.get(
    '/managers',
    handle(async (req, res) => {
      const managers = await service.listManagerCandidates(req.query.division, req.auth, deps);
      return res.status(200).json({ managers });
    })
  );

  router.get(
    '/:id',
    handle(async (req, res) => {
      const project = await service.getProject(req.params.id, req.auth, deps);
      return res.status(200).json({ project });
    })
  );

  // Owner request (20 Nov 2026): admin alone may delete a project. The
  // sales order behind it is left alone — deleting THAT takes the project.
  router.delete(
    '/:id',
    handle(async (req, res) => {
      const result = await service.deleteProject(req.params.id, req.auth, deps);
      return res.status(200).json(result);
    })
  );

  // Owner request (14 Nov 2026): the quotation the site was won on, for
  // whoever may open the project -- the Project Manager included.
  router.get(
    '/:id/quotation-pdf-link',
    handle(async (req, res) => {
      const link = await service.getProjectQuotationPdfLink(req.params.id, req.auth, deps);
      return res.status(200).json(link);
    })
  );

  // Owner request (16 Nov 2026): tie a checklist point to the payment
  // milestone it earns, so Finance is asked the moment it is signed off.
  router.patch(
    '/:id/checklist/:i/milestone-link',
    handle(async (req, res) => {
      const project = await service.setChecklistMilestoneLink(req.params.id, req.params.i, req.body, req.auth, deps);
      return res.status(200).json({ project });
    })
  );

  router.post(
    '/:id/stage',
    handle(async (req, res) => {
      const project = await service.setStage(req.params.id, req.body, req.auth, deps);
      return res.status(200).json({ project });
    })
  );

  router.patch(
    '/:id/vendor',
    handle(async (req, res) => {
      const project = await service.setVendor(req.params.id, req.body && req.body.vendor, req.auth, deps);
      return res.status(200).json({ project });
    })
  );

  // Owner request (20 Nov 2026): correct a project's name from its own
  // screen. The sales order's Project Name follows it.
  router.patch(
    '/:id/name',
    handle(async (req, res) => {
      const project = await service.renameProject(req.params.id, req.body, req.auth, deps);
      return res.status(200).json({ project });
    })
  );

  router.patch(
    '/:id/manager',
    handle(async (req, res) => {
      const project = await service.assignProjectManager(req.params.id, req.body, req.auth, deps);
      return res.status(200).json({ project });
    })
  );

  router.post(
    '/:id/engineers',
    handle(async (req, res) => {
      const project = await service.assignEngineers(req.params.id, req.body && req.body.engineerIds, req.auth, deps);
      return res.status(200).json({ project });
    })
  );

  router.post(
    '/:id/timeline',
    handle(async (req, res) => {
      const project = await service.saveTimeline(req.params.id, req.body, req.auth, deps);
      return res.status(200).json({ project });
    })
  );

  router.patch(
    '/:id/checklist/:i/target-date',
    handle(async (req, res) => {
      const project = await service.editChecklistItemDate(req.params.id, Number(req.params.i), req.body && req.body.targetDate, req.auth, deps, req.body && req.body.completedDate);
      return res.status(200).json({ project });
    })
  );

  router.post(
    '/:id/checklist',
    handle(async (req, res) => {
      const project = await service.addChecklistItem(req.params.id, req.body, req.auth, deps);
      return res.status(201).json({ project });
    })
  );

  router.patch(
    '/:id/checklist/:i',
    handle(async (req, res) => {
      const project = await service.editChecklistItem(req.params.id, Number(req.params.i), req.body, req.auth, deps);
      return res.status(200).json({ project });
    })
  );

  router.delete(
    '/:id/checklist/:i',
    handle(async (req, res) => {
      const project = await service.removeChecklistItem(req.params.id, Number(req.params.i), req.auth, deps);
      return res.status(200).json({ project });
    })
  );

  router.post(
    '/:id/checklist/apply',
    handle(async (req, res) => {
      const project = await service.applyChecklistTemplate(req.params.id, req.body, req.auth, deps);
      return res.status(200).json({ project });
    })
  );

  router.post(
    '/:id/checklist/:i/tick',
    handle(async (req, res) => {
      const project = await service.setChecklistItemDone(req.params.id, Number(req.params.i), !!(req.body && req.body.done), req.auth, deps);
      return res.status(200).json({ project });
    })
  );

  router.patch(
    '/:id/checklist/:i/remark',
    handle(async (req, res) => {
      const project = await service.setChecklistItemRemark(req.params.id, Number(req.params.i), req.body && req.body.remark, req.auth, deps);
      return res.status(200).json({ project });
    })
  );

  router.post(
    '/:id/checklist/:i/photos',
    handle(async (req, res) => {
      const project = await service.addChecklistItemPhoto(req.params.id, Number(req.params.i), req.body && req.body.photo, req.auth, deps);
      return res.status(201).json({ project });
    })
  );

  router.post(
    '/:id/checklist/:i/approve',
    handle(async (req, res) => {
      const project = await service.approveChecklistItem(req.params.id, Number(req.params.i), req.body, req.auth, deps);
      return res.status(200).json({ project });
    })
  );

  router.post(
    '/:id/checklist/:i/pm-sign',
    handle(async (req, res) => {
      const project = await service.counterSignChecklistItem(req.params.id, Number(req.params.i), req.auth, deps);
      return res.status(200).json({ project });
    })
  );

  router.post(
    '/:id/updates',
    handle(async (req, res) => {
      const project = await service.addExecutionUpdate(req.params.id, req.body, req.auth, deps);
      return res.status(201).json({ project });
    })
  );

  // Owner decision (30 Oct 2026): share one execution update with the
  // client, or take it back.
  router.patch(
    '/:id/updates/:i/share',
    handle(async (req, res) => {
      const project = await service.setExecutionUpdateShared(req.params.id, Number(req.params.i), req.body, req.auth, deps);
      return res.status(200).json({ project });
    })
  );

  /* ---- photographs of the work (owner decision, 30 Oct 2026) ---- */

  router.post(
    '/:id/updates/:i/photos',
    handle(async (req, res) => {
      const photos = await service.addUpdatePhotos(req.params.id, Number(req.params.i), req.body, req.auth, deps);
      return res.status(201).json({ photos });
    })
  );

  router.get(
    '/:id/photos',
    handle(async (req, res) => {
      const photos = await service.listProjectPhotos(req.params.id, req.auth, deps);
      return res.json({ photos });
    })
  );

  router.get(
    '/:id/photos/:photoId',
    handle(async (req, res) => {
      const file = await service.getProjectPhoto(req.params.id, req.params.photoId, req.auth, deps);
      res.setHeader('Content-Type', file.contentType);
      res.setHeader('Content-Disposition', `inline; filename="${file.filename}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      // Nothing here is a document the browser should ever run.
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      return res.send(Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data));
    })
  );

  router.delete(
    '/:id/photos/:photoId',
    handle(async (req, res) => {
      return res.json(await service.removeProjectPhoto(req.params.id, req.params.photoId, req.auth, deps));
    })
  );

  router.post(
    '/:id/delivery-challans',
    handle(async (req, res) => {
      const project = await service.addDeliveryChallan(req.params.id, req.body, req.auth, deps);
      return res.status(201).json({ project });
    })
  );

  router.patch(
    '/:id/delivery-challans/:i',
    handle(async (req, res) => {
      const project = await service.editDeliveryChallanItem(req.params.id, Number(req.params.i), req.body, req.auth, deps);
      return res.status(200).json({ project });
    })
  );

  router.delete(
    '/:id/delivery-challans/:i',
    handle(async (req, res) => {
      const project = await service.removeDeliveryChallanItem(req.params.id, Number(req.params.i), req.auth, deps);
      return res.status(200).json({ project });
    })
  );

  router.post(
    '/:id/delivery-challans/:i/return',
    handle(async (req, res) => {
      const project = await service.recordDeliveryChallanReturn(req.params.id, Number(req.params.i), req.body && req.body.quantity, req.auth, deps);
      return res.status(200).json({ project });
    })
  );

  router.get(
    '/:id/delivery-challans/export.csv',
    handle(async (req, res) => {
      const csv = await service.exportDeliveryChallanCsv(req.params.id, req.auth, deps);
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="delivery-challan.csv"`);
      return res.status(200).send(csv);
    })
  );

  /*
   * Owner request (31 Dec 2026): the Delivery Challan as a real document.
   * `.pdf` is the staff's own copy; `/share-link` mints (or returns) the
   * unguessable token behind the client's link. Declared before '/:id/report'
   * only for readability -- the paths do not collide.
   */
  router.get(
    '/:id/delivery-challans/:challanNumber/pdf',
    handle(async (req, res) => {
      const { filename, pdf } = await service.renderDeliveryChallanPdf(
        req.params.id, req.params.challanNumber, req.auth, deps
      );
      res.set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${filename}"`,
        'Cache-Control': 'private, no-store',
      });
      return res.status(200).send(pdf);
    })
  );

  router.get(
    '/:id/delivery-challans/:challanNumber/share-link',
    handle(async (req, res) => {
      const result = await service.getDeliveryChallanPdfLink(
        req.params.id, req.params.challanNumber, req.auth, deps
      );
      return res.status(200).json(result);
    })
  );

  router.get(
    '/:id/report',
    handle(async (req, res) => {
      const report = await service.getProjectReport(req.params.id, req.auth, deps);
      return res.status(200).json({ report });
    })
  );

  router.get(
    '/:id/report/export.csv',
    handle(async (req, res) => {
      const csv = await service.exportProjectReportCsv(req.params.id, req.auth, deps);
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="project-report.csv"`);
      return res.status(200).send(csv);
    })
  );

  router.post(
    '/:id/delay-check',
    handle(async (req, res) => {
      const notification = await service.runDelayCheckForProject(req.params.id, req.auth, deps);
      return res.status(200).json({ notification });
    })
  );

  router.post(
    '/:id/service-conversion/prepare',
    handle(async (req, res) => {
      const result = await service.prepareServiceConversion(req.params.id, req.auth, deps);
      return res.status(200).json(result);
    })
  );

  return router;
}

function parseFilters(query) {
  if (!query) return {};
  return { q: query.q };
}

module.exports = { createProjectRouter };
