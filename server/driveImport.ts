/**
 * Ordner aus Google Drive übernehmen — ohne Zusatzpaket.
 *
 * Der Browser kann Ordner zwar als `webkitdirectory` hochladen, aber dein
 * `bildung`-Ordner hat 274 Ordner und über 1000 Dateien (616 MB). Das im
 * Browser zu tun hieße: alles durch den Tunnel schicken, Rechner blockiert,
 * Abbruch bei jedem Netzfehler.
 *
 * Stattdessen liest der **Server** den Ordner direkt über die Drive-API und
 * legt Ordner und Dateien im Dateispeicher an. Der Browser startet den Lauf
 * und fragt im Sekundentakt den Fortschritt ab.
 *
 * Bewusst ohne `googleapis`-Paket: das sind ~50 MB Abhängigkeiten für vier
 * HTTP-Aufrufe. Der OAuth-Token liegt als `authorized_user` in
 * `/opt/data/google_token.json`; wir holen uns das Access-Token per
 * refresh_token und rufen die REST-Endpunkte selbst.
 */

import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pool } from './db';
import { canWrite, fail, nodeAccess, requireAuth, type AuthRequest } from './guards';
import { absolute, FILES_ROOT, relative as relativePath, safeName, writeAtomic } from './storage';
import { indexNode } from './indexer';
import { mimeFor } from './templates';
import { sicher } from './async-router';

export const driveImportRouter = sicher(Router());

/** Ordner, die nicht mitkommen (Versionsverwaltung, Systemmüll). */
const AUSLASSEN = new Set(['.git', '.svn', '.DS_Store', 'Thumbs.db', 'node_modules', '__pycache__']);

/** Google-Formate, die es nur als Export gibt. */
const EXPORTE: Record<string, { mime: string; endung: string }> = {
  'application/vnd.google-apps.document': { mime: 'application/pdf', endung: '.pdf' },
  'application/vnd.google-apps.spreadsheet': {
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    endung: '.xlsx',
  },
  'application/vnd.google-apps.presentation': {
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    endung: '.pptx',
  },
};

type Datei = { id: string; name: string; mimeType: string; size?: string | null };

type Lauf = {
  id: string;
  userId: number;
  parentId: string | null;
  name: string;
  status: 'laeuft' | 'fertig' | 'fehler';
  ordner: number;
  dateien: number;
  gesamtDateien: number;
  uebersprungen: number;
  bytes: number;
  fehler: number;
  aktuell: string;
  meldung?: string;
  gestartet: number;
};

/** Läufe im Arbeitsspeicher — sie leben, solange der Serverprozess läuft. */
const laeufe = new Map<string, Lauf>();

// ----------------------------------------------------------------- Drive-Zugang

/**
 * Wo der Google-Token liegt. Reihenfolge: Umgebungsvariable, dann die Orte, an
 * denen er im Betrieb tatsächlich steht. `/opt/data` gibt es nur im
 * Hermes-Container, `/data/secrets` ist der Ort im App-Container (root-owned,
 * mode 600) — der Deploy-Nutzer kann die Compose nicht ändern, deshalb sucht
 * der Code selbst.
 */
function tokenPfad(): string | null {
  const kandidaten = [
    process.env.GOOGLE_TOKEN_FILE,
    '/data/secrets/google_token.json',
    '/opt/data/google_token.json',
    '/app/secrets/google_token.json',
  ].filter(Boolean) as string[];
  return kandidaten.find((p) => fs.existsSync(p)) ?? null;
}

let accessToken: { wert: string; bis: number } | null = null;

/**
 * Access-Token aus dem gespeicherten `authorized_user`-Token holen.
 * Erneuert automatisch, wenn er abläuft (Drive-Aufrufe laufen lange).
 */
