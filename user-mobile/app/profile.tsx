import { useState } from 'react';
import { Platform, Share, Switch } from 'react-native';

import { del, errorText, get, patch, post, type Profile, type Settings } from '@/lib/api';
import { useApp } from '@/lib/app';
import { Badge, Button, Card, Chips, Input, Notice, Row, Screen, Sheet, T, useData, Waiting } from '@/lib/ui';

type Data = { profile: Profile; knownAllergies: string[] };
const BLOOD = [['', 'Unknown'], ['A+', 'A+'], ['A-', 'A−'], ['B+', 'B+'], ['B-', 'B−'], ['AB+', 'AB+'], ['AB-', 'AB−'], ['O+', 'O+'], ['O-', 'O−']] as const;
const SWITCHES: [keyof Omit<Settings, 'theme'>, string][] = [['orderAlerts', 'Orders and prescriptions'], ['stockAlerts', 'A medicine is back in stock'], ['refillReminders', 'A medicine is running out']];
export default function ProfileScreen() {
  const { c, settings, saveSettings, say, signOut } = useApp();
  const [form, setForm] = useState<Profile | null>(null), [known, setKnown] = useState<string[]>([]), [sheet, setSheet] = useState<'password' | 'delete' | null>(null), [a, setA] = useState(''), [b, setB] = useState(''), [problem, setProblem] = useState('');
  const { data, error, reload } = useData(async () => { const r = await get<Data>('/profile'); setForm((f) => f ?? r.profile); setKnown(r.knownAllergies); return r; });
  if (!data || !form) return <Screen title="Profile" back><Waiting error={error} retry={reload} /></Screen>;
  const set = (change: Partial<Profile>) => setForm({ ...form, ...change });
  const guard = async (run: () => Promise<void>) => { try { await run(); } catch (e) { say(errorText(e), true); } };
  const open = (s: typeof sheet) => { setA(''); setB(''); setProblem(''); setSheet(s); };
  const save = () => guard(async () => { const r = await patch<Data & { message: string }>('/profile', { fullName: form.fullName, phone: form.phone, bloodGroup: form.bloodGroup, allergies: form.allergies }); setForm(r.profile); setKnown(r.knownAllergies); say(r.message); });
  const take = () => guard(async () => {
    const text = JSON.stringify(await get<object>('/my-data'), null, 2);
    if (Platform.OS !== 'web') { await Share.share({ title: 'My MediVault data', message: text }); return; }
    const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); link.download = 'medivault-my-data.json'; link.click();
  });
  return (
    <Screen title="Profile and settings" back>
      <Card style={{ gap: 14 }}><T size={17} bold>About you</T>
        <Input label="Full name" value={form.fullName} onChangeText={(v) => set({ fullName: v })} autoComplete="name" /><Input label="Phone" value={form.phone} onChangeText={(v) => set({ phone: v })} keyboardType="phone-pad" autoComplete="tel" /><T size={13} soft>{form.email}</T>
        <T size={13} bold soft>Blood group</T><Chips label="Blood group" value={form.bloodGroup} onChange={(v) => set({ bloodGroup: v })} options={BLOOD} /></Card>
      <Card style={{ gap: 12 }}><T size={17} bold>Allergies</T><T soft>Every order is checked against this list. Separate them with a comma, or write “none”.</T>
        <Input label="Allergies to medicines" placeholder="Penicillin, NSAIDs" value={form.allergies} onChangeText={(v) => set({ allergies: v })} multiline maxLength={500} />
        {known.length ? <Row style={{ flexWrap: 'wrap', gap: 6 }}><T size={13} soft>We watch for:</T>{known.map((k) => <Badge key={k} text={k} tone="danger" />)}</Row> : null}<Row><Button title="Save" onPress={save} /></Row></Card>
      <Card><T size={17} bold>Notifications</T>{SWITCHES.map(([key, label]) => <Row key={key} style={{ minHeight: 44 }}><T style={{ flex: 1 }}>{label}</T><Switch accessibilityLabel={label} value={settings[key]} onValueChange={(v) => guard(() => saveSettings({ [key]: v }))} trackColor={{ true: c.primary, false: c.border }} /></Row>)}</Card>
      <Card><T size={17} bold>Colours</T><Chips label="Colours" value={settings.theme} onChange={(theme) => guard(() => saveSettings({ theme }))} options={[['system', 'Like the phone'], ['light', 'Light'], ['dark', 'Dark']]} /></Card>
      <Card><T size={17} bold>Account</T>{form.builtInPassword ? <Row><Button kind="plain" icon="lock" title="Change the password" onPress={() => open('password')} /></Row> : null}<Row><Button kind="plain" icon="download" title="Take my data along" onPress={take} /></Row><Row><Button kind="plain" icon="log-out" title="Sign out" onPress={signOut} /></Row><Row><Button kind="danger" icon="trash-2" title="Delete my account" onPress={() => open('delete')} /></Row></Card>
      {sheet === 'password' ? <Sheet title="Change the password" onClose={() => setSheet(null)}>{problem ? <Notice tone="danger">{problem}</Notice> : null}<Input label="Current password" value={a} onChangeText={setA} secureTextEntry autoComplete="current-password" /><Input label="New password" hint="At least 10 characters" value={b} onChangeText={setB} secureTextEntry autoComplete="new-password" /><Row><Button title="Save" onPress={async () => { try { say((await post('/auth/password', { currentPassword: a, newPassword: b })).message); setSheet(null); } catch (e) { setProblem(errorText(e)); } }} /></Row></Sheet> : null}
      {sheet === 'delete' ? <Sheet title="Delete the account?" onClose={() => setSheet(null)}><T>Your profile, your prescriptions and their pictures are deleted for good. The pharmacy keeps the sold medicines without your name.</T>{problem ? <Notice tone="danger">{problem}</Notice> : null}<Input label={`Type ${form.email} to confirm`} value={a} onChangeText={setA} autoCapitalize="none" autoCorrect={false} /><Row><Button kind="danger" title="Delete for good" disabled={a.trim() !== form.email} onPress={async () => { try { say((await del('/account', { confirm: a.trim() })).message); await signOut(); } catch (e) { setProblem(errorText(e)); } }} /></Row></Sheet> : null}
    </Screen>
  );
}
