import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Feather } from '@expo/vector-icons';

import { del, errorText, get, patch, post, taka, type Cart, type CartItem, type Order, type Prescription } from '@/lib/api';
import { useApp } from '@/lib/app';
import { Badge, Button, Card, Empty, Findings, IconButton, Input, Notice, Row, Screen, T, useData, Waiting } from '@/lib/ui';

export default function CartScreen() {
  const { c, say, setCart } = useApp(), router = useRouter();
  const [agreed, setAgreed] = useState(''), [note, setNote] = useState(''), [problem, setProblem] = useState(''), [busy, setBusy] = useState(false);
  const { data, setData, error, reload, refreshing, pull } = useData(async () => { const [cart, rx] = await Promise.all([get<Cart>('/cart'), get<{ prescriptions: Prescription[] }>('/prescriptions')]); return { cart, rx: rx.prescriptions }; });
  const show = (cart: Cart) => { if (data) setData({ ...data, cart }); setCart(cart.items.reduce((s, i) => s + i.quantity, 0)); setProblem(''); };
  const act = async (run: () => Promise<Cart>) => { if (busy) return; setBusy(true); try { show(await run()); } catch (e) { say(errorText(e), true); } finally { setBusy(false); } };
  const change = (i: CartItem, quantity: number) => act(() => (quantity < 1 ? del<Cart>(`/cart/${i.id}`) : patch<Cart>(`/cart/${i.id}`, { quantity })));
  if (!data) return <Screen title="Cart"><Waiting error={error} retry={reload} /></Screen>;
  const { cart, rx } = data, key = cart.findings.map((f) => f.message).join('|'), severe = cart.findings.some((f) => f.severity === 'severe');
  const usable = rx.find((p) => p.status === 'approved') ?? rx.find((p) => p.status === 'pending');
  const order = async () => {
    try {
      const r = await post<{ order: Order }>('/orders', { acknowledged: agreed === key && Boolean(key), note });
      setCart(0); setNote(''); setAgreed(''); setProblem(''); say(`${r.order.number} was sent to the pharmacy`); router.push('/orders'); void reload();
    } catch (e) { setProblem(errorText(e)); void reload(); }
  };
  return (
    <Screen title="Cart" pull={pull} refreshing={refreshing}>
      {!cart.items.length ? <Empty icon="shopping-bag" title="Your cart is empty"><Row><Button title="Search medicines" onPress={() => router.push('/medicines')} /></Row></Empty> : <>
        {cart.items.map((i) => <Card key={i.id}>
          <Row style={{ alignItems: 'flex-start' }}><View style={{ flex: 1, gap: 3 }}><T size={16} bold>{i.name}</T><T size={13} soft>{[taka(i.price), i.packSize].filter(Boolean).join(' · ')}</T></View><T bold>{taka(i.price * i.quantity)}</T></Row>
          <Row><View style={{ flex: 1, flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>{i.rx ? <Badge text="Prescription" tone="info" /> : null}{i.problem ? <Badge text={i.problem} tone="danger" /> : null}</View>
            <IconButton icon={i.quantity > 1 ? 'minus' : 'trash-2'} label={i.quantity > 1 ? `One less of ${i.name}` : `Remove ${i.name}`} disabled={busy} onPress={() => change(i, i.quantity - 1)} /><T size={17} bold style={{ minWidth: 28, textAlign: 'center' }}>{i.quantity}</T><IconButton icon="plus" label={`One more of ${i.name}`} disabled={busy || i.quantity >= i.max} onPress={() => change(i, i.quantity + 1)} /></Row>
        </Card>)}
        <Findings items={cart.findings} />
        {cart.findings.length && !severe ? <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: agreed === key }} onPress={() => setAgreed(agreed === key ? '' : key)} style={{ flexDirection: 'row', gap: 12, alignItems: 'center', minHeight: 44 }}><Feather name={agreed === key ? 'check-square' : 'square'} size={24} color={c.primary} /><T style={{ flex: 1 }}>I have read this and will ask the pharmacist if I am unsure.</T></Pressable> : null}
        {cart.needsPrescription ? usable ? <Notice tone={usable.status === 'approved' ? 'good' : 'info'} title={`Prescription ${usable.number}`}>{usable.status === 'approved' ? 'It is approved. We check that it covers this order.' : 'The pharmacist still has to look at it. You can order now; the order waits until then.'}</Notice> : <Notice tone="warn" title="A prescription is needed"><T size={14}>Send a photo of it before you order.</T><Row><Button kind="plain" icon="camera" title="Send a prescription" onPress={() => router.push('/prescriptions')} /></Row></Notice> : null}
        <Input label="Note to the pharmacy (optional)" value={note} onChangeText={setNote} maxLength={500} multiline />
        <Card><Row><T soft style={{ flex: 1 }}>Medicines</T><T>{taka(cart.subtotal)}</T></Row><Row><T soft style={{ flex: 1 }}>VAT {cart.vatPercent} %</T><T>{taka(cart.vat)}</T></Row><Row><T size={18} bold style={{ flex: 1 }}>Total</T><T size={18} bold>{taka(cart.total)}</T></Row><T size={13} soft>You pay when you pick it up.</T></Card>
        {problem ? <Notice tone="danger">{problem}</Notice> : null}
        <Row><Button title="Order for pickup" icon="check" disabled={severe || cart.items.some((i) => i.problem) || (cart.needsPrescription && !usable) || (cart.findings.length > 0 && agreed !== key)} onPress={order} /></Row>
      </>}
    </Screen>
  );
}
