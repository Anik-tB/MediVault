// Loaded only when the server offers Google sign-in.
import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';

const env = import.meta.env;
export async function googleToken() {
  if (!env.VITE_FIREBASE_API_KEY) throw new Error('Google sign-in is not set up in this portal');
  const auth = getAuth(initializeApp({ apiKey: env.VITE_FIREBASE_API_KEY, authDomain: env.VITE_FIREBASE_AUTH_DOMAIN, projectId: env.VITE_FIREBASE_PROJECT_ID, appId: env.VITE_FIREBASE_APP_ID }, `mv-${Date.now()}`));
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const { user } = await signInWithPopup(auth, provider);
  const token = await user.getIdToken();
  await signOut(auth); // the portal keeps its own, shorter session
  return token;
}
