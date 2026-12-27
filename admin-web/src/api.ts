import type { StaffProfile } from './types';

const BASE = (import.meta.env.VITE_API_URL || (import.meta.env.DEV ? 'http://localhost:5000/api/v1' : '/api/v1')).replace(/\/$/, '');
const KEY = 'medivault_admin_token';

export class ApiError extends Error {
  constructor(message: string, public status: number, public data: Record<string, any> = {}) { super(message); }
}
export const token = {
  get: () => localStorage.getItem(KEY),
  set: (value: string) => localStorage.setItem(KEY, value),
  clear: () => localStorage.removeItem(KEY),
};
let onSignedOut = () => {};
export const whenSignedOut = (run: () => void) => { onSignedOut = run; };

async function send(method: string, path: string, body?: unknown, type = 'application/json') {
  const headers: Record<string, string> = {};
  const now = token.get();
  if (now) headers.Authorization = `Bearer ${now}`;
  if (body !== undefined) headers['Content-Type'] = type;
  let response: Response;
  try {
    response = await fetch(`${BASE}/admin${path}`, { method, headers, body: body === undefined ? undefined : type === 'application/json' ? JSON.stringify(body) : (body as string) });
  } catch { throw new ApiError('The server cannot be reached. Please check the connection.', 0); }
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    if (response.status === 401 && now) { token.clear(); onSignedOut(); }
    throw new ApiError(data.error || 'The request failed', response.status, data);
  }
  return response;
}
const json = async <T,>(method: string, path: string, body?: unknown) => (await send(method, path, body)).json() as Promise<T>;
export const get = <T,>(path: string, query: Record<string, string | undefined> = {}) => {
  const q = new URLSearchParams(Object.entries(query).filter((e): e is [string, string] => Boolean(e[1]))).toString();
  return json<T>('GET', q ? `${path}?${q}` : path);
};
export const post = <T = { message: string },>(path: string, body: unknown = {}) => json<T>('POST', path, body);
export const patch = <T = { message: string },>(path: string, body: unknown = {}) => json<T>('PATCH', path, body);
export const del = <T = { message: string },>(path: string) => json<T>('DELETE', path);
export const sendCsv = async (path: string, text: string) => (await send('POST', path, text, 'text/csv')).json() as Promise<{ message: string }>;
export const file = async (path: string) => (await send('GET', path)).blob();
export async function download(path: string, name: string) {
  const url = URL.createObjectURL(await file(path));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
export type Session = { token: string; expiresAt: string; staff: StaffProfile };
export const errorText = (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong');
