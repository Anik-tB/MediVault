import { useState } from 'react';
import type { PageProps } from '../App';
import { errorText, get, post } from '../api';
import type { Order, Prescription } from '../types';
import { Action, CodeNote, day, Empty, Loading, Modal, OrderBadge, RxBadge, taka, useLoad } from '../ui';

type Row = { id: string; fullName: string; email: string; phone: string | null; orders: number };
type Record_ = { patient: { id: string; fullName: string; email: string; phone: string; bloodGroup: string; allergies: string; since: string; builtInPassword: boolean }; orders: Order[]; prescriptions: Prescription[] };
export function PatientsPage(props: PageProps) {
  const [search, setSearch] = useState(''), [open, setOpen] = useState<string | null>(null);
  const long = search.trim().length >= 3;
  const { data, error } = useLoad(async () => (long ? get<{ patients: Row[] }>('/patients', { search }) : null), long ? search : '', 500);
  return (
    <section className="card">
      <div className="toolbar"><input className="input search-input" type="search" aria-label="Search patients" placeholder="Name, email or phone (at least 3 letters)" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
      <p className="card-subtitle">Searches and opened records are written to the journal.</p>
      {error ? <div className="error-box">{error}</div> : null}
      {long && data ? data.patients.length ? <div className="table-wrap"><table className="table small"><thead><tr><th>Name</th><th>Contact</th><th className="num">Orders</th></tr></thead><tbody>{data.patients.map((p) => <tr key={p.id}><td>{props.staff.role === 'Assistant' ? p.fullName : <button className="link" type="button" onClick={() => setOpen(p.id)}>{p.fullName}</button>}</td><td>{p.email}<small>{p.phone}</small></td><td className="num">{p.orders}</td></tr>)}</tbody></table></div> : <Empty title="Nobody found" /> : null}
      {open ? <PatientRecord id={open} {...props} onClose={() => setOpen(null)} /> : null}
    </section>
  );
}
function PatientRecord({ id, notify, go, onClose }: PageProps & { id: string; onClose: () => void }) {
  const { data, error } = useLoad(() => get<Record_>(`/patients/${encodeURIComponent(id)}`), id);
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  if (!data) return <Modal title="Patient" onClose={onClose}>{error ? <div className="error-box">{error}</div> : <Loading />}</Modal>;
  const p = data.patient;
  return (
    <Modal title={p.fullName} subtitle={`Since ${day(p.since)}`} onClose={onClose}><div className="stack">
      {p.allergies ? <div className="notice danger"><strong>Allergies:</strong> {p.allergies}</div> : <div className="notice">No allergies entered.</div>}
      <dl className="facts"><div><dt>Email</dt><dd>{p.email}</dd></div><div><dt>Phone</dt><dd>{p.phone || '–'}</dd></div><div><dt>Blood group</dt><dd>{p.bloodGroup || '–'}</dd></div></dl>
      <div><h3>Orders</h3>{data.orders.length ? <table className="table small"><tbody>{data.orders.map((o) => <tr key={o.id}><td><button className="link" type="button" onClick={() => go('orders', o.displayId)}>{o.displayId}</button><small>{day(o.createdAt)}</small></td><td>{o.items.map((i) => `${i.name} × ${i.quantity}`).join(', ')}</td><td className="num">{taka(o.totalAmount)}</td><td><OrderBadge status={o.status} label={o.statusLabel} /></td></tr>)}</tbody></table> : <p className="card-subtitle">None yet</p>}</div>
      <div><h3>Prescriptions</h3>{data.prescriptions.length ? <table className="table small"><tbody>{data.prescriptions.map((r) => <tr key={r.id}><td><button className="link" type="button" onClick={() => go('prescriptions', r.trackingId)}>{r.trackingId}</button></td><td>{day(r.createdAt)}</td><td><RxBadge status={r.status} /></td></tr>)}</tbody></table> : <p className="card-subtitle">None yet</p>}</div>
      {code ? <CodeNote title="Password reset code" {...code}>Check the identity first, then tell the code to the patient. It is entered in the app under "I have a reset code".</CodeNote> : p.builtInPassword ? <Action className="ghost-button" run={async () => { try { setCode(await post(`/patients/${encodeURIComponent(id)}/reset-code`)); } catch (e) { notify(errorText(e), 'error'); } }}>Patient forgot the password</Action> : null}
    </div></Modal>
  );
}
