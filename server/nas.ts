import express, { Router, type Request, type RequestHandler, type Response } from 'express';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { pool } from './db';
import { fail, requireAuth, type AuthRequest } from './guards';
import { sicher } from './async-router';
import { TMP_ROOT, TRASH_ROOT } from './storage';

/*
 * Sync-Ordner des NAS-Administrators (`/home/nasadmin/Sync`), im Compose nach
 * /data/sync gemountet. Bewusst keine Kopie in FILES_ROOT: die Dateien hier
 * sind die Originale, die Syncthing mit Laptop und Handy abgleicht. Was die
 * App schreibt, steht deshalb sofort auf allen Geräten — und umgekehrt.
 *
 * Zugriff hat ausschließlich das eine Konto aus NAS_USER. Keine Freigaben,
 * keine Administratoren-Ausnahme, keine zweite Datenhaltung.
 */
export const NAS_ROOT = path.resolve(process.env.NAS_ROOT || '/data/sync');
const NAS_NUTZER = (process.env.NAS_USER || '').trim().toLowerCase();
/** Eigentümer der Dateien = Syncthing-Benutzer, sonst schreibt der Abgleich gegen root an. */
const NAS_UID = Number(process.env.NAS_UID || 1000);
const NAS_GID = Number(process.env.NAS_GID || 10);

/** Syncthing- und Drive-Krümel, die im Baum nichts zu suchen haben. */
const VERSTECKT = new Set([
  '.stfolder',
  '.stversions',
  '.stignore',
  '.stglobalignore',
  '.tmp.drivedownload',
  '.tmp.driveupload',
  'desktop.ini',
  'thumbs.db',
]);

const TEXT_ENDUNGEN = new Set([
  'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'yml', 'yaml', 'xml', 'drawio', 'log', 'tex',
  'html', 'htm', 'css', 'js', 'mjs', 'ts', 'tsx', 'py', 'sh', 'bash', 'ini', 'conf', 'cfg',
  'toml', 'sql', 'java', 'c', 'h', 'cpp', 'hpp', 'cs', 'php', 'rb', 'go', 'rs', 'gradle',
  'properties', 'env', 'gitignore',
]);

const CHUNK = 8 * 1024 * 1024;
const TEXT_GRENZE = 10 * 1024 * 1024;

/** Ist der Ordner eingebunden und ein Nutzer benannt? Nur dann gibt es die Seite. */
export function nasBereit(): boolean {
  if (!NAS_NUTZER) return false;
  try {
    return fs.statSync(NAS_ROOT).isDirectory();
  } catch {
    return false;
  }
}

export function nasErlaubt(email: string | null | undefined): boolean {
  return Boolean(NAS_NUTZER) && String(email ?? '').trim().toLowerCase() === NAS_NUTZER;
}

/** Arbeitsverzeichnis für gestückelte Uploads. */
export function ensureNasDirs(): void {
  fs.mkdirSync(path.join(TMP_ROOT, 'nas-upload'), { recursive: true });
}

class NasFehler extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Relativen Pfad entschärfen: keine absoluten Pfade, kein Ausbruch über `..`. */
export function sauber(pfadRaw: unknown): string {
  const roh = String(pfadRaw ?? '').replace(/\\/g, '/').replace(/^\/+/, '');
  const teile = roh.split('/').filter((teil) => teil && teil !== '.');
  if (teile.some((teil) => teil === '..')) throw new NasFehler(400, 'Pfad außerhalb des Sync-Ordners.');
  return teile.join('/');
}

/**
 * Zielpfad innerhalb von NAS_ROOT. Geprüft wird zusätzlich der echte Pfad des
 * nächsten existierenden Elternordners — sonst könnte ein Symlink aus dem
 * Ordner heraus auf beliebige Dateien des NAS zeigen.
 */
