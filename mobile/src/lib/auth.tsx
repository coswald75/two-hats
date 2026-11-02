import * as SecureStore from 'expo-secure-store';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Platform } from 'react-native';
import { request } from './api';

const KEY = 'two-hats-man-token';

// expo-secure-store has no web version. Expo web is only for development and screenshots.
const tokenStore = {
  get: () => (Platform.OS === 'web' ? Promise.resolve(localStorage.getItem(KEY)) : SecureStore.getItemAsync(KEY)),
  set: (token: string) => (Platform.OS === 'web' ? Promise.resolve(localStorage.setItem(KEY, token)) : SecureStore.setItemAsync(KEY, token)),
  clear: () => (Platform.OS === 'web' ? Promise.resolve(localStorage.removeItem(KEY)) : SecureStore.deleteItemAsync(KEY)),
};

interface Auth {
  ready: boolean;
  token: string | null;
  signIn: (email: string, passcode: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** The Worker refused the token: forget it and go back to sign-in. */
  expire: () => void;
}

const AuthContext = createContext<Auth | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [token, setToken] = useState<string | null>(null);

  useEffect(() => {
    tokenStore.get().then(setToken, () => setToken(null)).finally(() => setReady(true));
  }, []);

  const signIn = useCallback(async (email: string, passcode: string) => {
    const session = await request<{ token: string }>('sign-in', null, { email, passcode });
    await tokenStore.set(session.token);
    setToken(session.token);
  }, []);

  const expire = useCallback(() => {
    setToken(null);
    tokenStore.clear().catch(() => {});
  }, []);

  const signOut = useCallback(async () => {
    if (token) await request('sign-out', token, {}).catch(() => {});
    expire();
  }, [token, expire]);

  const value = useMemo(() => ({ ready, token, signIn, signOut, expire }), [ready, token, signIn, signOut, expire]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error('useAuth needs AuthProvider');
  return auth;
}
