import { api } from './api';

/**
 * Ansichtszustand wie ihn der Server je Konto hält.
 *
 * Gleiche Form wie in `server/zustand.ts`. Gespeichert wird entprellt, damit
 * nicht jeder Klick eine Anfrage auslöst; geladen einmal beim Öffnen der Seite.
 */
export type AnsichtZustand = {
  expanded: string[];
  ordner: string | null;
  reiter: Array<{ id: string; name: string }>;
  aktiv: string | null;
  split: boolean;
  zweite: string | null;
  seite: boolean;
  chat: boolean;
};

/** Zustand dieses Kontos holen — `null`, solange noch keiner gespeichert wurde. */
export async function ladeAnsicht(): Promise<AnsichtZustand | null> {
  const daten = await api<{ zustand: AnsichtZustand | null }>('/zustand');
  return daten.zustand ?? null;
}

/** So lange nach der letzten Änderung warten, bevor gespeichert wird. */
const SPEICHERN_NACH_MS = 700;

let timer: number | null = null;
let wartend: AnsichtZustand | null = null;

/** Zustand merken; gespeichert wird kurz nach der letzten Änderung. */
export function merkeAnsicht(zustand: AnsichtZustand): void {
  wartend = zustand;
  if (timer !== null) window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    timer = null;
    const daten = wartend;
    if (!daten) return;
    /* Ohne Server bleibt die Ansicht im localStorage erhalten — kein Fehler nötig. */
    void api('/zustand', { method: 'PUT', body: { zustand: daten } }).catch(() => undefined);
  }, SPEICHERN_NACH_MS);
}