export async function aufloesen(rel: string): Promise<string> {
  const ziel = path.resolve(NAS_ROOT, rel);
  if (ziel !== NAS_ROOT && !ziel.startsWith(NAS_ROOT + path.sep)) {
    throw new NasFehler(400, 'Pfad außerhalb des Sync-Ordners.');
  }
  const wurzel = await fsp.realpath(NAS_ROOT);
  let pruef = ziel;
  while (!fs.existsSync(pruef)) {
    const hoch = path.dirname(pruef);
    if (hoch === pruef) break;
    pruef = hoch;
  }
  const echt = await fsp.realpath(pruef);
  if (echt !== wurzel && !echt.startsWith(wurzel + path.sep)) {
    throw new NasFehler(403, 'Dieser Pfad zeigt aus dem Sync-Ordner heraus.');
  }
  return ziel;
}

/**
 * Verschieben, auch über Dateisystemgrenzen. Der Sync-Ordner liegt auf einem
 * anderen Volume als der Papierkorb der App; ein einfaches `rename` scheitert
 * dort mit EXDEV. Dann wird kopiert und die Quelle entfernt.
 */
async function verschiebeRobust(von: string, nach: string): Promise<void> {
  try {
    await fsp.rename(von, nach);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e;
    await fsp.cp(von, nach, { recursive: true, preserveTimestamps: true });
    await fsp.rm(von, { recursive: true, force: true });
  }
}

/** Dateien gehören hinterher dem Sync-Benutzer, sonst scheitert der Abgleich. */
async function besitzerSetzen(ziel: string, ordner = false): Promise<void> {
  try {
    await fsp.chown(ziel, NAS_UID, NAS_GID);
  } catch {
    /* kein root: Rechte bleiben, wie sie sind */
  }
  try {
    await fsp.chmod(ziel, ordner ? 0o2775 : 0o664);
  } catch {
    /* Rechte nicht änderbar — Schreiben hat trotzdem geklappt */
  }
}

function art(name: string): string {
  const endung = path.extname(name).slice(1).toLowerCase();
  if (!endung) return 'datei';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'bmp', 'heic'].includes(endung)) return 'bild';
  if (endung === 'pdf') return 'pdf';
  if (['mp3', 'm4a', 'opus', 'ogg', 'wav', 'flac', 'aac'].includes(endung)) return 'audio';
  if (['mp4', 'webm', 'mkv', 'mov', 'm4v'].includes(endung)) return 'video';
  if (TEXT_ENDUNGEN.has(endung)) return 'text';
  if (['doc', 'docx', 'odt', 'rtf'].includes(endung)) return 'dokument';
  if (['xls', 'xlsx', 'ods'].includes(endung)) return 'tabelle';
  if (['ppt', 'pptx', 'odp'].includes(endung)) return 'praesentation';
  if (['zip', 'tar', 'gz', '7z', 'rar', 'apk', 'exe'].includes(endung)) return 'paket';
  return 'datei';
}

function dateinameSicher(name: string): string {
  const basis = path.basename(String(name ?? '')).replace(/[/\\\u0000-\u001f]/g, ' ').trim();
  if (!basis || basis === '.' || basis === '..') throw new NasFehler(400, 'Bitte einen Dateinamen angeben.');
  return basis.slice(0, 200);
}

export const nasRouter = sicher(Router());

/**
 * Fehler dieses Moduls tragen ihren eigenen Status (400, 403, 404, 409, 413).
 * Ohne diese Umsetzung landete jeder Fall im Sammel-500 von `sicher` und der
 * Browser zeigte „Unerwarteter Fehler" statt des Grundes.
 */
export function mache(handler: (req: Request, res: Response) => Promise<void>) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      await handler(req, res);
    } catch (e) {
      if (e instanceof NasFehler) {
        fail(res, e.status, 'nas', e.message);
        return;
      }
      if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') {
        fail(res, 404, 'nas', 'Das gibt es nicht mehr.');
        return;
      }
      throw e;
    }
  };
}