async function holeAccessToken(): Promise<string> {
  if (accessToken && Date.now() < accessToken.bis - 60_000) return accessToken.wert;

  const datei = tokenPfad();
  if (!datei) {
    throw new Error(
      'Kein Google-Token gefunden. Der Ordner-Import braucht einen autorisierten Zugang — ' +
        'der Token gehört nach /data/secrets/google_token.json (mode 600).',
    );
  }
  const roh = JSON.parse(fs.readFileSync(datei, 'utf8')) as {
    token?: string;
    expiry?: string;
    client_id?: string;
    client_secret?: string;
    refresh_token?: string;
  };

  // Noch gültig? Dann direkt nehmen.
  if (roh.token && roh.expiry && new Date(roh.expiry).getTime() > Date.now() + 120_000) {
    accessToken = { wert: roh.token, bis: new Date(roh.expiry).getTime() };
    return roh.token;
  }
  if (!roh.client_id || !roh.client_secret || !roh.refresh_token) {
    throw new Error('Der Google-Token lässt sich nicht erneuern (client_id/refresh_token fehlt).');
  }

  const antwort = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: roh.client_id,
      client_secret: roh.client_secret,
      refresh_token: roh.refresh_token,
      grant_type: 'refresh_token',
    }),
  });
  if (!antwort.ok) {
    throw new Error(`Google-Token konnte nicht erneuert werden (${antwort.status}).`);
  }
  const daten = (await antwort.json()) as { access_token: string; expires_in: number };
  accessToken = { wert: daten.access_token, bis: Date.now() + daten.expires_in * 1000 };

  // Zurück in die Datei schreiben, damit andere Prozesse ihn mitnutzen können.
  try {
    fs.writeFileSync(
      datei,
      JSON.stringify(
        {
          ...roh,
          token: daten.access_token,
          expiry: new Date(accessToken.bis).toISOString(),
        },
        null,
        2,
      ),
      { mode: 0o600 },
    );
  } catch {
    /* Nicht kritisch: der Token liegt für diesen Lauf im Speicher. */
  }
  return daten.access_token;
}

const DRIVE = 'https://www.googleapis.com/drive/v3/files';

/** Kinder eines Ordners, seitenweise. */
async function kinder(id: string): Promise<Datei[]> {
  const token = await holeAccessToken();
  const out: Datei[] = [];
  let seite: string | undefined;
  do {
    const url = new URL(DRIVE);
    url.searchParams.set('q', `'${id}' in parents and trashed = false`);
    url.searchParams.set('fields', 'nextPageToken, files(id,name,mimeType,size)');
    url.searchParams.set('pageSize', '1000');
    url.searchParams.set('supportsAllDrives', 'true');
    url.searchParams.set('includeItemsFromAllDrives', 'true');
    if (seite) url.searchParams.set('pageToken', seite);

    const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!r.ok) throw new Error(`Drive-Liste fehlgeschlagen (${r.status}).`);
    const daten = (await r.json()) as { nextPageToken?: string; files?: Datei[] };
    out.push(...(daten.files ?? []));
    seite = daten.nextPageToken ?? undefined;
  } while (seite);
  return out;
}

