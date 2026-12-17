import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { initDb, pool } from './db';
import { attachUser, fail } from './guards';
import { authRouter } from './auth';
import { nodesRouter } from './nodes';
import { uploadsRouter } from './uploads';
import { driveImportRouter } from './driveImport';
import { sharesRouter } from './shares';
import { assistentRouter } from './assistent-route';
import { officeRouter } from './onlyoffice';
import { searchRouter } from './search';
import { annotateRouter } from './annotate';
import { annotateNasRouter } from './annotate-nas';
import { startIndexer } from './indexer';
import { ensureDirs } from './storage';
import { pushRouter, sendePushAnNutzer } from './push-route';
import { benachrichtige, benachrichtigungsRouter } from './benachrichtigungen';
import { icalRouter, termineRouter } from './termine';
import { untisRouter } from './untis';
import { notenRouter } from './noten';
import { chatRouter } from './chat';
import { diagrammRouter } from './diagramm';
import { ensureNasDirs, nasRouter } from './nas';
import { zustandRouter } from './zustand';

/** Versand an einen Nutzer in der Form, die `benachrichtige` erwartet. */
const sendeAn =
  (nutzerId: number | string) =>
  (n: { titel: string; text: string; url?: string; tag?: string; dringend?: boolean }) =>
    sendePushAnNutzer(pool, nutzerId, n);

process.on('unhandledRejection', (reason) => {
  console.error('unhandledRejection', reason);
});
process.on('uncaughtException', (error) => {
  console.error('uncaughtException', error);
});

const app = express();
// Kein Technologie-Fingerabdruck in jeder Antwort.
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));

const dist = path.join(process.cwd(), 'dist');

app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true, storage: fs.existsSync(process.env.FILES_ROOT || '/data/files') });
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : 'db' });
  }
});

/*
 * Kalender-Abo: Google ruft diesen Pfad ohne Sitzung ab, deshalb haengt die
 * Freigabe am Token in der URL und nicht am Login.
 */
app.use('/ical', icalRouter);

app.use('/api', attachUser);
app.use('/api/auth', authRouter);

/*
 * Web Push: Gerät anmelden, abmelden, testen.
 * Der Education-Planner hatte bis 26.11. gar keinen Push-Kanal.
 */
app.use(
  '/api/push',
  pushRouter(pool as never, (req) => (req as { userId?: number }).userId ?? null, 'Education'),
);

/* Kategorien, Ruhezeit und Verlauf der Benachrichtigungen. */
app.use(
  '/api/benachrichtigungen',
  benachrichtigungsRouter(pool as never, (req) => (req as { userId?: number }).userId ?? null),
);
app.use('/api/nodes', nodesRouter);
app.use('/api/nodes', annotateRouter);
app.use('/api/uploads', uploadsRouter);
app.use('/api/drive-import', driveImportRouter);
app.use('/api/shares', sharesRouter);
app.use('/api/termine', termineRouter);
app.use('/api/untis', untisRouter);
app.use('/api/noten', notenRouter);
app.use('/api/chat', chatRouter);
app.use('/api/diagramm', diagrammRouter);
/*
 * Sync-Ordner des NAS-Administrators, nur für das eine Konto. Die Anmerkungen
 * zu PDFs liegen davor, damit `/api/nas/annotate` nicht am Riegel des Ordners
 * hängen bleibt: beide Routen tragen denselben Zugriffsschutz selbst.
 */
app.use('/api/nas', annotateNasRouter);
app.use('/api/nas', nasRouter);
app.use('/api/search', searchRouter);
app.use('/api/assistent', assistentRouter);
/* Ansicht je Konto: Baum, offene Dokumente — für Laptop und Handy gleich. */
app.use('/api', zustandRouter);
app.use('/api', officeRouter);

app.use('/api', (_req, res) => {
  fail(res, 404, 'not-found', 'Unbekannter Endpunkt.');
});

