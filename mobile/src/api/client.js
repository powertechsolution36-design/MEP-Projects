/*
 * One way in and out of the server. Same REST API the web app uses --
 * no second backend, no duplicated rules.
 */
import Constants from 'expo-constants';

const BASE =
  (Constants.expoConfig && Constants.expoConfig.extra && Constants.expoConfig.extra.apiBaseUrl) ||
  'https://mep-projects.spereon.codes';

let token = null;
let onUnauthorised = null;

export function setToken(value) { token = value || null; }
export function onSignedOut(fn) { onUnauthorised = fn; }
export const baseUrl = BASE;

/**
 * A failed call throws an Error carrying `status` and, where the server
 * gave one, the server's own message -- the phone should never invent
 * its own wording for a rule the server enforces.
 */
async function request(method, path, body, { timeout = 20000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  let res;
  try {
    res = await fetch(BASE + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    const e = new Error(
      err.name === 'AbortError'
        ? 'The server took too long to answer.'
        : 'No connection.'
    );
    e.offline = true;
    throw e;
  }
  clearTimeout(timer);

  let payload = null;
  try { payload = await res.json(); } catch { payload = null; }

  if (res.status === 401 && onUnauthorised) onUnauthorised();
  if (!res.ok) {
    /* This API answers with { error: "<message>" }; a few places use
       { error: { message } }. Take either, never invent our own. */
    const raw = payload && payload.error;
    const e = new Error(
      (typeof raw === 'string' && raw) ||
      (raw && raw.message) ||
      (payload && payload.message) ||
      `Request failed (${res.status})`
    );
    e.code = (raw && raw.code) || (payload && payload.code) || '';
    e.status = res.status;
    throw e;
  }
  return payload;
}

export const api = {
  get: (p, o) => request('GET', p, undefined, o),
  post: (p, b, o) => request('POST', p, b, o),
  put: (p, b, o) => request('PUT', p, b, o),
  patch: (p, b, o) => request('PATCH', p, b, o),
  del: (p, o) => request('DELETE', p, undefined, o),
  /* DELETE that carries a body. Only /api/push-devices needs it: the
     server identifies the phone by the token in the body, not by a
     path segment. */
  delBody: (p, b, o) => request('DELETE', p, b, o),
};
