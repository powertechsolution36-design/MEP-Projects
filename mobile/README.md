# MEP Projects — Android app

A native Android app (React Native / Expo) for the MEP Projects system.
It is a **separate app** from everything else in this repo: the Expo app at
the repo root, `v2`, `v3`, `MEP_PROJECTS_PWA` and the `new-app` web
frontend are untouched and keep working as they do today.

## What it talks to

The same backend as the web app — `new-app/backend`. No new API, no new
database. The base URL lives in `app.json` under `expo.extra.apiBaseUrl`.

## Menus stay in step with the website, by construction

The phone menu is **generated** from the web app's own menu file
(`new-app/frontend/src/nav/menuConfig.js`):

```
npm run menu     # regenerate src/nav/menu.generated.js
npm test         # fail if any role's menu differs from the website
```

`npm test` runs the parity check: for all 11 roles it compares the
website's menu against what the phone places in tabs and in **More**. A
missing, extra or duplicated item fails with exit code 1. `prestart`
regenerates the menu, so `npm start` can never run a stale one.

Add a menu item on the website → run `npm run menu` → it appears on the
phone. Nothing to edit by hand.

## Running it

```
cd mobile
npm install
npm start          # Expo dev server; press 'a' for Android
```

## Building an installable APK

Requires an Expo account (free). First time only:

```
npm install -g eas-cli
eas login
eas build:configure
```

Then:

```
eas build --platform android --profile preview
```

`preview` produces an **APK** you can download and install straight on the
phone. `production` produces an AAB for the Play Store. The build runs on
Expo's servers; the link to the APK appears when it finishes.

## Layout

```
src/
  api/        client.js (fetch + typed errors + offline flag), cache.js
  auth/       AuthContext.js — token in SecureStore, user in AsyncStorage
  nav/        placement.js (which items are tabs per role),
              menu.generated.js (generated — do not edit),
              RootNavigator.js (tabs built at runtime from the two above)
  components/ BrandMark (the spinning-gear logo), Loading, NavIcon, BrandBar
  screens/    SplashScreen, LoginScreen, HomeScreen, MoreScreen,
              PlaceholderScreen
scripts/      generate-menu.js, check-menu-parity.js
assets/       icon, adaptive foreground (87%), monochrome, splash mark
```

## Offline behaviour

Reads are cached and shown with an "Offline — showing N minutes ago"
note when the network is unavailable. Writes require a connection; they
are not queued.

## Status

Sign-in, the role-driven tabs, the dashboard and the full menu are in
place. Every other menu item opens a named placeholder screen, so the app
is navigable end to end; those screens get built one by one.
