import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { del, errorText, get, post, request, taka, type Cart, type Medicine } from '@/lib/api';
import { useApp } from '@/lib/app';
import { Badge, Button, Card, Chips, Empty, IconButton, Input, Row, Screen, Sheet, T, useData, Waiting } from '@/lib/ui';

export default function Medicines() {
  const { say, setCart } = useApp();
  const [typed, setTyped] = useState(''), [search, setSearch] = useState(''), [category, setCategory] = useState('All'), [open, setOpen] = useState<Medicine | null>(null), [n, setN] = useState(1), [watching, setWatching] = useState<number[]>([]);
  useEffect(() => { const id = setTimeout(() => setSearch(typed.trim()), 300); return () => clearTimeout(id); }, [typed]);
  const { data, error, reload, refreshing, pull } = useData(async () => {
    const [list, watches] = await Promise.all([get<{ medicines: Medicine[]; categories: string[] }>(`/medicines?search=${encodeURIComponent(search)}&category=${encodeURIComponent(category)}`), get<{ medicineIds: number[] }>('/watches')]);
    setWatching(watches.medicineIds); return list;
  }, `${search}|${category}`);
  const act = async (run: () => Promise<void>) => { try { await run(); } catch (e) { say(errorText(e), true); } };
  const add = (m: Medicine, quantity: number) => act(async () => {
    const cart = await post<Cart>('/cart', { medicineId: m.id, quantity });
    setCart(cart.items.reduce((s, i) => s + i.quantity, 0)); setOpen(null);
    const note = cart.findings.find((f) => f.medicines.includes(m.name));
    say(note ? 'Added. Please read the safety note in the cart.' : `${m.name} is in the cart`, Boolean(note));
  });
  const watch = (m: Medicine) => act(async () => { const on = watching.includes(m.id); const r = on ? await del(`/watches/${m.id}`) : await request<{ message: string }>('PUT', `/watches/${m.id}`); setWatching(on ? watching.filter((x) => x !== m.id) : [...watching, m.id]); say(r.message); });
  return (
    <Screen title="Medicines" pull={pull} refreshing={refreshing}>
      <Input label="Search" placeholder="Name, substance or illness" value={typed} onChangeText={setTyped} autoCorrect={false} returnKeyType="search" />
      {data ? <Chips label="Category" value={category} onChange={setCategory} options={['All', ...data.categories].map((x) => [x, x] as const)} /> : null}
      {!data ? <Waiting error={error} retry={reload} /> : !data.medicines.length ? <Empty icon="search" title="Nothing found" text="Try another word, or ask the pharmacy.">{typed || category !== 'All' ? <Row><Button kind="plain" icon="x" title="Clear the search" onPress={() => { setTyped(''); setCategory('All'); }} /></Row> : null}</Empty> : data.medicines.map((m) => (
        <Card key={m.id} onPress={() => { setOpen(m); setN(1); }} label={m.name}>
          <Row style={{ alignItems: 'flex-start' }}><View style={{ flex: 1, gap: 2 }}><T size={16} bold>{m.name}</T><T size={13} soft>{[m.category, m.packSize].filter(Boolean).join(' · ')}</T></View><T size={16} bold>{taka(m.price)}</T></Row>
          <Row style={{ flexWrap: 'wrap', gap: 6 }}>{m.rx ? <Badge text="Prescription" tone="info" /> : null}{m.availability === 'out' ? <Badge text="Out of stock" tone="danger" /> : m.availability === 'few' ? <Badge text={`Only ${m.left} left`} tone="warn" /> : <Badge text="In stock" tone="good" />}</Row>
        </Card>))}
      {open ? <Sheet title={open.name} onClose={() => setOpen(null)}>
        <Row style={{ flexWrap: 'wrap' }}><Badge text={open.category} />{open.rx ? <Badge text="Needs a prescription" tone="info" /> : null}</Row>
        {open.description ? <T>{open.description}</T> : null}
        <T soft>Substance: {open.ingredient}{open.packSize ? `\nPack: ${open.packSize}` : ''}</T>
        <T size={13} soft>Always read the leaflet. Ask a doctor or the pharmacist if you are unsure.</T>
        {open.availability === 'out' ? <Row><Button icon="bell" kind={watching.includes(open.id) ? 'plain' : 'main'} title={watching.includes(open.id) ? 'Do not tell me any more' : 'Tell me when it is back'} onPress={() => watch(open)} /></Row> : <>
          <Row><T bold style={{ flex: 1 }}>Packs</T><IconButton icon="minus" label="Fewer" disabled={n <= 1} onPress={() => setN(n - 1)} /><T size={19} bold style={{ minWidth: 34, textAlign: 'center' }}>{n}</T><IconButton icon="plus" label="More" disabled={n >= open.maxPerOrder || (open.availability === 'few' && n >= open.left)} onPress={() => setN(n + 1)} /></Row>
          <Row><Button icon="shopping-bag" title={`Add to cart · ${taka(open.price * n)}`} onPress={() => add(open, n)} /></Row></>}
      </Sheet> : null}
    </Screen>
  );
}
