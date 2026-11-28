/*
 * The app's picklists must be the server's picklists.
 *
 * This exists because three of them were not, and every one would have
 * been a 400 the user could do nothing about:
 *   - "Segment" offered the site-type list (Residential, Commercial...)
 *     when the server wants a division (HVAC, Solar, MEP, AMC)
 *   - the unit list offered "Lot", which the server refuses, and left
 *     out "Roll", which it expects
 *   - the gas type was free text against a fixed list
 *
 * It reads the frozen lists out of the backend's services and compares
 * them with the app's own constants of the same name.
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const SERVICES = path.join(root, '../new-app/backend/src/services');

/* app constant -> the backend list it has to match */
const PAIRS = [
  { app: 'SEGMENTS',        server: 'VALID_SEGMENTS',   file: 'enquiryService.js' },
  { app: 'UNITS',           server: 'UNITS',            file: 'inventoryService.js' },
  { app: 'ADJUSTMENTS',     server: 'ADJUSTMENT_TYPES', file: 'inventoryService.js' },
  { app: 'ITEM_GROUPS',     server: 'ITEM_GROUPS',      file: 'inventoryService.js' },
  { app: 'GAS_TYPES',       server: 'GAS_TYPES',        file: 'serviceCallService.js' },
  { app: 'MODES',           server: 'PAYMENT_MODES',    file: 'contractService.js' },
];

function listFrom(src, name) {
  const re = new RegExp(`${name}\\s*=\\s*(?:Object\\.freeze\\()?\\[([^\\]]*)\\]`);
  const m = src.match(re);
  if (!m) return null;
  return m[1]
    .split(',')
    .map((x) => x.trim().replace(/^['"]|['"]$/g, ''))
    .filter(Boolean);
}

function appSources() {
  const files = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.js$/.test(e.name)) files.push(p);
    }
  })(path.join(root, 'src'));
  return files;
}

const files = appSources();
let problems = 0;
let checked = 0;

for (const pair of PAIRS) {
  const serverPath = path.join(SERVICES, pair.file);
  if (!fs.existsSync(serverPath)) continue;
  const want = listFrom(fs.readFileSync(serverPath, 'utf8'), pair.server);
  if (!want) continue;

  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    const got = listFrom(src, `const ${pair.app}`);
    if (!got) continue;
    checked++;
    const missing = want.filter((x) => !got.includes(x));
    const extra = got.filter((x) => !want.includes(x));
    if (!missing.length && !extra.length) continue;
    problems++;
    console.log(`${path.relative(root, f)}  ${pair.app}`);
    console.log(`   the server (${pair.server}) accepts: ${want.join(', ')}`);
    if (extra.length) console.log(`   the app offers, the server refuses: ${extra.join(', ')}`);
    if (missing.length) console.log(`   the server accepts, the app never offers: ${missing.join(', ')}`);
  }
}

console.log(`\nPicklists compared with the server: ${checked}`);
if (problems) {
  console.log(`${problems} would be refused on save.`);
  process.exit(1);
}
console.log('Every picklist matches the server.');
