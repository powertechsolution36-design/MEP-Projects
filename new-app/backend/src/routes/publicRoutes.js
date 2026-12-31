'use strict';

const express = require('express');
const service = require('../services/serviceCallService');
const quotationService = require('../services/quotationService');
const amcDocumentService = require('../services/amcDocumentService');
const portalService = require('../services/portalService');
const projectService = require('../services/projectService');
const { ServiceError } = require('../errors');

/**
 * Public (no-login) routes.
 *
 *   GET /api/public/service-reports/:token   the client's Service Report PDF
 *   GET /api/public/quotations/:token        the customer's Quotation PDF
 *   GET /api/public/amc-letters/:token       the client's AMC Letter PDF (paid AMCs only)
 *   GET /api/public/delivery-challans/:token  one Delivery Challan PDF
 *   GET /api/public/projects/:token          one project's progress page
 *   GET /api/public/projects/:token/photos/:photoId   a photograph from it
 *
 * Owner request (10 Dec 2026): the project link a client is sent opens the
 * progress page straight away, with no account and no sign-in. The token is
 * the authority and it authorises ONE project; what leaves is the same
 * allowlist the signed-in portal uses. See portalService.publicProjectByToken.
 *
 * Owner decision (21 Oct 2026): the completed service report is sent to the
 * client on WhatsApp as a link. The 48-hex-character token is generated at
 * completion with crypto.randomBytes(24) and is the only key; nothing else
 * about the call or the company is reachable from here.
 */
function createPublicRouter(deps) {
  const router = express.Router();

  router.get('/service-reports/:token', async (req, res) => {
    try {
      const { filename, pdf } = await service.renderPublicServiceReport(req.params.token, deps);
      res.set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${filename}"`,
        'Cache-Control': 'private, no-store',
        'X-Robots-Tag': 'noindex, nofollow',
        'Referrer-Policy': 'no-referrer',
      });
      return res.status(200).send(pdf);
    } catch (err) {
      if (err instanceof ServiceError) {
        return res.status(err.status).type('text/plain').send(err.status === 404 ? 'Service report not found.' : err.message);
      }
      // eslint-disable-next-line no-console
      console.error('[publicRoutes]', err);
      return res.status(500).type('text/plain').send('Could not create the service report.');
    }
  });

  router.get('/quotations/:token', async (req, res) => {
    try {
      const { filename, pdf } = await quotationService.renderPublicQuotation(req.params.token, deps);
      res.set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${filename}"`,
        'Cache-Control': 'private, no-store',
        'X-Robots-Tag': 'noindex, nofollow',
        'Referrer-Policy': 'no-referrer',
      });
      return res.status(200).send(pdf);
    } catch (err) {
      if (err instanceof ServiceError) {
        return res.status(err.status).type('text/plain').send(err.status === 404 ? 'Quotation not found.' : err.message);
      }
      // eslint-disable-next-line no-console
      console.error('[publicRoutes]', err);
      return res.status(500).type('text/plain').send('Could not create the quotation PDF.');
    }
  });

  /*
   * Owner request (31 Dec 2026): the client is sent their Delivery Challan
   * on WhatsApp as a link. The token authorises ONE challan number -- not
   * the project it belongs to and nothing else of the company's.
   */
  router.get('/delivery-challans/:token', async (req, res) => {
    try {
      const { filename, pdf } = await projectService.renderPublicDeliveryChallan(req.params.token, deps);
      res.set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${filename}"`,
        'Cache-Control': 'private, no-store',
        'X-Robots-Tag': 'noindex, nofollow',
        'Referrer-Policy': 'no-referrer',
      });
      return res.status(200).send(pdf);
    } catch (err) {
      if (err instanceof ServiceError) {
        return res.status(err.status).type('text/plain').send(err.status === 404 ? 'Delivery challan not found.' : err.message);
      }
      // eslint-disable-next-line no-console
      console.error('[publicRoutes]', err);
      return res.status(500).type('text/plain').send('Could not create the delivery challan PDF.');
    }
  });

  router.get('/projects/:token', async (req, res) => {
    try {
      const view = await portalService.publicProjectByToken(req.params.token, deps);
      /* A shared link is read by many people and the work moves on, so it is
         never cached: a client refreshing must see today's progress. */
      res.set('Cache-Control', 'private, no-store');
      res.json({ project: view });
    } catch (err) {
      const status = err instanceof ServiceError ? err.status || 400 : 500;
      res.status(status).json({ error: status === 500 ? 'Something went wrong.' : err.message });
    }
  });

  router.get('/projects/:token/photos/:photoId', async (req, res) => {
    try {
      const file = await portalService.publicProjectPhoto(req.params.token, req.params.photoId, deps);
      /* The same headers the signed-in portal serves a photograph with: it
         is still someone's site, and it is still never to be run as code. */
      res.setHeader('Content-Type', file.contentType);
      res.setHeader('Content-Disposition', `inline; filename="${file.filename}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      res.send(Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data));
    } catch (err) {
      const status = err instanceof ServiceError ? err.status || 404 : 500;
      res.status(status).json({ error: status === 500 ? 'Something went wrong.' : err.message });
    }
  });

  router.get('/amc-letters/:token', async (req, res) => {
    try {
      const { filename, pdf } = await amcDocumentService.renderPublicAmcLetter(req.params.token, deps);
      res.set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${filename}"`,
        'Cache-Control': 'private, no-store',
        'X-Robots-Tag': 'noindex, nofollow',
        'Referrer-Policy': 'no-referrer',
      });
      return res.status(200).send(pdf);
    } catch (err) {
      if (err instanceof ServiceError) {
        return res.status(err.status).type('text/plain').send(err.status === 404 ? 'AMC letter not found.' : err.message);
      }
      // eslint-disable-next-line no-console
      console.error('[publicRoutes]', err);
      return res.status(500).type('text/plain').send('Could not create the AMC letter.');
    }
  });

  return router;
}

module.exports = { createPublicRouter };
