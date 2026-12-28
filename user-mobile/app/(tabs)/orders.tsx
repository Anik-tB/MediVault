import { useRouter } from 'expo-router';
import { useState } from 'react';

import { del, errorText, get, post, type Cart, type Order } from '@/lib/api';
import { useApp } from '@/lib/app';
import { OrderCard } from '@/lib/order-card';
import { Ask, Button, Chips, Empty, Row, Screen, useData, Waiting } from '@/lib/ui';

const OPEN = ['pending_pickup', 'preparing', 'ready_for_pickup'];
export default function Orders() {
  const { say, setCart } = useApp(), router = useRouter();
  const [show, setShow] = useState<'open' | 'all'>('open'), [asking, setAsking] = useState<Order | null>(null);
  const { data, error, reload, refreshing, pull } = useData(() => get<{ orders: Order[] }>('/orders').then((r) => r.orders));
  const list = data?.filter((o) => show === 'all' || OPEN.includes(o.status)) ?? [];
  const again = async (o: Order) => { try { const cart = await post<Cart>(`/orders/${o.id}/again`); setCart(cart.items.reduce((s, i) => s + i.quantity, 0)); router.push('/cart'); } catch (e) { say(errorText(e), true); } };
  return (
    <Screen title="Orders" pull={pull} refreshing={refreshing}>
      <Chips label="Which orders" value={show} onChange={setShow} options={[['open', 'Open'], ['all', 'All']]} />
      {!data ? <Waiting error={error} retry={reload} /> : !list.length ? <Empty icon="package" title={show === 'open' ? 'No open orders' : 'No orders yet'}><Row><Button title="Search medicines" onPress={() => router.push('/medicines')} /></Row></Empty> : list.map((o) => (
        <OrderCard key={o.id} order={o}>{o.canCancel || (!OPEN.includes(o.status) && o.items.some((i) => i.available)) ? <Row>{o.canCancel ? <Button kind="danger" title="Cancel the order" onPress={() => setAsking(o)} /> : <Button kind="plain" icon="repeat" title="Order again" onPress={() => again(o)} />}</Row> : null}</OrderCard>))}
      {asking ? <Ask title={`Cancel ${asking.number}?`} text="The medicines go back to the shelf. This cannot be undone." yes="Yes, cancel" onClose={() => setAsking(null)} onYes={async () => { try { say((await del(`/orders/${asking.id}`)).message); } catch (e) { say(errorText(e), true); } setAsking(null); await reload(); }} /> : null}
    </Screen>
  );
}
