/*
 * Every module the app imports must be a declared dependency, and must
 * be in the lockfile.
 *
 * This exists because a build was lost to exactly that: the signature
 * pad imported react-native-view-shot, the package.json that reached
 * the repository did not list it, and EAS -- which installs from the
 * lockfile and nothing else -- could not resolve it. It bundled fine
 * on a machine that happened to have it installed already, which is
 * the worst kind of green.
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const declared = new Set([
  ...Object.keys(pkg.dependencies || {}),
  ...Object.keys(pkg.devDependencies || {}),
]);

/* Shipped inside React Native / the JS runtime, never declared. */
const BUILT_IN = new Set(['react', 'react-native', 'react/jsx-runtime']);

function packageOf(spec) {
  if (spec.startsWith('@')) return spec.split('/').slice(0, 2).join('/');
  return spec.split('/')[0];
}

const used = new Map();   // package -> the files that import it
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { walk(p); continue; }
    if (!/\.(js|jsx)$/.test(e.name)) continue;
    const src = fs.readFileSync(p, 'utf8');
    const specs = [
      ...[...src.matchAll(/^\s*import\s[^'"]*['"]([^'"]+)['"]/gm)].map((m) => m[1]),
      ...[...src.matchAll(/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]),
    ];
    for (const spec of specs) {
      if (spec.startsWith('.') || spec.startsWith('/')) continue;
      const name = packageOf(spec);
      if (BUILT_IN.has(name) || BUILT_IN.has(spec)) continue;
      const list = used.get(name) || [];
      list.push(path.relative(root, p));
      used.set(name, list);
    }
  }
})(path.join(root, 'src'));

/* The lockfile is what the build server actually installs from. */
let locked = new Set();
const lockPath = path.join(root, 'package-lock.json');
if (fs.existsSync(lockPath)) {
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  locked = new Set(
    Object.keys(lock.packages || {})
      .filter((k) => k.startsWith('node_modules/'))
      .map((k) => k.replace(/^node_modules\//, ''))
  );
} else {
  console.log('No package-lock.json — the build server would resolve versions itself.');
}

const undeclared = [];
const unlocked = [];
for (const [name, files] of [...used].sort()) {
  if (!declared.has(name)) undeclared.push([name, files]);
  else if (locked.size && !locked.has(name)) unlocked.push([name, files]);
}

console.log(`Packages imported by src: ${used.size}`);
console.log(`Declared in package.json: ${used.size - undeclared.length}`);
console.log(`Present in the lockfile:  ${used.size - undeclared.length - unlocked.length}\n`);

if (!undeclared.length && !unlocked.length) {
  console.log('Every import is declared and locked.');
  process.exit(0);
}

for (const [name, files] of undeclared) {
  console.log(`  MISSING from package.json: ${name}`);
  console.log(`      imported by ${[...new Set(files)].join(', ')}`);
  console.log(`      fix: npx expo install ${name}`);
}
for (const [name, files] of unlocked) {
  console.log(`  MISSING from package-lock.json: ${name}`);
  console.log(`      imported by ${[...new Set(files)].join(', ')}`);
  console.log('      fix: npm install   (then commit the lockfile)');
}
console.log('\nThe build server installs from the lockfile. This would fail the Bundle JavaScript phase.');
process.exit(1);
