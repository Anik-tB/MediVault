import { Feather } from '@expo/vector-icons';
import { View } from 'react-native';

import { get, patch, when, type Note } from '@/lib/api';
import { useApp } from '@/lib/app';
import { Card, Empty, Row, Screen, T, useData, Waiting, type Icon } from '@/lib/ui';

const ICONS: Record<string, Icon> = { order: 'package', order_update: 'package', prescription: 'file-text', prescription_update: 'file-text', stock: 'bell', refill: 'repeat' };
export default function Notifications() {
  const { c, refresh } = useApp();
  // The list keeps showing what was new; the server already counts it as read.
  const { data, error, reload, refreshing, pull } = useData(async () => { const { notifications } = await get<{ notifications: Note[] }>('/notifications'); if (notifications.some((n) => !n.isRead)) await patch('/notifications/read-all').then(refresh); return notifications; });
  return (
    <Screen title="Notifications" back pull={pull} refreshing={refreshing}>
      {!data ? <Waiting error={error} retry={reload} /> : !data.length ? <Empty icon="bell" title="Nothing new" text="We tell you here when an order is ready." /> : data.map((n) => (
        <Card key={n.id} style={n.isRead ? undefined : { borderColor: c.primary, borderWidth: 2 }}><Row style={{ alignItems: 'flex-start' }}><Feather name={ICONS[n.type] ?? 'info'} size={20} color={c.primary} style={{ marginTop: 2 }} /><View style={{ flex: 1, gap: 2 }}><T bold>{n.title}</T><T>{n.message}</T><T size={12.5} soft>{when(n.createdAt)}</T></View></Row></Card>))}
    </Screen>
  );
}
