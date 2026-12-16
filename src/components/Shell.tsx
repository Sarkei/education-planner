import { useEffect, useState, type ReactNode } from 'react';
import {
  Bell,
  BookOpen,
  CalendarDays,
  Files,
  GraduationCap,
  HardDrive,
  Inbox,
  LogOut,
  MessageCircle,
  Moon,
  MoreHorizontal,
  Search,
  Settings,
  Sun,
  Trash2,
  Users,
} from 'lucide-react';
import { useAuth } from '../lib/auth';
import { navigate } from '../App';

type Tab =
  | 'files'
  | 'kalender'
  | 'noten'
  | 'berichtsheft'
  | 'chat'
  | 'ablage'
  | 'sync'
  | 'search'
  | 'trash'
  | 'users'
  | 'einstellungen'
  | 'benachrichtigungen';

type Ziel = {
  id: Tab;
  label: string;
  kurz: string;
  icon: ReactNode;
  hash: string;
  gruppe: 'arbeit' | 'kommunikation' | 'ablage' | 'system';
  adminOnly?: boolean;
  /** Nur das eine Konto mit Zugriff auf den NAS-Sync-Ordner. */
  nurNas?: boolean;
};

const ZIELE: Ziel[] = [
  { id: 'files', label: 'Dateien', kurz: 'Dateien', icon: <Files />, hash: '#/files', gruppe: 'arbeit' },
  { id: 'kalender', label: 'Kalender', kurz: 'Kalender', icon: <CalendarDays />, hash: '#/kalender', gruppe: 'arbeit' },
  { id: 'noten', label: 'Noten', kurz: 'Noten', icon: <GraduationCap />, hash: '#/noten', gruppe: 'arbeit' },
  { id: 'berichtsheft', label: 'Berichtsheft', kurz: 'Bericht', icon: <BookOpen />, hash: '#/berichtsheft', gruppe: 'arbeit' },
  { id: 'chat', label: 'Chat', kurz: 'Chat', icon: <MessageCircle />, hash: '#/chat', gruppe: 'kommunikation' },
  { id: 'ablage', label: 'Sammelablage', kurz: 'Ablage', icon: <Inbox />, hash: '#/ablage', gruppe: 'ablage' },
  { id: 'sync', label: 'Sync-Ordner', kurz: 'Sync', icon: <HardDrive />, hash: '#/sync', gruppe: 'ablage', nurNas: true },
  { id: 'search', label: 'Suche', kurz: 'Suche', icon: <Search />, hash: '#/search', gruppe: 'ablage' },
  { id: 'trash', label: 'Papierkorb', kurz: 'Papierkorb', icon: <Trash2 />, hash: '#/trash', gruppe: 'ablage' },
  { id: 'einstellungen', label: 'Einstellungen', kurz: 'Einstellungen', icon: <Settings />, hash: '#/einstellungen', gruppe: 'system' },
  { id: 'users', label: 'Nutzer', kurz: 'Nutzer', icon: <Users />, hash: '#/users', gruppe: 'system', adminOnly: true },
];

const GRUPPEN: Array<{ id: Ziel['gruppe']; label: string }> = [
  { id: 'arbeit', label: 'Arbeit' },
  { id: 'kommunikation', label: 'Austausch' },
  { id: 'ablage', label: 'Finden' },
  { id: 'system', label: 'System' },
];

/** Was direkt in der unteren Leiste steht; der Rest liegt hinter „Mehr". */
const UNTEN: Tab[] = ['files', 'kalender', 'noten', 'chat'];

function initialen(name?: string): string {
  if (!name) return '?';
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((teil) => teil[0]?.toUpperCase() ?? '')
    .join('');
}

