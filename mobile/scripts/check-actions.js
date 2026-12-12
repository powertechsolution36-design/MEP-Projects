/*
 * Compares what the web app's server can do with what this app does.
 *
 * Three things are checked, and any of them fails the build:
 *   1. every action we claim points at an endpoint the server has,
 *      with the same HTTP method (this is what catches a POST sent to
 *      a PATCH route -- it happened twice);
 *   2. the screen named against each action really makes that call;
 *   3. nothing the server offers is unaccounted for -- it is either
 *      done, or listed with a reason for not doing it on a phone.
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const ROUTES_DIR = path.join(root, '../new-app/backend/src/routes');

/* Routers whose writes are not part of the staff app. */
/*
 * itemName left this list on 3 Dec 2026: the item library used to be a
 * background convenience with nothing on the phone, and is now a screen
 * of its own that edits and deletes, so its writes are audited like the
 * rest.
 */
const SKIP = new Set(['portal', 'public', 'auth', 'formDraft', 'notification', 'dashboard']);

/* routerFile -> the path segment it is mounted at */
const MOUNT = {
  amcDocument: 'amc-documents', checklistTemplate: 'checklist-templates', client: 'clients',
  company: 'companies', contract: 'contracts', customerAccount: 'customer-accounts',
  dailyTask: 'daily-tasks', enquiry: 'enquiries', inventory: 'inventory', payment: 'payments',
  paymentTermTemplate: 'payment-term-templates', project: 'projects', quotation: 'quotations',
  quotationTemplate: 'quotation-templates', salesOrder: 'sales-orders', serviceCall: 'service-calls',
  subscription: 'subscriptions', user: 'users', itemName: 'item-names',
  push: 'push-devices',
  // Who is doing what (owner request, 12 Dec 2026). Read-only, so it
  // offers nothing this check counts -- but the table must still know
  // the file, or the check stops rather than quietly skipping it.
  team: 'team',
};

/** A path as segments, with every parameter reduced to ':' so
 *  /:id and /:quotationId and /${x.id} all compare equal. */
function shape(p) {
  return p
    .replace(/\$\{[^}]*\}/g, ':')
    .split('/')
    .filter(Boolean)
    .map((s) => (s.startsWith(':') ? ':' : s))
    .join('/');
}

/* ---- 1. what the server offers ---- */
const server = [];
for (const file of fs.readdirSync(ROUTES_DIR).filter((f) => f.endsWith('Routes.js'))) {
  const base = file.replace('Routes.js', '');
  if (SKIP.has(base)) continue;
  const mount = MOUNT[base];
  if (!mount) {
    console.error(`check-actions: ${file} is not in the MOUNT table — add it.`);
    process.exit(1);
  }
  const src = fs.readFileSync(path.join(ROUTES_DIR, file), 'utf8');
  for (const m of src.matchAll(/router\.(post|put|patch|delete)\(\s*\n?\s*'([^']*)'/g)) {
    server.push({
      method: m[1].toUpperCase(),
      path: `/api/${mount}${m[2]}`.replace(/\/$/, ''),
      shape: shape(`/api/${mount}${m[2]}`),
    });
  }
}
const serverKeys = new Set(server.map((r) => `${r.method} ${r.shape}`));

/* ---- 2. what we say we do ---- */
const manifestSrc = fs.readFileSync(path.join(root, 'src/lib/serverActions.js'), 'utf8');
const actions = [...manifestSrc.matchAll(
  /\{\s*method:\s*'([A-Z]+)',\s*path:\s*'([^']+)',\s*screen:\s*'([^']+)',\s*does:\s*'([^']*)'/g
)].map((m) => ({ method: m[1], path: m[2], screen: m[3], does: m[4], shape: shape(m[2]) }));

const excused = [...manifestSrc.matchAll(/\{\s*path:\s*'([^']+)',\s*why:/g)].map((m) => shape(m[1]));

/* ---- 3. what the code actually calls ---- */
const callsByFile = {};
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.js')) {
      const src = fs.readFileSync(p, 'utf8');
      const list = [];
      for (const m of src.matchAll(/api\.(post|put|patch|delBody|del)\(\s*[`'"]([^`'"]+)/g)) {
        list.push({
          method: m[1].startsWith('del') ? 'DELETE' : m[1].toUpperCase(),
          shape: shape(m[2]),
          raw: m[2],
        });
      }
      /* A screen may build the path from a variable (the categories
         screen switches between two endpoints). Record the literal
         fragments too, so such a call can still be matched. */
      const frags = [...src.matchAll(/'(\/api\/[a-z-]+(?:\/[a-z-]+)*)'/g)].map((m) => m[1]);
      /* Methods used anywhere in the file, including calls whose URL is
         built from a variable rather than written out. */
      const methods = new Set(
        [...src.matchAll(/api\.(post|put|patch|delBody|del)\(/g)]
          .map((m) => (m[1].startsWith('del') ? 'DELETE' : m[1].toUpperCase()))
      );
      callsByFile[path.basename(p, '.js')] = { list, frags, methods, src };
    }
  }
})(path.join(root, 'src'));

/* ---- the three checks ---- */
const problems = [];

for (const a of actions) {
  if (!serverKeys.has(`${a.method} ${a.shape}`)) {
    const other = server.filter((r) => r.shape === a.shape).map((r) => r.method);
    problems.push(
      other.length
        ? `${a.method} ${a.path} — the server has this as ${other.join('/')}, not ${a.method}  (${a.screen}: ${a.does})`
        : `${a.method} ${a.path} — no such endpoint on the server  (${a.screen}: ${a.does})`
    );
    continue;
  }
  const file = callsByFile[a.screen];
  if (!file) { problems.push(`${a.path} — names screen ${a.screen}, which does not exist`); continue; }
  const direct = file.list.some((c) => c.method === a.method && c.shape === a.shape);
  /* built-from-a-variable fallback: the method must appear in the file
     and some literal fragment must be a prefix of the claimed path */
  const indirect =
    file.methods.has(a.method) &&
    file.frags.some((f) => a.path.startsWith(f));
  if (!direct && !indirect) {
    problems.push(`${a.method} ${a.path} — ${a.screen}.js does not make this call  (${a.does})`);
  }
}

const done = new Set(actions.map((a) => a.shape));
const excusedSet = new Set(excused);
const missing = server.filter((r) => !done.has(r.shape) && !excusedSet.has(r.shape));

/* ---- report ---- */
const total = server.length;
const covered = total - missing.length;
console.log(`Server writes:   ${total}`);
console.log(`In the app:      ${actions.length}`);
console.log(`Deliberately not: ${excused.length}`);
console.log(`Still missing:   ${missing.length}`);
console.log(`Accounted for:   ${covered}/${total}\n`);

if (problems.length) {
  console.log('BROKEN — these would fail against the real server:');
  for (const p of problems) console.log(`  ✗ ${p}`);
  console.log('');
}

if (missing.length) {
  const by = {};
  for (const r of missing) {
    const area = r.path.split('/')[2];
    (by[area] = by[area] || []).push(`${r.method} ${r.path}`);
  }
  console.log('NOT IN THE APP YET:');
  for (const a of Object.keys(by).sort()) {
    console.log(`  ${a} (${by[a].length})`);
    for (const x of by[a]) console.log(`      ${x}`);
  }
  console.log('');
}

if (problems.length) { console.log('Fix the broken calls above.'); process.exit(1); }
if (missing.length) { console.log(`${missing.length} web-app actions are still not on the phone.`); process.exit(1); }
console.log('Everything the web app can do, the app can do.');
