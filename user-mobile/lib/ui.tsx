import { Feather } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef, useState, type ComponentProps, type PropsWithChildren, type ReactNode } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, RefreshControl, ScrollView, Text, TextInput, View, type TextInputProps, type TextStyle, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { errorText, type Finding } from './api';
import { useApp } from './app';

export type Icon = ComponentProps<typeof Feather>['name'];
type Tone = 'good' | 'warn' | 'danger' | 'info' | 'plain';
export function useTone(tone: Tone) {
  const { c } = useApp();
  return { good: [c.good, c.goodSoft], warn: [c.warn, c.warnSoft], danger: [c.danger, c.dangerSoft], info: [c.info, c.infoSoft], plain: [c.soft, c.muted] }[tone];
}
/** Loads when the screen is opened and again whenever it comes back into view. */
export function useData<T>(load: () => Promise<T>, key = '') {
  const [data, setData] = useState<T | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const round = useRef(0);
  // `load` is a new function on every render; `key` says when it really changed.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reload = useCallback(async () => { const mine = ++round.current; try { const d = await load(); if (mine === round.current) { setData(d); setError(''); } } catch (e) { if (mine === round.current) setError(errorText(e)); } }, [key]);
  useFocusEffect(useCallback(() => { void reload(); return () => { round.current++; }; }, [reload]));
  return { data, setData, error, reload, refreshing: busy, pull: async () => { setBusy(true); await reload(); setBusy(false); } };
}

export function T({ children, size = 15, bold, soft, color, style, ...rest }: PropsWithChildren<{ size?: number; bold?: boolean; soft?: boolean; color?: string; style?: TextStyle } & ComponentProps<typeof Text>>) {
  const { c } = useApp();
  return <Text {...rest} style={[{ color: color ?? (soft ? c.soft : c.text), fontSize: size, lineHeight: Math.round(size * 1.42), fontWeight: bold ? '700' : '400' }, style]}>{children}</Text>;
}
export function Screen({ title, back, right, children, pull, refreshing = false }: PropsWithChildren<{ title: string; back?: boolean; right?: ReactNode; pull?: () => void; refreshing?: boolean }>) {
  const { c } = useApp(), top = useSafeAreaInsets().top, router = useRouter();
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={{ paddingTop: top, backgroundColor: c.card, borderBottomWidth: 1, borderColor: c.border }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 56, paddingHorizontal: 16, width: '100%', maxWidth: 760, alignSelf: 'center' }}>
          {back ? <IconButton icon="arrow-left" label="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} /> : null}
          <T size={20} bold style={{ flex: 1 }} accessibilityRole="header" numberOfLines={1}>{title}</T>{right}
        </View>
      </View>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, paddingBottom: 40, gap: 14, width: '100%', maxWidth: 760, alignSelf: 'center' }} refreshControl={pull ? <RefreshControl refreshing={refreshing} onRefresh={pull} tintColor={c.primary} /> : undefined}>{children}</ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
