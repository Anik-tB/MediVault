import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { errorText } from './api';
import type { Finding, Severity } from './types';

type Tone = 'primary' | 'success' | 'warning' | 'danger' | 'purple' | 'neutral';
export const Badge = ({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) => <span className={`badge ${tone}`}>{children}</span>;
const ORDER: Record<string, Tone> = { pending_pickup: 'warning', preparing: 'purple', ready_for_pickup: 'primary', completed: 'success', rejected: 'danger' };
export const OrderBadge = ({ status, label }: { status: string; label: string }) => <Badge tone={ORDER[status] || 'neutral'}>{label}</Badge>;
export const RxBadge = ({ status }: { status: string | null }) => <Badge tone={status === 'approved' ? 'success' : status === 'rejected' ? 'danger' : 'warning'}>{status === 'approved' ? 'Approved' : status === 'rejected' ? 'Rejected' : 'Waiting for review'}</Badge>;
export const SeverityBadge = ({ severity }: { severity: Severity }) => <Badge tone={severity === 'severe' ? 'danger' : severity === 'moderate' ? 'warning' : 'neutral'}>{severity[0].toUpperCase() + severity.slice(1)}</Badge>;

export const day = (value?: string | null) => (value ? new Date(value.length === 10 ? `${value}T12:00:00` : value).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '–');
export const time = (value?: string | null) => (value ? new Date(value).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–');
export const taka = (value: number) => `৳ ${value.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** Today plus some days in the local calendar, as YYYY-MM-DD. */
export const inDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export const Loading = () => <div className="loading" role="status">Loading…</div>;
export const Empty = ({ title, detail }: { title: string; detail?: string }) => <div className="empty-state"><h3>{title}</h3>{detail ? <p>{detail}</p> : null}</div>;
export function Findings({ items }: { items: Finding[] }) {
  if (!items.length) return null;
  return <div className={`notice ${items[0].severity === 'severe' ? 'danger' : 'warning'}`}><strong>Safety notes the patient saw</strong><ul>{items.map((f) => <li key={f.message}>{f.message}</li>)}</ul></div>;
}

/** Loads data, loads again when `key` changes, and ignores answers that come too late. */
export function useLoad<T>(load: () => Promise<T>, key: string, wait = 0) {
  const [state, setState] = useState<{ data: T | null; error: string }>({ data: null, error: '' });
  const [round, setRound] = useState(0);
  const latest = useRef(load); latest.current = load;
  useEffect(() => {
    let current = true;
    const id = setTimeout(() => latest.current().then((data) => current && setState({ data, error: '' }), (e) => current && setState((s) => ({ ...s, error: errorText(e) }))), wait);
    return () => { current = false; clearTimeout(id); };
  }, [key, round, wait]);
  return { ...state, reload: useCallback(() => setRound((n) => n + 1), []) };
}

export function Modal({ title, subtitle, wide, children, onClose }: { title: string; subtitle?: string; wide?: boolean; children: ReactNode; onClose: () => void }) {
  const box = useRef<HTMLElement>(null);
  const close = useRef(onClose); close.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    (box.current?.querySelector<HTMLElement>('input, select, textarea') ?? box.current)?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') return close.current();
      if (event.key !== 'Tab' || !box.current) return;
      const all = [...box.current.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), input, select, textarea, iframe')];
      const [first, last] = [all[0], all[all.length - 1]];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); before?.focus?.(); };
  }, []);
  return (
    <div className="modal-backdrop">
      <section ref={box} tabIndex={-1} className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <header className="modal-header">
          <div><h2>{title}</h2>{subtitle ? <p className="card-subtitle flush">{subtitle}</p> : null}</div>
          <button className="icon-button" type="button" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </header>
        {children}
      </section>
    </div>
  );
}
export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="field"><span style={{ fontSize: 13, fontWeight: 750, color: 'var(--muted)' }}>{label}</span>{children}{hint ? <small>{hint}</small> : null}</label>;
}
export function Tabs<T extends string>({ value, options, onChange }: { value: T; options: [T, string, number?][]; onChange: (value: T) => void }) {
  return <div className="filter-tabs">{options.map(([key, label, count]) => <button key={key} type="button" aria-pressed={value === key} className={`tab-button ${value === key ? 'active' : ''}`} onClick={() => onChange(key)}>{label}{count ? ` (${count})` : ''}</button>)}</div>;
}
/** A button that cannot be pressed twice while it works. */
export function Action({ run, className = 'primary-button', children, disabled }: { run: () => Promise<unknown>; className?: string; children: ReactNode; disabled?: boolean }) {
  const [busy, setBusy] = useState(false);
  return <button type="button" className={className} disabled={busy || disabled} onClick={async () => { setBusy(true); try { await run(); } finally { setBusy(false); } }}>{children}</button>;
}
export function CodeNote({ title, code, expiresAt, children }: { title: string; code: string; expiresAt: string; children: ReactNode }) {
  return <div className="notice success"><strong>{title}</strong><p className="code">{code}</p><p style={{ margin: 0 }}>{children} Valid until {time(expiresAt)}. The code is shown only once.</p></div>;
}
