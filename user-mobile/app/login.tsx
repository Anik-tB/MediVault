import { Feather } from '@expo/vector-icons';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { errorText, post } from '@/lib/api';
import { useApp } from '@/lib/app';
import { auth, firebaseAuth, firebaseError, firebaseOn, googleOn } from '@/lib/firebase';
import { GoogleButton } from '@/lib/google';
import { Button, Card, Input, Notice, Row, T } from '@/lib/ui';

type Mode = 'in' | 'up' | 'reset';
export default function Login() {
  const { c, signIn, signUp } = useApp(), space = useSafeAreaInsets();
  const [mode, setMode] = useState<Mode>('in'), [email, setEmail] = useState(''), [password, setPassword] = useState(''), [fullName, setName] = useState(''), [phone, setPhone] = useState(''), [code, setCode] = useState('');
  const [error, setError] = useState(''), [note, setNote] = useState(''), [show, setShow] = useState(false);
  const change = (next: Mode) => { setMode(next); setError(''); setNote(''); setPassword(''); };
  const submit = async () => {
    setError(''); setNote('');
    try {
      if (!email.trim()) throw new Error('Please enter your email address');
      if (mode === 'in') return await signIn(email, password);
      if (mode === 'reset' && firebaseOn) {
        try { await firebaseAuth.sendPasswordResetEmail(auth(), email.trim()); } catch (e) { if ((e as { code?: string }).code !== 'auth/user-not-found') throw firebaseError(e); }
        return setNote('If there is an account with this address, an email with a link is on the way.');
      }
      if (password.length < 10) throw new Error('Please use a password of at least 10 characters');
      if (mode === 'up') { if (!fullName.trim()) throw new Error('Please enter your name'); return await signUp({ fullName, email, phone, password }); }
      const r = await post('/auth/reset', { email, code, password }); change('in'); setNote(r.message);
    } catch (e) { setError(errorText(e)); }
  };
  const withPassword = !(mode === 'reset' && firebaseOn);
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 20, paddingTop: 24 + space.top, paddingBottom: 24 + space.bottom, gap: 18, width: '100%', maxWidth: 480, alignSelf: 'center' }}>
        <View style={{ alignItems: 'center', gap: 8 }}><View style={{ backgroundColor: c.primary, borderRadius: 20, padding: 15 }}><Feather name="plus" size={30} color={c.onPrimary} /></View><T size={28} bold>MediVault</T><T soft>Your medicines, ready when you come.</T></View>
        <Card style={{ padding: 20, gap: 14 }}>
          <T size={20} bold accessibilityRole="header">{mode === 'in' ? 'Sign in' : mode === 'up' ? 'Create an account' : 'New password'}</T>
          {mode === 'reset' && !firebaseOn ? <Notice>Ask at the pharmacy for a reset code. They check who you are and give you a code for one hour.</Notice> : null}
          {error ? <Notice tone="danger">{error}</Notice> : null}{note ? <Notice tone="good">{note}</Notice> : null}
          {mode === 'up' ? <Input label="Full name" value={fullName} onChangeText={setName} autoComplete="name" /> : null}
          <Input label="Email address" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" inputMode="email" />
          {mode === 'up' ? <Input label="Phone (optional)" value={phone} onChangeText={setPhone} autoComplete="tel" keyboardType="phone-pad" /> : null}
          {mode === 'reset' && !firebaseOn ? <Input label="Reset code" value={code} onChangeText={setCode} autoCapitalize="characters" autoCorrect={false} placeholder="XXXX-XXXX-XXXX" /> : null}
          {withPassword ? <Input label={mode === 'reset' ? 'New password' : 'Password'} hint={mode === 'in' ? undefined : 'At least 10 characters'} value={password} onChangeText={setPassword} secureTextEntry={!show} autoCapitalize="none" autoComplete={mode === 'in' ? 'current-password' : 'new-password'} onSubmitEditing={submit} /> : null}
          {withPassword ? <T size={14} bold color={c.primary} accessibilityRole="button" onPress={() => setShow(!show)}>{show ? 'Hide the password' : 'Show the password'}</T> : null}
          <Row><Button title={mode === 'in' ? 'Sign in' : mode === 'up' ? 'Create my account' : firebaseOn ? 'Send me the link' : 'Save the password'} onPress={submit} /></Row>
          {googleOn && mode !== 'reset' ? <GoogleButton onError={setError} /> : null}
        </Card>
        <View style={{ alignItems: 'center', gap: 14 }}>
          {mode !== 'in' ? <T bold color={c.primary} accessibilityRole="button" onPress={() => change('in')}>I have an account</T> : <><T bold color={c.primary} accessibilityRole="button" onPress={() => change('up')}>Create an account</T><T bold color={c.primary} accessibilityRole="button" onPress={() => change('reset')}>I forgot my password</T></>}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
