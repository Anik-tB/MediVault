import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Image, Linking, Platform, View } from 'react-native';

import { API, day, del, errorText, get, post, request, session, type Cart, type Prescription } from '@/lib/api';
import { useApp } from '@/lib/app';
import { Ask, Badge, Button, Card, Empty, Input, Notice, Row, Screen, Sheet, T, useData, Waiting } from '@/lib/ui';

type Picked = { uri: string; name: string; type: string; size?: number };
const STATE = { pending: ['In review', 'warn'], approved: ['Approved', 'good'], rejected: ['Not accepted', 'danger'], outdated: ['No longer valid', 'plain'] } as const;
export default function Prescriptions() {
  const { say, setCart } = useApp(), router = useRouter();
  const [picked, setPicked] = useState<Picked | null>(null), [text, setText] = useState(''), [who, setWho] = useState(''), [problem, setProblem] = useState(''), [asking, setAsking] = useState<Prescription | null>(null), [view, setView] = useState<{ uri: string; headers?: Record<string, string> } | null>(null);
  const { data, error, reload, refreshing, pull } = useData(() => get<{ prescriptions: Prescription[] }>('/prescriptions').then((r) => r.prescriptions));
  const take = (p: Picked) => { setProblem(p.size && p.size > 8 * 1024 * 1024 ? 'This file is larger than 8 MB. Please take a smaller photo.' : ''); setPicked(p); };
  const photo = async (camera: boolean) => {
    if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) return say('Please allow the camera in the settings of your phone', true);
    const r = camera ? await ImagePicker.launchCameraAsync({ quality: 0.7 }) : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 });
    const a = r.assets?.[0];
    if (a) take({ uri: a.uri, name: a.fileName || 'prescription.jpg', type: a.mimeType || 'image/jpeg', size: a.fileSize });
  };
  const pdf = async () => { const a = (await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/*'], copyToCacheDirectory: true })).assets?.[0]; if (a) take({ uri: a.uri, name: a.name, type: a.mimeType || 'application/pdf', size: a.size }); };
  const send = async () => {
    if (!picked) return;
    try {
      const form = new FormData();
      if (Platform.OS === 'web') form.append('prescription', await (await fetch(picked.uri)).blob(), picked.name);
      else form.append('prescription', { uri: picked.uri, name: picked.name, type: picked.type } as unknown as Blob);
      if (who.trim()) form.append('patientName', who.trim());
      if (text.trim()) form.append('medicinesText', text.trim());
      await request('POST', '/prescriptions', form);
      setPicked(null); setText(''); setWho(''); say('Sent. The pharmacist will look at it.'); await reload();
    } catch (e) { setProblem(errorText(e)); }
  };
  const open = async (p: Prescription) => {
    const headers = { Authorization: `Bearer ${await session.token()}` }, uri = `${API}/prescriptions/${p.id}/file`;
    if (Platform.OS !== 'web') return p.fileType === 'application/pdf' ? say('This is a PDF. Please open it on a computer.', true) : setView({ uri, headers });
    try { const r = await fetch(uri, { headers }); if (!r.ok) throw new Error('The file is not available'); const url = URL.createObjectURL(await r.blob()); if (p.fileType === 'application/pdf') await Linking.openURL(url); else setView({ uri: url }); } catch (e) { say(errorText(e), true); }
  };
  const toCart = async (p: Prescription) => { try { const cart = await post<Cart>(`/prescriptions/${p.id}/to-cart`); setCart(cart.items.reduce((s, i) => s + i.quantity, 0)); router.push('/cart'); } catch (e) { say(errorText(e), true); } };
  return (
    <Screen title="Prescriptions" pull={pull} refreshing={refreshing}>
      <Card><T size={17} bold>Send a prescription</T><T soft>Photograph the whole page in good light. Only you and the pharmacy can see it.</T>
        {Platform.OS !== 'web' ? <Row><Button icon="camera" title="Take a photo" onPress={() => photo(true)} /></Row> : null}
        <Row><Button kind="plain" icon="image" title="Photos" onPress={() => photo(false)} /><Button kind="plain" icon="file" title="File or PDF" onPress={pdf} /></Row></Card>
      {!data ? <Waiting error={error} retry={reload} /> : !data.length ? <Empty icon="file-text" title="No prescriptions yet" /> : data.map((p) => (
        <Card key={p.id}>
          <Row><View style={{ flex: 1 }}><T bold>{p.number}</T><T size={13} soft>Sent {day(p.createdAt)}{p.doctorName ? ` · ${p.doctorName}` : ''}</T></View><Badge text={STATE[p.status][0]} tone={STATE[p.status][1]} /></Row>
          {p.note ? <Notice tone={p.status === 'rejected' ? 'danger' : 'info'} title="From the pharmacist">{p.note}</Notice> : null}
          {p.items.map((i) => <Row key={i.medicineId} style={{ alignItems: 'flex-start' }}><View style={{ flex: 1 }}><T>{i.name}</T>{i.directions ? <T size={13} soft>{i.directions}</T> : null}</View><T size={14} soft>{i.left} of {i.allowed} packs left</T></Row>)}
          {p.status === 'approved' && p.validUntil ? <T size={13} soft>Valid until {day(p.validUntil)}</T> : null}
          {p.status === 'approved' && p.items.some((i) => i.left) ? <Row><Button icon="shopping-bag" title="Put them in the cart" onPress={() => toCart(p)} /></Row> : null}
          <Row>{p.hasFile ? <Button kind="plain" icon="eye" title="View" onPress={() => open(p)} /> : null}<Button kind="plain" icon="trash-2" title="Delete" onPress={() => setAsking(p)} /></Row>
        </Card>))}
      {picked ? <Sheet title="Check and send" onClose={() => setPicked(null)}>
        {picked.type.startsWith('image/') ? <Image source={{ uri: picked.uri }} style={{ width: '100%', height: 260, borderRadius: 14 }} resizeMode="contain" accessibilityLabel="The chosen photo" /> : <Badge text={picked.name} tone="info" />}
        <T soft>Can you read the name, the date and every medicine?</T>
        <Input label="Whose prescription is it? (optional)" placeholder="Only if it is not yours" value={who} onChangeText={setWho} maxLength={150} />
        <Input label="Which medicines do you need? (optional)" value={text} onChangeText={setText} multiline maxLength={1000} />
        {problem ? <Notice tone="danger">{problem}</Notice> : null}
        <Row><Button title="Send to the pharmacy" icon="send" onPress={send} /></Row></Sheet> : null}
      {view ? <Sheet title="Prescription" onClose={() => { if (view.uri.startsWith('blob:')) URL.revokeObjectURL(view.uri); setView(null); }}><Image source={view} style={{ width: '100%', height: 480 }} resizeMode="contain" accessibilityLabel="Prescription" /></Sheet> : null}
      {asking ? <Ask title={`Delete ${asking.number}?`} text="The picture is removed from the server for good." yes="Delete" onClose={() => setAsking(null)} onYes={async () => { try { say((await del(`/prescriptions/${asking.id}`)).message); } catch (e) { say(errorText(e), true); } setAsking(null); await reload(); }} /> : null}
    </Screen>
  );
}
