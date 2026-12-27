import { Feather } from '@expo/vector-icons';
import { Tabs } from 'expo-router';

import { useApp } from '@/lib/app';
import type { Icon } from '@/lib/ui';

const TABS: [string, string, Icon][] = [['index', 'Home', 'home'], ['medicines', 'Medicines', 'search'], ['cart', 'Cart', 'shopping-bag'], ['orders', 'Orders', 'package'], ['prescriptions', 'Prescriptions', 'file-text']];
export default function TabLayout() {
  const { c, cart } = useApp();
  return (
    <Tabs screenOptions={{ headerShown: false, tabBarActiveTintColor: c.primary, tabBarInactiveTintColor: c.soft, tabBarStyle: { backgroundColor: c.card, borderTopColor: c.border }, tabBarLabelStyle: { fontSize: 11, fontWeight: '600' }, tabBarLabelPosition: 'below-icon', sceneStyle: { backgroundColor: c.bg } }}>
      {TABS.map(([name, title, icon]) => <Tabs.Screen key={name} name={name} options={{ title, tabBarLabel: name === 'prescriptions' ? 'My Rx' : title, tabBarAccessibilityLabel: title, tabBarIcon: ({ color, size }) => <Feather name={icon} size={size - 2} color={color} />, tabBarBadge: name === 'cart' && cart ? cart : undefined }} />)}
    </Tabs>
  );
}
