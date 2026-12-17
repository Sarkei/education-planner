import { api, apiBlob } from './api';
import type { NodeItem } from './types';

/**
 * Der Sync-Ordner des NAS liegt als Inhalt in der obersten Ebene des Dateibaums
 * — kein eigener Knoten „Sync-Ordner“ mehr davor.
 *
 * Die Einträge sind keine Zeilen der Datenbank, sondern Dateien auf dem NAS,
 * die Syncthing mit Laptop und Handy teilt. Im Baum tragen sie deshalb eine
 * Kennung mit Vorsprung (`nas:`) statt einer UUID — daran erkennt der Rest der
 * Dateien-Seite, dass hier der Sync gemeint ist und nicht die App-Ablage.
 * Die oberste Sync-Ebene hat `parentId: null`; sie bildet seit 3.4.2 die
 * Wurzel der Dateien-Seite allein, die eigene Ablage steht dort nicht mehr.
 */

export type NasEintrag = {
  pfad: string;
  name: string;
  typ: 'ordner' | 'datei';
  groesse: number;
  geaendert: string;
  art: string;
};

export const NAS_WURZEL = 'nas:';

const CHUNK = 8 * 1024 * 1024;

export function istNas(id: string | null | undefined): id is string {
  return typeof id === 'string' && id.startsWith(NAS_WURZEL);
}

/** Pfad hinter einer Kennung: `nas:IT/Netz` → `IT/Netz`. */
export function nasPfad(id: string): string {
  return id.slice(NAS_WURZEL.length);
}

export function nasId(pfad: string): string {
  return `${NAS_WURZEL}${pfad}`;
}

/**
 * Kennung für einen Upload-Auftrag.
 *
 * `crypto.randomUUID()` gibt es nur in sicheren Kontexten (https, localhost).
 * Wer die App über die LAN-Adresse mit http öffnet, bekam beim Hochladen in den
 * Sync-Ordner „crypto.randomUUID is not a function" und die Datei blieb weg.
 * Deshalb hier ein Ausweichweg ohne diesen Aufruf.
 */
export function auftragsKennung(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const zufall = () => Math.random().toString(36).slice(2, 10);
  return `u-${Date.now().toString(36)}-${zufall()}${zufall()}`;
}

/**
 * Elternschlüssel im Baum: bei `IT/Netz` der Ordner `IT`, in der obersten Ebene
 * `null` — dort stehen die Einträge neben den eigenen Dateien.
 */
export function nasEltern(pfad: string): string | null {
  return pfad.includes('/') ? nasId(pfad.slice(0, pfad.lastIndexOf('/'))) : null;
}

/** Eintrag aus dem Sync als Baumknoten; `special` trägt die Art für die Vorschau. */
export function alsKnoten(eintrag: NasEintrag): NodeItem {
  return {
    id: nasId(eintrag.pfad),
    parentId: nasEltern(eintrag.pfad),
    name: eintrag.name,
    kind: eintrag.typ === 'ordner' ? 'folder' : 'file',
    mime: null,
    size: eintrag.groesse,
    version: 0,
    ownerId: 0,
    shared: false,
    permission: 'owner',
    updatedAt: eintrag.geaendert,
    position: 0,
    special: eintrag.typ === 'ordner' ? null : eintrag.art,
  };
}

/** Inhalt eines Sync-Ordners als Baumknoten. */
export async function nasInhalt(pfad: string): Promise<NodeItem[]> {
  const daten = await api<{ eintraege: NasEintrag[] }>(`/nas/liste?pfad=${encodeURIComponent(pfad)}`);
  return daten.eintraege.map(alsKnoten);
}

/** Ordner im Sync anlegen — `ziel` ist der volle Pfad samt neuem Namen. */
export async function nasOrdnerAnlegen(ziel: string): Promise<void> {
  await api('/nas/ordner', { body: { pfad: ziel } });
}

/** Leere Datei im Sync anlegen — vorhandene Namen lehnt der Server mit 409 ab. */
export async function nasDateiAnlegen(ziel: string): Promise<void> {
  await api('/nas/datei', { body: { pfad: ziel } });
}

/** Aus dem Sync nehmen; die Datei landet im Papierkorb des NAS. */
export async function nasLoeschen(pfad: string): Promise<void> {
  await api(`/nas/datei?pfad=${encodeURIComponent(pfad)}`, { method: 'DELETE' });
}

/** Datei in 8-MB-Stücken hochladen — Cloudflare bricht große Anfragen ab. */
export async function nasHochladen(
  datei: File,
  ziel: string,
  fortschritt: (prozent: number) => void,
): Promise<void> {
  const auftrag = auftragsKennung();
  const stuecke = Math.max(1, Math.ceil(datei.size / CHUNK));
  for (let i = 0; i < stuecke; i += 1) {
    const stueck = datei.slice(i * CHUNK, Math.min(datei.size, (i + 1) * CHUNK));
    const frage = new URLSearchParams({
      pfad: ziel,
      name: datei.name,
      auftrag,
      teil: String(i),
      teile: String(stuecke),
      groesse: String(datei.size),
    });
    await api(`/nas/upload?${frage.toString()}`, {
      method: 'POST',
      raw: stueck,
      contentType: 'application/octet-stream',
    });
    fortschritt(Math.round(((i + 1) / stuecke) * 100));
  }
}

/** Umbenennen und Verschieben sind im Sync derselbe Aufruf. */
export async function nasVerschieben(von: string, nach: string): Promise<void> {
  await api('/nas/verschieben', { body: { von, nach } });
}

export async function nasHerunterladen(eintrag: NasEintrag): Promise<void> {
  const blob = await apiBlob(`/nas/roh?pfad=${encodeURIComponent(eintrag.pfad)}&herunterladen=1`);
  const objektUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objektUrl;
  a.download = eintrag.name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(objektUrl), 4000);
}
