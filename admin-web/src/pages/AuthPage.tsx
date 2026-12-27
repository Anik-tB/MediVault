import { useEffect, useState, type FormEvent } from 'react';
import { errorText, get, post, type Session } from '../api';
import { Field } from '../ui';

type Mode = 'login' | 'join' | 'reset';
export function AuthPage({ onSignedIn }: { onSignedIn: (session: Session) => void }) {
  const [mode, setMode] = useState<Mode>('login');
  const [google, setGoogle] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => { get<{ google: boolean }>('/auth/options').then((o) => setGoogle(o.google)).catch((e) => setError(errorText(e))); }, []);
  const change = (next: Mode) => { setMode(next); setError(''); setNote(''); };
  const work = async (run: () => Promise<void>) => { setBusy(true); setError(''); try { await run(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); } };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    if (mode !== 'login' && form.password !== form.repeat) return setError('The two passwords are not the same');
    void work(async () => {
      if (mode === 'reset') { const r = await post('/auth/reset', form); change('login'); setNote(r.message); }
      else onSignedIn(await post<Session>(mode === 'login' ? '/auth/login' : '/auth/join', form));
    });
  };
  return (
    <div className="auth-shell">
      <section className="auth-brand">
        <div>
          <span className="brand-mark">✚</span>
          <p className="brand-kicker">MediVault</p>
          <h1>Staff portal</h1>
          <p>Orders, prescriptions and stock of the dispensary in one place.</p>
          <div className="feature-list"><span>✓ Prescription medicines leave only after a pharmacist's review</span><span>✓ Stock by batch, first expiring first</span><span>✓ Every access to health data is written down</span></div>
        </div>
      </section>
      <section className="auth-panel-wrap">
        <div className="auth-panel">
          <form className="form-grid" onSubmit={submit} key={mode}>
            <div>
              <h1>{mode === 'login' ? 'Sign in' : mode === 'join' ? 'Join the team' : 'Set a new password'}</h1>
              <p className="card-subtitle flush">{mode === 'login' ? 'With your staff account.' : `Use the code an administrator gave you${mode === 'join' ? ' for your email address' : ''}.`}</p>
            </div>
            {error ? <div className="error-box" role="alert">{error}</div> : null}
            {note ? <div className="notice success" role="status">{note}</div> : null}
            {mode === 'join' ? <Field label="Full name"><input className="input" name="fullName" required autoComplete="name" /></Field> : null}
            <Field label="Email address"><input className="input" type="email" name="email" required autoComplete="username" /></Field>
            {mode !== 'login' ? <Field label="Code"><input className="input" name="code" required placeholder="XXXX-XXXX-XXXX" autoComplete="off" /></Field> : null}
            {mode === 'join' ? <div className="form-grid two"><Field label="Employee ID"><input className="input" name="employeeId" /></Field><Field label="Phone"><input className="input" name="phone" type="tel" /></Field></div> : null}
            <Field label="Password" hint={mode === 'login' ? undefined : 'At least 10 characters'}><input className="input" type="password" name="password" required minLength={mode === 'login' ? undefined : 10} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /></Field>
            {mode !== 'login' ? <Field label="Repeat the password"><input className="input" type="password" name="repeat" required autoComplete="new-password" /></Field> : null}
            <button className="primary-button" disabled={busy}>{busy ? 'One moment…' : mode === 'login' ? 'Sign in' : mode === 'join' ? 'Create my account' : 'Save the password'}</button>
            {mode === 'login' && google ? <button className="google-button" type="button" disabled={busy} onClick={() => void work(async () => { const { googleToken } = await import('../firebase'); onSignedIn(await post<Session>('/auth/firebase-login', { idToken: await googleToken() })); })}>Continue with Google</button> : null}
            <div className="row-actions" style={{ justifyContent: 'center', gap: 20 }}>
              {mode !== 'login' ? <button type="button" className="link" onClick={() => change('login')}>Back to sign in</button> : <><button type="button" className="link" onClick={() => change('join')}>I have an invitation</button><button type="button" className="link" onClick={() => change('reset')}>I have a reset code</button></>}
            </div>
          </form>
        </div>
      </section>
    </div>
  );
}
