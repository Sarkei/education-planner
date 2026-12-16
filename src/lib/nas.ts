import { api, apiBlob } from './api';
import type { NodeItem } from './types';

/**
 * Der Sync-Ordner des NAS hängt als eigener Zweig im normalen Dateibaum.
 *
 * Die Einträge sind keine Zeilen der Datenbank, sondern Dateien auf dem NAS,
 * die Syncthing mit Laptop und Handy teilt. Im Baum tragen sie deshalb eine
 * Kennung mit Vorsprung (`nas:`) statt einer UUID — daran erkennt der Rest der
 * Dateien-Seite, dass hier der Sync gemeint ist und nicht die App-Ablage.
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

/** Wurzelknoten „Sync-Ordner" im Dateibaum. */
export const NAS_KNOTEN: NodeItem = {
  id: NAS_WURZEL,
  parentId: null,
  name: 'Sync-Ordner',
  kind: 'folder',
  mime: null,
  size: 0,
  version: 0,
  ownerId: 0,
  shared: false,
  permission: 'owner',
  updatedAt: '',
  position: 0,
  special: 'sync',
};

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

/** Eintrag aus dem Sync als Baumknoten; `special` trägt die Art für die Vorschau. */
export function alsKnoten(eintrag: NasEintrag): NodeItem {
  return {
    id: nasId(eintrag.pfad),
    parentId: eintrag.pfad.includes('/')
      ? nasId(eintrag.pfad.slice(0, eintrag.pfad.lastIndexOf('/')))
      : NAS_WURZEL,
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

/** Datei in 8-MB-Stücken hochladen — Cloudflare bricht große Anfragen ab. */
export async function nasHochladen(
  datei: File,
  ziel: string,
  fortschritt: (prozent: number) => void,
): Promise<void> {
  const auftrag = crypto.randomUUID();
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
