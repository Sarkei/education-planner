import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CalendarDays,
  Eye,
  EyeOff,
  FileText,
  GraduationCap,
  Loader2,
  LogIn,
  PenLine,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

type Modus = 'login' | 'register';

/** Nutzenpunkte im Marken-Panel (nur ab 1024 px sichtbar). */
const NUTZEN = [
  { Icon: CalendarDays, text: 'Stundenplan und Blockplan auf einen Blick' },
  { Icon: FileText, text: 'Unterlagen und Aufgaben an einem Ort' },
  { Icon: PenLine, text: 'PDF-Werkzeuge mit Text, Stift und Textmarker' },
];

const TAGE = ['Mo', 'Di', 'Mi', 'Do', 'Fr'];

type Fach = { name: string; raum: string; ton: 'a' | 'b' | 'c' };

/** Auszug aus einem Blockplan — reine Illustration, keine echten Daten. */
const PLAN: Array<{ zeit: string; faecher: Fach[] }> = [
  {
    zeit: '1.–2.',
    faecher: [
      { name: 'Mathe', raum: 'A 204', ton: 'a' },
      { name: 'Deutsch', raum: 'B 112', ton: 'b' },
      { name: 'LF 4', raum: 'Werk 2', ton: 'c' },
      { name: 'WiSo', raum: 'A 108', ton: 'a' },
      { name: 'Englisch', raum: 'B 114', ton: 'b' },
    ],
  },
  {
    zeit: '3.–4.',
    faecher: [
      { name: 'LF 4', raum: 'Werk 2', ton: 'c' },
      { name: 'Englisch', raum: 'B 114', ton: 'b' },
      { name: 'Sport', raum: 'Halle', ton: 'c' },
      { name: 'Deutsch', raum: 'B 112', ton: 'b' },
      { name: 'Mathe', raum: 'A 204', ton: 'a' },
    ],
  },
];

