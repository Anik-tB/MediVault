import { useState, type FormEvent } from 'react';
import type { PageProps } from '../App';
import { del, errorText, get, patch, post } from '../api';
import type { Rule } from '../types';
import { Action, Empty, Field, Loading, Modal, SeverityBadge, Tabs, useLoad } from '../ui';

export function InteractionsPage({ notify, staff }: PageProps) {
  const [search, setSearch] = useState(''), [severity, setSeverity] = useState(''), [edit, setEdit] = useState<Rule | 'new' | null>(null), [error, setError] = useState('');
  const { data, error: failed, reload } = useLoad(() => get<{ interactions: Rule[]; medicines: { id: number; name: string }[] }>('/interactions', { search, severity }), `${search}|${severity}`, 200);
  const may = staff.role !== 'Assistant', rule = edit === 'new' ? null : edit;
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const f = new FormData(event.currentTarget), body = { medicineAId: Number(f.get('a')), medicineBId: Number(f.get('b')), severity: f.get('severity'), clinicalDescription: f.get('text') };
    try { notify((rule ? await patch(`/interactions/${rule.id}`, body) : await post('/interactions', body)).message); setEdit(null); reload(); } catch (e) { setError(errorText(e)); }
  };
  return (
    <section className="card">
      <div className="notice" style={{ marginBottom: 18 }}>A rule counts for every medicine with the same substance, in both directions. <strong>Severe</strong> stops an order; the others must be read and confirmed by the patient, and you see them on the order.</div>
      <div className="toolbar"><input className="input search-input" type="search" aria-label="Search rules" placeholder="Medicine or text" value={search} onChange={(e) => setSearch(e.target.value)} /><Tabs value={severity} onChange={setSeverity} options={[['', 'All'], ['severe', 'Severe'], ['moderate', 'Moderate'], ['mild', 'Mild']]} />{may ? <button className="primary-button" type="button" onClick={() => { setError(''); setEdit('new'); }}>Add a rule</button> : null}</div>
      {failed ? <div className="error-box">{failed}</div> : null}
      {!data ? <Loading /> : !data.interactions.length ? <Empty title="No rules here" /> : <div className="list-stack">{data.interactions.map((r) => (
        <article className="interaction-row" key={r.id}><div className="modal-header" style={{ margin: 0 }}><div><strong>{r.medicineAName} + {r.medicineBName}</strong> <SeverityBadge severity={r.severity} /><p className="description" style={{ maxWidth: 720, marginBottom: 0 }}>{r.clinicalDescription}</p></div>
          {may ? <div className="row-actions"><button className="ghost-button" type="button" onClick={() => { setError(''); setEdit(r); }}>Edit</button><Action className="danger-button" run={async () => { if (!confirm(`Delete the rule for ${r.medicineAName} and ${r.medicineBName}?`)) return; try { notify((await del(`/interactions/${r.id}`)).message); reload(); } catch (e) { notify(errorText(e), 'error'); } }}>Delete</Action></div> : null}</div></article>))}</div>}
      {edit && data ? <Modal title={rule ? 'Edit the rule' : 'Add a rule'} onClose={() => setEdit(null)}><form className="form-grid" onSubmit={submit}>
        {error ? <div className="error-box" role="alert">{error}</div> : null}
        <div className="form-grid two">{(['a', 'b'] as const).map((k) => <Field key={k} label={k === 'a' ? 'First medicine' : 'Second medicine'}><select className="select" name={k} required defaultValue={rule ? (k === 'a' ? rule.medicineAId : rule.medicineBId) : ''}><option value="" disabled>Choose…</option>{data.medicines.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field>)}</div>
        <Field label="Severity"><select className="select" name="severity" defaultValue={rule?.severity ?? 'moderate'}><option value="severe">Severe – stops the order</option><option value="moderate">Moderate – must be confirmed</option><option value="mild">Mild – must be confirmed</option></select></Field>
        <Field label="What can happen, in plain words" hint="The patient reads this"><textarea className="textarea" name="text" required maxLength={2000} defaultValue={rule?.clinicalDescription} /></Field>
        <div className="modal-actions"><button className="ghost-button" type="button" onClick={() => setEdit(null)}>Back</button><button className="primary-button">Save</button></div></form></Modal> : null}
    </section>
  );
}
