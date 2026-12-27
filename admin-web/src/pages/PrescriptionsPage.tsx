import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { PageProps } from '../App';
import { errorText, file, get, patch, post } from '../api';
import type { Cover, Prescription } from '../types';
import { Action, day, Empty, Field, inDays, Loading, Modal, RxBadge, Tabs, time, useLoad } from '../ui';

export function PrescriptionsPage(props: PageProps) {
  const [search, setSearch] = useState(props.search), [status, setStatus] = useState(''), [open, setOpen] = useState<number | null>(null);
  const { data, error, reload } = useLoad(() => get<{ prescriptions: Prescription[]; counts: Record<string, number> }>('/prescriptions', { search, status }), `${search}|${status}`, 200);
  return (
    <section className="card">
      <div className="toolbar"><input className="input search-input" type="search" aria-label="Search prescriptions" placeholder="RX number, name or email" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Tabs value={status} onChange={setStatus} options={[['', 'All'], ['pending', 'To review', data?.counts.pending], ['approved', 'Approved', data?.counts.approved], ['rejected', 'Rejected', data?.counts.rejected]]} /></div>
      {error ? <div className="error-box">{error}</div> : null}
      {!data ? <Loading /> : !data.prescriptions.length ? <Empty title="No prescriptions here" /> : (
        <div className="list-stack">{data.prescriptions.map((p) => (
          <article className="rx-card" key={p.id}><div className="modal-header" style={{ marginBottom: 0 }}>
            <div><strong>{p.trackingId}</strong> <RxBadge status={p.status} /><p className="card-subtitle flush" style={{ marginTop: 6 }}>{p.patientName} · sent {time(p.createdAt)}{p.reviewedBy ? ` · reviewed by ${p.reviewedBy}` : ''}{p.status === 'approved' && p.validUntil ? ` · valid until ${day(p.validUntil)}` : ''}</p>{p.reviewNotes ? <p className="description">{p.reviewNotes}</p> : null}</div>
            <button className={p.status === 'pending' ? 'primary-button' : 'ghost-button'} type="button" onClick={() => setOpen(p.id)}>{p.status === 'pending' ? 'Review' : 'Open'}</button></div></article>))}</div>
      )}
      {open ? <Review id={open} {...props} onClose={() => { setOpen(null); reload(); }} /> : null}
    </section>
  );
}
type Line = { medicineId: number; quantity: number; directions: string };
type Reading = { readable: boolean; note: string; doctorName: string; patientName: string; issuedOn: string; medicines: { name: string; strength: string; directions: string; quantity: string; sure: boolean; medicineId: number | null; catalogueName: string | null }[] };
type Detail = { prescription: Prescription; items: Cover[]; wanted: { medicineId: number; name: string; quantity: number }[]; defaultDays: number; medicines: { id: number; name: string; rx: boolean }[] };

