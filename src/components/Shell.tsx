import { useState, type ReactNode } from 'react';
import { Bell, BookOpen, CalendarDays, Files, GraduationCap, Inbox, LogOut, MessageCircle, Moon, Search, Settings, Sun, Trash2, Users } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { navigate } from '../App';

type Tab =
  | 'files'
  | 'kalender'
  | 'noten'
  | 'berichtsheft'
  | 'chat'
  | 'ablage'
  | 'search'
  | 'trash'
  | 'users'
  | 'einstellungen';

/** Gemeinsamer Rahmen: Serifenkopf, Pill-Navigation, helles/dunkles Design. */
export function Shell({ tab, children }: { tab: Tab; children: ReactNode }) {
  const { user, logout } = useAuth();
  const [mehrOffen, setMehrOffen] = useState(false);
  /*
   * Das Design stand vorher nur im DOM: Der Wechsel brauchte `location.reload()`,
   * weil React die Änderung sonst nicht mitbekam. Jetzt ist es Zustand — der
   * Wechsel wirkt sofort, ohne die Seite neu zu laden (und ohne offene Dialoge
   * zu verlieren).
   */
  const [theme, setTheme] = useState<'light' | 'dark'>(
    () => (document.documentElement.getAttribute('data-theme') as 'light' | 'dark') || 'dark',
  );

  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('eduplanner.theme', next);
    setTheme(next);
  }

  const tabs: Array<{ id: Tab; label: string; icon: ReactNode; hash: string; adminOnly?: boolean }> = [
    { id: 'files', label: 'Dateien', icon: <Files className="h-3.5 w-3.5" />, hash: '#/files' },
    { id: 'kalender', label: 'Kalender', icon: <CalendarDays className="h-3.5 w-3.5" />, hash: '#/kalender' },
    { id: 'noten', label: 'Noten', icon: <GraduationCap className="h-3.5 w-3.5" />, hash: '#/noten' },
    { id: 'chat', label: 'Chat', icon: <MessageCircle className="h-3.5 w-3.5" />, hash: '#/chat' },
    { id: 'berichtsheft', label: 'Berichtsheft', icon: <BookOpen className="h-3.5 w-3.5" />, hash: '#/berichtsheft' },
    { id: 'ablage', label: 'Ablage', icon: <Inbox className="h-3.5 w-3.5" />, hash: '#/ablage' },
    { id: 'search', label: 'Suche', icon: <Search className="h-3.5 w-3.5" />, hash: '#/search' },
    { id: 'trash', label: 'Papierkorb', icon: <Trash2 className="h-3.5 w-3.5" />, hash: '#/trash' },
    { id: 'einstellungen', label: 'Einstellungen', icon: <Settings className="h-3.5 w-3.5" />, hash: '#/einstellungen' },
    { id: 'users', label: 'Nutzer', icon: <Users className="h-3.5 w-3.5" />, hash: '#/users', adminOnly: true },
  ];

  const sichtbar = tabs.filter((t) => !t.adminOnly || user?.role === 'admin');
  // Höchstens fünf Ziele in der unteren Leiste; der Rest liegt hinter „Mehr".
  const direkt = sichtbar.length > 5 ? sichtbar.slice(0, 4) : sichtbar;
  const weitere = sichtbar.length > 5 ? sichtbar.slice(4) : [];

  return (
    <div className="flex h-full flex-col">
      {/*
       * Kopfzeile über die volle Breite — wie der Inhalt darunter.
       *
       * Vorher stand hier `mx-auto max-w-7xl`: Der Kopf war auf 1280 px
       * begrenzt und mittig, während der Dateibereich und die Assistent-Spalte
       * bis zum Fensterrand liefen. Auf breiten Bildschirmen endete die
       * Kopfzeile dadurch sichtbar vor dem Inhalt.
       */}
      <header className="w-full border-b border-[var(--line)] bg-[var(--bg)] px-4 py-3">
        <div className="flex w-full flex-wrap items-center gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--line)] bg-[var(--accent-soft)]">
              <Files className="h-4 w-4 text-[var(--accent)]" />
            </div>
            <div>
              <p className="serif text-[19px] leading-tight">Education Planner</p>
              <p className="text-[11px] text-muted">Unterlagen, Stundenplan und Noten</p>
            </div>
          </div>

          <nav className="pill-nav ml-auto">
            {sichtbar
              .map((t) => (
                <button key={t.id} className={`pill ${tab === t.id ? 'active' : ''}`} onClick={() => navigate(t.hash)}>
                  {t.icon}
                  <span className="hidden sm:inline">{t.label}</span>
                </button>
              ))}
          </nav>

          <div className="flex items-center gap-1.5">
            <span className="hidden text-[11px] text-muted md:inline">{user?.name}</span>
            <button
              className="btn btn-ghost !px-2 !py-1.5"
              onClick={() => navigate('#/benachrichtigungen')}
              title="Benachrichtigungen"
            >
              <Bell className="h-4 w-4" />
            </button>
            <button className="btn btn-ghost !px-2 !py-1.5" onClick={toggleTheme} title="Design wechseln">
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <button className="btn btn-ghost !px-2 !py-1.5" onClick={logout} title="Abmelden">
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <div className="app-inhalt min-h-0 flex-1 overflow-hidden">{children}</div>

      <nav className="app-tabbar" aria-label="Education Planner Bereiche">
        <div className="app-tabbar__row">
          {direkt.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`app-tabbar__item${tab === t.id ? ' is-active' : ''}`}
              onClick={() => {
                setMehrOffen(false);
                navigate(t.hash);
              }}
              aria-current={tab === t.id ? 'page' : undefined}
            >
              <span className="app-tabbar__icon">{t.icon}</span>
              <span className="app-tabbar__text">{t.label}</span>
            </button>
          ))}

          {weitere.length > 0 && (
            <button
              type="button"
              className={`app-tabbar__item${weitere.some((t) => t.id === tab) ? ' is-active' : ''}`}
              onClick={() => setMehrOffen((offen) => !offen)}
              aria-expanded={mehrOffen}
              aria-haspopup="menu"
            >
              <span className="app-tabbar__icon">
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <circle cx="5" cy="12" r="1" />
                  <circle cx="12" cy="12" r="1" />
                  <circle cx="19" cy="12" r="1" />
                </svg>
              </span>
              <span className="app-tabbar__text">Mehr</span>
            </button>
          )}
        </div>

        {mehrOffen && weitere.length > 0 && (
          <div className="app-tabbar__mehr" role="menu">
            {weitere.map((t) => (
              <button
                key={t.id}
                type="button"
                role="menuitem"
                className={tab === t.id ? 'is-active' : undefined}
                onClick={() => {
                  setMehrOffen(false);
                  navigate(t.hash);
                }}
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            ))}
          </div>
        )}
      </nav>
    </div>
  );
}

export function PageHead({
  eyebrow,
  title,
  hint,
  action,
}: {
  eyebrow?: string;
  title: string;
  hint?: string;
  action?: ReactNode;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h1 className="serif mt-0.5 text-2xl leading-tight sm:text-[28px]">{title}</h1>
        {hint && <p className="mt-1 text-[12px] text-muted">{hint}</p>}
      </div>
      {action}
    </div>
  );
}

export function EmptyState({ title, hint, action }: { title: string; hint: string; action?: ReactNode }) {
  return (
    <div className="card flex flex-col items-center justify-center gap-2 px-6 py-16 text-center">
      <p className="serif text-lg">{title}</p>
      <p className="max-w-sm text-[12px] text-muted">{hint}</p>
      {action}
    </div>
  );
}