if (fs.existsSync(dist)) {
  /*
   * Die Zusatzdaten von pdf.js (Schriften, CMap-Tabellen, WebAssembly) brauchen
   * den richtigen Inhaltstyp, sonst verweigert der Browser das Laden: WebAssembly
   * wird nur mit `application/wasm` ausgeführt, Schriftdateien nur mit einem
   * Schriftttyp. `express.static` kennt `.wasm` und `.bcmap` nicht und liefert
   * `application/octet-stream` — dann bleibt das PDF leer.
   */
  express.static.mime.define({
    'application/wasm': ['wasm'],
    'application/octet-stream': ['bcmap'],
    'font/opentype': ['otf'],
    'application/vnd.ms-opentype': ['pfb'],
  });

  app.use(
    express.static(dist, {
      index: false,
      /* Gehashte Bundles ein Jahr, Schrift und Symbole 30 Tage, Rest prüfen. */
      setHeaders: (res, datei) => {
        if (/(^|[\\/])assets[\\/]/.test(datei)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (/(^|[\/])(fonts|icons)[\/]/.test(datei) || /\.(png|webp|svg|ico)$/i.test(datei)) {
          /* Schrift und Symbole: kein Hash, aber praktisch unveraendert. */
          res.setHeader('Cache-Control', 'public, max-age=2592000');
        } else {
          res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
        }
      },
    }),
  );

  /*
   * Domain-Verifikation fuer die Android-App (TWA). Muss vor dem Catch-all
   * stehen, sonst kommt index.html zurueck und Chrome zeigt die Adressleiste.
   */
  app.get('/.well-known/assetlinks.json', (_req, res) => {
    res.type('application/json');
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    res.sendFile(path.join(dist, '.well-known', 'assetlinks.json'));
  });

  app.get('*', (_req, res) => {
    res.sendFile(path.join(dist, 'index.html'));
  });
}

const port = Number(process.env.PORT || 3000);

/**
 * Täglicher Takt: Dateien im Papierkorb.
 *
 * Der Education-Planner hatte keinen Push-Kanal; wer eine Datei in den
 * Papierkorb legte, erinnerte sich eine Woche später nicht mehr daran. Diese
 * Meldung nennt Zahl und ältestes Datum, damit vor dem endgültigen Löschen
 * noch etwas passiert.
 */
type Jetzt = { stunde: number; heute: string; wochentag: number };

function jetztInBerlin(): Jetzt {
  const teile = new Intl.DateTimeFormat('de-DE', {
    hour: '2-digit', year: 'numeric', month: '2-digit', day: '2-digit',
    hour12: false, timeZone: 'Europe/Berlin',
  }).formatToParts(new Date());
  const wert = (t: string) => teile.find((x) => x.type === t)?.value ?? '0';
  const heute = `${wert('year')}-${wert('month')}-${wert('day')}`;
  return {
    stunde: Number(wert('hour')) % 24,
    heute,
    wochentag: new Date(`${heute}T12:00:00Z`).getUTCDay(),
  };
}

async function educationTick(): Promise<void> {
  const jetzt = jetztInBerlin();
  await papierkorbTick(jetzt);
  await berichtsheftTick(jetzt);
}

/** Sonntags 18 Uhr: Papierkorb-Rückblick. */
async function papierkorbTick(jetzt: Jetzt): Promise<void> {
  const { heute, stunde, wochentag } = jetzt;
  if (!(wochentag === 0 && stunde >= 17 && stunde <= 20)) return;

  /*
   * Die Meldung führt in die App zurück — also an die Adresse, unter der die
   * App läuft. Vorher stand dort `education.nas-timgreen.com`, ein Host, den es
   * nicht gibt: der Tipp auf die Erinnerung lief ins Leere.
   */
  const basis = (process.env.PUBLIC_BASE_URL || 'https://education-planner.nas-timgreen.com').replace(/\/+$/, '');

  try {
    const r = await pool.query<{ owner_id: number; n: string; aeltestes: string | null }>(
      `SELECT owner_id, COUNT(*)::text AS n,
              to_char(MIN(trashed_at) AT TIME ZONE 'Europe/Berlin', 'DD.MM.YYYY') AS aeltestes
         FROM nodes WHERE trashed_at IS NOT NULL AND kind = 'file'
        GROUP BY owner_id`,
    );
    for (const z of r.rows) {
      await benachrichtige(pool, sendeAn(z.owner_id), z.owner_id, {
        kategorie: 'erinnerung',
        ereignis: 'papierkorb',
        schluessel: heute,
        titel: 'Im Papierkorb liegt noch etwas',
        text: `${z.n} ${Number(z.n) === 1 ? 'Datei' : 'Dateien'}${z.aeltestes ? `, älteste seit ${z.aeltestes}` : ''}. Wiederherstellen oder endgültig löschen.`,
        url: `${basis}/#/trash`,
        tag: 'papierkorb',
        rhythmus: 'abend',
      });
    }
  } catch (e) {
    console.error('[push] Papierkorb-Erinnerung:', (e as Error).message);
  }
}

/**
 * Sonntags 17 Uhr: offene Berichtsheft-Woche.
 *
 * Wer das Berichtsheft schon nutzt (mindestens ein Eintrag), wird an die
 * laufende Woche erinnert, solange sie leer ist. Wer es nie benutzt, bekommt
 * keine Meldung — sonst wäre das ein Dauerläuten ohne Nutzen.
 */
async function berichtsheftTick(jetzt: Jetzt): Promise<void> {
  const { heute, stunde, wochentag } = jetzt;
  if (!(wochentag === 0 && stunde >= 16 && stunde <= 19)) return;

  const tagesDatum = new Date(`${heute}T12:00:00Z`);
  const versatz = (tagesDatum.getUTCDay() + 6) % 7;
  const montag = new Date(tagesDatum.getTime() - versatz * 864e5).toISOString().slice(0, 10);
  const kw = (() => {
    const d = new Date(Date.UTC(
      Number(montag.slice(0, 4)),
      Number(montag.slice(5, 7)) - 1,
      Number(montag.slice(8, 10)),
    ));
    const tag = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() + 4 - tag);
    const jahresStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    return Math.ceil(((d.getTime() - jahresStart.getTime()) / 864e5 + 1) / 7);
  })();

  try {
    const { rows } = await pool.query<{ id: number }>(
      `SELECT u.id
         FROM users u
        WHERE EXISTS (SELECT 1 FROM termine t WHERE t.user_id = u.id AND t.art = 'berichtsheft')
          AND NOT EXISTS (
            SELECT 1 FROM termine t
             WHERE t.user_id = u.id AND t.art = 'berichtsheft'
               AND (t.start AT TIME ZONE 'Europe/Berlin')::date >= $1::date
               AND (t.start AT TIME ZONE 'Europe/Berlin')::date < ($1::date + 7)
          )`,
      [montag],
    );
    const basis = (process.env.PUBLIC_BASE_URL || 'https://education-planner.nas-timgreen.com').replace(/\/+$/, '');
    for (const z of rows) {
      await benachrichtige(pool, sendeAn(z.id), z.id, {
        kategorie: 'erinnerung',
        ereignis: 'berichtsheft',
        schluessel: montag,
        titel: `Berichtsheft KW ${kw} fehlt`,
        text: 'Die Woche ist noch offen. Zwei Sätze pro Tag reichen.',
        url: `${basis}/#/berichtsheft`,
        tag: 'berichtsheft',
        rhythmus: 'abend',
      });
    }
  } catch (e) {
    console.error('[push] Berichtsheft-Erinnerung:', (e as Error).message);
  }
}

async function start(): Promise<void> {
  ensureDirs();
  ensureNasDirs();
  await initDb();
  startIndexer();
  app.listen(port, () => {
    console.log(`education-planner läuft auf :${port}`);
  });
  const t = setInterval(() => void educationTick(), 30 * 60_000);
  t.unref?.();
  setTimeout(() => void educationTick(), 90_000).unref?.();
}

void start().catch((e) => {
  console.error('Start fehlgeschlagen', e);
  process.exit(1);
});
