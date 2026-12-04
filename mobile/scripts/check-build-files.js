/*
 * Files app.json points at must actually be there, or the build fails
 * after it has already been queued -- and builds are not free.
 *
 * google-services.json is the one that bites: Android push needs it,
 * it must be the Firebase Android app whose package name matches this
 * app's, and it is NOT the file in the repository root (that one is
 * for com.mepprojects.app, a different package).
 */
'use strict';
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const cfg = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8')).expo;
const problems = [];

function must(rel, why) {
  if (!rel) return;
  const p = path.join(root, rel);
  if (!fs.existsSync(p)) problems.push([rel, why]);
  return fs.existsSync(p) ? p : null;
}

must(cfg.icon, 'app.json expo.icon');
must(cfg.splash && cfg.splash.image, 'app.json expo.splash.image');
must(cfg.android && cfg.android.adaptiveIcon && cfg.android.adaptiveIcon.foregroundImage, 'app.json expo.android.adaptiveIcon.foregroundImage');
must(cfg.android && cfg.android.adaptiveIcon && cfg.android.adaptiveIcon.monochromeImage, 'app.json expo.android.adaptiveIcon.monochromeImage');
for (const p of cfg.plugins || []) {
  if (Array.isArray(p) && p[0] === 'expo-notifications' && p[1] && p[1].icon) {
    must(p[1].icon, 'app.json expo-notifications icon');
  }
}

const gsRel = cfg.android && cfg.android.googleServicesFile;
const gs = must(gsRel, 'app.json expo.android.googleServicesFile — Android notifications cannot work without it');
if (gs) {
  let pkgs = [];
  try {
    const j = JSON.parse(fs.readFileSync(gs, 'utf8'));
    pkgs = (j.client || []).map((c) => c.client_info.android_client_info.package_name);
  } catch (err) {
    problems.push([gsRel, 'is not readable JSON: ' + err.message]);
  }
  const want = cfg.android && cfg.android.package;
  if (pkgs.length && !pkgs.includes(want)) {
    problems.push([gsRel, `is for ${pkgs.join(', ')}, but this app is ${want}. Add an Android app for ${want} in the Firebase project and download that file.`]);
  }
}

if (!problems.length) {
  console.log('Every file app.json points at is present, and google-services.json matches the package.');
  process.exit(0);
}
console.log('check-build-files: the build would fail, or notifications would not work\n');
for (const [f, why] of problems) console.log(`  ${f}\n      ${why}`);
console.log('\nFix these before spending a build.');
process.exit(1);