export function Card({ children, onPress, style, label }: PropsWithChildren<{ onPress?: () => void; style?: ViewStyle; label?: string }>) {
  const { c } = useApp();
  const look: ViewStyle = { backgroundColor: c.card, borderRadius: 18, borderWidth: 1, borderColor: c.border, padding: 16, gap: 10, ...style };
  return onPress ? <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [look, pressed && { opacity: 0.75 }]}>{children}</Pressable> : <View style={look}>{children}</View>;
}
export const Row = ({ children, style }: PropsWithChildren<{ style?: ViewStyle }>) => <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 10 }, style]}>{children}</View>;
export function Button({ title, onPress, kind = 'main', icon, disabled }: { title: string; onPress: () => unknown; kind?: 'main' | 'plain' | 'danger'; icon?: Icon; disabled?: boolean }) {
  const { c } = useApp(), [busy, setBusy] = useState(false), off = disabled || busy;
  const [bg, fg] = kind === 'main' ? [c.primary, c.onPrimary] : kind === 'danger' ? [c.dangerSoft, c.danger] : [c.muted, c.text];
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled: off, busy }} disabled={off} onPress={async () => { setBusy(true); try { await onPress(); } finally { setBusy(false); } }}
      style={({ pressed }) => ({ backgroundColor: bg, opacity: off ? 0.5 : pressed ? 0.8 : 1, borderRadius: 14, minHeight: 48, paddingHorizontal: 16, paddingVertical: 10, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', flexGrow: 1 })}>
      {busy ? <ActivityIndicator size="small" color={fg} /> : icon ? <Feather name={icon} size={17} color={fg} /> : null}<T bold color={fg} style={{ textAlign: 'center', flexShrink: 1 }}>{title}</T>
    </Pressable>
  );
}
export function IconButton({ icon, label, onPress, count, disabled }: { icon: Icon; label: string; onPress: () => void; count?: number; disabled?: boolean }) {
  const { c } = useApp();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={count ? `${label}, ${count} new` : label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} hitSlop={4} style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: c.muted, opacity: disabled ? 0.4 : pressed ? 0.7 : 1 })}>
      <Feather name={icon} size={19} color={c.text} />{count ? <View style={{ position: 'absolute', top: 3, right: 3, backgroundColor: c.danger, borderRadius: 9, minWidth: 18, height: 18, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 }}><Text style={{ color: c.card, fontSize: 11, fontWeight: '700' }}>{count > 99 ? '99+' : count}</Text></View> : null}
    </Pressable>
  );
}
export function Input({ label, hint, ...rest }: { label: string; hint?: string } & TextInputProps) {
  const { c } = useApp(), [focus, setFocus] = useState(false);
  return (
    <View style={{ gap: 6 }}><T size={13} bold soft>{label}</T>
      <TextInput accessibilityLabel={label} placeholderTextColor={c.soft} {...rest} onFocus={() => setFocus(true)} onBlur={(e) => { setFocus(false); rest.onBlur?.(e); }}
        style={{ backgroundColor: c.card, color: c.text, borderWidth: focus ? 2 : 1, margin: focus ? 0 : 1, borderColor: focus ? c.primary : c.border, borderRadius: 13, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, minHeight: rest.multiline ? 84 : 48, textAlignVertical: rest.multiline ? 'top' : 'center' }} />
      {hint ? <T size={12.5} soft>{hint}</T> : null}</View>
  );
}
export function Badge({ text, tone = 'plain' }: { text: string; tone?: Tone }) {
  const [fg, bg] = useTone(tone);
  return <View style={{ backgroundColor: bg, borderRadius: 99, paddingHorizontal: 10, paddingVertical: 4, alignSelf: 'flex-start' }}><T size={12} bold color={fg}>{text}</T></View>;
}
export function Notice({ tone = 'info', title, children }: PropsWithChildren<{ tone?: Tone; title?: string }>) {
  const [fg, bg] = useTone(tone), { c } = useApp();
  return <View accessibilityRole={tone === 'danger' ? 'alert' : undefined} style={{ backgroundColor: bg, borderRadius: 14, padding: 14, flexDirection: 'row', gap: 10 }}><Feather name={tone === 'good' ? 'check-circle' : tone === 'info' ? 'info' : 'alert-triangle'} size={18} color={fg} style={{ marginTop: 2 }} /><View style={{ flex: 1, gap: 4 }}>{title ? <T bold color={fg}>{title}</T> : null}{typeof children === 'string' ? <T size={14} color={c.text}>{children}</T> : children}</View></View>;
}
export function Findings({ items }: { items: Finding[] }) {
  if (!items.length) return null;
  const severe = items[0].severity === 'severe';
  return <Notice tone={severe ? 'danger' : 'warn'} title={severe ? 'This cannot be ordered together' : 'Please read this first'}>{items.map((f) => <T key={f.message} size={14}>• {f.message}</T>)}</Notice>;
}
export function Empty({ icon, title, text, children }: PropsWithChildren<{ icon: Icon; title: string; text?: string }>) {
  const { c } = useApp();
  return <View style={{ alignItems: 'center', gap: 10, paddingVertical: 44, paddingHorizontal: 20 }}><View style={{ backgroundColor: c.primarySoft, borderRadius: 30, padding: 18 }}><Feather name={icon} size={26} color={c.primary} /></View><T size={17} bold>{title}</T>{text ? <T soft style={{ textAlign: 'center' }}>{text}</T> : null}{children}</View>;
}
/** What to show while there is no data: a spinner, or the error with a way out. */
export function Waiting({ error, retry }: { error: string; retry: () => void }) {
  const { c } = useApp();
  return error ? <Empty icon="wifi-off" title="This did not load" text={error}><Row><Button title="Try again" onPress={retry} /></Row></Empty> : <ActivityIndicator style={{ marginTop: 60 }} size="large" color={c.primary} accessibilityLabel="Loading" />;
}
export function Chips<K extends string>({ value, options, onChange, label }: { value: K; options: readonly (readonly [K, string])[]; onChange: (v: K) => void; label: string }) {
  const { c } = useApp();
  return <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityLabel={label} contentContainerStyle={{ gap: 8 }} style={{ flexGrow: 0 }}>{options.map(([k, text]) => <Pressable key={k} accessibilityRole="button" accessibilityState={{ selected: value === k }} onPress={() => onChange(k)} style={{ backgroundColor: value === k ? c.primary : c.card, borderWidth: 1, borderColor: value === k ? c.primary : c.border, borderRadius: 99, paddingHorizontal: 15, minHeight: 40, justifyContent: 'center' }}><T size={14} bold color={value === k ? c.onPrimary : c.text}>{text}</T></Pressable>)}</ScrollView>;
}
export function Sheet({ title, onClose, children }: PropsWithChildren<{ title: string; onClose: () => void }>) {
  const { c } = useApp(), bottom = useSafeAreaInsets().bottom;
  return (
    <Modal transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: c.shade }}>
        <Pressable style={{ flex: 1 }} accessibilityLabel="Close" onPress={onClose} />
        <View accessibilityViewIsModal style={{ backgroundColor: c.bg, borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '88%', width: '100%', maxWidth: 760, alignSelf: 'center' }}>
          <Row style={{ padding: 16, paddingBottom: 6 }}><T size={19} bold style={{ flex: 1 }} accessibilityRole="header">{title}</T><IconButton icon="x" label="Close" onPress={onClose} /></Row>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 24 + bottom }}>{children}</ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
/** A question before something that cannot be undone. Alert.alert does nothing in a browser. */
export function Ask({ title, text, yes, onYes, onClose }: { title: string; text: string; yes: string; onYes: () => Promise<unknown>; onClose: () => void }) {
  return <Sheet title={title} onClose={onClose}><T>{text}</T><Row><Button title="No" kind="plain" onPress={onClose} /><Button title={yes} kind="danger" onPress={onYes} /></Row></Sheet>;
}
export const orderTone = (status: string): Tone => (({ pending_pickup: 'warn', preparing: 'info', ready_for_pickup: 'good', completed: 'plain', rejected: 'danger' }) as Record<string, Tone>)[status] ?? 'plain';
