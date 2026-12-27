import * as Google from 'expo-auth-session/providers/google';
import * as WebBrowser from 'expo-web-browser';
import { useEffect } from 'react';
import { Platform } from 'react-native';

import { errorText } from './api';
import { auth, firebaseAuth, firebaseError, google } from './firebase';
import { Button, Row } from './ui';

WebBrowser.maybeCompleteAuthSession();
const { GoogleAuthProvider, signInWithCredential, signInWithPopup } = firebaseAuth;

export function GoogleButton({ onError }: { onError: (text: string) => void }) {
  return Platform.OS === 'web' ? (
    <Row><Button kind="plain" title="Continue with Google" onPress={() => signInWithPopup(auth(), new GoogleAuthProvider()).catch((e) => onError(errorText(firebaseError(e))))} /></Row>
  ) : <Native onError={onError} />;
}
function Native({ onError }: { onError: (text: string) => void }) {
  const [request, response, open] = Google.useIdTokenAuthRequest({ ...google, selectAccount: true });
  useEffect(() => {
    if (response?.type !== 'success') return;
    const token = response.params.id_token || response.authentication?.idToken;
    signInWithCredential(auth(), GoogleAuthProvider.credential(token)).catch((e) => onError(errorText(firebaseError(e))));
  }, [response, onError]);
  return <Row><Button kind="plain" title="Continue with Google" disabled={!request} onPress={() => open()} /></Row>;
}
