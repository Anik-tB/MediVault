import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { AppState, useColorScheme } from 'react-native';

import { get, patch, post, session, type Home, type Profile, type Settings } from './api';
import { auth, firebaseAuth, firebaseError, firebaseOn } from './firebase';
import { readToken, writeToken } from './store';
import { dark, light, type Colors } from './theme';

type SignUp = { fullName: string; email: string; phone: string; password: string };
type App = {
  ready: boolean; signedIn: boolean; c: Colors; isDark: boolean; settings: Settings; unread: number; cart: number; toast: { text: string; bad: boolean } | null;
  say: (text: string, bad?: boolean) => void; saveSettings: (change: Partial<Settings>) => Promise<void>; refresh: () => Promise<void>; setCart: (n: number) => void;
  signIn: (email: string, password: string) => Promise<void>; signUp: (data: SignUp) => Promise<void>; signOut: () => Promise<void>;
};
const Context = createContext<App | null>(null);
const START: Settings = { orderAlerts: true, stockAlerts: true, refillReminders: true, theme: 'system' };

export function AppProvider({ children }: PropsWithChildren) {
  const [ready, setReady] = useState(false), [signedIn, setSignedIn] = useState(false), [settings, setSettings] = useState(START);
  const [unread, setUnread] = useState(0), [cart, setCart] = useState(0), [toast, setToast] = useState<App['toast']>(null);
  const token = useRef<string | null>(null), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const system = useColorScheme(), isDark = settings.theme === 'system' ? system === 'dark' : settings.theme === 'dark';

  const say = useCallback((text: string, bad = false) => { clearTimeout(timer.current); setToast({ text, bad }); timer.current = setTimeout(() => setToast(null), bad ? 6000 : 3000); }, []);
  const refresh = useCallback(async () => { try { const h = await get<Home>('/dashboard'); setUnread(h.unread); setCart(h.cartItems); } catch { /* the screens show their own errors */ } }, []);
  const forget = useCallback(async () => { token.current = null; await writeToken(null); setSignedIn(false); setSettings(START); setUnread(0); setCart(0); }, []);

  useEffect(() => {
    session.token = async () => (firebaseOn ? ((await auth().currentUser?.getIdToken()) ?? null) : token.current);
    session.refused = () => { say('Please sign in again', true); void (firebaseOn ? firebaseAuth.signOut(auth()) : forget()); };
    if (firebaseOn) return firebaseAuth.onAuthStateChanged(auth(), (user) => { setSignedIn(Boolean(user)); setReady(true); if (!user) setSettings(START); });
    void readToken().then((value) => { token.current = value; setSignedIn(Boolean(value)); setReady(true); });
  }, [forget, say]);
  useEffect(() => {
    if (!signedIn) return;
    void refresh();
    get<{ settings: Settings }>('/settings').then((r) => setSettings(r.settings)).catch(() => {});
    const id = setInterval(() => { if (AppState.currentState === 'active') void refresh(); }, 60_000);
    return () => clearInterval(id);
  }, [signedIn, refresh]);

  const value = useMemo<App>(() => {
    const keep = async (answer: { token: string; profile: Profile }) => { token.current = answer.token; await writeToken(answer.token); setSignedIn(true); };
    return {
      ready, signedIn, isDark, c: isDark ? dark : light, settings, unread, cart, toast, say, refresh, setCart,
      saveSettings: async (change) => { const r = await patch<{ settings: Settings }>('/settings', change); setSettings(r.settings); },
      signIn: async (email, password) => {
        if (!firebaseOn) return keep(await post('/auth/login', { email, password }));
        try { await firebaseAuth.signInWithEmailAndPassword(auth(), email.trim(), password); } catch (e) { throw firebaseError(e); }
      },
      signUp: async (data) => {
        if (!firebaseOn) return keep(await post('/auth/register', data));
        try {
          const { user } = await firebaseAuth.createUserWithEmailAndPassword(auth(), data.email.trim(), data.password);
          await firebaseAuth.updateProfile(user, { displayName: data.fullName });
          await firebaseAuth.sendEmailVerification(user);
          await user.getIdToken(true);
        } catch (e) { throw firebaseError(e); }
        await patch('/profile', { fullName: data.fullName, phone: data.phone }).catch(() => {});
        say('We sent you an email. Please confirm your address.');
      },
      signOut: async () => { if (firebaseOn) { await firebaseAuth.signOut(auth()); return; } await post('/auth/logout').catch(() => {}); await forget(); },
    };
  }, [ready, signedIn, isDark, settings, unread, cart, toast, say, refresh, forget]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function useApp() {
  const value = useContext(Context);
  if (!value) throw new Error('useApp needs the AppProvider');
  return value;
}
