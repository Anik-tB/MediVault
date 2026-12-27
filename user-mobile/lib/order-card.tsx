import { View } from 'react-native';

import { day, taka, when, type Order } from './api';
import { useApp } from './app';
import { Badge, Card, Notice, orderTone, Row, T } from './ui';

const STEPS = ['pending_pickup', 'preparing', 'ready_for_pickup', 'completed'];
export function OrderCard({ order: o, short, onPress, children }: { order: Order; short?: boolean; onPress?: () => void; children?: React.ReactNode }) {
  const { c } = useApp(), at = STEPS.indexOf(o.status);
  return (
    <Card onPress={onPress}>
      <Row><View style={{ flex: 1 }}><T bold>{o.number}</T><T size={13} soft>{when(o.createdAt)}</T></View><Badge text={o.label} tone={orderTone(o.status)} /></Row>
      {short ? <T soft numberOfLines={2}>{o.items.map((i) => `${i.name} × ${i.quantity}`).join(', ') || 'No medicines'}</T> : <>
        {at >= 0 ? <Row style={{ gap: 5 }}>{STEPS.map((s, i) => <View key={s} style={{ flex: 1, height: 5, borderRadius: 3, backgroundColor: i <= at ? c.primary : c.border }} />)}</Row> : null}
        {o.pickupCode ? <View style={{ backgroundColor: c.primarySoft, borderRadius: 14, padding: 14, alignItems: 'center' }}><T size={13} soft>Show this code at the counter</T><T size={32} bold selectable style={{ letterSpacing: 7 }}>{o.pickupCode}</T><T size={13} soft>From {when(o.pickupTime)}, kept until {day(o.holdUntil)}</T></View> : null}
        {o.reason ? <Notice tone="danger" title="Why it was rejected">{o.reason}</Notice> : null}
        {o.items.map((i, n) => <Row key={n}><T style={{ flex: 1 }}>{i.name} <T soft>× {i.quantity}</T></T><T>{taka(i.price * i.quantity)}</T></Row>)}
        <Row style={{ borderTopWidth: 1, borderColor: c.border, paddingTop: 10 }}><T bold style={{ flex: 1 }}>Total with VAT</T><T bold>{taka(o.total)}</T></Row>
        {o.prescription ? <T size={13} soft>With prescription {o.prescription}</T> : null}
      </>}
      {children}
    </Card>
  );
}
