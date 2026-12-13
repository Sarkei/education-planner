import { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  CalendarDays,
  Check,
  Copy,
  LogOut,
  Moon,
  RefreshCw,
  School,
  Sun,
  Trash2,
  Unlink,
} from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { navigate } from '../App';
import { PageHead, Shell } from '../components/Shell';

type Zugang = {
  verbunden: boolean;
  server?: string;
  schule?: string;
  schulname?: string | null;
  benutzer?: string;
  klasse?: string | null;
  status?: string;
  fehler?: string | null;
  geprueftAt?: string | null;
};

type Treffer = { server: string; schule: string; name: string; ort: string | null };

type Feed = { token: string; url: string } | null;

function datumZeit(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
}

function themaSetzen(wert: 'light' | 'dark'): void {
  document.documentElement.setAttribute('data-theme', wert);
  localStorage.setItem('eduplanner.theme', wert);
}

export function EinstellungenPage() {
  const { user, logout, refresh } = useAuth();
  const [zugang, setZugang] = useState<Zugang>({ verbunden: false });
  const [laden, setLaden] = useState(true);
  const [fehler, setFehler] = useState<string | null>(null);
  const [hinweis, setHinweis] = useState<string | null>(null);

  const [suche, setSuche] = useState('');
  const [treffer, setTreffer] = useState<Treffer[]>([]);
  const [suchend, setSuchend] = useState(false);
  const [gewaehlt, setGewaehlt] = useState<Treffer | null>(null);
  const [benutzer, setBenutzer] = useState('');
  const [passwort, setPasswort] = useState('');
  const [arbeitet, setArbeitet] = useState(false);

  const [feed, setFeed] = useState<Feed>(null);
  const [feedBusy, setFeedBusy] = useState(false);
  const [kopiert, setKopiert] = useState(false);
  const [name, setName] = useState('');
  const [passAlt, setPassAlt] = useState('');
  const [passNeu, setPassNeu] = useState('');
  const [passWieder, setPassWieder] = useState('');
  const [kontoBusy, setKontoBusy] = useState(false);

  const [thema, setThema] = useState<'light' | 'dark'>(
    (document.documentElement.getAttribute('data-theme') as 'light' | 'dark') || 'light',
  );

  const laden2 = useCallback(async () => {
    try {
      const [u, t] = await Promise.all([
        api<Zugang>('/untis'),
        api<{ feed: Feed }>('/termine'),
      ]);
      setZugang(u);
      setFeed(t.feed);
      setFehler(null);
    } catch (e) {
      setFehler(e instanceof Error ? e.message : 'Einstellungen konnten nicht geladen werden.');
    } finally {
      setLaden(false);
    }
  }, []);

  useEffect(() => {
    void laden2();
  }, [laden2]);

  useEffect(() => {
    if (user) setName(user.name);
  }, [user]);

  /** Schulsuche mit kurzer Pause, damit nicht jeder Tastendruck rausgeht. */
  useEffect(() => {
    const wort = suche.trim();
    if (wort.length < 3) {
      setTreffer([]);
      return;
    }
    const zeit = setTimeout(async () => {
      setSuchend(true);
      try {
        const antwort = await api<{ schulen: Treffer[] }>(`/untis/schulen?suche=${encodeURIComponent(wort)}`);
        setTreffer(antwort.schulen);
      } catch (e) {
        setFehler(e instanceof Error ? e.message : 'Schulsuche nicht erreichbar.');
      } finally {
        setSuchend(false);
      }
    }, 400);
    return () => clearTimeout(zeit);
  }, [suche]);

  async function anmelden() {
    if (!gewaehlt) return;
    setArbeitet(true);
    setFehler(null);
    setHinweis(null);
    try {
      await api('/untis/anmelden', {
        body: {
          server: gewaehlt.server,
          schule: gewaehlt.schule,
          schulname: gewaehlt.name,
          benutzer: benutzer.trim(),
          passwort,
        },
      });
      setPasswort('');
      setGewaehlt(null);
      setTreffer([]);
      setSuche('');
      setHinweis('WebUntis verbunden. Der Stundenplan erscheint im Kalender.');
      await laden2();
    } catch (e) {
      setFehler(e instanceof Error ? e.message : 'Anmeldung fehlgeschlagen.');
    } finally {
      setArbeitet(false);
    }
  }

  async function pruefen() {
    setArbeitet(true);
    setFehler(null);
    setHinweis(null);
    try {
      await api('/untis/pruefen', { body: {} });
      setHinweis('Zugang gilt, der Stundenplan ist erreichbar.');
      await laden2();
    } catch (e) {
      setFehler(e instanceof Error ? e.message : 'Zugang gilt nicht mehr.');
      await laden2();
    } finally {
      setArbeitet(false);
    }
  }

  async function trennen() {
    if (!confirm('WebUntis-Zugang entfernen? Das gespeicherte Passwort wird gelöscht.')) return;
    setArbeitet(true);
    try {
      await api('/untis', { method: 'DELETE' });
      setHinweis('Zugang entfernt.');
      await laden2();
    } catch (e) {
      setFehler(e instanceof Error ? e.message : 'Zugang konnte nicht entfernt werden.');
    } finally {
      setArbeitet(false);
    }
  }

  async function feedNeu() {
    if (!confirm('Neuen Abo-Link erzeugen? Der bisherige Link wird ungültig.')) return;
    setFeedBusy(true);
    try {
      const antwort = await api<Feed>('/termine/feed/neu', { body: {} });
      setFeed(antwort);
    } catch (e) {
      setFehler(e instanceof Error ? e.message : 'Link konnte nicht erneuert werden.');
    } finally {
      setFeedBusy(false);
    }
  }

  async function feedLoeschen() {
    if (!confirm('Kalender-Abo abschalten? Der Link funktioniert danach nicht mehr.')) return;
    setFeedBusy(true);
    try {
      await api('/termine/feed', { method: 'DELETE' });
      setFeed(null);
    } catch (e) {
      setFehler(e instanceof Error ? e.message : 'Abo konnte nicht abgeschaltet werden.');
    } finally {
      setFeedBusy(false);
    }
  }

  async function kopieren() {
    if (!feed) return;
    try {
      await navigator.clipboard.writeText(feed.url);
      setKopiert(true);
      setTimeout(() => setKopiert(false), 2000);
    } catch {
      setFehler('Kopieren ging nicht — Link bitte markieren und selbst kopieren.');
    }
  }

  return (
    <Shell tab="einstellungen">
      <div className="scroll-thin h-full overflow-auto p-4">
        <div className="mx-auto max-w-3xl">
          <PageHead
            eyebrow="Konto und Dienste"
            title="Einstellungen"
            hint="Schule verbinden, Kalender abonnieren, Darstellung wählen."
          />

          {fehler && (
            <p className="mb-3 rounded-xl bg-[var(--danger)]/10 px-3 py-2 text-xs font-medium text-[var(--danger)]">
              {fehler}
            </p>
          )}
          {hinweis && (
            <p className="mb-3 rounded-xl bg-[var(--accent-soft)] px-3 py-2 text-xs font-medium">{hinweis}</p>
          )}

          {/* --- WebUntis --- */}
          <section className="card mb-4 p-4">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <p className="serif text-[17px]">WebUntis</p>
                <p className="text-[12px] text-muted">
                  Stundenplan und Prüfungen deiner Schule im Kalender.
                </p>
              </div>
              {zugang.verbunden && (
                <span className="badge" style={{ color: 'var(--accent)' }}>
                  <Check className="h-3 w-3" /> verbunden
                </span>
              )}
            </div>

            {laden ? (
              <p className="text-[12px] text-muted">Lädt …</p>
            ) : zugang.verbunden ? (
              <div className="space-y-3">
                <div className="card-soft p-3 text-[12.5px] leading-relaxed">
                  <p className="font-medium">{zugang.schulname || zugang.schule}</p>
                  <p className="text-muted">
                    Konto {zugang.benutzer}
                    {zugang.klasse ? ` · Klasse ${zugang.klasse}` : ''}
                  </p>
                  <p className="text-muted">Zuletzt geprüft: {datumZeit(zugang.geprueftAt)}</p>
                  {zugang.status === 'fehler' && zugang.fehler && (
                    <p className="mt-1 text-[var(--danger)]">{zugang.fehler}</p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <button className="btn btn-ghost" onClick={() => void pruefen()} disabled={arbeitet}>
                    <RefreshCw className="h-4 w-4" /> Zugang prüfen
                  </button>
                  <button className="btn btn-ghost" onClick={() => void trennen()} disabled={arbeitet}>
                    <Unlink className="h-4 w-4" /> Trennen
                  </button>
                  <button
                    className="btn btn-ghost"
                    onClick={() => {
                      setZugang({ verbunden: false });
                      setSuche('');
                    }}
                    title="Andere Schule oder anderes Konto verbinden"
                  >
                    <School className="h-4 w-4" /> Wechseln
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div>
                  <label className="label" htmlFor="schulsuche">
                    Schule suchen
                  </label>
                  <input
                    id="schulsuche"
                    className="input"
                    placeholder="z. B. Traunstein, Rosenheim, München"
                    value={suche}
                    onChange={(e) => {
                      setSuche(e.target.value);
                      setGewaehlt(null);
                    }}
                    autoComplete="off"
                  />
                  {suchend && <p className="mt-1 text-[11px] text-muted">Suche läuft …</p>}
                </div>

                {treffer.length > 0 && (
                  <div className="card-soft max-h-56 overflow-auto p-1">
                    {treffer.map((t) => (
                      <button
                        key={`${t.server}-${t.schule}`}
                        type="button"
                        className={`flex w-full flex-col items-start gap-0.5 rounded-lg px-3 py-2 text-left text-[12.5px] hover:bg-[var(--accent-soft)] ${
                          gewaehlt?.schule === t.schule ? 'bg-[var(--accent-soft)]' : ''
                        }`}
                        onClick={() => setGewaehlt(t)}
                      >
                        <span className="font-medium">{t.name}</span>
                        <span className="text-[11px] text-muted">{t.ort || t.server}</span>
                      </button>
                    ))}
                  </div>
                )}

                {suche.trim().length >= 3 && !suchend && treffer.length === 0 && (
                  <p className="text-[11.5px] text-muted">Keine Schule gefunden. Schreibweise prüfen oder Ort eingeben.</p>
                )}

                {gewaehlt && (
                  <div className="space-y-2">
                    <p className="text-[12px]">
                      Gewählt: <span className="font-medium">{gewaehlt.name}</span>
                    </p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <div>
                        <label className="label" htmlFor="wu-benutzer">
                          Benutzername
                        </label>
                        <input
                          id="wu-benutzer"
                          className="input"
                          value={benutzer}
                          onChange={(e) => setBenutzer(e.target.value)}
                          autoComplete="username"
                        />
                      </div>
                      <div>
                        <label className="label" htmlFor="wu-passwort">
                          Passwort
                        </label>
                        <input
                          id="wu-passwort"
                          className="input"
                          type="password"
                          value={passwort}
                          onChange={(e) => setPasswort(e.target.value)}
                          autoComplete="current-password"
                        />
                      </div>
                    </div>
                    <button
                      className="btn btn-primary"
                      onClick={() => void anmelden()}
                      disabled={arbeitet || !benutzer.trim() || !passwort}
                    >
                      {arbeitet ? 'Melde an …' : 'Verbinden'}
                    </button>
                    <p className="text-[11px] text-muted">
                      Das Passwort wird verschlüsselt gespeichert und nur für den Abruf des Stundenplans
                      verwendet. Du kannst den Zugang jederzeit trennen.
                    </p>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* --- Kalender-Abo --- */}
          <section className="card mb-4 p-4">
            <div className="mb-3">
              <p className="serif text-[17px]">Kalender-Abo</p>
              <p className="text-[12px] text-muted">
                Diesen Link in Google Kalender, Apple Kalender oder Outlook als Abo hinzufügen — Termine,
                Stundenplan und Prüfungen landen dort automatisch.
              </p>
            </div>
            {feed ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <input className="input flex-1" readOnly value={feed.url} onFocus={(e) => e.currentTarget.select()} />
                  <button className="btn btn-ghost" onClick={() => void kopieren()}>
                    {kopiert ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                    {kopiert ? 'kopiert' : 'kopieren'}
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button className="btn btn-ghost" onClick={() => void feedNeu()} disabled={feedBusy}>
                    <RefreshCw className="h-4 w-4" /> Link erneuern
                  </button>
                  <button className="btn btn-ghost" onClick={() => void feedLoeschen()} disabled={feedBusy}>
                    <Trash2 className="h-4 w-4" /> Abschalten
                  </button>
                </div>
              </div>
            ) : (
              <button
                className="btn btn-primary"
                onClick={async () => {
                  setFeedBusy(true);
                  try {
                    const antwort = await api<Feed>('/termine/feed', { body: {} });
                    setFeed(antwort);
                  } catch (e) {
                    setFehler(e instanceof Error ? e.message : 'Link konnte nicht angelegt werden.');
                  } finally {
                    setFeedBusy(false);
                  }
                }}
                disabled={feedBusy}
              >
                <CalendarDays className="h-4 w-4" /> Abo-Link anlegen
              </button>
            )}
          </section>

          {/* --- Darstellung --- */}
          <section className="card mb-4 p-4">
            <p className="serif mb-1 text-[17px]">Darstellung</p>
            <p className="mb-3 text-[12px] text-muted">Gilt für dieses Gerät.</p>
            <div className="flex gap-2">
              <button
                className={`btn ${thema === 'light' ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => {
                  themaSetzen('light');
                  setThema('light');
                }}
              >
                <Sun className="h-4 w-4" /> Hell
              </button>
              <button
                className={`btn ${thema === 'dark' ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => {
                  themaSetzen('dark');
                  setThema('dark');
                }}
              >
                <Moon className="h-4 w-4" /> Dunkel
              </button>
            </div>
          </section>

          {/* --- Konto --- */}
          <section className="card mb-4 p-4">
            <p className="serif mb-1 text-[17px]">Konto</p>
            <p className="mb-3 text-[12px] text-muted">{user?.email}</p>
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-[180px] flex-1">
                <label className="label" htmlFor="kontoname">
                  Name
                </label>
                <input
                  id="kontoname"
                  className="input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="name"
                />
              </div>
              <button
                className="btn btn-ghost"
                disabled={kontoBusy || name.trim().length < 2 || name.trim() === user?.name}
                onClick={async () => {
                  setKontoBusy(true);
                  setFehler(null);
                  try {
                    await api('/auth/me', { method: 'PATCH', body: { name: name.trim() } });
                    await refresh();
                    setHinweis('Name gespeichert.');
                  } catch (e) {
                    setFehler(e instanceof Error ? e.message : 'Name konnte nicht gespeichert werden.');
                  } finally {
                    setKontoBusy(false);
                  }
                }}
              >
                Speichern
              </button>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button className="btn btn-ghost" onClick={() => navigate('#/benachrichtigungen')}>
                <Bell className="h-4 w-4" /> Benachrichtigungen
              </button>
              <button className="btn btn-ghost" onClick={logout}>
                <LogOut className="h-4 w-4" /> Abmelden
              </button>
            </div>
          </section>

          {/* --- Passwort --- */}
          <section className="card mb-4 p-4">
            <p className="serif mb-1 text-[17px]">Passwort ändern</p>
            <p className="mb-3 text-[12px] text-muted">
              Nach dem Ändern meldest du dich neu an — andere Geräte werden abgemeldet.
            </p>
            <div className="grid gap-2 sm:grid-cols-3">
              <div>
                <label className="label" htmlFor="pass-alt">
                  aktuell
                </label>
                <input
                  id="pass-alt"
                  className="input"
                  type="password"
                  value={passAlt}
                  onChange={(e) => setPassAlt(e.target.value)}
                  autoComplete="current-password"
                />
              </div>
              <div>
                <label className="label" htmlFor="pass-neu">
                  neu
                </label>
                <input
                  id="pass-neu"
                  className="input"
                  type="password"
                  value={passNeu}
                  onChange={(e) => setPassNeu(e.target.value)}
                  autoComplete="new-password"
                />
              </div>
              <div>
                <label className="label" htmlFor="pass-wieder">
                  wiederholen
                </label>
                <input
                  id="pass-wieder"
                  className="input"
                  type="password"
                  value={passWieder}
                  onChange={(e) => setPassWieder(e.target.value)}
                  autoComplete="new-password"
                />
              </div>
            </div>
            <button
              className="btn btn-primary mt-3"
              disabled={
                kontoBusy ||
                !passAlt ||
                passNeu.length < 8 ||
                passNeu !== passWieder
              }
              onClick={async () => {
                setKontoBusy(true);
                setFehler(null);
                try {
                  await api('/auth/password', { body: { current: passAlt, next: passNeu } });
                  setHinweis('Passwort geändert — bitte neu anmelden.');
                  setTimeout(() => logout(), 900);
                } catch (e) {
                  setFehler(e instanceof Error ? e.message : 'Passwort konnte nicht geändert werden.');
                } finally {
                  setKontoBusy(false);
                }
              }}
            >
              Passwort ändern
            </button>
            {passNeu.length > 0 && passNeu.length < 8 && (
              <p className="mt-1 text-[11px] text-muted">Mindestens 8 Zeichen.</p>
            )}
            {passWieder.length > 0 && passNeu !== passWieder && (
              <p className="mt-1 text-[11px] text-[var(--danger)]">Die beiden Eingaben stimmen nicht überein.</p>
            )}
          </section>
        </div>
      </div>
    </Shell>
  );
}
