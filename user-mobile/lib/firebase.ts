import AsyncStorage from '@react-native-async-storage/async-storage';
import * as firebaseAuth from '@firebase/auth';
import { getApp, getApps, initializeApp } from 'firebase/app';
import { Platform } from 'react-native';

const config = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY, authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID, appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID,
};
export const google = {
  webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID, androidClientId: process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID, iosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID,
};
export const firebaseOn = Boolean(config.apiKey && config.projectId);
export const googleOn = firebaseOn && Boolean(Platform.OS === 'web' || (Platform.OS === 'ios' ? google.iosClientId : google.androidClientId));

let made: firebaseAuth.Auth | null = null;
export function auth() {
  if (made) return made;
  const app = getApps().length ? getApp() : initializeApp(config);
  try {
    // Exists only in the React Native build of the package, so its types do not know it.
    const persistence = (firebaseAuth as unknown as { getReactNativePersistence?: (s: unknown) => firebaseAuth.Persistence }).getReactNativePersistence;
    made = Platform.OS === 'web' || !persistence ? firebaseAuth.getAuth(app) : firebaseAuth.initializeAuth(app, { persistence: persistence(AsyncStorage) });
  } catch { made = firebaseAuth.getAuth(app); }
  return made;
}
const TEXT: Record<string, string> = {
  'auth/email-already-in-use': 'There is already an account with this email address.', 'auth/invalid-credential': 'Email or password is incorrect.', 'auth/user-not-found': 'Email or password is incorrect.', 'auth/wrong-password': 'Email or password is incorrect.',
  'auth/invalid-email': 'Enter a valid email address.', 'auth/weak-password': 'Please use a stronger password.', 'auth/too-many-requests': 'Too many attempts. Please wait a moment.', 'auth/network-request-failed': 'Please check your internet connection.',
  'auth/account-exists-with-different-credential': 'This email address uses another way to sign in.', 'auth/popup-closed-by-user': 'The Google window was closed.',
};
export const firebaseError = (error: unknown) => new Error(TEXT[(error as { code?: string })?.code ?? ''] ?? 'The sign-in did not work. Please try again.');
export { firebaseAuth };
