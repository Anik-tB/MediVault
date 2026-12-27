import { useState, type FormEvent } from 'react';
import type { PageProps } from '../App';
import { errorText, get, patch } from '../api';
import type { Order } from '../types';
import { Action, Badge, day, Empty, Field, Findings, Loading, Modal, OrderBadge, RxBadge, Tabs, taka, time, useLoad } from '../ui';

type Dialog = { kind: 'details' | 'ready' | 'reject' | 'complete'; order: Order };
export function OrdersPage({ notify, staff, go, search: first }: PageProps) {
  const [search, setSearch] = useState(first);
  const [status, setStatus] = useState('');
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const { data, error, reload } = useLoad(() => get<{ orders: Order[]; counts: Record<string, number> }>('/orders', { search, status }), `${search}|${status}`, 200);
  const n = data?.counts ?? {};
  const mayDecide = staff.role !== 'Assistant';
  const act = async (order: Order, step: string, body = {}) => {
    try { notify((await patch(`/orders/${order.id}/${step}`, body)).message); setDialog(null); reload(); return ''; }
    catch (e) { notify(errorText(e), 'error'); reload(); return errorText(e); }
  };
  return (
    <section className="card">
      <div className="toolbar"><input className="input search-input" type="search" aria-label="Search orders" placeholder="Order number, name, email or phone" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
      <div className="toolbar"><Tabs value={status} onChange={setStatus} options={[['', 'All'], ['pending_pickup', 'New', n.pending_pickup], ['preparing', 'Preparing', n.preparing], ['ready_for_pickup', 'Ready', n.ready_for_pickup], ['completed', 'Picked up', n.completed], ['rejected', 'Rejected', n.rejected], ['cancelled', 'Cancelled', n.cancelled], ['expired', 'Not picked up', n.expired]]} /></div>
      {error ? <div className="error-box">{error}</div> : null}
      {!data ? <Loading /> : !data.orders.length ? <Empty title="No orders here" detail="Try another filter." /> : (
        <div className="list-stack">
          {data.orders.map((order) => (
            <article className="order-row" key={order.id}>
              <div className="modal-header" style={{ marginBottom: 0 }}>
                <div><strong>{order.displayId}</strong> <OrderBadge status={order.status} label={order.statusLabel} /> {order.warnings.length ? <Badge tone="warning">{order.warnings.length} safety note{order.warnings.length > 1 ? 's' : ''}</Badge> : null}
                  <p className="card-subtitle flush" style={{ marginTop: 6 }}>{order.patientName}{order.patientPhone ? ` · ${order.patientPhone}` : ''} · {time(order.createdAt)}</p></div>
                <div className="row-actions">
                  <button className="ghost-button" type="button" onClick={() => setDialog({ kind: 'details', order })}>Details</button>
                  {mayDecide && ['pending_pickup', 'preparing', 'ready_for_pickup'].includes(order.status) ? <button className="danger-button" type="button" onClick={() => setDialog({ kind: 'reject', order })}>Reject</button> : null}
                  {order.status === 'pending_pickup' ? <Action run={() => act(order, 'prepare')}>Start preparing</Action> : null}
                  {mayDecide && order.status === 'preparing' ? <button className="primary-button" type="button" onClick={() => setDialog({ kind: 'ready', order })}>Mark ready</button> : null}
                  {order.status === 'ready_for_pickup' ? <button className="primary-button" type="button" onClick={() => setDialog({ kind: 'complete', order })}>Hand over</button> : null}
                </div>
              </div>
              <div>{order.items.map((i) => `${i.name} × ${i.quantity}`).join(', ') || 'No medicines'}</div>
              <div className="page-tabs"><Badge>{taka(order.totalAmount)}</Badge>{order.prescriptionNumber ? <button className="link" type="button" onClick={() => go('prescriptions', order.prescriptionNumber!)}>{order.prescriptionNumber}</button> : null}{order.prescriptionNumber ? <RxBadge status={order.prescriptionStatus} /> : null}{order.status === 'ready_for_pickup' ? <Badge>Kept until {day(order.holdUntil)}</Badge> : null}</div>
            </article>
          ))}
        </div>
      )}
      {dialog?.kind === 'details' ? <Details id={dialog.order.id} onClose={() => setDialog(null)} go={go} /> : null}
      {dialog && dialog.kind !== 'details' ? <Step dialog={dialog} mayDecide={mayDecide} onClose={() => setDialog(null)} act={act} /> : null}
    </section>
  );
}
function Details({ id, onClose, go }: { id: number; onClose: () => void; go: PageProps['go'] }) {
  const { data, error } = useLoad(() => get<{ order: Order; openQuestions: string[] }>(`/orders/${id}`), String(id));
  if (!data) return <Modal title="Order" onClose={onClose}>{error ? <div className="error-box">{error}</div> : <Loading />}</Modal>;
  const { order: o, openQuestions } = data;
  return (
    <Modal title={o.displayId} subtitle={`${o.patientName}${o.patientEmail ? ` · ${o.patientEmail}` : ''}`} onClose={onClose}>
      <div className="list-stack">
        {o.allergies ? <div className="notice danger"><strong>Allergies in the profile:</strong> {o.allergies}</div> : <div className="notice">The patient has not entered any allergies. Please ask.</div>}
        <Findings items={o.warnings} />
        {openQuestions.length ? <div className="notice warning"><strong>Before this order may be handed out</strong><ul>{openQuestions.map((q) => <li key={q}>{q}</li>)}</ul></div> : null}
        <table className="table small"><thead><tr><th>Medicine</th><th className="num">Packs</th><th className="num">Price</th></tr></thead>
          <tbody>{o.items.map((i) => <tr key={i.id}><td>{i.name} {i.rx ? <Badge tone="purple">Rx</Badge> : null}</td><td className="num">{i.quantity}</td><td className="num">{taka(i.unitPrice * i.quantity)}</td></tr>)}<tr><td><strong>Total with VAT</strong></td><td /><td className="num"><strong>{taka(o.totalAmount)}</strong></td></tr></tbody></table>
        <dl className="facts"><div><dt>Ordered</dt><dd>{time(o.createdAt)}</dd></div><div><dt>Pickup from</dt><dd>{time(o.pickupTime)}</dd></div>{o.note ? <div><dt>Note from the patient</dt><dd>{o.note}</dd></div> : null}{o.rejectionReason ? <div><dt>Reason</dt><dd>{o.rejectionReason}</dd></div> : null}</dl>
        {o.prescriptionNumber ? <div className="row-actions"><button className="ghost-button" type="button" onClick={() => go('prescriptions', o.prescriptionNumber!)}>Open {o.prescriptionNumber}</button><RxBadge status={o.prescriptionStatus} /></div> : null}
      </div>
    </Modal>
  );
}
function Step({ dialog: { kind, order }, mayDecide, onClose, act }: { dialog: Dialog; mayDecide: boolean; onClose: () => void; act: (order: Order, step: string, body?: object) => Promise<string> }) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [without, setWithout] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    setBusy(true);
    setError(await act(order, kind, kind === 'ready' ? { pickupTime: form.time ? new Date(form.time).toISOString() : null } : kind === 'reject' ? { reason: form.reason } : { code: form.code, withoutCode: without }));
    setBusy(false);
  };
  return (
    <Modal title={`${kind === 'ready' ? 'Mark as ready' : kind === 'reject' ? 'Reject' : 'Hand over'} ${order.displayId}`} subtitle={order.patientName} onClose={onClose}>
      <form className="form-grid" onSubmit={submit}>
        {error ? <div className="error-box" role="alert">{error}</div> : null}
        {kind === 'ready' ? <Field label="Can be picked up from (optional)" hint="Empty means now. The patient gets a notification."><input className="input" type="datetime-local" name="time" /></Field> : null}
        {kind === 'reject' ? <Field label="Reason" hint="The patient reads this. The packs go back to the shelf."><textarea className="textarea" name="reason" required maxLength={500} /></Field> : null}
        {kind === 'complete' ? <><Field label="Pickup code" hint="Ask for the 6 digits in the patient's app."><input className="input code" name="code" inputMode="numeric" pattern="\d{6}" maxLength={6} required={!without} disabled={without} autoComplete="off" /></Field>
          {mayDecide ? <label className="checkbox-row"><input type="checkbox" checked={without} onChange={(e) => setWithout(e.target.checked)} />No code: I checked the identity another way (is written to the journal)</label> : null}</> : null}
        <div className="modal-actions"><button className="ghost-button" type="button" onClick={onClose}>Back</button><button className={kind === 'reject' ? 'danger-button' : 'primary-button'} disabled={busy}>{kind === 'ready' ? 'Ready' : kind === 'reject' ? 'Reject the order' : 'Handed over'}</button></div>
      </form>
    </Modal>
  );
}
