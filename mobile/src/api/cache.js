/*
 * Read offline, write online -- the owner's choice of 27 Nov 2026.
 *
 * Every list the app reads is kept on the phone after a successful
 * fetch. With no signal the screen shows the last copy and says how old
 * it is; it never pretends to be live. Saving still needs a connection,
 * and the screens say so rather than queueing work that might fail
 * hours later.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

const PREFIX = 'mep.cache.';

export async function readCache(key) {
  try {
    const raw = await AsyncStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const { at, data } = JSON.parse(raw);
    return { at, data };
  } catch {
    return null;
  }
}

export async function writeCache(key, data) {
  try {
    await AsyncStorage.setItem(PREFIX + key, JSON.stringify({ at: Date.now(), data }));
  } catch {
    /* a full disk must not break the screen */
  }
}

export async function clearCache() {
  try {
    const keys = await AsyncStorage.getAllKeys();
    await AsyncStorage.multiRemove(keys.filter((k) => k.startsWith(PREFIX)));
  } catch { /* nothing to do */ }
}

/** "4 minutes ago", for the line that says how stale a screen is. */
export function ago(at) {
  if (!at) return '';
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}
