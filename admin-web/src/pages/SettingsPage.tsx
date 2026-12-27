import { useState, type FormEvent } from 'react';
import type { PageProps } from '../App';
import { errorText, patch } from '../api';
import type { StaffProfile } from '../types';
import { Field } from '../ui';

type Answer = { message: string; staff?: StaffProfile };
export function SettingsPage({ staff, notify, onStaff }: PageProps & { onStaff?: (staff: StaffProfile) => void }) {
  const [error, setError] = useState('');
  const save = async (path: string, body: object) => { try { const r = await patch<Answer>(`/settings/${path}`, body); if (r.staff) onStaff?.(r.staff); notify(r.message); setError(''); return true; } catch (e) { setError(path === 'password' ? errorText(e) : ''); notify(errorText(e), 'error'); return false; } };
  const read = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); return Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>; };
  const n = staff.notificationSettings, a = staff.appearance;
  return (
    <div className="dashboard-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))' }}>
      <form className="card form-grid" onSubmit={(e) => void save('profile', read(e))}><h2>Profile</h2><Field label="Full name"><input className="input" name="fullName" required defaultValue={staff.fullName} /></Field><Field label="Email address"><input className="input" value={staff.email} disabled readOnly /></Field><Field label="Phone"><input className="input" name="phone" defaultValue={staff.phone} /></Field><Field label="Department"><input className="input" name="department" defaultValue={staff.department} /></Field><button className="primary-button">Save</button></form>
      <form className="card form-grid" onSubmit={async (e) => { const form = e.currentTarget, body = read(e); if (body.newPassword !== body.repeat) return setError('The two passwords are not the same'); if (await save('password', body)) form.reset(); }}><h2>Password</h2>{error ? <div className="error-box" role="alert">{error}</div> : null}<Field label="Current password"><input className="input" type="password" name="currentPassword" required autoComplete="current-password" /></Field><Field label="New password" hint="At least 10 characters"><input className="input" type="password" name="newPassword" required minLength={10} autoComplete="new-password" /></Field><Field label="Repeat the new password"><input className="input" type="password" name="repeat" required autoComplete="new-password" /></Field><button className="primary-button">Change the password</button></form>
      <section className="card form-grid" style={{ alignContent: 'start' }}><h2>View</h2>
        <Field label="Colours"><select className="select" value={a.theme} onChange={(e) => void save('preferences', { theme: e.target.value })}><option value="light">Light</option><option value="dark">Dark</option><option value="system">Like my computer</option></select></Field>
        <Field label="Menu"><select className="select" value={a.sidebarDensity} onChange={(e) => void save('preferences', { sidebarDensity: e.target.value })}><option value="compact">Compact</option><option value="default">Normal</option><option value="relaxed">Roomy</option></select></Field>
        <h3>Numbers in the menu</h3>
        {([['orderAlerts', 'New orders and prescriptions'], ['lowStockAlerts', 'Medicines running low'], ['expiryAlerts', 'Batches near expiry']] as const).map(([key, label]) => <label className="switch-row" key={key}><input type="checkbox" checked={n[key]} onChange={(e) => void save('preferences', { [key]: e.target.checked })} />{label}</label>)}
      </section>
    </div>
  );
}