/** Dateiinhalt als Strom; Google-Dokumente werden exportiert. */
async function inhalt(datei: Datei): Promise<{ strom: NodeJS.ReadableStream; name: string; mime: string }> {
  const token = await holeAccessToken();
  const istGoogle = datei.mimeType.startsWith('application/vnd.google-apps.');

  if (istGoogle) {
    const export1 = EXPORTE[datei.mimeType];
    if (!export1) throw new Error('nicht exportierbar');
    const r = await fetch(`${DRIVE}/${datei.id}/export?mimeType=${encodeURIComponent(export1.mime)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!r.ok) throw new Error(`Export fehlgeschlagen (${r.status}).`);
    const name = safeName(datei.name + (datei.name.toLowerCase().endsWith(export1.endung) ? '' : export1.endung));
    return { strom: r.body as unknown as NodeJS.ReadableStream, name, mime: export1.mime };
  }

  const r = await fetch(`${DRIVE}/${datei.id}?alt=media&supportsAllDrives=true`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!r.ok) throw new Error(`Download fehlgeschlagen (${r.status}).`);
  return { strom: r.body as unknown as NodeJS.ReadableStream, name: safeName(datei.name), mime: datei.mimeType };
}

// --------------------------------------------------------------- Datenbank

/** Ordner anlegen oder vorhandenen wiederverwenden. */
async function ordnerAnlegen(
  parentId: string | null,
  parentPfad: string | null,
  name: string,
  ownerId: number,
): Promise<{ id: string; pfad: string }> {
  const sicher = safeName(name);
  const da = await pool.query<{ id: string; storage_path: string }>(
    `SELECT id, storage_path FROM nodes
      WHERE parent_id IS NOT DISTINCT FROM $1 AND kind = 'folder'
        AND lower(name) = lower($2) AND trashed_at IS NULL`,
    [parentId, sicher],
  );
  if (da.rowCount) return { id: da.rows[0].id, pfad: da.rows[0].storage_path };

  const pfad = relativePath(parentPfad, sicher);
  await fs.promises.mkdir(absolute(pfad), { recursive: true });
  const id = crypto.randomUUID();
  await pool.query(
    `INSERT INTO nodes (id, parent_id, name, kind, storage_path, owner_id, position)
     VALUES ($1,$2,$3,'folder',$4,$5,
             coalesce((select max(position)+1 from nodes where parent_id is not distinct from $2), 0))`,
    [id, parentId, sicher, pfad, ownerId],
  );
  return { id, pfad };
}

/** Eine Datei übernehmen. Rückgabe: Bytes oder -1 = übersprungen. */
async function dateiUebernehmen(
  datei: Datei,
  parentId: string,
  parentPfad: string,
  ownerId: number,
): Promise<number> {
  if (datei.mimeType.startsWith('application/vnd.google-apps.') && !EXPORTE[datei.mimeType]) return -1;

  const sicher = safeName(datei.name);
  const schonDa = await pool.query(
    `SELECT 1 FROM nodes WHERE parent_id = $1 AND kind = 'file'
        AND lower(name) = lower($2) AND trashed_at IS NULL`,
    [parentId, sicher],
  );

  const { strom, name, mime } = await inhalt(datei);
  if (schonDa.rowCount) {
    // Strom verwerfen, nicht doppelt anlegen (Drive-Ordner sind idempotent).
    (strom as unknown as { destroy?: () => void }).destroy?.();
    return -1;
  }

  const pfad = relativePath(parentPfad, name);
  const groesse = await writeAtomic(absolute(pfad), strom);
  const nodeId = crypto.randomUUID();
  await pool.query(
    `INSERT INTO nodes (id, parent_id, name, kind, storage_path, mime, size, owner_id, position)
     VALUES ($1,$2,$3,'file',$4,$5,$6,$7,
             coalesce((select max(position)+1 from nodes where parent_id is not distinct from $2), 0))`,
    [nodeId, parentId, name, pfad, mime || mimeFor(name), groesse, ownerId],
  );
  void indexNode(nodeId).catch(() => undefined);
  return groesse;
}

// ------------------------------------------------------------------- Lauf

async function laufen(lauf: Lauf, driveId: string): Promise<void> {
  try {
    const wurzel = await ordnerAnlegen(lauf.parentId, null, lauf.name, lauf.userId);

    // Erst zählen: ohne Nenner ist ein Fortschrittsbalken wertlos.
    lauf.aktuell = 'Zähle Ordner und Dateien …';
    const zaehlen = async (id: string): Promise<number> => {
      let n = 0;
      for (const k of await kinder(id)) {
        if (AUSLASSEN.has(k.name)) continue;
        n += k.mimeType.endsWith('folder') ? await zaehlen(k.id) : 1;
      }
      return n;
    };
    lauf.gesamtDateien = await zaehlen(driveId);

    const abarbeiten = async (driveId: string, zielId: string, zielPfad: string): Promise<void> => {
      for (const k of await kinder(driveId)) {
        if (AUSLASSEN.has(k.name)) {
          lauf.uebersprungen += 1;
          continue;
        }
        if (k.mimeType.endsWith('folder')) {
          lauf.aktuell = `${k.name}/`;
          const neu = await ordnerAnlegen(zielId, zielPfad, k.name, lauf.userId);
          lauf.ordner += 1;
          await abarbeiten(k.id, neu.id, neu.pfad);
        } else {
          lauf.aktuell = k.name;
          try {
            const groesse = await dateiUebernehmen(k, zielId, zielPfad, lauf.userId);
            if (groesse < 0) lauf.uebersprungen += 1;
            else {
              lauf.dateien += 1;
              lauf.bytes += groesse;
            }
          } catch (e) {
            lauf.fehler += 1;
            console.warn('[drive-import]', k.name, e instanceof Error ? e.message : e);
          }
        }
      }
    };

    await abarbeiten(driveId, wurzel.id, wurzel.pfad);
    lauf.status = 'fertig';
    lauf.aktuell = '';
  } catch (e) {
    lauf.status = 'fehler';
    lauf.meldung = e instanceof Error ? e.message : 'Import fehlgeschlagen.';
  }
}

// ------------------------------------------------------------------ Routen

/** Import starten: `{ parentId, driveOrdnerId, name }`. */
driveImportRouter.post('/start', requireAuth, async (req: AuthRequest, res) => {
  const { parentId = null, driveOrdnerId, name } = (req.body ?? {}) as {
    parentId?: string | null;
    driveOrdnerId?: string;
    name?: string;
  };
  if (!driveOrdnerId || !/^[A-Za-z0-9_-]{10,}$/.test(driveOrdnerId)) {
    fail(res, 400, 'invalid-input', 'Keine gültige Drive-Ordner-ID.');
    return;
  }
  if (parentId) {
    const zugriff = await nodeAccess(parentId, req.userId!);
    if (!zugriff || zugriff.node.kind !== 'folder' || !canWrite(zugriff)) {
      fail(res, 403, 'forbidden', 'Keine Schreibrechte in diesem Ordner.');
      return;
    }
  }

  const id = crypto.randomUUID();
  const lauf: Lauf = {
    id,
    userId: req.userId!,
    parentId: parentId ?? null,
    name: safeName(name || 'Drive-Ordner'),
    status: 'laeuft',
    ordner: 0,
    dateien: 0,
    gesamtDateien: 0,
    uebersprungen: 0,
    bytes: 0,
    fehler: 0,
    aktuell: 'Startet …',
    gestartet: Date.now(),
  };
  laeufe.set(id, lauf);
  void laufen(lauf, driveOrdnerId);
  res.status(202).json({ laufId: id });
});

/** Fortschritt abfragen. */
driveImportRouter.get('/lauf/:id', requireAuth, (req: AuthRequest, res) => {
  const lauf = laeufe.get(req.params.id);
  if (!lauf || lauf.userId !== req.userId) {
    fail(res, 404, 'not-found', 'Lauf nicht gefunden.');
    return;
  }
  res.json({
    id: lauf.id,
    status: lauf.status,
    ordner: lauf.ordner,
    dateien: lauf.dateien,
    gesamtDateien: lauf.gesamtDateien,
    uebersprungen: lauf.uebersprungen,
    bytes: lauf.bytes,
    fehler: lauf.fehler,
    aktuell: lauf.aktuell,
    meldung: lauf.meldung,
    sekunden: Math.round((Date.now() - lauf.gestartet) / 1000),
  });
});

/**
 * Drive-Ordner der obersten Ebene zum Auswählen.
 *
 * Dazu die Unterordner des persönlichen Bereichs — Tim will seinen
 * `bildung`-Ordner abbilden, nicht das ganze Drive durchklicken.
 */
driveImportRouter.get('/quellen', requireAuth, async (_req: AuthRequest, res) => {
  try {
    const token = await holeAccessToken();
    const url = new URL(DRIVE);
    url.searchParams.set('q', "mimeType = 'application/vnd.google-apps.folder' and trashed = false and 'root' in parents");
    url.searchParams.set('fields', 'files(id,name)');
    url.searchParams.set('pageSize', '100');
    const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!r.ok) throw new Error(`Drive-Liste fehlgeschlagen (${r.status}).`);
    const daten = (await r.json()) as { files?: Array<{ id: string; name: string }> };
    res.json({ ordner: daten.files ?? [] });
  } catch (e) {
    fail(res, 500, 'drive-error', e instanceof Error ? e.message : 'Drive nicht erreichbar.');
  }
});

/** Speicherplatz für die Fortschrittsanzeige. */
driveImportRouter.get('/speicher', requireAuth, async (_req: AuthRequest, res) => {
  try {
    const stat = await fs.promises.statfs(FILES_ROOT);
    res.json({ frei: stat.bavail * stat.bsize, gesamt: stat.blocks * stat.bsize });
  } catch {
    res.json({ frei: null, gesamt: null });
  }
});
