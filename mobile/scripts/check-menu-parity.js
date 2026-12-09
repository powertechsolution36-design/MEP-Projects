/*
 * The test: the phone must offer exactly what the web app offers, plus
 * the few items src/nav/phoneOnly.js declares and nothing else.
 *
 * Nothing added, nothing dropped, nothing placed twice -- for all eleven
 * roles. Run by `npm test`, and it should run in CI before any build:
 * if somebody edits the website's menu and forgets the phone, this fails
 * rather than letting the two quietly disagree.
 *
 * phoneOnly.js is the owner's own list of deliberate differences (8 Dec
 * 2026). It is read here rather than switched off, so an item that
 * appears on the phone WITHOUT being declared there still fails, and a
 * declaration that duplicates something the website already gives the
 * role fails too -- a stale entry left behind after the website catches
 * up is a bug, not a harmless leftover.
 */
'use strict';

const fs = require('fs');
const path = require('path');

function read(file, exportsLine) {
  const src = fs.readFileSync(file, 'utf8').replace(/export /g, '');
  const mod = { exports: {} };
  // eslint-disable-next-line no-new-func
  new Function('module', 'exports', src + exportsLine)(mod, {});
  return mod.exports;
}

const web = read(
  path.resolve(__dirname, '../../new-app/frontend/src/nav/menuConfig.js'),
  ';module.exports={menuForRole,ROLE_LABELS,MENUS};'
);
const place = read(
  path.resolve(__dirname, '../src/nav/placement.js'),
  ';module.exports={TABS,tabKeys};'
);
const phoneOnly = require('../src/nav/phoneOnly');

let failures = 0;
let total = 0;
const lines = [];

let stale = [];

for (const role of Object.keys(web.MENUS)) {
  const fromWeb = web.menuForRole(role).map((i) => i[0]);
  /* A phone-only entry the website has since gained is no longer a
     difference -- it is a duplicate, and the entry should be deleted. */
  const declared = (phoneOnly[role] || []).map((i) => i[0]);
  for (const key of declared) {
    if (fromWeb.includes(key)) stale.push(`${role}: ${key}`);
  }
  const want = [...fromWeb, ...declared.filter((k) => !fromWeb.includes(k))];
  const tabs = place.tabKeys(role);
  const more = want.filter((k) => !tabs.includes(k));
  const placed = [...tabs, ...more];

  const missing = want.filter((k) => !placed.includes(k));
  const extra = placed.filter((k) => !want.includes(k));
  const dupes = placed.filter((k, i) => placed.indexOf(k) !== i);

  total += want.length;
  const ok = !missing.length && !extra.length && !dupes.length;
  if (!ok) failures += 1;
  lines.push(
    `${ok ? 'ok  ' : 'FAIL'}  ${(web.ROLE_LABELS[role] || role).padEnd(22)}` +
    `${String(want.length).padStart(2)} items  ${(place.TABS[role] || []).length} tabs + ${more.length} in More` +
    ((phoneOnly[role] || []).length ? `  (+${(phoneOnly[role] || []).length} phone-only)` : '') +
    (ok ? '' : `\n        missing: [${missing}]  not in the web menu: [${extra}]  twice: [${dupes}]`)
  );
}

console.log(lines.join('\n'));
if (stale.length) {
  console.error(
    '\nphoneOnly.js lists items the website now gives these roles anyway.' +
    '\nDelete them from src/nav/phoneOnly.js:\n  ' + stale.join('\n  ')
  );
  process.exit(1);
}
if (failures) {
  console.error(`\n${failures} role(s) disagree with the web app.`);
  process.exit(1);
}
const extras = Object.values(phoneOnly).reduce((n, list) => n + list.length, 0);
console.log(
  `\nEvery role matches the web app — ${total} menu items placed` +
  (extras ? `, including ${extras} the owner asked for on the phone only.` : '.')
);
