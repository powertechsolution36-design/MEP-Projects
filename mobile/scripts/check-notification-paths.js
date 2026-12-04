/*
 * Tapping an Android notification must open the right screen, for the
 * role that was notified -- and must open nothing at all for a role
 * that is not allowed to see it.
 *
 * The paths below are the ones the server really sends: every `push:
 * { path }` in new-app/backend/src/services, plus the "/notifications"
 * fallback deliverNotification() uses when a notification names none.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');

function loadModule(file, extra = '') {
  const src = fs.readFileSync(path.join(root, file), 'utf8')
    .replace(/export default [a-zA-Z]+;?/g, '')
    .replace(/export (const|function)/g, '$1');
  const ctx = { module: { exports: {} }, console };
  vm.createContext(ctx);
  vm.runInContext(src + extra, ctx);
  return ctx.module.exports;
}

const { resolveTarget } = loadModule('src/lib/notificationPath.js', ';module.exports={resolveTarget};');
const { MENUS } = loadModule('src/nav/menu.generated.js', ';module.exports={MENUS};');

/* path, the role that gets it, and the menu key it must open.
   null = this role has no such screen, so nothing should open. */
const CASES = [
  ['/projects/abc123',       'admin',       'projects',   'abc123'],
  ['/projects/abc123',       'hvac_pm',     'projects',   'abc123'],
  ['/service-calls/sc9',     'admin',       'service',    'sc9'],
  ['/service-calls/sc9',     'service_mgr', 'service',    'sc9'],
  ['/service-calls/sc9',     'engineer',    'myservice',  'sc9'],
  ['/service-calls/sc9',     'service_eng', 'myservice',  'sc9'],
  ['/service-calls/sc9',     'finance',     null,         null],
  ['/my-material',           'engineer',    'mymaterial', null],
  ['/inventory/returns',     'inventory',   'invreturn',  null],
  ['/inventory/returns',     'admin',       'invreturn',  null],
  ['/notifications',         'admin',       null,         null],
  ['/payments',              'finance',     'payments',   null],
  ['/payments',              'engineer',    null,         null],
  ['/enquiries/won',         'sales',       'won',        null],
  ['/enquiries/e1',          'sales',       'enquiries',  'e1'],
  ['/sales-orders/closing',  'admin',       'soclosing',  null],
  ['/projects/abc123?x=1',   'admin',       'projects',   'abc123'],
  ['/projects/',             'admin',       'projects',   null],
  ['not-a-path',             'admin',       null,         null],
  ['',                       'admin',       null,         null],
];

const bad = [];
for (const [p, role, wantKey, wantId] of CASES) {
  const menu = MENUS[role];
  if (!menu) { bad.push(`no such role: ${role}`); continue; }
  const got = resolveTarget(p, menu);
  const gotKey = got ? got.key : null;
  const gotId = got ? got.openId : null;
  if (gotKey !== wantKey || gotId !== wantId) {
    bad.push(`${role} tapping "${p}" -> ${gotKey}/${gotId}, expected ${wantKey}/${wantId}`);
  }
}

/* Longest match really wins: /enquiries/won must not fall back to
   /enquiries just because that is listed first. */
const sales = MENUS.sales;
if (sales && sales.some((m) => m.key === 'won')) {
  const r = resolveTarget('/enquiries/won', sales);
  if (!r || r.key !== 'won') bad.push('longest-match: /enquiries/won did not beat /enquiries');
}

if (bad.length) {
  console.log('check-notification-paths: wrong screen');
  bad.forEach((b) => console.log('  ' + b));
  process.exit(1);
}
console.log(`Notification taps open the right screen — ${CASES.length} paths across ${new Set(CASES.map((c) => c[1])).size} roles.`);
