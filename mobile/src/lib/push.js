/*
 * Android notifications -- the real ones, in the tray and on the lock
 * screen, not the bell inside the app.
 *
 * The server side already exists (new-app/backend/src/services/
 * pushService.js, owner decision 21 Oct 2026): every notification it
 * writes is also sent to the phones of the people it concerns, through
 * the Expo push service. It resolves those people from the
 * notification's own targetRoles, so a phone that registers its token
 * starts receiving that role's notifications with no server change.
 *
 * All this file does is hold up the phone's end:
 *
 *   register()    after sign-in  -> POST   /api/push-devices
 *   unregister()  before sign-out -> DELETE /api/push-devices
 *
 * Neither is allowed to break the thing it is attached to. A phone with
 * notifications switched off, an emulator, or no network, must still
 * sign in and out normally -- so every failure here is swallowed and
 * reported through the returned value, never thrown.
 */
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { api } from '../api/client';

/* A notification that arrives while the app is open should still be
   seen -- Android does not show one for the app in the foreground
   unless it is told to. */
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

/* The channel the server names in every message it sends
   (channelId: 'default' in pushService.deliverNotification). Android 8
   and later drop a message whose channel does not exist. */
export async function ensureChannel() {
  if (Platform.OS !== 'android') return;
  try {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'Work updates',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#f52000',
      sound: 'default',
    });
  } catch { /* an older Android: there are no channels, and none is needed */ }
}

function projectId() {
  const c = Constants.expoConfig || {};
  return (c.extra && c.extra.eas && c.extra.eas.projectId)
    || (Constants.easConfig && Constants.easConfig.projectId)
    || null;
}

let current = null;   // the token this phone last registered
/*
 * What happened the last time this phone tried to register.
 *
 * Owner, 8 Dec 2026: "still don't receive notification in the mobile
 * app." Every failure in this file is swallowed on purpose -- a phone
 * with notifications off must still sign in -- but that left nobody,
 * him included, able to see WHY nothing arrives. The result is kept
 * here so the More screen can say it plainly.
 */
let lastResult = { ok: false, reason: 'not-tried' };

/** What the last register() came back with. Never throws. */
export function status() { return lastResult; }

/* The plain-English version of each reason, for the More screen. */
export function statusText(r) {
  const res = r || lastResult;
  if (res.ok) return 'On — this phone is registered';
  return {
    'not-tried': 'Not set up yet — sign out and in again',
    simulator: 'Not available on a simulator',
    denied: 'Off — Android permission was refused. Turn notifications on for MEP Projects in Android Settings, then sign out and in again.',
    'no-project-id': 'Not available in this build (no Expo project id)',
    'no-token': 'Android would not give this phone a notification token',
  }[res.reason] || `Off — ${res.reason}`;
}

/**
 * Ask for permission, get this phone's Expo token, and tell the server
 * it belongs to the signed-in user. Safe to call more than once.
 *
 * Returns { ok: true, token } or { ok: false, reason } -- never throws.
 */
export async function register() {
  try {
    /*
     * An iOS simulator genuinely cannot be given a push token. An
     * Android emulator can, as long as its system image carries Google
     * Play services -- which is how the app gets tested without a phone
     * in hand. Blocking both was too broad; only the one that cannot
     * work is refused, and an emulator without Play services simply
     * fails at getExpoPushTokenAsync below and is reported, not hidden.
     */
    if (!Device.isDevice && Platform.OS !== 'android') {
      lastResult = { ok: false, reason: 'simulator' };
      return lastResult;
    }
    await ensureChannel();

    const existing = await Notifications.getPermissionsAsync();
    let granted = existing.granted
      || existing.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;
    if (!granted && existing.canAskAgain !== false) {
      const asked = await Notifications.requestPermissionsAsync();
      granted = asked.granted;
    }
    if (!granted) { lastResult = { ok: false, reason: 'denied' }; return lastResult; }

    const id = projectId();
    if (!id) { lastResult = { ok: false, reason: 'no-project-id' }; return lastResult; }

    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: id });
    if (!token) { lastResult = { ok: false, reason: 'no-token' }; return lastResult; }

    await api.post('/api/push-devices', { token, platform: Platform.OS });
    current = token;
    lastResult = { ok: true, token };
    return lastResult;
  } catch (err) {
    lastResult = { ok: false, reason: (err && err.message) || 'failed' };
    return lastResult;
  }
}

/**
 * Send this phone one notification, straight through the Expo push
 * service, and report exactly what came back.
 *
 * This is the only way to tell the three possible failures apart from
 * the phone itself:
 *   - the phone never registered            -> says so before sending
 *   - Expo cannot reach Android for this app -> Expo answers with the
 *     reason, which is nearly always that the FCM V1 service account
 *     key has not been uploaded with `eas credentials`
 *   - everything works and the notification simply arrives
 *
 * It does not go through our server on purpose: that leg is already
 * proven by pushDelivery.test.js, and leaving it out means a test still
 * works when the server is unreachable.
 */
export async function sendTest() {
  if (!current) return { ok: false, detail: statusText() };
  try {
    const res = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        to: current,
        title: 'MEP Projects',
        body: 'Notifications are working on this phone.',
        channelId: 'default',
        sound: 'default',
      }),
    });
    const json = await res.json().catch(() => null);
    const d = json && json.data;
    if (d && d.status === 'ok') return { ok: true, detail: 'Sent. It should appear in a moment.' };
    const err = (d && (d.message || d.details?.error))
      || (json && json.errors && json.errors[0] && json.errors[0].message)
      || `Expo answered ${res.status}`;
    return { ok: false, detail: err };
  } catch (err) {
    return { ok: false, detail: (err && err.message) || 'Could not reach the notification service.' };
  }
}

/**
 * Stop this phone receiving the signed-out user's notifications. Must
 * run while the auth token is still set, so sign-out calls it first.
 */
export async function unregister() {
  const token = current;
  current = null;
  if (!token) return { ok: false, reason: 'not-registered' };
  try {
    await api.delBody('/api/push-devices', { token });
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: (err && err.message) || 'failed' };
  }
}

export function registeredToken() { return current; }

/* ------------------------------------------------------------------ *
 * Tapping a notification
 *
 * The path -> screen rule lives in notificationPath.js, which imports
 * nothing from the phone, so it can be tested on its own.
 * ------------------------------------------------------------------ */
export { resolveTarget } from './notificationPath';

/** The path of the notification that started the app, if one did. */
export async function pathFromColdStart() {
  try {
    const res = await Notifications.getLastNotificationResponseAsync();
    const p = res && res.notification.request.content.data
      && res.notification.request.content.data.path;
    return typeof p === 'string' ? p : null;
  } catch { return null; }
}

/** Calls back with the path each time a notification is tapped. */
export function onNotificationTapped(fn) {
  const sub = Notifications.addNotificationResponseReceivedListener((res) => {
    const p = res && res.notification.request.content.data
      && res.notification.request.content.data.path;
    if (typeof p === 'string') fn(p);
  });
  return () => { try { sub.remove(); } catch { /* already gone */ } };
}
