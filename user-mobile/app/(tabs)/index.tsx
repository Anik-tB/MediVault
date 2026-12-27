import { Feather } from '@expo/vector-icons';
import { useRouter, type Href } from 'expo-router';
import { View } from 'react-native';

import { get, type Home } from '@/lib/api';
import { useApp } from '@/lib/app';
import { OrderCard } from '@/lib/order-card';
import { Card, Empty, IconButton, Notice, Row, Screen, T, useData, Waiting, type Icon } from '@/lib/ui';

export default function HomeScreen() {
  const { c, unread } = useApp(), router = useRouter();
  const { data, error, reload, refreshing, pull } = useData(() => get<Home>('/dashboard'));
  const hour = new Date().getHours(), hello = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const tiles: [Icon, number, string, Href][] = data ? [['package', data.openOrders, 'Open orders', '/orders'], ['shopping-bag', data.cartItems, 'In the cart', '/cart'], ['file-text', data.waitingPrescriptions, 'Prescriptions in review', '/prescriptions']] : [];
  return (
    <Screen title="MediVault" pull={pull} refreshing={refreshing} right={<><IconButton icon="bell" label="Notifications" count={unread} onPress={() => router.push('/notifications')} /><IconButton icon="user" label="Profile and settings" onPress={() => router.push('/profile')} /></>}>
      {!data ? <Waiting error={error} retry={reload} /> : <>
        <View><T soft>{hello}</T><T size={25} bold>{data.name}</T></View>
        {data.ready ? <Card onPress={() => router.push('/orders')} style={{ backgroundColor: c.primary, borderColor: c.primary }}><Row><Feather name="check-circle" size={24} color={c.onPrimary} /><View style={{ flex: 1 }}><T size={17} bold color={c.onPrimary}>{data.ready === 1 ? 'An order is ready' : `${data.ready} orders are ready`}</T><T color={c.onPrimary}>Open it to see your pickup code</T></View><Feather name="chevron-right" size={22} color={c.onPrimary} /></Row></Card> : null}
        {!data.allergiesKnown ? <Card onPress={() => router.push('/profile')} style={{ padding: 0, borderWidth: 0 }}><Notice tone="warn" title="Do you have allergies?">Enter them in your profile, or write “none”. We check every order against them.</Notice></Card> : null}
        <Row style={{ alignItems: 'stretch' }}>{tiles.map(([icon, n, text, to]) => <Card key={text} onPress={() => router.push(to)} style={{ flex: 1, padding: 13, gap: 4 }} label={`${n} ${text}`}><Feather name={icon} size={19} color={c.primary} /><T size={24} bold>{n}</T><T size={12.5} soft>{text}</T></Card>)}</Row>
        <T size={18} bold style={{ marginTop: 6 }} accessibilityRole="header">Latest orders</T>
        {data.recent.length ? data.recent.map((o) => <OrderCard key={o.id} order={o} short onPress={() => router.push('/orders')} />) : <Empty icon="package" title="No orders yet" text="Search for a medicine and pick it up at the pharmacy." />}
      </>}
    </Screen>
  );
}