/**
 * Eine Sitzung, ein Konto: alles darunter gilt nur für NAS_USER.
 * Auch die Anmerkungen zu PDFs (`annotate-nas.ts`) hängen an diesem Riegel.
 */
export const nasZugang: RequestHandler = async (req: AuthRequest, res, next) => {
  try {
    const { rows } = await pool.query<{ email: string }>('SELECT email FROM users WHERE id = $1', [req.userId]);
    if (!nasErlaubt(rows[0]?.email)) {
      fail(res, 403, 'forbidden', 'Der Sync-Ordner gehört einem anderen Konto.');
      return;
    }
    if (!nasBereit()) {
      fail(res, 503, 'nas-nicht-gebunden', 'Der Sync-Ordner ist auf dem NAS nicht eingebunden.');
      return;
    }
    next();
  } catch (e) {
    next(e);
  }
};

nasRouter.use(requireAuth, nasZugang);

nasRouter.get('/status', mache(async (_req, res) => {
  res.json({ aktiv: true, name: 'Sync-Ordner' });
}));

nasRouter.get('/liste', mache(async (req, res) => {
  const rel = sauber(req.query.pfad);
  const ordner = await aufloesen(rel);
  const stat = await fsp.stat(ordner);
  if (!stat.isDirectory()) throw new NasFehler(400, 'Das ist ein Ordner, keine Datei.');

  const namen = await fsp.readdir(ordner);
  const eintraege: Array<{
    pfad: string;
    name: string;
    typ: 'ordner' | 'datei';
    groesse: number;
    geaendert: string;
    art: string;
  }> = [];
  for (const name of namen) {
    if (VERSTECKT.has(name.toLowerCase())) continue;
    const voll = path.join(ordner, name);
    let info: fs.Stats;
    try {
      info = await fsp.stat(voll);
    } catch {
      continue; // toter Symlink oder gerade weggesynct
    }
    eintraege.push({
      pfad: rel ? `${rel}/${name}` : name,
      name,
      typ: info.isDirectory() ? 'ordner' : 'datei',
      groesse: info.isDirectory() ? 0 : info.size,
      geaendert: info.mtime.toISOString(),
      art: info.isDirectory() ? 'ordner' : art(name),
    });
  }
  eintraege.sort((a, b) => {
    if (a.typ !== b.typ) return a.typ === 'ordner' ? -1 : 1;
    return a.name.localeCompare(b.name, 'de', { numeric: true });
  });
  res.json({ pfad: rel, eintraege });
}));

/** Datei im Original — der Browser entscheidet anhand des Typs, ob er sie anzeigt. */
nasRouter.get('/roh', mache(async (req, res) => {
  const rel = sauber(req.query.pfad);
  if (!rel) throw new NasFehler(400, 'Bitte eine Datei angeben.');
  const ziel = await aufloesen(rel);
  const stat = await fsp.stat(ziel);
  if (!stat.isFile()) throw new NasFehler(400, 'Das ist eine Datei, kein Ordner.');

  const name = path.basename(ziel);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader(
    'Content-Disposition',
    `${req.query.herunterladen === '1' ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(name)}`,
  );
  res.sendFile(ziel, { dotfiles: 'allow' });
}));

/** Textdatei zum Bearbeiten laden. */
nasRouter.get('/text', mache(async (req, res) => {
  const rel = sauber(req.query.pfad);
  const ziel = await aufloesen(rel);
  const stat = await fsp.stat(ziel);
  if (!stat.isFile()) throw new NasFehler(400, 'Das ist eine Datei, kein Ordner.');
  if (stat.size > TEXT_GRENZE) {
    fail(res, 413, 'zu-gross', 'Die Datei ist zu groß zum Bearbeiten. Bitte herunterladen.');
    return;
  }
  const inhalt = await fsp.readFile(ziel, 'utf8');
  res.json({ pfad: rel, text: inhalt, groesse: stat.size, geaendert: stat.mtime.toISOString() });
}));

