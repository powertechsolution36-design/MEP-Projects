/*
 * The phone's menu is GENERATED from the web app's own menuConfig.js.
 *
 * Owner's standing rule (27 Nov 2026): "keep it as it is in the web app."
 * Retyping the menu here would let the two drift the first time somebody
 * edits the website, so nothing is retyped -- this reads
 * new-app/frontend/src/nav/menuConfig.js, calls its own menuForRole(),
 * and writes src/nav/menu.generated.js. Run it before every start and
 * every build (see the prestart script in package.json).
 *
 * The one exception is src/nav/phoneOnly.js: the handful of items the
 * owner asked for on the phone and not on the website. Every entry
 * there says who asked and why, and check-menu-parity.js reads the same
 * file, so the two menus are still proved to agree everywhere else.
 *
 * What is NOT generated is the placement: which of a role's items are
 * bottom tabs and which fall into More. That is a design decision and
 * lives in src/nav/placement.js -- but check-menu-parity.js proves the
 * placement covers exactly what the web app offers, no more, no less.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const WEB = path.resolve(__dirname, '../../new-app/frontend/src/nav/menuConfig.js');
const PHONE_ONLY = require('../src/nav/phoneOnly');
const OUT = path.resolve(__dirname, '../src/nav/menu.generated.js');

function loadWebMenu() {
  if (!fs.existsSync(WEB)) {
    throw new Error(
      'Cannot find the web app menu at ' + WEB +
      '\nThe mobile app is generated from it and must sit beside new-app/.'
    );
  }
  const src = fs.readFileSync(WEB, 'utf8').replace(/export /g, '');
  const mod = { exports: {} };
  // eslint-disable-next-line no-new-func
  new Function('module', 'exports', src + ';module.exports={menuForRole,ROLE_LABELS,MENUS};')(mod, {});
  return mod.exports;
}

function build() {
  const { menuForRole, ROLE_LABELS, MENUS } = loadWebMenu();
  const roles = Object.keys(MENUS);
  const menus = {};
  for (const role of roles) {
    const fromWeb = menuForRole(role);
    /* The phone-only items, appended after the website's own, and never
       a duplicate of one the website already gives this role. */
    const have = new Set(fromWeb.map((i) => i[0]));
    const extra = (PHONE_ONLY[role] || []).filter(([key]) => !have.has(key));
    menus[role] = [...fromWeb, ...extra].map(([key, label, routePath]) => ({
      key,
      // The web label carries an emoji glyph; the phone draws its own
      // icons, so the text is kept and the glyph dropped.
      label: String(label).replace(/^[^\p{L}\p{N}]+/u, '').trim(),
      path: routePath,
    }));
  }
  const body = `/* GENERATED FILE -- do not edit.
 * Written by scripts/generate-menu.js from
 * new-app/frontend/src/nav/menuConfig.js on ${new Date().toISOString().slice(0, 10)}.
 * Change the web app's menu, then run: npm run menu
 */
export const ROLE_LABELS = ${JSON.stringify(ROLE_LABELS, null, 2)};

export const MENUS = ${JSON.stringify(menus, null, 2)};

export function menuForRole(role) {
  return MENUS[role] || [];
}
`;
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, body);
  const total = roles.reduce((n, r) => n + menus[r].length, 0);
  const onlyHere = roles.reduce((n, r) => n + (PHONE_ONLY[r] || []).length, 0);
  console.log(
    `menu.generated.js written — ${roles.length} roles, ${total} items` +
    (onlyHere ? ` (${onlyHere} of them phone-only, see src/nav/phoneOnly.js)` : '')
  );
}

build();
