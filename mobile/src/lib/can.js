/*
 * Who is allowed to do what.
 *
 * These lists are copied from the server's own services -- they are
 * not a guess and not a second opinion. The server still refuses
 * anything it should; this exists so the app does not offer a button
 * that is going to come back "You do not have permission", which is
 * what a Manager got when the Quotations screen showed him a New
 * button he could never use.
 *
 * If a list here and the server ever disagree, the server wins and
 * this file is the thing that is wrong.
 */
const PM = ['hvac_pm', 'solar_pm', 'mep_pm'];

const RULES = {
  // quotationService.js
  'quotation.view':    ['super', 'admin', 'sales', 'finance', ...PM],
  'quotation.edit':    ['super', 'admin', 'sales', 'finance', ...PM],
  'quotation.create':  ['super', 'admin', 'sales', 'finance'],
  'quotation.delete':  ['super', 'admin'],

  // enquiryService.js -- MANAGE_ROLES, which also gates viewing
  'enquiry.view':      ['sales', 'admin', 'solar_pm'],
  'enquiry.manage':    ['sales', 'admin', 'solar_pm'],

  // salesOrderService.js
  'salesOrder.create': ['sales', 'admin'],
  'salesOrder.edit':   ['sales', 'admin', ...PM],
  'salesOrder.close':  ['finance', 'admin'],

  // paymentService.js
  'payment.ledger':    ['finance', 'admin'],
  'payment.raise':     [...PM, 'admin'],

  // contractService.js
  'contract.manage':   ['admin', 'service_mgr', 'solar_pm'],
  'contract.payment':  ['admin', 'service_mgr', 'finance'],

  // serviceCallService.js
  'service.manage':    ['admin', 'service_mgr', 'solar_pm'],

  // inventoryService.js
  'inventory.manage':  ['inventory', 'admin'],
  /* Owner request (8 Dec 2026): "add issue material for each login
     except finance and sales." Issuing only -- the rest of the store
     is still inventory and admin. */
  'inventory.issue':   ['inventory', 'admin', 'solar_pm', 'hvac_pm', 'mep_pm', 'engineer', 'service_mgr', 'service_eng'],

  // projectService.js
  'project.assign':    ['admin', 'sales'],
  /* projectRoutes: listing Managers is admin or sales only. */
  'project.managers':  ['admin', 'sales'],
  'project.manage':    ['admin', ...PM],

  // userRoutes / companyRoutes
  'user.manage':       ['super', 'admin'],
  'company.manage':    ['super'],
  'company.profile':   ['super', 'admin'],
  'customer.review':   ['admin', 'service_mgr'],
  'checklist.manage':  ['admin', ...PM],
  'task.assign':       ['admin', 'super', ...PM, 'service_mgr'],
};

export function can(role, what) {
  const list = RULES[what];
  if (!list) return true;              // nothing said: let the server decide
  return list.includes(role);
}

export default can;
