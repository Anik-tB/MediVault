import { useRef, useState, type FormEvent } from 'react';
import type { PageProps } from '../App';
import { errorText, get, patch, post, sendCsv } from '../api';
import type { Medicine } from '../types';
import { Badge, day, Empty, Field, Loading, Modal, Tabs, taka, time, useLoad } from '../ui';

type Status = '' | 'low_stock' | 'out_of_stock' | 'expiring' | 'hidden';
export function InventoryPage({ notify, staff, search: first }: PageProps) {
  const [search, setSearch] = useState(first), [status, setStatus] = useState<Status>(''), [category, setCategory] = useState('');
  const [edit, setEdit] = useState<Medicine | 'new' | null>(null), [stock, setStock] = useState<Medicine | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const { data, error, reload } = useLoad(() => get<{ medicines: Medicine[]; categories: string[] }>('/medicines', { search, status, category }), `${search}|${status}|${category}`, 200);
  const mayEdit = staff.role !== 'Assistant';
  return (
    <section className="card">
      <div className="toolbar">
        <input className="input search-input" type="search" aria-label="Search medicines" placeholder="Name, substance or category" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className="select" style={{ width: 'auto' }} aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}><option value="">All categories</option>{data?.categories.map((c) => <option key={c}>{c}</option>)}</select>
        {mayEdit ? <><button className="primary-button" type="button" onClick={() => setEdit('new')}>Add a medicine</button><button className="ghost-button" type="button" title="Columns: name, category, price, and optionally rx, stock, expiry_date, batch, ingredient, group, pack_size, days_per_pack, max_per_order, reorder_level, description" onClick={() => picker.current?.click()}>Import CSV</button>
          <input ref={picker} hidden type="file" accept=".csv,text/csv" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; try { notify((await sendCsv('/medicines/import', await f.text())).message); reload(); } catch (x) { notify(errorText(x), 'error'); } }} /></> : null}
      </div>
      <div className="toolbar"><Tabs<Status> value={status} onChange={setStatus} options={[['', 'All'], ['low_stock', 'Low'], ['out_of_stock', 'Out of stock'], ['expiring', 'Expired or soon'], ['hidden', 'Not offered']]} /></div>
      {error ? <div className="error-box">{error}</div> : null}
      {!data ? <Loading /> : !data.medicines.length ? <Empty title="No medicines here" /> : (
        <div className="table-wrap"><table className="table small" style={{ minWidth: 760 }}><thead><tr><th>Medicine</th><th>Category</th><th className="num">Price</th><th className="num">On the shelf</th><th>Next expiry</th><th /></tr></thead>
          <tbody>{data.medicines.map((m) => (
            <tr key={m.id}><td><strong>{m.name}</strong> {m.rx ? <Badge tone="purple">Rx</Badge> : null}<small>{[m.understoodAs.ingredient, m.packSize, m.rules ? `${m.rules} interaction rule${m.rules > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ')}</small></td><td>{m.category}</td><td className="num">{taka(m.price)}</td>
              <td className="num">{m.stock} {m.status !== 'in_stock' ? <Badge tone={m.stock ? 'warning' : 'danger'}>{m.stock ? 'Low' : 'Out'}</Badge> : null}{m.expired ? <small style={{ color: 'var(--danger)' }}>+ {m.expired} expired</small> : null}</td><td>{day(m.nextExpiry)}</td>
              <td><div className="row-actions"><button className="ghost-button" type="button" onClick={() => setStock(m)}>Stock</button>{mayEdit ? <button className="ghost-button" type="button" onClick={() => setEdit(m)}>Edit</button> : null}</div></td></tr>))}</tbody></table></div>
      )}
      {edit ? <Edit medicine={edit === 'new' ? null : edit} categories={data?.categories ?? []} notify={notify} onClose={(saved) => { setEdit(null); if (saved) reload(); }} /> : null}
      {stock ? <Stock medicine={stock} mayCorrect={mayEdit} notify={notify} onClose={() => { setStock(null); reload(); }} /> : null}
    </section>
  );
}
function Edit({ medicine: m, categories, notify, onClose }: { medicine: Medicine | null; categories: string[]; notify: PageProps['notify']; onClose: (saved?: boolean) => void }) {
  const [error, setError] = useState('');
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const f = new FormData(event.currentTarget), s = (k: string) => String(f.get(k) ?? ''), n = (k: string) => Number(f.get(k));
    const body = { name: s('name'), category: s('category'), description: s('description'), price: n('price'), rx: f.has('rx'), ingredient: s('ingredient'), drugClass: s('drugClass'), packSize: s('packSize'), doseIntervalDays: n('days'), maxPerOrder: n('max'), reorderLevel: n('reorder'), isActive: !f.has('hidden') };
    try { notify((m ? await patch(`/medicines/${m.id}`, body) : await post('/medicines', body)).message); onClose(true); } catch (e) { setError(errorText(e)); }
  };
  return (
    <Modal title={m ? m.name : 'Add a medicine'} onClose={() => onClose()}>
      <form className="form-grid" onSubmit={submit}>
        {error ? <div className="error-box" role="alert">{error}</div> : null}
        <div className="form-grid two"><Field label="Name with strength"><input className="input" name="name" required defaultValue={m?.name} placeholder="Metformin 500mg" /></Field><Field label="Category"><input className="input" name="category" required defaultValue={m?.category} list="categories" /></Field></div>
        <datalist id="categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
        <div className="form-grid two"><Field label="Substance" hint={`For allergy and interaction checks.${m && !m.ingredient ? ` Read from the name: ${m.understoodAs.ingredient}` : ' Empty: read from the name'}`}><input className="input" name="ingredient" defaultValue={m?.ingredient} /></Field><Field label="Group" hint={m && !m.drugClass ? `Known as: ${m.understoodAs.drugClass || 'nothing – please enter it'}` : 'For example penicillin, nsaid, statin'}><input className="input" name="drugClass" defaultValue={m?.drugClass} /></Field></div>
        <div className="form-grid two"><Field label="Price per pack (৳)"><input className="input" name="price" type="number" min={0} step="0.01" required defaultValue={m?.price} /></Field><Field label="Pack size"><input className="input" name="packSize" defaultValue={m?.packSize} placeholder="10 tablets" /></Field></div>
        <div className="form-grid two"><Field label="Days one pack lasts" hint="0 = no limit. Blocks ordering too early and reminds of the refill."><input className="input" name="days" type="number" min={0} max={365} defaultValue={m?.doseIntervalDays ?? 0} /></Field><Field label="Most packs per order"><input className="input" name="max" type="number" min={1} max={100} defaultValue={m?.maxPerOrder ?? 10} /></Field></div>
        <Field label="Warn when fewer packs are left than"><input className="input" name="reorder" type="number" min={0} defaultValue={m?.reorderLevel ?? 50} /></Field>
        <Field label="Description"><textarea className="textarea" name="description" defaultValue={m?.description} maxLength={2000} /></Field>
        <label className="checkbox-row"><input type="checkbox" name="rx" defaultChecked={m?.rx} />Prescription required</label>
        {m ? <label className="checkbox-row"><input type="checkbox" name="hidden" defaultChecked={!m.isActive} />No longer offered (earlier orders keep it)</label> : null}
        <div className="modal-actions"><button className="ghost-button" type="button" onClick={() => onClose()}>Back</button><button className="primary-button">Save</button></div>
      </form>
    </Modal>
  );
}
type StockData = { batches: { id: number; batchNo: string; expiryDate: string | null; quantity: number; expired: boolean }[]; movements: { id: number; batchNo: string; change: number; reason: string; orderId: number | null; note: string | null; createdAt: string; staff: string | null }[] };
function Stock({ medicine: m, mayCorrect, notify, onClose }: { medicine: Medicine; mayCorrect: boolean; notify: PageProps['notify']; onClose: () => void }) {
  const { data, reload } = useLoad(() => get<StockData>(`/medicines/${m.id}/stock`), String(m.id));
  const [reason, setReason] = useState('delivery'), [batch, setBatch] = useState(''), [error, setError] = useState('');
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const element = event.currentTarget, f = new FormData(element), out = ['damaged', 'expired'].includes(reason) ? -1 : 1;
    try { notify((await post(`/medicines/${m.id}/stock`, { reason, amount: Number(f.get('amount')) * out, batchNo: batch, expiryDate: String(f.get('expiry') || ''), note: String(f.get('note')) })).message); setError(''); element.reset(); setBatch(''); reload(); }
    catch (e) { setError(errorText(e)); }
  };
  return (
    <Modal title={`Stock of ${m.name}`} subtitle="Packs that expire first are handed out first. Expired packs are never sold." onClose={onClose}>
      {!data ? <Loading /> : <div className="stack">
        {data.batches.length ? <table className="table small"><thead><tr><th>Batch</th><th>Expires</th><th className="num">Packs</th></tr></thead><tbody>{data.batches.map((b) => <tr key={b.id}><td><button type="button" className="link" onClick={() => setBatch(b.batchNo)}>{b.batchNo}</button></td><td>{day(b.expiryDate)} {b.expired ? <Badge tone="danger">Expired</Badge> : null}</td><td className="num">{b.quantity}</td></tr>)}</tbody></table> : <p className="card-subtitle flush">No packs on the shelf.</p>}
        <form className="form-grid" onSubmit={submit}>
          {error ? <div className="error-box" role="alert">{error}</div> : null}
          <div className="form-grid two"><Field label="What happened"><select className="select" value={reason} onChange={(e) => setReason(e.target.value)}><option value="delivery">Delivery arrived</option>{mayCorrect ? <><option value="correction">Counted again (plus or minus)</option><option value="returned">Came back</option><option value="damaged">Damaged, thrown away</option><option value="expired">Expired, thrown away</option></> : null}</select></Field><Field label="Packs"><input className="input" name="amount" type="number" required min={reason === 'correction' ? undefined : 1} /></Field></div>
          <div className="form-grid two"><Field label="Batch number"><input className="input" required maxLength={60} value={batch} onChange={(e) => setBatch(e.target.value)} list="batches" /></Field><Field label="Expiry date" hint="Needed for a new batch"><input className="input" name="expiry" type="date" /></Field></div>
          <datalist id="batches">{data.batches.map((b) => <option key={b.id} value={b.batchNo} />)}</datalist>
          <Field label="Note"><input className="input" name="note" maxLength={300} /></Field>
          <div className="modal-actions" style={{ margin: 0 }}><button className="primary-button">Save</button></div>
        </form>
        <details><summary>Last movements</summary><table className="table small"><tbody>{data.movements.map((v) => <tr key={v.id}><td>{time(v.createdAt)}</td><td className="num">{v.change > 0 ? '+' : ''}{v.change}</td><td>{v.reason}{v.orderId ? ` (order ${v.orderId})` : ''}<small>{[v.batchNo, v.staff, v.note].filter(Boolean).join(' · ')}</small></td></tr>)}</tbody></table></details>
      </div>}
    </Modal>
  );
}
