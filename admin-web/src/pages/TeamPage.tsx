import { useState, type FormEvent } from 'react';
import type { PageProps } from '../App';
import { del, errorText, get, patch, post } from '../api';
import type { Role, StaffProfile } from '../types';
import { Action, Badge, CodeNote, Empty, Field, Loading, time, useLoad } from '../ui';

type Team = { staff: StaffProfile[]; roles: Role[]; invitations: { email: string; role: Role; expiresAt: string }[] };
const MAY: Record<Role, string> = { Assistant: 'prepares and hands over orders, registers deliveries', Pharmacist: 'also reviews prescriptions, rejects orders, changes medicines and rules', 'System Administrator': 'also manages the team and reads the journal' };
export function TeamPage({ notify, staff: me }: PageProps) {
  const { data, error, reload } = useLoad(() => get<Team>('/team'), '');
  const [code, setCode] = useState<{ title: string; text: string; code: string; expiresAt: string } | null>(null);
  const act = async (run: () => Promise<{ message: string }>) => { try { notify((await run()).message); reload(); } catch (e) { notify(errorText(e), 'error'); } };
  const invite = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const element = event.currentTarget, body = Object.fromEntries(new FormData(element)) as Record<string, string>;
    try { const r = await post<{ code: string; expiresAt: string }>('/team/invite', body); setCode({ ...r, title: `Invitation for ${body.email}`, text: 'Give the code to your colleague yourself. It works on the sign-in page under "I have an invitation", only with this email address.' }); element.reset(); reload(); } catch (e) { notify(errorText(e), 'error'); }
  };
  if (!data) return error ? <div className="error-box">{error}</div> : <Loading />;
  return (
    <div className="stack">
      <section className="card"><h2>Invite a colleague</h2>
        <form className="toolbar" onSubmit={invite} style={{ alignItems: 'end' }}><Field label="Email address"><input className="input" type="email" name="email" required /></Field><Field label="Role"><select className="select" name="role" defaultValue="Assistant">{data.roles.map((r) => <option key={r}>{r}</option>)}</select></Field><button className="primary-button">Create an invitation</button></form>
        {code ? <CodeNote title={code.title} code={code.code} expiresAt={code.expiresAt}>{code.text}</CodeNote> : null}
        {data.invitations.length ? <ul>{data.invitations.map((i) => <li key={i.email}>{i.email} ({i.role}), until {time(i.expiresAt)} <Action className="link" run={() => act(() => del(`/team/invite/${encodeURIComponent(i.email)}`))}>Withdraw</Action></li>)}</ul> : null}
        <p className="card-subtitle flush" style={{ marginTop: 14 }}>{data.roles.slice().reverse().map((r) => <span key={r} style={{ display: 'block' }}><strong>{r}</strong> {MAY[r]}.</span>)}</p>
      </section>
      <section className="card"><h2>Accounts</h2><div className="table-wrap"><table className="table small" style={{ minWidth: 680 }}><thead><tr><th>Name</th><th>Role</th><th>State</th><th /></tr></thead><tbody>{data.staff.map((s) => (
        <tr key={s.id}><td><strong>{s.fullName}</strong>{s.id === me.id ? ' (you)' : ''}<small>{s.email}{s.employeeId ? ` · ${s.employeeId}` : ''}</small></td>
          <td>{s.id === me.id ? s.role : <select className="select" aria-label={`Role of ${s.fullName}`} value={s.role} onChange={(e) => void act(() => patch(`/team/${s.id}`, { role: e.target.value }))}>{data.roles.map((r) => <option key={r}>{r}</option>)}</select>}</td>
          <td><Badge tone={s.isActive ? 'success' : 'neutral'}>{s.isActive ? 'Active' : 'Switched off'}</Badge></td>
          <td>{s.id === me.id ? null : <div className="row-actions"><Action className={s.isActive ? 'danger-button' : 'success-button'} run={() => act(() => patch(`/team/${s.id}`, { isActive: !s.isActive }))}>{s.isActive ? 'Switch off' : 'Switch on'}</Action><Action className="ghost-button" run={async () => { try { const r = await post<{ code: string; expiresAt: string }>(`/team/${s.id}/reset-code`); setCode({ ...r, title: `Reset code for ${s.email}`, text: 'It works on the sign-in page under "I have a reset code".' }); scrollTo({ top: 0 }); } catch (e) { notify(errorText(e), 'error'); } }}>Reset password</Action></div>}</td></tr>))}</tbody></table></div></section>
    </div>
  );
}
type Entry = { id: number; staff: string; action: string; target: string | null; detail: string | null; createdAt: string };
export function JournalPage(_: PageProps) {
  const [search, setSearch] = useState(''), [before, setBefore] = useState('');
  const { data, error } = useLoad(() => get<{ entries: Entry[] }>('/audit', { search, before }), `${search}|${before}`, 250);
  return (
    <section className="card">
      <div className="toolbar"><input className="input search-input" type="search" aria-label="Search the journal" placeholder="Name, action or number" value={search} onChange={(e) => { setSearch(e.target.value); setBefore(''); }} /></div>
      {error ? <div className="error-box">{error}</div> : null}
      {!data ? <Loading /> : !data.entries.length ? <Empty title="No entries" /> : <><div className="table-wrap"><table className="table small" style={{ minWidth: 640 }}><thead><tr><th>When</th><th>Who</th><th>What</th><th>Details</th></tr></thead><tbody>{data.entries.map((e) => <tr key={e.id}><td>{time(e.createdAt)}</td><td>{e.staff}</td><td>{e.action}<small>{e.target}</small></td><td>{e.detail}</td></tr>)}</tbody></table></div>
        <div className="modal-actions">{before ? <button className="ghost-button" type="button" onClick={() => setBefore('')}>Newest</button> : null}{data.entries.length === 100 ? <button className="ghost-button" type="button" onClick={() => setBefore(String(data.entries[99].id))}>Older</button> : null}</div></>}
    </section>
  );
}
