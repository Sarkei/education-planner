import { Router } from 'express';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import type { Response } from 'express';
import { fail, requireAuth, type AuthRequest } from './guards';
import { pool } from './db';
import { sicher } from './async-router';
import { anmerkungenSchema, brenneEin, type SeiteDaten } from './annotate';
import { aufloesen, mache, nasZugang, sauber } from './nas';

/**
 * Anmerkungen zu PDFs im Sync-Ordner.
 *
 * Die Dateien-Seite zeigt seit 3.4.2 nur den Sync-Ordner; dort liegt jede Datei
 * als Original auf dem NAS und hat keine Knoten-Kennung. Bis 3.5.2 bekam der
 * Betrachter dort keinen Speicherort für Anmerkungen — PDFs waren damit reine
 * Ansicht. Jetzt liegt die Zeichenebene beim Pfad statt beim Knoten, in derselben
 * Form wie in der Ablage: das PDF bleibt Byte für Byte unverändert, Anmerkungen
 * lassen sich jederzeit verschieben, ändern und löschen.
 *
 * Zugriff: derselbe Riegel wie der Sync-Ordner selbst (`nasZugang`) — nur das
 * eine Konto, das den Ordner eingebunden hat.
 */
export const annotateNasRouter = sicher(Router());

/** Pfad prüfen und auflösen — nur vorhandene PDF-Dateien bekommen Anmerkungen. */
async function pdfDatei(req: AuthRequest, res: Response): Promise<{ rel: string; ziel: string } | null> {
  const rel = sauber(req.query.pfad);
  if (!rel) {
    fail(res, 400, 'nas', 'Bitte eine Datei angeben.');
    return null;
  }
  if (!/\.pdf$/i.test(rel)) {
    fail(res, 400, 'kein-pdf', 'Anmerkungen gibt es nur für PDF-Dateien.');
    return null;
  }
  const ziel = await aufloesen(rel);
  const stat = await fsp.stat(ziel);
  if (!stat.isFile()) {
    fail(res, 404, 'nas', 'Das gibt es nicht mehr.');
    return null;
  }
  return { rel, ziel };
}

/** Anmerkungen eines Dokuments laden — je Seite ein Eintrag. */
annotateNasRouter.get('/annotate', requireAuth, nasZugang, mache(async (req, res) => {
  const datei = await pdfDatei(req as AuthRequest, res);
  if (!datei) return;
  const { rows } = await pool.query<{ seite: number; daten: SeiteDaten; updated_at: Date }>(
    'SELECT seite, daten, updated_at FROM pdf_anmerkungen_nas WHERE pfad = $1 ORDER BY seite',
    [datei.rel],
  );
  const seiten: Record<string, SeiteDaten> = {};
  let gespeichert: string | null = null;
  for (const zeile of rows) {
    seiten[String(zeile.seite)] = zeile.daten;
    const zeit = zeile.updated_at.toISOString();
    if (!gespeichert || zeit > gespeichert) gespeichert = zeit;
  }
  res.json({ seiten, gespeichert });
}));

/**
 * Kurzer Stand für die Zusammenarbeit mehrerer Fenster: ein paar Zahlen statt
 * der ganzen Zeichenebene. Der Browser holt erst dann alles, wenn sich etwas
 * geändert hat.
 */
annotateNasRouter.get('/annotate/stand', requireAuth, nasZugang, mache(async (req, res) => {
  const datei = await pdfDatei(req as AuthRequest, res);
  if (!datei) return;
  const { rows } = await pool.query<{ seite: number; updated_at: Date; von: string | null }>(
    `SELECT a.seite, a.updated_at, u.name AS von
       FROM pdf_anmerkungen_nas a
       LEFT JOIN users u ON u.id = a.updated_by
      WHERE a.pfad = $1
      ORDER BY a.updated_at DESC`,
    [datei.rel],
  );
  const seiten: Record<string, string> = {};
  let stand: string | null = null;
  let von: string | null = null;
  for (const zeile of rows) {
    const zeit = zeile.updated_at.toISOString();
    seiten[String(zeile.seite)] = zeit;
    if (!stand || zeit > stand) {
      stand = zeit;
      von = zeile.von;
    }
  }
  res.json({ seiten, stand, von });
}));