/**
 * Text speichern: erst Temp-Datei im selben Ordner, dann umbenennen. Ein
 * abgebrochener Schreibvorgang lässt so nie eine halbe Datei zurück — wichtig,
 * weil Syncthing genau diesen Stand sofort an alle Geräte verteilt.
 */
nasRouter.put('/text', express.raw({ type: () => true, limit: TEXT_GRENZE }), mache(async (req, res) => {
  const rel = sauber(req.query.pfad);
  if (!rel) throw new NasFehler(400, 'Bitte eine Datei angeben.');
  const ziel = await aufloesen(rel);
  const rohdaten = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body ?? ''), 'utf8');

  await fsp.mkdir(path.dirname(ziel), { recursive: true });
  const temp = `${ziel}.${crypto.randomBytes(5).toString('hex')}.tmp`;
  await fsp.writeFile(temp, rohdaten);
  await fsp.rename(temp, ziel);
  await besitzerSetzen(ziel);
  const stat = await fsp.stat(ziel);
  res.json({ pfad: rel, groesse: stat.size, geaendert: stat.mtime.toISOString() });
}));

nasRouter.post('/ordner', mache(async (req, res) => {
  const rel = sauber((req.body as { pfad?: string })?.pfad);
  if (!rel) throw new NasFehler(400, 'Bitte einen Ordnernamen angeben.');
  const ziel = await aufloesen(rel);
  await fsp.mkdir(ziel, { recursive: true });
  await besitzerSetzen(ziel, true);
  res.status(201).json({ pfad: rel });
}));

/**
 * Leere Datei anlegen. Bewusst nicht über `PUT /text`: dort würde ein
 * vorhandener Name überschrieben, hier antwortet der Server mit 409.
 */
nasRouter.post('/datei', mache(async (req, res) => {
  const rel = sauber((req.body as { pfad?: string })?.pfad);
  if (!rel) throw new NasFehler(400, 'Bitte einen Dateinamen angeben.');
  const ziel = await aufloesen(rel);
  if (fs.existsSync(ziel)) throw new NasFehler(409, 'Dort liegt schon etwas mit diesem Namen.');
  await fsp.mkdir(path.dirname(ziel), { recursive: true });
  await fsp.writeFile(ziel, '', { flag: 'wx' });
  await besitzerSetzen(ziel);
  res.status(201).json({ pfad: rel });
}));

/** Umbenennen und Verschieben sind derselbe Vorgang. */
nasRouter.post('/verschieben', mache(async (req, res) => {
  const koerper = req.body as { von?: string; nach?: string };
  const von = sauber(koerper?.von);
  const nach = sauber(koerper?.nach);
  if (!von || !nach) throw new NasFehler(400, 'Quelle und Ziel angeben.');
  const quelle = await aufloesen(von);
  const ziel = await aufloesen(nach);
  if (ziel === quelle) {
    res.json({ von, nach });
    return;
  }
  if (ziel.startsWith(quelle + path.sep)) {
    throw new NasFehler(400, 'Ein Ordner kann nicht in sich selbst verschoben werden.');
  }
  if (fs.existsSync(ziel)) throw new NasFehler(409, 'Dort liegt schon etwas mit diesem Namen.');
  await fsp.mkdir(path.dirname(ziel), { recursive: true });
  await fsp.rename(quelle, ziel);
  await besitzerSetzen(ziel, fs.statSync(ziel).isDirectory());
  /*
   * Die Anmerkungen hängen am Pfad. Ohne diesen Umzug wären sie nach dem
   * Verschieben oder Umbenennen für die Datei verloren.
   */
  await pool.query(
    `UPDATE pdf_anmerkungen_nas
        SET pfad = $2 || substr(pfad, char_length($1) + 1)
      WHERE pfad = $1 OR pfad LIKE $1 || '/%'`,
    [von, nach],
  );
  res.json({ von, nach });
}));

