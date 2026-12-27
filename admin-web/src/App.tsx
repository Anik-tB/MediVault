import { useCallback, useEffect, useState, type ComponentType } from 'react';
import { BarChart3, FileText, LayoutDashboard, LogOut, Menu, Package, ScrollText, Settings, ShieldAlert, ShoppingCart, UserCog, Users } from 'lucide-react';
import { get, post, token, whenSignedOut } from './api';
import type { Notify, StaffProfile } from './types';
import { AuthPage } from './pages/AuthPage';
import { DashboardPage } from './pages/DashboardPage';
import { InteractionsPage } from './pages/InteractionsPage';
import { InventoryPage } from './pages/InventoryPage';
import { JournalPage, TeamPage } from './pages/TeamPage';
import { OrdersPage } from './pages/OrdersPage';
import { PatientsPage } from './pages/PatientsPage';
import { PrescriptionsPage } from './pages/PrescriptionsPage';
import { ReportsPage } from './pages/ReportsPage';
import { SettingsPage } from './pages/SettingsPage';
import './styles.css';

export type PageProps = { notify: Notify; staff: StaffProfile; go: (page: string, search?: string) => void; search: string; readingOn: boolean };
type Entry = { key: string; label: string; subtitle: string; icon: ComponentType<{ size?: number }>; page: ComponentType<PageProps>; admin?: boolean; count?: 'orders' | 'prescriptions' | 'inventory' };
const PAGES: Entry[] = [
  { key: 'dashboard', label: 'Overview', subtitle: 'What needs attention today', icon: LayoutDashboard, page: DashboardPage },
  { key: 'orders', label: 'Orders', subtitle: 'Prepare, hand over or reject', icon: ShoppingCart, page: OrdersPage, count: 'orders' },
  { key: 'prescriptions', label: 'Prescriptions', subtitle: 'Read the paper and note what it covers', icon: FileText, page: PrescriptionsPage, count: 'prescriptions' },
  { key: 'inventory', label: 'Medicines', subtitle: 'Batches, expiry dates and prices', icon: Package, page: InventoryPage, count: 'inventory' },
  { key: 'interactions', label: 'Interactions', subtitle: 'Rules that warn the patient and you', icon: ShieldAlert, page: InteractionsPage },
  { key: 'patients', label: 'Patients', subtitle: 'Find a person and see earlier orders', icon: Users, page: PatientsPage },
  { key: 'reports', label: 'Reports', subtitle: 'Sales, reorder list and expiry dates', icon: BarChart3, page: ReportsPage },
  { key: 'team', label: 'Team', subtitle: 'Invite colleagues and set their role', icon: UserCog, page: TeamPage, admin: true },
  { key: 'journal', label: 'Journal', subtitle: 'Who did what, and when', icon: ScrollText, page: JournalPage, admin: true },
  { key: 'settings', label: 'Settings', subtitle: 'Your profile, password and view', icon: Settings, page: SettingsPage },
];
const fromHash = () => { const [key, query] = location.hash.slice(2).split('?'); return { key, search: new URLSearchParams(query).get('search') || '' }; };