/** Vorschau-Karte: reines HTML/CSS, für Screenreader ausgeblendet. */
function StundenplanAuszug() {
  return (
    <div className="anmeldung__plan" aria-hidden="true">
      <div className="anmeldung__plan-kopf">
        <span className="anmeldung__plan-titel">Stundenplan-Auszug</span>
        <span className="anmeldung__plan-kw">KW 49</span>
      </div>

      <div className="anmeldung__plan-raster">
        <span />
        {TAGE.map((tag) => (
          <span key={tag} className="anmeldung__plan-tag">
            {tag}
          </span>
        ))}

        {PLAN.map((zeile) => {
          const zellen = zeile.faecher.map((fach, i) => (
            <span key={`${zeile.zeit}-${fach.name}-${i}`} className="anmeldung__plan-fach">
              <span className={`anmeldung__plan-balken anmeldung__plan-balken--${fach.ton}`} />
              <span className="anmeldung__plan-fach-name">{fach.name}</span>
              <span className="anmeldung__plan-fach-raum">{fach.raum}</span>
            </span>
          ));
          return (
            <div key={zeile.zeit} className="anmeldung__plan-zeile">
              <span className="anmeldung__plan-zeit">{zeile.zeit}</span>
              {zellen}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function LoginPage() {
  const { login, register } = useAuth();
  const isDemo = new URLSearchParams(window.location.search).has('demo');

  const [modus, setModus] = useState<Modus>('login');
  const [needsSetup, setNeedsSetup] = useState(false);
  const [email, setEmail] = useState('');
  const [passwort, setPasswort] = useState('');
  const [name, setName] = useState('');
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [sichtbar, setSichtbar] = useState(false);

  const reiterLogin = useRef<HTMLButtonElement | null>(null);
  const reiterRegister = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    void api<{ needsSetup: boolean }>('/auth/config')
      .then((d) => {
        setNeedsSetup(d.needsSetup);
        // In der Demo gibt es keine Reiter — dort also nicht in die Registrierung springen.
        if (d.needsSetup && !isDemo) setModus('register');
      })
      .catch(() => undefined);
  }, []);

  async function absenden(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setFehler(null);
    setLaeuft(true);
    try {
      if (modus === 'login') await login(email.trim(), passwort);
      else await register(email.trim(), passwort, name.trim());
    } catch (err) {
      setFehler(err instanceof Error ? err.message : 'Anmeldung fehlgeschlagen.');
    } finally {
      setLaeuft(false);
    }
  }

  function wechsle(naechster: Modus): void {
    setModus(naechster);
    setFehler(null);
  }

  /** Reiter wie eine echte tablist bedienen: Pfeile, Pos1, Ende. */
  function reiterTasten(e: React.KeyboardEvent<HTMLDivElement>): void {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const ziel: Modus =
      e.key === 'Home' ? 'login' : e.key === 'End' ? 'register' : modus === 'login' ? 'register' : 'login';
    wechsle(ziel);
    (ziel === 'login' ? reiterLogin : reiterRegister).current?.focus();
  }

  const knopfText = modus === 'login' ? 'Anmelden' : 'Konto anlegen';
  const jahr = new Date().getFullYear();

  return (
    <div className="anmeldung">
      <div className="anmeldung__rahmen">
        {/* -------------------------------------------------- Marken-Panel */}
        <aside className="anmeldung__marke" aria-label="Über Education Planner">
          <div className="anmeldung__kopf">
            <span className="anmeldung__logo" aria-hidden="true">
              <GraduationCap className="h-[22px] w-[22px]" strokeWidth={2.1} />
            </span>
            <span className="anmeldung__name">
              Education Planner
              <span className="anmeldung__sub">Für Berufsschule und Ausbildung</span>
            </span>
          </div>

          <div className="anmeldung__haupt">
            <h2 className="anmeldung__claim">
              Alles für die Ausbildung.
              <br />
              An einem Ort.
            </h2>
            <p className="anmeldung__beschreibung">
              Plan, Unterlagen und Arbeitsblätter liegen sonst in drei Apps und zwei Ordnern. Hier
              liegen sie zusammen — und du findest sie im Unterricht wieder.
            </p>

            <ul className="anmeldung__nutzen">
              {NUTZEN.map(({ Icon, text }) => (
                <li key={text} className="anmeldung__punkt">
                  <span className="anmeldung__punkt-icon" aria-hidden="true">
                    <Icon className="h-[14px] w-[14px]" strokeWidth={2.2} />
                  </span>
                  {text}
                </li>
              ))}
            </ul>

            <StundenplanAuszug />
          </div>

          <p className="anmeldung__satz">
            Stundenplan, Unterlagen und PDF-Werkzeuge — ein Zugang für die ganze Ausbildung.
          </p>
        </aside>

        {/* ------------------------------------------------------ Formular */}
        <div className="anmeldung__spalte">
          <div className="anmeldung__karte">
            <header className="anmeldung__karte-kopf">
              <h1 className="anmeldung__titel">
                {modus === 'login' ? 'Willkommen zurück' : 'Konto anlegen'}
              </h1>
              <p className="anmeldung__text">
                {modus === 'login'
                  ? 'Melde dich an, um deinen Stundenplan und deine Unterlagen zu öffnen.'
                  : 'Ein Konto genügt für Ausbildung, Blockplan und alle Unterlagen.'}
              </p>
            </header>

            {needsSetup && (
              <p className="anmeldung__setup" role="status">
                <ShieldCheck className="mt-[1px] h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Erster Start: Das erste Konto wird Administrator.</span>
              </p>
            )}

            {!isDemo && (
              <div
                className="anmeldung__reiter"
                role="tablist"
                aria-label="Anmelden oder registrieren"
                onKeyDown={reiterTasten}
              >
                <button
                  ref={reiterLogin}
                  type="button"
                  role="tab"
                  id="anmeldung-reiter-login"
                  aria-selected={modus === 'login'}
                  aria-controls="anmeldung-panel"
                  tabIndex={modus === 'login' ? 0 : -1}
                  className="anmeldung__reiter-knopf"
                  onClick={() => wechsle('login')}
                >
                  Anmelden
                </button>
                <button
                  ref={reiterRegister}
                  type="button"
                  role="tab"
                  id="anmeldung-reiter-register"
                  aria-selected={modus === 'register'}
                  aria-controls="anmeldung-panel"
                  tabIndex={modus === 'register' ? 0 : -1}
                  className="anmeldung__reiter-knopf"
                  onClick={() => wechsle('register')}
                >
                  Registrieren
                </button>
              </div>
            )}

            <div
              id="anmeldung-panel"
              role={isDemo ? undefined : 'tabpanel'}
              aria-labelledby={
                isDemo ? undefined : modus === 'login' ? 'anmeldung-reiter-login' : 'anmeldung-reiter-register'
              }
            >
              <form className="anmeldung__form" onSubmit={absenden}>
                {modus === 'register' && (
                  <div className="anmeldung__feld">
                    <label className="anmeldung__label" htmlFor="anmeldung-name">
                      Name
                    </label>
                    <input
                      id="anmeldung-name"
                      className="anmeldung__eingabe"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Vor- und Nachname"
                      autoComplete="name"
                      required
                      minLength={2}
                    />
                  </div>
                )}

                <div className="anmeldung__feld">
                  <label className="anmeldung__label" htmlFor="anmeldung-email">
                    E-Mail
                  </label>
                  <input
                    id="anmeldung-email"
                    className="anmeldung__eingabe"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="du@berufsschule.de"
                    autoComplete="email"
                    autoCapitalize="none"
                    spellCheck={false}
                    required
                  />
                </div>

                <div className="anmeldung__feld">
                  <label className="anmeldung__label" htmlFor="anmeldung-passwort">
                    Passwort
                  </label>
                  <span className="anmeldung__eingabe-rahmen">
                    <input
                      id="anmeldung-passwort"
                      className="anmeldung__eingabe anmeldung__eingabe--passwort"
                      type={sichtbar ? 'text' : 'password'}
                      value={passwort}
                      onChange={(e) => setPasswort(e.target.value)}
                      placeholder={modus === 'register' ? 'mindestens 8 Zeichen' : '••••••••'}
                      autoComplete={modus === 'login' ? 'current-password' : 'new-password'}
                      required
                      minLength={8}
                    />
                    <button
                      type="button"
                      className="anmeldung__auge"
                      aria-label={sichtbar ? 'Passwort verbergen' : 'Passwort anzeigen'}
                      aria-pressed={sichtbar}
                      onClick={() => setSichtbar((v) => !v)}
                    >
                      {sichtbar ? (
                        <EyeOff className="h-[17px] w-[17px]" aria-hidden="true" />
                      ) : (
                        <Eye className="h-[17px] w-[17px]" aria-hidden="true" />
                      )}
                    </button>
                  </span>
                </div>

                {fehler && (
                  <p className="anmeldung__fehler" role="alert">
                    <AlertCircle className="mt-[2px] h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{fehler}</span>
                  </p>
                )}

                <button type="submit" className="anmeldung__knopf" disabled={laeuft} aria-busy={laeuft}>
                  {laeuft ? (
                    <Loader2 className="anmeldung__spinner h-4 w-4" aria-hidden="true" />
                  ) : modus === 'login' ? (
                    <LogIn className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <UserPlus className="h-4 w-4" aria-hidden="true" />
                  )}
                  {laeuft ? `${knopfText} …` : knopfText}
                </button>
              </form>
            </div>

            <p className="anmeldung__wechsel">
              {modus === 'login' ? 'Noch kein Konto?' : 'Schon ein Konto?'}{' '}
              <button
                type="button"
                className="anmeldung__textlink"
                onClick={() => wechsle(modus === 'login' ? 'register' : 'login')}
              >
                {modus === 'login' ? 'Jetzt registrieren' : 'Zur Anmeldung'}
              </button>
            </p>
          </div>

          <p className="anmeldung__fuss">
            <ShieldCheck className="h-[13px] w-[13px]" aria-hidden="true" />
            <span>Selbst&nbsp;gehostet</span>
            <span className="anmeldung__fuss-extra"><span aria-hidden="true">·</span> Deine Daten bleiben bei dir</span>
            <span><span aria-hidden="true">·</span> {jahr}</span>
          </p>
        </div>
      </div>
    </div>
  );
}
