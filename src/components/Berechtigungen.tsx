/**
 * Berechtigungen beim ersten Start — Push direkt mit angemeldet.
 *
 * **Warum das gebraucht wird:** Die Push-Anmeldung lag bisher als Karte im
 * Profil. Wer sie nie öffnete, bekam nie eine Benachrichtigung — auf dem Handy
 * wirkte die App dann „stumm", obwohl der Server sendet.
 *
 * **Warum ein Hinweis statt eines sofortigen Browser-Dialogs:** Steht der
 * Anmelde-Dialog ungefragt im Weg, lehnen viele ab (Browser zeigen ihn nur
 * einmal und merken sich die Ablehnung dauerhaft). Deshalb erst ein kurzer
 * Hinweis, was die App anbietet, dann ein Tipp — der Dialog erscheint danach.
 *
 * **Was hier passiert:**
 *   1. Service Worker registrieren (nötig für Push, auch ohne Berechtigung)
 *   2. Berechtigung anfragen
 *   3. Bei Zustimmung: Gerät beim Server anmelden (gleicher Endpunkt wie die
 *      Karte im Profil, `/api/push/subscribe`)
 *   4. Ergebnis merken (`permEingerichtet`), damit der Hinweis einmalig bleibt
 *
 * Schlägt etwas fehl (kein Push-Server, http statt https), bleibt die App
 * benutzbar — der Hinweis kommt beim nächsten Start erneut.
 */
import { useCallback, useEffect, useState } from 'react';

const MERKER = 'berechtigungen.eingerichtet';

/** Der öffentliche VAPID-Schlüssel kommt als Base64url vom Server. */
function schluesselAlsBytes(b64: string): ArrayBuffer {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const roh = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(roh.length);
  for (let i = 0; i < roh.length; i += 1) bytes[i] = roh.charCodeAt(i);
  /*
   * ArrayBuffer statt Uint8Array: mit neueren TypeScript-Fassungen ist
   * `Uint8Array<ArrayBufferLike>` nicht mehr als BufferSource zulaessig, und
   * aeltere Fassungen (icehockey) akzeptieren den ArrayBuffer ebenfalls.
   */
  return bytes.buffer;
}

export function BerechtigungenEinrichten({
  authHeader,
  basis = '/api/push',
  titel = 'Benachrichtigungen aktivieren',
  text = 'Damit Erinnerungen und Hinweise ankommen, braucht die App eine Erlaubnis. Du kannst das jederzeit im Profil ändern.',
}: {
  /** Kopfzeilen mit dem Anmelde-Token. */
  authHeader: () => Record<string, string>;
  basis?: string;
  titel?: string;
  text?: string;
}) {
  const [zeigen, setZeigen] = useState(false);
  const [laeuft, setLaeuft] = useState(false);
  const [meldung, setMeldung] = useState<string | null>(null);

  /* Einmalig pro Gerät: nur fragen, wenn noch nichts hinterlegt ist. */
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (localStorage.getItem(MERKER) === 'ja') return;
    /* Browser kann kein Push (z. B. http oder alter WebView) — dann nicht fragen. */
    if (!('Notification' in window) || !('serviceWorker' in navigator)) return;
    /* Schon erlaubt (z. B. nach Neuinstallation): nur die Anmeldung nachziehen. */
    setZeigen(true);
  }, []);

  const einrichten = useCallback(async () => {
    setLaeuft(true);
    setMeldung(null);
    try {
      if (!('serviceWorker' in navigator)) throw new Error('Dieser Browser kann keine Benachrichtigungen.');

      /* Service Worker ist Voraussetzung für Push — auch für spätere Nachrichten. */
      const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      await navigator.serviceWorker.ready;

      let erlaubnis = Notification.permission;
      if (erlaubnis === 'default') erlaubnis = await Notification.requestPermission();
      if (erlaubnis !== 'granted') {
        setMeldung('Ohne Erlaubnis kommen keine Nachrichten an. Du kannst es im Profil nachholen.');
        return;
      }

      const kr = await fetch(`${basis}/key`, { headers: authHeader() });
      if (!kr.ok) throw new Error('Der Server nimmt gerade keine Anmeldungen an.');
      const { publicKey } = (await kr.json()) as { publicKey?: string };
      if (!publicKey) throw new Error('Kein Schlüssel vom Server.');

      const vorhanden = await reg.pushManager.getSubscription();
      const sub =
        vorhanden ??
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: schluesselAlsBytes(publicKey),
        }));

      const sr = await fetch(`${basis}/subscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader() },
        body: JSON.stringify({ subscription: sub.toJSON(), geraet: navigator.userAgent.slice(0, 60) }),
      });
      if (!sr.ok) throw new Error('Der Server hat die Anmeldung abgelehnt.');

      localStorage.setItem(MERKER, 'ja');
      setZeigen(false);
    } catch (e) {
      setMeldung(e instanceof Error ? e.message : 'Einrichtung fehlgeschlagen.');
    } finally {
      setLaeuft(false);
    }
  }, [authHeader, basis]);

  const spaeter = () => {
    /* Nicht dauerhaft merken: beim nächsten Start darf der Hinweis wiederkommen. */
    setZeigen(false);
  };

  if (!zeigen) return null;

  return (
    <div
      role="dialog"
      aria-modal="false"
      className="fixed inset-x-3 bottom-3 z-50 mx-auto max-w-md rounded-2xl border border-[var(--border-muted)] bg-[var(--card-bg)] p-4 shadow-2xl sm:inset-x-auto sm:right-4"
    >
      <p className="text-[13px] font-semibold text-[var(--foreground)]">{titel}</p>
      <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--text-muted)]">{text}</p>
      {meldung && (
        <p className="mt-2 rounded-lg bg-[var(--surface-gray)] px-2 py-1.5 text-[11px] text-[var(--text-muted)]">
          {meldung}
        </p>
      )}
      <div className="mt-3 flex items-center gap-2">
        <button
          type="button"
          onClick={() => void einrichten()}
          disabled={laeuft}
          className="rounded-xl border border-[var(--simple-accent)] bg-[var(--simple-accent)] px-3 py-2 text-[12px] font-semibold text-white disabled:opacity-50"
        >
          {laeuft ? 'Einrichten …' : 'Jetzt aktivieren'}
        </button>
        <button
          type="button"
          onClick={spaeter}
          className="rounded-xl px-3 py-2 text-[12px] font-semibold text-[var(--text-muted)]"
        >
          Später
        </button>
      </div>
    </div>
  );
}