/**
 * Rahmen der App: Sidebar ab 1024 px, flache Kopfzeile, untere Leiste am Handy.
 *
 * Vorher lagen zehn Navigationspillen in der Kopfzeile — auf dem Handy
 * scrollten sie waagerecht, auf dem Schreibtisch war die Leiste breiter als
 * der Inhalt. Jetzt: feste Sidebar mit Gruppen, mobil fünf Ziele und ein
 * „Mehr"-Blatt.
 */
export function Shell({ tab, children }: { tab: Tab; children: ReactNode }) {
  const { user, logout } = useAuth();
  const [mehrOffen, setMehrOffen] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>(
    () => (document.documentElement.getAttribute('data-theme') as 'light' | 'dark') || 'light',
  );

  useEffect(() => {
    setMehrOffen(false);
  }, [tab]);

  useEffect(() => {
    if (!mehrOffen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMehrOffen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mehrOffen]);

  function toggleTheme(): void {
    const next = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('eduplanner.theme', next);
    setTheme(next);
  }

  const sichtbar = ZIELE.filter(
    (z) => (!z.adminOnly || user?.role === 'admin') && (!z.nurNas || Boolean(user?.nas)),
  );
  const aktuell = sichtbar.find((z) => z.id === tab) ?? sichtbar[0];
  const unten = UNTEN.map((id) => sichtbar.find((z) => z.id === id)).filter(Boolean) as Ziel[];
  const weitere = sichtbar.filter((z) => !UNTEN.includes(z.id));

  return (
    <div className="app">
      <aside className="sidebar" aria-label="Bereiche">
        <a
          className="marke"
          href="#/files"
          onClick={(e) => {
            e.preventDefault();
            navigate('#/files');
          }}
        >
          <span className="marke__zeichen" aria-hidden="true">
            <BookOpen strokeWidth={2.2} />
          </span>
          <span className="marke__text">
            <span className="marke__name">Education</span>
            <span className="marke__sub">Ausbildung und Studium</span>
          </span>
        </a>

        <nav className="nav">
          {GRUPPEN.map((gruppe) => {
            const punkte = sichtbar.filter((z) => z.gruppe === gruppe.id);
            if (punkte.length === 0) return null;
            return (
              <div key={gruppe.id}>
                <p className="nav__label">{gruppe.label}</p>
                {punkte.map((ziel) => (
                  <button
                    key={ziel.id}
                    type="button"
                    className={`nav__punkt${tab === ziel.id ? ' is-active' : ''}`}
                    onClick={() => navigate(ziel.hash)}
                    aria-current={tab === ziel.id ? 'page' : undefined}
                  >
                    {ziel.icon}
                    <span>{ziel.label}</span>
                  </button>
                ))}
              </div>
            );
          })}
        </nav>

        <div className="sidebar__fuss">
          <button className="konto" type="button" onClick={() => navigate('#/einstellungen')} title="Konto und Einstellungen">
            <span className="avatar" aria-hidden="true">
              {initialen(user?.name)}
            </span>
            <span className="konto__text">
              <span className="konto__name">{user?.name ?? 'Konto'}</span>
              <span className="konto__rolle">{user?.role === 'admin' ? 'Administrator' : 'Angemeldet'}</span>
            </span>
          </button>
          <button className="iconbtn" onClick={toggleTheme} title={theme === 'dark' ? 'Helles Design' : 'Dunkles Design'}>
            {theme === 'dark' ? <Sun /> : <Moon />}
          </button>
          <button className="iconbtn" onClick={logout} title="Abmelden">
            <LogOut />
          </button>
        </div>
      </aside>

      <div className="haupt">
        <header className="topbar">
          <span className="topbar__weg">
            <span className="nur-desktop-inline">Education</span>
            <span className="nur-desktop-inline" aria-hidden="true">
              /
            </span>
            <strong>{aktuell?.label ?? ''}</strong>
          </span>

          <div className="topbar__aktionen">
            <button
              className="iconbtn"
              onClick={() => navigate('#/search')}
              title="Suche"
              aria-label="Suche"
            >
              <Search />
            </button>
            <button
              className="iconbtn"
              onClick={() => navigate('#/benachrichtigungen')}
              title="Benachrichtigungen"
              aria-label="Benachrichtigungen"
            >
              <Bell />
            </button>
            <button
              className="iconbtn nur-mobil"
              onClick={toggleTheme}
              title={theme === 'dark' ? 'Helles Design' : 'Dunkles Design'}
              aria-label="Design wechseln"
            >
              {theme === 'dark' ? <Sun /> : <Moon />}
            </button>
            <button
              className="iconbtn nur-mobil"
              onClick={logout}
              title="Abmelden"
              aria-label="Abmelden"
            >
              <LogOut />
            </button>
          </div>
        </header>

        <main className="inhalt">{children}</main>
      </div>

      <nav className="tabbar" aria-label="Bereiche">
        {unten.map((ziel) => (
          <button
            key={ziel.id}
            type="button"
            className={`tabbar__punkt${tab === ziel.id ? ' is-active' : ''}`}
            onClick={() => navigate(ziel.hash)}
            aria-current={tab === ziel.id ? 'page' : undefined}
          >
            {ziel.icon}
            <span>{ziel.kurz}</span>
          </button>
        ))}
        <button
          type="button"
          className={`tabbar__punkt${weitere.some((z) => z.id === tab) ? ' is-active' : ''}`}
          onClick={() => setMehrOffen(true)}
          aria-haspopup="dialog"
        >
          <MoreHorizontal />
          <span>Mehr</span>
        </button>
      </nav>

      {mehrOffen && (
        <div
          className="sheet-huelle"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMehrOffen(false);
          }}
        >
          <div className="sheet" role="dialog" aria-modal="true" aria-label="Weitere Bereiche">
            <span className="sheet__griff" aria-hidden="true" />
            <p className="sheet__titel">Weitere Bereiche</p>
            <div className="sheet__liste">
              {weitere.map((ziel) => (
                <button
                  key={ziel.id}
                  type="button"
                  className="sheet__punkt"
                  onClick={() => navigate(ziel.hash)}
                >
                  {ziel.icon}
                  <span>{ziel.label}</span>
                </button>
              ))}
              <button type="button" className="sheet__punkt" onClick={toggleTheme}>
                {theme === 'dark' ? <Sun /> : <Moon />}
                <span>{theme === 'dark' ? 'Helles Design' : 'Dunkles Design'}</span>
              </button>
              <button type="button" className="sheet__punkt" onClick={logout}>
                <LogOut />
                <span>Abmelden</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Seitenkopf — eine Überschrift, ein Satz, die Aktion rechts.
 * Ersetzt die frühere Variante mit gesperrter Serifenzeile über dem Titel.
 */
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
    <header className="seite__kopf">
      <div>
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h1 className="seite__titel">{title}</h1>
        {hint && <p className="seite__satz">{hint}</p>}
      </div>
      {action && <div className="seite__aktionen">{action}</div>}
    </header>
  );
}

/** Seite mit eigenem Scrollbereich — Standard für alle Nicht-Editor-Seiten. */
export function Seite({
  eyebrow,
  titel,
  satz,
  aktion,
  breit,
  eng,
  children,
}: {
  eyebrow?: string;
  titel: string;
  satz?: string;
  aktion?: ReactNode;
  breit?: boolean;
  eng?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="seite scroll-thin">
      <div
        className={`seite__innen${breit ? ' seite__innen--breit' : ''}${eng ? ' seite__innen--eng' : ''}`}
      >
        <PageHead eyebrow={eyebrow} title={titel} hint={satz} action={aktion} />
        {children}
      </div>
    </div>
  );
}

export function EmptyState({ title, hint, action }: { title: string; hint: string; action?: ReactNode }) {
  return (
    <div className="leer">
      <div className="leer__titel">{title}</div>
      <p className="leer__satz">{hint}</p>
      {action}
    </div>
  );
}
