import { useState } from 'react';
import { CalendarClock, FileText, PackageX, ShoppingCart } from 'lucide-react';
import type { PageProps } from '../App';
import { get } from '../api';
import type { Dashboard } from '../types';
import { Badge, day, Empty, Loading, OrderBadge, taka, time, useLoad } from '../ui';

const SERIES = [['orders', 'Orders', 'var(--series-1)'], ['prescriptions', 'Prescriptions', 'var(--series-2)']] as const;
function Activity({ days }: { days: Dashboard['days'] }) {
  const [hover, setHover] = useState<number | null>(null);
  const top = Math.max(4, ...days.map((d) => Math.max(d.orders, d.prescriptions))), step = Math.ceil(top / 4), max = step * 4;
  const W = 640, H = 210, L = 30, B = 24, slot = (W - L) / days.length, bar = Math.min(14, slot / 2 - 4), y = (v: number) => 8 + (H - B - 8) * (1 - v / max);
  const label = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  return (
    <>
      <div className="legend">{SERIES.map(([key, name, color]) => <span key={key}><i className="swatch" style={{ background: color }} />{name}</span>)}</div>
      <div className="chart-box" onMouseLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Orders and prescriptions per day in the last 14 days; the table below has the numbers">
          {[0, 1, 2, 3, 4].map((i) => <g key={i}><line x1={L} x2={W} y1={y(i * step)} y2={y(i * step)} stroke="var(--border)" /><text x={L - 6} y={y(i * step) + 4} textAnchor="end" fontSize="11" fill="var(--soft)">{i * step}</text></g>)}
          {days.map((d, i) => {
            const x = L + slot * i + slot / 2;
            return (
              <g key={d.day} onMouseEnter={() => setHover(i)}>
                <rect x={L + slot * i} y={0} width={slot} height={H} fill={hover === i ? 'var(--surface-muted)' : 'transparent'} opacity="0.6" />
                {SERIES.map(([key, , color], n) => { const h = y(0) - y(d[key]), r = Math.min(4, h); return h ? <path key={key} fill={color} d={`M${x + (n ? 1 : -bar - 1)} ${y(0)}v${-(h - r)}q0 ${-r} ${r} ${-r}h${bar - 2 * r}q${r} 0 ${r} ${r}v${h - r}z`} /> : null; })}
                {i % 2 === days.length % 2 ? null : <text x={x} y={H - 6} textAnchor="middle" fontSize="11" fill="var(--soft)">{label(d.day)}</text>}
              </g>
            );
          })}
        </svg>
        {hover !== null ? <div className="chart-tip" style={{ left: `${Math.min(88, Math.max(12, ((L + slot * (hover + 0.5)) / W) * 100))}%` }}><strong>{label(days[hover].day)}</strong><br />{days[hover].orders} orders · {days[hover].prescriptions} prescriptions</div> : null}
      </div>
      <details><summary className="card-subtitle">Show as table</summary><table className="table small"><thead><tr><th>Day</th><th className="num">Orders</th><th className="num">Prescriptions</th></tr></thead><tbody>{days.map((d) => <tr key={d.day}><td>{label(d.day)}</td><td className="num">{d.orders}</td><td className="num">{d.prescriptions}</td></tr>)}</tbody></table></details>
    </>
  );
}
export function DashboardPage({ go }: PageProps) {
  const { data, error } = useLoad(() => get<Dashboard>('/dashboard'), '');
  if (!data) return error ? <div className="error-box">{error}</div> : <Loading />;
  const s = data.summary, most = Math.max(1, ...data.top.map((t) => t.sold));
  const tiles = [
    [ShoppingCart, s.pending, 'New orders', `${s.preparing} in work, ${s.ready} ready`, 'orders'], [FileText, s.prescriptions, 'Prescriptions to review', 'Orders wait for them', 'prescriptions'],
    [PackageX, s.lowStock, 'Medicines running low', `of ${s.medicines} in the list`, 'inventory'], [CalendarClock, s.expiring, 'Batches near expiry', 'Within 90 days or past', 'inventory'],
  ] as const;
  return (
    <div className="stack">
      <section className="stats-grid" style={{ margin: 0 }}>
        {tiles.map(([Icon, value, label, hint, page]) => <button type="button" className="card stat-card stat-link" key={label} onClick={() => go(page)}><span className="stat-icon"><Icon size={20} /></span><span><span className="stat-value" style={{ display: 'block' }}>{value}</span><span className="stat-label">{label}</span><br /><small style={{ color: 'var(--soft)' }}>{hint}</small></span></button>)}
      </section>
      <section className="dashboard-grid">
        <article className="card"><h2>Last 14 days</h2><p className="card-subtitle">Handed over this month: {taka(s.monthTotal)}</p><Activity days={data.days} /></article>
        <article className="card">
          <h2>Stock to look at</h2><p className="card-subtitle">Low, expired or expiring soon</p>
          <div className="list-stack">
            {data.alerts.length ? null : <p className="card-subtitle">Everything is fine.</p>}
            {data.alerts.map((a) => <div className="alert-row" key={a.id} style={{ padding: 12 }}><div><button className="link" type="button" onClick={() => go('inventory', a.name)}>{a.name}</button><small style={{ display: 'block', color: 'var(--soft)' }}>{a.expired ? `${a.expired} expired on the shelf` : a.nextExpiry ? `Next expiry ${day(a.nextExpiry)}` : 'No packs'}</small></div><Badge tone={a.stock < 1 || a.expired ? 'danger' : 'warning'}>{a.stock} left</Badge></div>)}
          </div>
        </article>
      </section>
      <section className="dashboard-grid">
        <article className="card">
          <h2>Next orders</h2><p className="card-subtitle">Oldest first</p>
          {data.waiting.length ? <div className="table-wrap"><table className="table small"><thead><tr><th>Order</th><th>Patient</th><th>Medicines</th><th>Status</th></tr></thead><tbody>{data.waiting.map((o) => <tr key={o.id}><td><button className="link" type="button" onClick={() => go('orders', o.displayId)}>{o.displayId}</button><small>{time(o.createdAt)}</small></td><td>{o.patientName}</td><td>{o.items.map((i) => `${i.name} × ${i.quantity}`).join(', ') || '–'}</td><td><OrderBadge status={o.status} label={o.statusLabel} /></td></tr>)}</tbody></table></div> : <Empty title="No order is waiting" />}
        </article>
        <article className="card">
          <h2>Most handed over</h2><p className="card-subtitle">Packs in the last 90 days</p>
          {data.top.length ? <ul className="bars">{data.top.map((t) => <li key={t.name}><span>{t.name}</span><span className="track"><span className="fill" style={{ display: 'block', width: `${(t.sold / most) * 100}%` }} /></span><strong>{t.sold}</strong></li>)}</ul> : <p className="card-subtitle">Nothing handed over yet.</p>}
        </article>
      </section>
    </div>
  );
}