/** Löschen heißt: aus dem Sync nehmen und auf dem NAS in den Papierkorb legen. */
nasRouter.delete('/datei', mache(async (req, res) => {
  const rel = sauber(req.query.pfad);
  if (!rel) throw new NasFehler(400, 'Bitte einen Pfad angeben.');
  const ziel = await aufloesen(rel);
  if (!fs.existsSync(ziel)) throw new NasFehler(404, 'Das gibt es nicht mehr.');

  const tag = new Date().toISOString().slice(0, 10);
  const ablage = path.join(TRASH_ROOT, 'nas', tag, rel);
  await fsp.mkdir(path.dirname(ablage), { recursive: true });
  await verschiebeRobust(ziel, ablage);
  // Anmerkungen zur gelöschten Datei und zu ihren Unterordnern gehen mit.
  await pool.query(
    "DELETE FROM pdf_anmerkungen_nas WHERE pfad = $1 OR pfad LIKE $1 || '/%'",
    [rel],
  );
  res.json({ ok: true, ablage: path.relative(TRASH_ROOT, ablage) });
}));

/**
 * Upload in 8-MB-Stücken. Cloudflare bricht Anfragen über 100 MB ab, große
 * Sicherungen vom Handy kommen so trotzdem an: jedes Stück hängt an derselben
 * Temp-Datei, das letzte Stück macht daraus die Zieldatei.
 */
nasRouter.post('/upload', express.raw({ type: () => true, limit: CHUNK + 1024 * 1024 }), mache(async (req, res) => {
  const zielOrdner = sauber(req.query.pfad);
  const name = dateinameSicher(String(req.query.name ?? ''));
  const auftrag = String(req.query.auftrag ?? '').replace(/[^a-f0-9-]/gi, '');
  const teil = Number(req.query.teil ?? 0);
  const teile = Math.max(1, Number(req.query.teile ?? 1));
  if (!auftrag || !Number.isFinite(teil) || teil < 0 || teil >= teile) {
    throw new NasFehler(400, 'Unvollständige Angaben zum Upload.');
  }

  const ordner = await aufloesen(zielOrdner);
  await fsp.mkdir(ordner, { recursive: true });
  // Prüfen, dass auch der Zieldateipfad im Sync-Ordner bleibt (Symlink-Schutz).
  await aufloesen(zielOrdner ? `${zielOrdner}/${name}` : name);

  const arbeit = path.join(TMP_ROOT, 'nas-upload');
  await fsp.mkdir(arbeit, { recursive: true });
  const sammlung = path.join(arbeit, `${auftrag}.teil`);
  const stueck = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body ?? []);
  await fsp.appendFile(sammlung, stueck);

  if (teil < teile - 1) {
    res.json({ weiter: true, teil });
    return;
  }

  // Letztes Stück: Gesamtgröße prüfen, dann atomar an seinen Platz legen.
  const stat = await fsp.stat(sammlung);
  const erwartet = Number(req.query.groesse ?? 0);
  if (erwartet && stat.size !== erwartet) {
    await fsp.rm(sammlung, { force: true });
    fail(res, 400, 'unvollstaendig', 'Der Upload kam unvollständig an. Bitte erneut versuchen.');
    return;
  }
  const ziel = path.join(ordner, name);
  const temp = `${ziel}.${crypto.randomBytes(5).toString('hex')}.teil`;
  // /data/tmp und der Sync-Ordner liegen auf verschiedenen Dateisystemen;
  // ein rename scheitert dort mit EXDEV. Deshalb kopieren, dann aufräumen.
  await fsp.copyFile(sammlung, temp);
  await fsp.rm(sammlung, { force: true });
  await fsp.rename(temp, ziel);
  await besitzerSetzen(ziel);
  res.json({ fertig: true, pfad: zielOrdner ? `${zielOrdner}/${name}` : name, groesse: stat.size });
}));
