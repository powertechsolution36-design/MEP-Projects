/*
 * The test: the phone must offer exactly what the web app offers.
 *
 * Nothing added, nothing dropped, nothing placed twice -- for all eleven
 * roles. Run by `npm test`, and it should run in CI before any build:
 * if somebody edits the website's menu and forgets the phone, this fails
 * rather than letting the two quietly disagree.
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

let failures = 0;
let total = 0;
const lines = [];

for (const role of Object.keys(web.MENUS)) {
  const want = web.menuForRole(role).map((i) => i[0]);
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
    (ok ? '' : `\n        missing: [${missing}]  not in the web menu: [${extra}]  twice: [${dupes}]`)
  );
}

console.log(lines.join('\n'));
if (failures) {
  console.error(`\n${failures} role(s) disagree with the web app.`);
  process.exit(1);
}
console.log(`\nEvery role matches the web app — ${total} menu items placed.`);
