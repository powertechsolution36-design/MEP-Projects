/*
 * Who is signed in, and the token that proves it.
 *
 * The token goes in the device keystore (expo-secure-store), not in
 * ordinary storage: it is the key to the whole company's data. The
 * user record beside it is ordinary storage, so the app can draw the
 * right menu before the network answers.
 */
import { createContext, useContext, useEffect, useMemo, useState, useCallback } from 'react';
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { api, setToken, onSignedOut } from '../api/client';
import { clearCache } from '../api/cache';
import * as push from '../lib/push';

const TOKEN_KEY = 'mep.token';
const USER_KEY = 'mep.user';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  /* Kept in state as well as the keystore so a screen that must do its
     own fetch -- the CSV exports -- can send the header itself. */
  const [token, setTokenState] = useState(null);
  const [starting, setStarting] = useState(true);
  const [error, setError] = useState('');

  const signOut = useCallback(async () => {
    /* While the session is still valid, so the call is authenticated.
       push.unregister() never throws, so a phone that cannot reach the
       server still signs out. */
    await push.unregister();
    setToken(null);
    setTokenState(null);
    setUser(null);
    await SecureStore.deleteItemAsync(TOKEN_KEY).catch(() => {});
    await AsyncStorage.removeItem(USER_KEY).catch(() => {});
    await clearCache();
  }, []);

  /* A 401 from anywhere means the session is over. */
  useEffect(() => { onSignedOut(() => { signOut(); }); }, [signOut]);

  /* On launch: take the stored session, show it at once, then confirm
     it with the server. No signal means the app still opens. */
  useEffect(() => {
    (async () => {
      try {
        const stored = await SecureStore.getItemAsync(TOKEN_KEY);
        if (!stored) return;
        setToken(stored);
        setTokenState(stored);
        const cached = await AsyncStorage.getItem(USER_KEY);
        if (cached) setUser(JSON.parse(cached));
        try {
          const me = await api.get('/api/auth/me');
          if (me && me.user) {
            setUser(me.user);
            await AsyncStorage.setItem(USER_KEY, JSON.stringify(me.user));
          }
          push.register();
        } catch (err) {
          /* offline: keep the cached user, the API layer signs out on 401 */
          if (!err.offline && err.status === 401) await signOut();
        }
      } finally {
        setStarting(false);
      }
    })();
  }, [signOut]);

  const signIn = useCallback(async (username, password) => {
    setError('');
    const res = await api.post('/api/auth/login', { username, password });
    const tok = res && (res.token || (res.data && res.data.token));
    const who = res && (res.user || (res.data && res.data.user));
    if (!tok) throw new Error('The server did not return a session.');
    setToken(tok);
    setTokenState(tok);
    await SecureStore.setItemAsync(TOKEN_KEY, tok);
    if (who) {
      setUser(who);
      await AsyncStorage.setItem(USER_KEY, JSON.stringify(who));
    } else {
      const me = await api.get('/api/auth/me');
      setUser(me.user);
      await AsyncStorage.setItem(USER_KEY, JSON.stringify(me.user));
    }
    /* Android notifications. Asking for permission and registering the
       token must never hold up or fail a sign-in, so this is not
       awaited for its result and cannot throw. */
    push.register();
  }, []);

  const value = useMemo(
    () => ({ user, role: user && user.role, token, starting, error, setError, signIn, signOut }),
    [user, token, starting, error, signIn, signOut]
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const v = useContext(AuthContext);
  if (!v) throw new Error('useAuth must be used inside AuthProvider');
  return v;
}
