/*
 * Fails while any role still has a menu item with no real screen.
 *
 * The owner's requirement is "nothing should be left out", so that has
 * to be something the build checks, not something anybody claims. It
 * reads the BUILT table out of RootNavigator.js and the generated menu,
 * and reports per role what is still a placeholder.
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const nav = fs.readFileSync(path.join(root, 'src/nav/RootNavigator.js'), 'utf8');

const table = nav.match(/const BUILT = \{([\s\S]*?)\n\};/);
if (!table) {
  console.error('Could not find the BUILT table in src/nav/RootNavigator.js.');
  process.exit(1);
}
const built = new Set(
  [...table[1].matchAll(/^\s*([A-Za-z_][\w]*)\s*:/gm)].map((m) => m[1])
);

const menuSrc = fs.readFileSync(path.join(root, 'src/nav/menu.generated.js'), 'utf8');
const MENUS = JSON.parse(menuSrc.match(/export const MENUS = ([\s\S]*?);\n/)[1]);
const LABELS = JSON.parse(menuSrc.match(/export const ROLE_LABELS = ([\s\S]*?);\n/)[1]);

let missingTotal = 0;
const allMissing = new Set();
const lines = [];

for (const role of Object.keys(MENUS)) {
  const items = MENUS[role];
  const missing = items.filter((i) => !built.has(i.key));
  missing.forEach((m) => allMissing.add(`${m.key} (${m.label})`));
  missingTotal += missing.length;
  const mark = missing.length ? 'TODO' : 'ok  ';
  lines.push(
    `${mark}  ${(LABELS[role] || role).padEnd(22)} ${String(items.length - missing.length).padStart(2)}/${String(items.length).padEnd(2)} built` +
    (missing.length ? `   missing: ${missing.map((m) => m.key).join(', ')}` : '')
  );
}

console.log(lines.join('\n'));
console.log('');

if (missingTotal === 0) {
  console.log('Every menu item of every role opens a real screen.');
  process.exit(0);
}

console.log(`${allMissing.size} screens still to build:`);
for (const m of [...allMissing].sort()) console.log(`  - ${m}`);
console.log('');
console.log(`${missingTotal} menu placements across ${Object.keys(MENUS).length} roles still land on a placeholder.`);
process.exit(1);