function Review({ id, notify, staff, readingOn, onClose }: PageProps & { id: number; onClose: () => void }) {
  const { data, error } = useLoad(() => get<Detail>(`/prescriptions/${id}`), String(id));
  const [picture, setPicture] = useState<{ url: string; type: string } | null>(null), [pictureError, setPictureError] = useState('');
  const [lines, setLines] = useState<Line[] | null>(null), [doctor, setDoctor] = useState(''), [until, setUntil] = useState(''), [notes, setNotes] = useState(''), [reading, setReading] = useState<Reading | null>(null);
  const mayDecide = staff.role !== 'Assistant';
  useEffect(() => {
    let url = '', current = true;
    file(`/prescriptions/${id}/file`).then((blob) => { if (!current) return; url = URL.createObjectURL(blob); setPicture({ url, type: blob.type }); }).catch((e) => current && setPictureError(errorText(e)));
    return () => { current = false; if (url) URL.revokeObjectURL(url); };
  }, [id]);
  useEffect(() => {
    if (!data || lines) return;
    setLines(data.items.length ? data.items.map((i) => ({ medicineId: i.medicineId, quantity: i.allowed, directions: i.directions })) : [{ medicineId: 0, quantity: 1, directions: '' }]);
    setDoctor(data.prescription.doctorName); setNotes(data.prescription.reviewNotes); setUntil(data.prescription.validUntil || inDays(data.defaultDays));
  }, [data, lines]);
  if (!data || !lines) return <Modal title="Prescription" onClose={onClose}>{error ? <div className="error-box">{error}</div> : <Loading />}</Modal>;
  const p = data.prescription, set = (i: number, change: Partial<Line>) => setLines(lines.map((l, n) => (n === i ? { ...l, ...change } : l)));
  const add = (medicineId = 0, directions = '') => setLines([...lines.filter((l) => l.medicineId || !medicineId), { medicineId, quantity: 1, directions }]);
  const finish = async (run: () => Promise<{ message: string }>) => { try { notify((await run()).message); onClose(); } catch (e) { notify(errorText(e), 'error'); } };
  return (
    <Modal wide title={`${p.trackingId} · ${p.patientName}`} subtitle={`${p.patientEmail}${p.accountName && p.accountName !== p.patientName ? ` · account of ${p.accountName}` : ''} · sent ${time(p.createdAt)}`} onClose={onClose}>
      <div className="rx-review">
        <div>
          {pictureError ? <div className="preview-box">{pictureError}</div> : !picture ? <Loading /> : picture.type === 'application/pdf' ? <iframe className="rx-file" src={picture.url} title="Prescription" /> : <img className="rx-file" src={picture.url} alt="Prescription" />}
          {picture ? <p style={{ marginBottom: 0 }}><a className="link" href={picture.url} target="_blank" rel="noreferrer">Open in a new tab</a></p> : null}
        </div>
        <div className="form-grid" style={{ alignContent: 'start' }}>
          <div><RxBadge status={p.status} /></div>
          {p.allergies ? <div className="notice danger"><strong>Allergies in the profile:</strong> {p.allergies}</div> : null}
          {p.patientSays ? <div className="notice"><strong>The patient wrote:</strong> {p.patientSays}</div> : null}
          {data.wanted.length ? <div className="notice warning"><strong>Open orders need:</strong> {data.wanted.map((w) => `${w.name} × ${w.quantity}`).join(', ')}</div> : null}
          {reading ? <div className="notice"><strong>Automatic reading – check every line against the paper</strong>{reading.readable ? null : <p>The picture is hard to read.</p>}{reading.note ? <p>{reading.note}</p> : null}
            <ul>{reading.medicines.map((m, i) => <li key={i}>{[m.name, m.strength, m.directions, m.quantity].filter(Boolean).join(' · ')}{m.sure ? '' : ' (unsure)'} {m.medicineId && !lines.some((l) => l.medicineId === m.medicineId) ? <button type="button" className="link" onClick={() => add(m.medicineId!, m.directions)}>Add {m.catalogueName}</button> : null}</li>)}</ul></div> : null}
          <div><h3 style={{ margin: '0 0 4px' }}>What the paper covers</h3><p className="card-subtitle flush">Packs in total, for all orders until the last valid day.</p></div>
          {lines.map((line, i) => (
            <div className="rx-line" key={i}>
              <select className="select" aria-label="Medicine" value={line.medicineId} disabled={!mayDecide} onChange={(e) => set(i, { medicineId: Number(e.target.value) })}><option value={0}>Choose…</option>{data.medicines.map((m) => <option key={m.id} value={m.id}>{m.name}{m.rx ? ' (Rx)' : ''}</option>)}</select>
              <input className="input" aria-label="Packs" type="number" min={1} max={500} value={line.quantity} disabled={!mayDecide} onChange={(e) => set(i, { quantity: Number(e.target.value) })} />
              <input className="input" aria-label="Directions" placeholder="1-0-1 after meals" maxLength={200} value={line.directions} disabled={!mayDecide} onChange={(e) => set(i, { directions: e.target.value })} />
              {mayDecide ? <button className="icon-button" type="button" aria-label="Remove line" onClick={() => setLines(lines.filter((_, n) => n !== i))}><Trash2 size={16} /></button> : null}
            </div>
          ))}
          {mayDecide ? <>
            <div className="row-actions"><button className="ghost-button" type="button" onClick={() => add()}><Plus size={14} /> Add a medicine</button>
              {readingOn && picture ? <Action className="ghost-button" run={async () => { try { setReading(await post<Reading>(`/prescriptions/${id}/read`)); } catch (e) { notify(errorText(e), 'error'); } }}>Read automatically</Action> : null}</div>
            <div className="form-grid two"><Field label="Doctor"><input className="input" value={doctor} maxLength={150} onChange={(e) => setDoctor(e.target.value)} /></Field><Field label="Valid until"><input className="input" type="date" value={until} onChange={(e) => setUntil(e.target.value)} /></Field></div>
            <Field label="Note to the patient" hint="Required when you reject"><textarea className="textarea" style={{ minHeight: 70 }} value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} /></Field>
            <div className="modal-actions"><Action className="danger-button" disabled={!notes.trim()} run={() => finish(() => patch(`/prescriptions/${id}/reject`, { notes }))}>Reject</Action>
              <Action disabled={!lines.length || lines.some((l) => !l.medicineId || l.quantity < 1)} run={() => finish(() => patch(`/prescriptions/${id}/approve`, { items: lines, doctorName: doctor, validUntil: until, notes }))}>{p.status === 'approved' ? 'Save changes' : 'Approve'}</Action></div>
          </> : <div className="notice">Only a pharmacist can approve or reject a prescription.</div>}
        </div>
      </div>
    </Modal>
  );
}