/**
 * Stand sichern: die geschickten Seiten ersetzen den alten Stand vollständig.
 * Seiten, die nicht mehr dabei sind, werden entfernt — so wirkt „Seite leeren"
 * sofort. Mit `stand` erkennt der Server, dass inzwischen anderswo gesichert
 * wurde, und antwortet mit 409 statt fremde Seiten zu löschen.
 */
annotateNasRouter.put('/annotate', requireAuth, nasZugang, mache(async (req, res) => {
  const datei = await pdfDatei(req as AuthRequest, res);
  if (!datei) return;
  const eingabe = anmerkungenSchema.safeParse(req.body ?? {});
  if (!eingabe.success) {
    fail(res, 400, 'invalid-input', eingabe.error.issues[0].message);
    return;
  }
  const seiten = eingabe.data.seiten.filter((s) => s.striche.length || s.texte.length);
  const nummern = seiten.map((s) => s.seite);

  if (eingabe.data.stand) {
    const { rows } = await pool.query<{ neu: Date | null }>(
      'SELECT max(updated_at) AS neu FROM pdf_anmerkungen_nas WHERE pfad = $1',
      [datei.rel],
    );
    const fremd = rows[0]?.neu ? new Date(rows[0].neu).getTime() : 0;
    if (fremd > new Date(eingabe.data.stand).getTime() + 2) {
      const aktuell = await pool.query<{ seite: number; daten: SeiteDaten; updated_at: Date }>(
        'SELECT seite, daten, updated_at FROM pdf_anmerkungen_nas WHERE pfad = $1 ORDER BY seite',
        [datei.rel],
      );
      const fremdeSeiten: Record<string, SeiteDaten> = {};
      let stand: string | null = null;
      for (const zeile of aktuell.rows) {
        fremdeSeiten[String(zeile.seite)] = zeile.daten;
        const zeit = zeile.updated_at.toISOString();
        if (!stand || zeit > stand) stand = zeit;
      }
      res.status(409).json({
        fehler: 'konflikt',
        message: 'Jemand anderes hat inzwischen mitgezeichnet — der Stand wird zusammengeführt.',
        seiten: fremdeSeiten,
        stand,
      });
      return;
    }
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      'DELETE FROM pdf_anmerkungen_nas WHERE pfad = $1 AND seite <> ALL($2::int[])',
      [datei.rel, nummern],
    );
    for (const s of seiten) {
      await client.query(
        `INSERT INTO pdf_anmerkungen_nas (pfad, seite, daten, updated_by)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT (pfad, seite)
         DO UPDATE SET daten = EXCLUDED.daten, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [datei.rel, s.seite, JSON.stringify({ striche: s.striche, texte: s.texte }), (req as AuthRequest).userId],
      );
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }

  const nachher = await pool.query<{ stand: Date | null }>(
    'SELECT max(updated_at) AS stand FROM pdf_anmerkungen_nas WHERE pfad = $1',
    [datei.rel],
  );
  res.json({
    ok: true,
    anmerkungen: seiten.length,
    gespeichert: nachher.rows[0]?.stand ? new Date(nachher.rows[0].stand).toISOString() : null,
  });
}));

/** Fassung mit eingebrannten Anmerkungen — die Originaldatei bleibt unberührt. */
annotateNasRouter.get('/annotate/pdf', requireAuth, nasZugang, mache(async (req, res) => {
  const datei = await pdfDatei(req as AuthRequest, res);
  if (!datei) return;
  const { rows } = await pool.query<{ seite: number; daten: SeiteDaten }>(
    'SELECT seite, daten FROM pdf_anmerkungen_nas WHERE pfad = $1 ORDER BY seite',
    [datei.rel],
  );
  const name = `${datei.rel.split('/').pop()!.replace(/\.pdf$/i, '')} (beschriftet).pdf`;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
  if (!rows.length) {
    res.send(fs.readFileSync(datei.ziel));
    return;
  }
  try {
    res.send(await brenneEin(fs.readFileSync(datei.ziel), rows));
  } catch (e) {
    fail(res, 500, 'fehler', e instanceof Error ? e.message : 'PDF konnte nicht erzeugt werden.');
  }
}));
