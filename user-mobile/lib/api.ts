import Constants from 'expo-constants';
import { Platform } from 'react-native';

const host = Platform.OS === 'web' ? 'localhost' : (Constants.expoConfig?.hostUri?.split(':')[0] ?? 'localhost');
export const API = `${(process.env.EXPO_PUBLIC_API_URL || `http://${host}:5000`).replace(/\/$/, '')}/api/v1`;

export type Finding = { kind: string; severity: 'mild' | 'moderate' | 'severe'; medicines: string[]; message: string };
export type Profile = { id: number; email: string; fullName: string; phone: string; bloodGroup: string; allergies: string; createdAt: string; builtInPassword: boolean };
export type Settings = { orderAlerts: boolean; stockAlerts: boolean; refillReminders: boolean; theme: 'light' | 'dark' | 'system' };
export type Medicine = { id: number; name: string; rx: boolean; category: string; description: string; price: number; packSize: string; ingredient: string; maxPerOrder: number; availability: 'yes' | 'few' | 'out'; left: number };
export type CartItem = { id: number; medicineId: number; name: string; rx: boolean; category: string; packSize: string; price: number; quantity: number; max: number; problem: string };
export type Cart = { items: CartItem[]; subtotal: number; vat: number; vatPercent: number; total: number; findings: Finding[]; needsPrescription: boolean };
export type Prescription = {
  id: number; number: string; fileName: string; fileType: string; status: 'pending' | 'approved' | 'rejected' | 'outdated'; note: string; doctorName: string; validUntil: string | null; createdAt: string; hasFile: boolean;
  items: { medicineId: number; name: string; allowed: number; used: number; left: number; directions: string }[];
};
export type Order = {
  id: number; number: string; status: string; label: string; createdAt: string; pickupTime: string | null; holdUntil: string | null; reason: string; pickupCode: string | null; total: number; prescription: string | null;
  warnings: Finding[]; canCancel: boolean; items: { medicineId: number | null; name: string; quantity: number; price: number; rx: boolean; available: boolean }[];
};
export type Note = { id: number; type: string; title: string; message: string; isRead: boolean; createdAt: string };
export type Home = { name: string; openOrders: number; ready: number; cartItems: number; waitingPrescriptions: number; unread: number; allergiesKnown: boolean; recent: Order[] };

export class ApiError extends Error {
  constructor(message: string, public status: number, public code = '', public findings: Finding[] = []) { super(message); }
}
export const errorText = (error: unknown) => (error instanceof Error && error.message ? error.message : 'Something went wrong. Please try again.');

// Filled in by the session: where the token comes from, and what happens when it is refused.
export const session = { token: async (): Promise<string | null> => null, refused: () => {} };

export async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  const token = await session.token();
  if (token) headers.Authorization = `Bearer ${token}`;
  const form = body instanceof FormData;
  if (body !== undefined && !form) headers['Content-Type'] = 'application/json';
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), form ? 90_000 : 20_000);
  let response: Response;
  try { response = await fetch(API + path, { method, headers, signal: stop.signal, body: body === undefined ? undefined : form ? (body as FormData) : JSON.stringify(body) }); }
  catch { throw new ApiError('The pharmacy cannot be reached. Please check your internet connection.', 0); }
  finally { clearTimeout(timer); }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && token) session.refused();
    throw new ApiError(data.error || 'The request failed. Please try again.', response.status, data.code, data.findings);
  }
  return data as T;
}
export const get = <T,>(path: string) => request<T>('GET', path);
export const post = <T = { message: string },>(path: string, body: unknown = {}) => request<T>('POST', path, body);
export const patch = <T = { message: string },>(path: string, body: unknown = {}) => request<T>('PATCH', path, body);
export const del = <T = { message: string },>(path: string, body?: unknown) => request<T>('DELETE', path, body);

export const taka = (n: number) => `৳ ${n.toFixed(2)}`;
const date = (v: string) => new Date(v.length === 10 ? `${v}T12:00:00` : v);
export const day = (v: string | null) => (v ? date(v).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '–');
export const when = (v: string | null) => (v ? date(v).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '–');
