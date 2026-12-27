import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppProvider, useApp } from '@/lib/app';
import { T } from '@/lib/ui';

function Screens() {
  const { ready, signedIn, c, isDark, toast } = useApp(), bottom = useSafeAreaInsets().bottom;
  if (!ready) return <View style={{ flex: 1, justifyContent: 'center', backgroundColor: c.bg }}><ActivityIndicator size="large" color={c.primary} /></View>;
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg } }}>
        <Stack.Protected guard={signedIn}><Stack.Screen name="(tabs)" /><Stack.Screen name="notifications" /><Stack.Screen name="profile" /></Stack.Protected>
        <Stack.Protected guard={!signedIn}><Stack.Screen name="login" /></Stack.Protected>
      </Stack>
      {toast ? <View pointerEvents="none" style={{ position: 'absolute', left: 16, right: 16, bottom: 84 + bottom, alignItems: 'center' }}><View accessibilityLiveRegion="polite" style={{ backgroundColor: toast.bad ? c.danger : c.text, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 12, maxWidth: 520 }}><T color={c.card} bold>{toast.text}</T></View></View> : null}
    </View>
  );
}
export default function Layout() {
  return <SafeAreaProvider><AppProvider><Screens /></AppProvider></SafeAreaProvider>;
}
