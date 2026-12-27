import { useState } from 'react';
import { Download } from 'lucide-react';
import type { PageProps } from '../App';
import { download, errorText, get } from '../api';
import { Action, day, Empty, inDays, Loading, Tabs, useLoad } from '../ui';

const HELP: Record<string, string> = { sales: 'Every medicine that was handed over, without VAT.', reorder: 'Medicines below their limit. The suggestion covers two months of use, or twice the limit.', expiry: 'Batches that expire within 180 days, or already have.', inventory: 'The whole list. The same file can be imported again.' };
export function ReportsPage({ notify }: PageProps) {
  const [name, setName] = useState('sales'), [from, setFrom] = useState(inDays(-30)), [to, setTo] = useState(inDays(0));
  const query: Record<string, string> = name === 'sales' ? { from, to } : {};
  const { data, error } = useLoad(() => get<{ columns: string[]; rows: Record<string, string | number | null>[] }>(`/reports/${name}`, query).then((d) => ({ ...d, name })), `${name}|${from}|${to}`, 150);
  const show = (v: string | number | null) => (v === null ? '–' : typeof v === 'string' && /^\d{4}-\d\d-\d\d/.test(v) ? day(v) : String(v));
  const amount = name === 'sales' && data ? data.rows.reduce((s, r) => s + Number(r.amount || 0), 0) : 0;
  return (
    <section className="card">
      <div className="toolbar"><Tabs value={name} onChange={setName} options={[['sales', 'Sales'], ['reorder', 'Reorder list'], ['expiry', 'Expiry dates'], ['inventory', 'Inventory']]} />
        {name === 'sales' ? <><label className="field inline">From <input className="input" type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label><label className="field inline">to <input className="input" type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></label></> : null}
        <Action className="ghost-button" run={async () => { try { await download(`/reports/${name}?${new URLSearchParams({ ...query, format: 'csv' })}`, `medivault-${name}.csv`); } catch (e) { notify(errorText(e), 'error'); } }}><Download size={14} /> CSV</Action></div>
      <p className="card-subtitle">{HELP[name]}{amount ? ` Sum: ৳ ${amount.toFixed(2)}` : ''}</p>
      {error ? <div className="error-box">{error}</div> : null}
      {!data || data.name !== name ? <Loading /> : !data.rows.length ? <Empty title="Nothing to show" /> : <div className="table-wrap"><table className="table small" style={{ minWidth: 640 }}><thead><tr>{data.columns.map((c) => <th key={c}>{c.replaceAll('_', ' ')}</th>)}</tr></thead><tbody>{data.rows.slice(0, 500).map((r, i) => <tr key={i}>{data.columns.map((c) => <td key={c}>{show(r[c])}</td>)}</tr>)}</tbody></table></div>}
      {data && data.rows.length > 500 ? <p className="card-subtitle">The first 500 of {data.rows.length} lines. The CSV has all.</p> : null}
    </section>
  );
}