export default function App() {
  const [staff, setStaff] = useState<StaffProfile | null>(null);
  const [readingOn, setReadingOn] = useState(false);
  const [checking, setChecking] = useState(Boolean(token.get()));
  const [place, setPlace] = useState(fromHash);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [toast, setToast] = useState<{ message: string; tone: string } | null>(null);
  const [menu, setMenu] = useState(false);

  const restore = useCallback(() => get<{ staff: StaffProfile; readingOn: boolean }>('/auth/me').then((me) => { setStaff(me.staff); setReadingOn(me.readingOn); }), []);
  useEffect(() => {
    whenSignedOut(() => setStaff(null));
    const onHash = () => setPlace(fromHash());
    addEventListener('hashchange', onHash);
    if (token.get()) restore().catch(() => {}).finally(() => setChecking(false));
    return () => removeEventListener('hashchange', onHash);
  }, [restore]);

  const notify = useCallback<Notify>((message, tone = 'success') => setToast({ message, tone }), []);
  useEffect(() => { if (!toast) return; const id = setTimeout(() => setToast(null), toast.tone === 'error' ? 7000 : 3500); return () => clearTimeout(id); }, [toast]);
  useEffect(() => {
    if (!staff) return;
    let current = true;
    const load = () => { if (!document.hidden) get<Record<string, number>>('/counts').then((c) => current && setCounts(c)).catch(() => {}); };
    load();
    const id = setInterval(load, 30_000);
    return () => { current = false; clearInterval(id); };
  }, [staff, place, toast]);
  useEffect(() => {
    const dark = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const theme = staff?.appearance.theme ?? 'system';
      document.documentElement.dataset.theme = theme === 'system' ? (dark.matches ? 'dark' : 'light') : theme;
      document.documentElement.dataset.density = staff?.appearance.sidebarDensity ?? 'default';
    };
    apply(); dark.addEventListener('change', apply);
    return () => dark.removeEventListener('change', apply);
  }, [staff]);

  const go = useCallback((page: string, search = '') => { location.hash = `/${page}${search ? `?search=${encodeURIComponent(search)}` : ''}`; setMenu(false); }, []);
  const pages = PAGES.filter((p) => !p.admin || staff?.role === 'System Administrator');
  const active = pages.find((p) => p.key === place.key) ?? pages[0];
  useEffect(() => { document.title = staff ? `${active.label} · MediVault` : 'MediVault staff portal'; }, [active, staff]);

  if (checking) return <div className="loading">Opening your session…</div>;
  if (!staff) return <AuthPage onSignedIn={(session) => { token.set(session.token); setStaff(session.staff); restore().catch(() => {}); }} />;
  const Page = active.page;
  return (
    <div className="app-shell">
      <aside className={`sidebar ${menu ? 'open' : ''}`}>
        <div className="sidebar-logo"><div className="brand-mark">✚</div><div className="sidebar-brand-text"><h2>MediVault</h2><p>Staff portal</p></div></div>
        <nav aria-label="Pages">
          {pages.map(({ key, label, icon: Icon, count }) => (
            <button key={key} type="button" className={`nav-button ${active.key === key ? 'active' : ''}`} aria-current={active.key === key ? 'page' : undefined} onClick={() => go(key)}>
              <Icon size={18} />{label}{count && counts[count] ? <span className="count" aria-label={`${counts[count]} waiting`}>{counts[count]}</span> : null}
            </button>
          ))}
        </nav>
        <div className="sidebar-user">
          <div className="sidebar-user-top"><div className="avatar">{staff.fullName.slice(0, 1).toUpperCase()}</div><div><strong>{staff.fullName}</strong><small>{staff.role}</small></div></div>
          <button className="ghost-button signout" type="button" onClick={() => { post('/auth/logout').catch(() => {}).finally(() => { token.clear(); setStaff(null); location.hash = ''; }); }}><LogOut size={14} /> Sign out</button>
        </div>
      </aside>
      <button className="scrim" type="button" aria-label="Close menu" onClick={() => setMenu(false)} />
      <main className="main">
        <header className="topbar">
          <div className="page-title"><h1>{active.label}</h1><p>{active.subtitle}</p></div>
          <button className="ghost-button mobile-menu" type="button" onClick={() => setMenu(true)}><Menu size={16} />&nbsp;Menu</button>
        </header>
        <Page key={`${active.key}?${place.search}`} notify={notify} staff={staff} go={go} search={place.search} readingOn={readingOn} {...(active.key === 'settings' ? { onStaff: setStaff } : {})} />
      </main>
      <div role="status" aria-live="polite">{toast ? <div className={`toast ${toast.tone === 'error' ? 'error' : ''}`}>{toast.message}</div> : null}</div>
    </div>
  );
}
